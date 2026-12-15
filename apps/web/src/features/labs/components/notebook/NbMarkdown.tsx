"use client";

/**
 * Markdown in notebooks (text cells and `text/markdown` outputs): GitHub-flavoured Markdown through react-markdown,
 * which builds React elements, so raw HTML in a cell is dropped, never inserted. Maths (`$x$`, `$$…$$`) is drawn by
 * KaTeX, loaded only when the text has a `$` in it. Images come from the cell's attachments or inline data; links
 * open in a new tab.
 */
import { type ComponentProps, useEffect, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import { attachmentUrl } from "../../notebook/display";

type Plugins = { remark: NonNullable<ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>; rehype: NonNullable<ComponentProps<typeof ReactMarkdown>["rehypePlugins"]> };

let mathPlugins: Promise<Plugins> | undefined;
let katexMod: Promise<typeof import("katex")> | undefined;

/** remark-math, rehype-katex and KaTeX's stylesheet, on first use. */
function loadMath(): Promise<Plugins> {
  mathPlugins ??= Promise.all([import("remark-math"), import("rehype-katex"), import("katex/dist/katex.min.css")])
    .then(([rm, rk]) => ({ remark: [rm.default], rehype: [[rk.default, { throwOnError: false, trust: false, strict: "ignore" }]] }));
  return mathPlugins;
}
function loadKatex() {
  katexMod ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => k);
  return katexMod;
}

function useMath(needed: boolean): Plugins | null {
  const [plugins, setPlugins] = useState<Plugins | null>(null);
  useEffect(() => {
    if (!needed) return;
    let live = true;
    loadMath().then((p) => { if (live) setPlugins(p); }, () => {});
    return () => { live = false; };
  }, [needed]);
  return needed ? plugins : null;
}

const MD_CLASS = cn(
  "max-w-none break-words leading-6",
  "[&_h1]:mb-2 [&_h1]:mt-3 [&_h1]:text-title [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-heading [&_h2]:font-semibold",
  "[&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6",
  "[&_a]:underline [&_code]:rounded-tile [&_code]:px-1 [&_code]:font-mono [&_code]:text-label [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-tile [&_pre]:p-2",
  "[&_blockquote]:border-l-4 [&_blockquote]:pl-3 [&_blockquote]:opacity-80 [&_table]:my-2 [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_th]:font-semibold [&_img]:max-w-full",
);

export default function NbMarkdown({ text, attachments, className }: { text: string; attachments?: unknown; className?: string }) {
  const math = useMath(text.includes("$"));
  const urlTransform = (url: string, key: string) => {
    if (url.startsWith("attachment:")) return attachmentUrl(attachments, url.slice("attachment:".length)) ?? "";
    if (key === "src" && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(url)) return url;
    return defaultUrlTransform(url);
  };
  return (
    <div className={cn(MD_CLASS, className)} data-testid="nb-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, ...(math?.remark ?? [])]}
        rehypePlugins={math?.rehype ?? []}
        skipHtml
        urlTransform={urlTransform}
        components={{
          a: ({ node: _node, ...props }) => { void _node; return <a {...props} target="_blank" rel="noopener noreferrer nofollow" />; },
          // eslint-disable-next-line @next/next/no-img-element
          img: ({ node: _node, ...props }) => { void _node; return props.src ? <img {...props} alt={props.alt ?? ""} /> : null; },
        }}
      >{text}</ReactMarkdown>
    </div>
  );
}

/** A `text/latex` output ("$$x^2$$" or a bare expression), drawn by KaTeX. */
export function NbLatex({ tex }: { tex: string }) {
  const [html, setHtml] = useState<{ from: string; html: string } | null>(null);
  useEffect(() => {
    let live = true;
    const body = tex.trim().replace(/^\$\$?([\s\S]*?)\$?\$$/, "$1");
    loadKatex().then((k) => {
      // KaTeX escapes the text it is given and, with trust off, makes no links or HTML of its own
      if (live) setHtml({ from: tex, html: k.default.renderToString(body, { displayMode: true, throwOnError: false, trust: false, strict: "ignore" }) });
    }, () => {});
    return () => { live = false; };
  }, [tex]);
  if (html?.from !== tex) return <pre className="whitespace-pre-wrap font-mono text-label text-term-text">{tex}</pre>;
  return <div className="overflow-x-auto text-term-text" dangerouslySetInnerHTML={{ __html: html.html }} />;
}
