"use client";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { Columns2, Eraser, Plus, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAction, useLab } from "./bridge";
import { Bar, Tool } from "./kit";

type Tab = { term: string; title: string; data: string };
/** `fresh`: every request opens one more, even when a terminal with this title is there. */
export type Shell = { title: string; argv?: string[]; cwd?: string; fresh?: boolean };
/** Requests that were carried out. This view may be closed and opened again with the same one. */
const carriedOut = new WeakSet<Shell>();

/** xterm.js on a real pseudo terminal. The program keeps running when this view goes away. */
function Screen({ tab, focus }: { tab: Tab; focus: boolean }) {
  const { bridge } = useLab();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<Terminal>(undefined);
  useEffect(() => {
    if (!host.current) return;
    const css = getComputedStyle(document.documentElement);
    const color = (name: string) => css.getPropertyValue("--color-" + name).trim();
    const term = new Terminal({
      cursorBlink: true, fontSize: 14, scrollback: 10000, fontFamily: css.getPropertyValue("--font-mono") || "Consolas, monospace",
      theme: {
        background: color("term-bg"), foreground: color("term-text"), cursor: color("term-text"), selectionBackground: "#4B5B8C",
        black: "#475569", red: color("ansi-red"), green: color("ansi-green"), yellow: color("ansi-yellow"), blue: color("ansi-blue"),
        magenta: color("ansi-magenta"), cyan: color("ansi-cyan"), white: color("ansi-white"),
      },
    });
    view.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(host.current);
    // Copy like Windows Terminal: Ctrl+C copies a selection, and otherwise interrupts the program.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.ctrlKey && e.key.toLowerCase() === "c" && (e.shiftKey || term.hasSelection())) {
        if (term.hasSelection()) void navigator.clipboard?.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        e.preventDefault();
        return false;
      }
      return !(e.ctrlKey && e.key.toLowerCase() === "v"); // The browser pastes.
    });
    term.write(tab.data);
    const off = bridge.on((e) => {
      if (e.term === tab.term && e.ev === "term") term.write(e.data!);
    });
    term.onData((data) => bridge.tell("term.input", { term: tab.term, data }));
    term.onResize(({ cols, rows }) => bridge.tell("term.resize", { term: tab.term, cols, rows }));
    const resize = () => {
      if (host.current?.offsetWidth) fit.fit();
    };
    resize();
    bridge.tell("term.resize", { term: tab.term, cols: term.cols, rows: term.rows });
    const watch = new ResizeObserver(resize);
    watch.observe(host.current);
    return () => {
      watch.disconnect();
      off();
      term.dispose();
    };
    // tab.data is only the text to start with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, tab.term]);
  useEffect(() => {
    if (focus) view.current?.focus();
  }, [focus]);
  return <div ref={host} className="h-full w-full overflow-hidden bg-term-bg p-1.5" data-testid="terminal" />;
}

/**
 * Terminals with tabs and side-by-side panes. `shells` is the menu of what can be opened, the first one opens by itself.
 * `prefix` keeps the terminals of different panels apart, because all of them are listed together by the environment.
 */
