"use client";

/**
 * A code cell's outputs (plan §5.3, decision D6): streams and tracebacks with ANSI colours, images, sanitised HTML
 * and SVG, Markdown, LaTeX and JSON. JavaScript never runs: widget, Plotly and other script outputs show a note.
 * Long text is cut at 2,000 lines with "Show all"; tracebacks fold to the last frame.
 */
import { memo, useEffect, useState } from "react";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { type AnsiColor, parseAnsi } from "../../notebook/ansi";
import { chooseMime, cutLines, foldTraceback } from "../../notebook/display";
import type { NbOutput } from "../../notebook/nbformat";
import { sanitizeHtml, svgDataUrl } from "../../notebook/sanitize";
import NbMarkdown, { NbLatex } from "./NbMarkdown";

const n = labsCopy.notebook;

const FG: Record<AnsiColor, string> = {
  black: "text-ansi-black", red: "text-ansi-red", green: "text-ansi-green", yellow: "text-ansi-yellow",
  blue: "text-ansi-blue", magenta: "text-ansi-magenta", cyan: "text-ansi-cyan", white: "text-ansi-white",
};
const BG: Record<AnsiColor, string> = {
  black: "bg-ansi-black/30", red: "bg-ansi-red/30", green: "bg-ansi-green/30", yellow: "bg-ansi-yellow/30",
  blue: "bg-ansi-blue/30", magenta: "bg-ansi-magenta/30", cyan: "bg-ansi-cyan/30", white: "bg-ansi-white/30",
};

const PRE = "whitespace-pre-wrap break-words font-mono text-label leading-5";

export function AnsiText({ text, className }: { text: string; className?: string }) {
  return (
    <pre className={cn(PRE, className)}>
      {parseAnsi(text).map((s, i) => (
        <span key={i} className={cn(s.fg && FG[s.fg], s.bg && BG[s.bg], s.bold && "font-semibold", s.underline && "underline")}>{s.text}</span>
      ))}
    </pre>
  );
}

function LongText({ text, className }: { text: string; className?: string }) {
  const [all, setAll] = useState(false);
  const cut = cutLines(text);
  return (
    <>
      <AnsiText text={all ? text : cut.text} className={className} />
      {!all && cut.hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-label text-term-path underline">{fill(n.show_all, { n: cut.hidden })}</button>
      )}
    </>
  );
}

function Traceback({ lines }: { lines: string[] }) {
  const [full, setFull] = useState(false);
  const { short, folded } = foldTraceback(lines);
  return (
    <div className="rounded-tile bg-ansi-red/10 px-2 py-1" data-testid="nb-error">
      <AnsiText text={(full ? lines : short).join("\n")} className="text-term-text" />
      {folded && (
        <button type="button" onClick={() => setFull((f) => !f)} className="mt-1 text-label text-term-path underline">
          {full ? n.hide_traceback : n.show_traceback}
        </button>
      )}
    </div>
  );
}

/** Tables and simple tags only, after DOMPurify (D6). */
const HTML_CLASS = cn(
  "max-w-full overflow-x-auto text-label text-term-text",
  "[&_table]:border-collapse [&_table]:font-mono [&_th]:border [&_th]:border-term-line [&_th]:bg-term-chrome [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold",
  "[&_td]:border [&_td]:border-term-line [&_td]:px-2 [&_td]:py-1 [&_td]:align-top [&_a]:text-term-path [&_a]:underline [&_p]:my-1",
);

function SafeHtml({ html }: { html: string }) {
  const [clean, setClean] = useState<{ from: string; html: string } | null>(null);
  useEffect(() => {
    let live = true;
    sanitizeHtml(html).then((h) => { if (live) setClean({ from: html, html: h }); }, () => {});
    return () => { live = false; };
  }, [html]);
  if (clean?.from !== html) return null;
  return <div className={HTML_CLASS} data-testid="nb-html" dangerouslySetInnerHTML={{ __html: clean.html }} />;
}

function SvgImage({ svg }: { svg: string }) {
  const [url, setUrl] = useState<{ from: string; url: string } | null>(null);
  useEffect(() => {
    let live = true;
    svgDataUrl(svg).then((u) => { if (live) setUrl({ from: svg, url: u }); }, () => {});
    return () => { live = false; };
  }, [svg]);
  if (url?.from !== svg) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url.url} alt={n.image_alt} className="max-w-full rounded-tile bg-surface" />;
}

function size(metadata: Record<string, unknown> | undefined, mime: string): { width?: number; height?: number } {
  const m = (metadata?.[mime] ?? {}) as { width?: unknown; height?: unknown };
  return { width: typeof m.width === "number" ? m.width : undefined, height: typeof m.height === "number" ? m.height : undefined };
}

function RichOutput({ data, metadata, practice }: { data: Record<string, unknown>; metadata?: Record<string, unknown>; practice: boolean }) {
  const choice = chooseMime(data);
  if (!choice) return null;
  switch (choice.mime) {
    case "not-shown":
      return <p className="text-label italic text-term-text opacity-80" data-testid="nb-not-shown">{fill(practice ? n.not_shown_practice : n.not_shown, { types: choice.types.join(", ") })}</p>;
    case "image/png":
    case "image/jpeg":
    case "image/gif":
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={`data:${choice.mime};base64,${choice.value.replace(/\s/g, "")}`} alt={typeof data["text/plain"] === "string" && /Figure/.test(data["text/plain"]) ? n.plot_alt : n.image_alt}
        {...size(metadata, choice.mime)} className="max-w-full rounded-tile bg-surface" data-testid="nb-image" />;
    case "image/svg+xml":
      return <SvgImage svg={choice.value} />;
    case "text/html":
      return <SafeHtml html={choice.value} />;
    case "text/markdown":
      return <NbMarkdown text={choice.value} className="text-body text-term-text" />;
    case "text/latex":
      return <NbLatex tex={choice.value} />;
    case "application/json":
      return <pre className={cn(PRE, "text-term-text")}>{choice.value}</pre>;
    case "text/plain":
      return <LongText text={choice.value} className="text-term-text" />;
  }
}

function Output({ o, practice }: { o: NbOutput; practice: boolean }) {
  switch (o.output_type) {
    case "stream":
      return <LongText text={o.text} className={o.name === "stderr" ? "rounded-tile bg-ansi-red/10 px-2 text-term-text" : "text-term-text"} />;
    case "error":
      return <Traceback lines={o.traceback.length ? o.traceback : [`${o.ename}: ${o.evalue}`]} />;
    case "display_data":
    case "execute_result":
      return <RichOutput data={o.data} metadata={o.metadata} practice={practice} />;
    default:
      return null;   // an output type this editor does not know is kept in the file, not shown
  }
}

function Outputs({ outputs, practice }: { outputs: NbOutput[]; practice: boolean }) {
  if (!outputs.length) return null;
  return (
    <div className="space-y-1 py-1" data-testid="nb-outputs">
      {outputs.map((o, i) => <Output key={i} o={o} practice={practice} />)}
    </div>
  );
}

export default memo(Outputs);
