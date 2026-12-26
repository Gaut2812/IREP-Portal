"use client";
import { useEffect, useRef, useState } from "react";
import { Maximize, Monitor, RotateCw, Smartphone, Tablet, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { message } from "../model";
import { operate, type Grant } from "../workspaces";
import { useLab } from "./bridge";
import Frame from "./Frame";
import { Bar, Tool } from "./kit";

/** A web page that a program or container in the workspace serves. The ports are those that really listen now. */
export default function Preview({ project, session, close }: { project: string; session: string; close: () => void }) {
  const { epoch, stats } = useLab();
  const open = stats?.ports ?? [];
  const [grant, setGrant] = useState<Grant & { port: number }>();
  const [chosen, setChosen] = useState(0);
  const [wrong, setWrong] = useState("");
  const [width, setWidth] = useState("100%");
  const [large, setLarge] = useState(false);
  // Follow the running application, unless the student chose a port.
  const port = chosen || (grant && open.includes(grant.port) ? grant.port : open[0]);
  const show = async (target: number) => {
    try {
      setGrant({ ...(await operate<Grant>("preview", project, { session, port: target })), port: target });
      setWrong("");
    } catch (e) {
      setGrant(undefined);
      setWrong(message(e));
    }
  };
  const latest = useRef(show);
  useEffect(() => {
    latest.current = show;
  });
  const listens = !!port && open.includes(port);
  useEffect(() => {
    if (!epoch || !port) return;
    const timer = setTimeout(() => void latest.current(port), 200);
    return () => clearTimeout(timer);
  }, [port, listens, epoch]);
  const other = () => {
    const n = Number(prompt("Port of your application (1 to 65535)", "3000"));
    if (Number.isInteger(n) && n > 0 && n < 65536) setChosen(n);
  };
  return (
    <aside aria-label="Live preview" className={cn("flex min-w-0 flex-col border-l border-line bg-surface-2", large ? "absolute inset-0 z-10" : "basis-2/5 max-md:absolute max-md:inset-0 max-md:z-10")}>
      <Bar><label className="mr-auto text-label">Live on port <select aria-label="Preview port" className="h-7 rounded-tile border border-line px-1" value={port ?? ""} onChange={(e) => (e.target.value === "other" ? other() : setChosen(Number(e.target.value)))}>
        {!port && <option value="">…</option>}
        {[...new Set([...open, ...(port ? [port] : [])])].map((n) => <option key={n} value={n}>{n}{open.includes(n) ? " · running" : ""}</option>)}
        <option value="other">Other port…</option></select></label>
        {([[Monitor, "100%", "Desktop"], [Tablet, "768px", "Tablet"], [Smartphone, "375px", "Mobile"]] as const).map(([Icon, n, label]) => <Tool key={label} title={label} active={width === n} onClick={() => setWidth(n)}><Icon size={15} /></Tool>)}
        <Tool title="Refresh preview" disabled={!port} onClick={() => port && void show(port)}><RotateCw size={15} /></Tool><Tool title="Expand preview" onClick={() => setLarge(!large)}><Maximize size={15} /></Tool><Tool title="Close preview" onClick={close}><X size={15} /></Tool></Bar>
      <div className="min-h-0 flex-1 overflow-auto"><div className="mx-auto h-full bg-surface" style={{ width }}>
        {grant && grant.port === port ? <Frame title="Application preview" key={grant.ticket} grant={grant} />
          : <p role="status" className="p-6 text-center text-label text-muted">{wrong || "No application is running. Start one, for example with python -m http.server 3000. It appears here by itself."}</p>}
      </div></div>
    </aside>
  );
}