export default function Terminals({ shell = { title: "bash" }, prefix = "", auto = true, request, onActive }: {
  shell?: Shell; prefix?: string; auto?: boolean;
  /** Open this terminal. A new object opens a new one, unless one with the title is there. */
  request?: Shell; onActive?: (term: string | undefined) => void;
}) {
  const { bridge, epoch, notify } = useLab();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [panes, setPanes] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const { busy, act } = useAction();
  const known = useRef<Tab[]>([]);
  const closing = useRef(new Set<string>());
  const [listed, setListed] = useState(0); // The connection for which the list was read.
  useEffect(() => {
    known.current = tabs;
  }, [tabs]);
  useEffect(() => onActive?.(active || undefined), [active, onActive]);

  async function open(what: Shell, split = false) {
    const { title, argv, cwd } = what;
    const made = await bridge.ask<{ term: string }>("term.open", { argv, cwd, title: prefix + title });
    setTabs((t) => [...t, { term: made.term, title: prefix + what.title, data: "" }]);
    setPanes((p) => (!p.length ? [made.term] : split ? [...p, made.term] : p.map((x) => (x === active ? made.term : x))));
    setActive(made.term);
  }
  useEffect(() => {
    if (!epoch) return;
    let live = true;
    void act("open", async () => {
      const all = await bridge.ask<Tab[]>("term.list");
      if (!live) return;
      const mine = all.filter((t) => t.title.startsWith(prefix) && (prefix || !t.title.includes(":")));
      setTabs(mine);
      setPanes(mine.slice(0, 1).map((t) => t.term));
      setActive(mine[0]?.term ?? "");
      known.current = mine;
      // One after the other: what was asked for opens after the list is known, else the list would hide it again.
      if (!mine.length && auto && (!request || carriedOut.has(request))) await open(shell);
      if (live) setListed(epoch);
    });
    const off = bridge.on((e) => {
      if (e.ev !== "term.end") return;
      setTabs((t) => t.filter((x) => x.term !== e.term));
      const rest = known.current.filter((x) => x.term !== e.term);
      const ended = known.current.find((x) => x.term === e.term);
      if (ended && ended.title !== prefix + shell.title && !closing.current.has(e.term!)) notify(`The terminal “${ended.title.slice(prefix.length)}” has ended.`);
      setPanes((p) => {
        const left = p.filter((x) => x !== e.term);
        return left.length || !rest.length ? left : [rest.at(-1)!.term];
      });
      setActive((a) => (a === e.term ? (rest.at(-1)?.term ?? "") : a));
    });
    return () => {
      live = false;
      off();
    };
    // Reads the list again after a reconnect only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);
  useEffect(() => {
    if (!request || !epoch || listed !== epoch) return;
    const timer = setTimeout(() => {
      if (carriedOut.has(request)) return;
      carriedOut.add(request);
      const there = !request.fresh && known.current.find((t) => t.title === prefix + request.title);
      if (there) show(there.term);
      else void act("open", () => open(request));
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, epoch, listed]);

  function show(term: string) {
    setPanes((p) => (p.includes(term) ? p : p.length ? p.map((x) => (x === active ? term : x)) : [term]));
    setActive(term);
  }
  const close = (term: string) => {
    closing.current.add(term);
    return bridge.ask("term.close", { term });
  };
  return (
    <section aria-label="Terminals" className="flex h-full min-h-0 flex-col bg-term-bg">
      <Bar dark>
        {tabs.map((t, i) => (
          <span key={t.term} className={cn("inline-flex h-7 shrink-0 items-center rounded-tile text-label", panes.includes(t.term) ? "bg-term-line" : "opacity-70")}>
            <button type="button" className="px-2" aria-pressed={t.term === active} onClick={() => show(t.term)}>
              {t.title.slice(prefix.length)} {i + 1}
            </button>
            <button type="button" aria-label={"Close terminal " + (i + 1)} className="pr-1.5" onClick={() => void act("close", () => close(t.term))}>
              <X size={13} />
            </button>
          </span>
        ))}
        <Tool dark title="New terminal" disabled={!!busy || !epoch} onClick={() => void act("open", () => open(shell))}>
          <Plus size={14} /> New terminal
        </Tool>
        <Tool dark className="ml-auto" disabled={!!busy || !panes.length || panes.length > 2} onClick={() => void act("open", () => open(shell, true))}>
          <Columns2 size={14} /> Split
        </Tool>
        <Tool dark disabled={!!busy || !active} title="End this terminal and open a new one"
          onClick={() => void act("restart", async () => {
            const old = active;
            await open(shell);
            await close(old);
          })}>
          <RotateCw size={14} /> Restart
        </Tool>
        <Tool dark disabled={!active} title="Clear the screen (Ctrl+L)" onClick={() => bridge.tell("term.input", { term: active, data: "\f" })}>
          <Eraser size={14} /> Clear
        </Tool>
      </Bar>
      <div className="flex min-h-0 flex-1 divide-x divide-term-line">
        {panes.map((term) => {
          const tab = tabs.find((t) => t.term === term);
          return tab && (
            <div key={term} className={cn("min-w-0 flex-1 border-t-2", term === active && panes.length > 1 ? "border-brand" : "border-transparent")} onFocusCapture={() => setActive(term)}>
              <Screen tab={tab} focus={term === active} />
            </div>
          );
        })}
        {!panes.length && <p className="p-4 text-label text-term-text">{epoch ? "No open terminal." : "Connecting to the workspace…"}</p>}
      </div>
    </section>
  );
}
