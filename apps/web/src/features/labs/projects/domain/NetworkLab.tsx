"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addEdge, Background, Controls, Handle, Position, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { BrickWall, Download, Laptop, Network, Play, Router, Save, Server, Square, Stethoscope, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { message } from "../model";
import { codeOf, q, useAction, useLab, useLoad, type Done, type Item } from "./bridge";
import { choose } from "./Choice";
import { downloadFile } from "./docs";
import { Bar, clock, Log, plain, Tool, useJob, useJobs } from "./kit";
import Terminals, { type Shell } from "./Terminals";

type Kind = "host" | "server" | "router" | "switch" | "firewall";
type Rule = { action: "accept" | "drop"; proto: "any" | "tcp" | "udp" | "icmp"; port?: number; from?: string; to?: string };
type Range = { start: string; end: string; router?: string; dns?: string };
type Vlan = { port: string; id: string; address: string };
type Device = { kind: Kind; vlans?: Vlan[]; dhcp?: Range[]; routes: { to: string; via: string }[]; dns?: string; http?: number; records?: { name: string; address: string }[]; rules?: Rule[]; policy?: "accept" | "drop"; live?: Live };
/** `vlan` belongs to a switch port: "10", "trunk" or "trunk 10,20". `address` may be "dhcp". */
type End = { port: string; address?: string; vlan?: string };
type Cable = { a: End; b: End; down?: boolean };
type Step = { name: string; ok: boolean; text: string; advice: string };
type Live = { ports: { name: string; state: string; mac: string; rx?: number; tx?: number; addresses: string[]; vlans?: string }[]; routes: string[]; listening: string[]; neighbours?: string[]; leases?: { address: string; name: string; mac: string }[] };
type Status = { up: boolean; devices: Record<string, Live> };
type DeviceNode = Node<Device, "device">;
type CableEdge = Edge<Cable>;
type Saved = { nodes: DeviceNode[]; edges: CableEdge[] };
const kinds = { host: ["Computer", Laptop, "pc"], server: ["Server", Server, "srv"], router: ["Router", Router, "r"], switch: ["Switch", Network, "sw"], firewall: ["Firewall", BrickWall, "fw"] } as const;
const file = "topology.json";

function DeviceView({ id, data, selected }: NodeProps<DeviceNode>) {
  const [, Icon] = kinds[data.kind];
  const up = data.live?.ports.some((p) => p.state === "UP");
  return (
    <div className={cn("flex w-28 flex-col items-center rounded-card border-2 bg-surface p-2 text-caption shadow-card", selected ? "border-brand" : "border-line")}>
      <Handle type="target" position={Position.Left} /><Icon size={28} className={data.live ? "text-action" : "text-subtle"} />
      <span className="font-medium">{id}</span>
      {data.live?.ports.flatMap((p) => p.addresses).map((a) => <span key={a} className="text-muted">{a}</span>)}
      <span className={cn("absolute right-1 top-1 size-2 rounded-full", up ? "bg-success-fill" : "bg-line-strong")} title={up ? "Running" : "Not running"} /><Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { device: DeviceView };
/** A small working network to start from. */
const example: Saved = {
  nodes: [
    { id: "pc1", type: "device", position: { x: 0, y: 0 }, data: { kind: "host", dns: "10.0.2.10", routes: [{ to: "default", via: "10.0.1.1" }] } },
    { id: "pc2", type: "device", position: { x: 0, y: 160 }, data: { kind: "host", dns: "10.0.2.10", routes: [{ to: "default", via: "10.0.1.1" }] } },
    { id: "sw1", type: "device", position: { x: 200, y: 80 }, data: { kind: "switch", routes: [] } },
    { id: "r1", type: "device", position: { x: 400, y: 80 }, data: { kind: "router", routes: [] } },
    { id: "srv1", type: "device", position: { x: 600, y: 80 }, data: { kind: "server", http: 80, routes: [{ to: "default", via: "10.0.2.1" }], records: [{ name: "web.lab", address: "10.0.2.10" }] } },
  ],
  edges: [
    { id: "c1", source: "pc1", target: "sw1", data: { a: { port: "eth0", address: "10.0.1.11/24" }, b: { port: "p1" } } },
    { id: "c2", source: "pc2", target: "sw1", data: { a: { port: "eth0", address: "10.0.1.12/24" }, b: { port: "p2" } } },
    { id: "c3", source: "sw1", target: "r1", data: { a: { port: "p3" }, b: { port: "eth0", address: "10.0.1.1/24" } } },
    { id: "c4", source: "r1", target: "srv1", data: { a: { port: "eth1", address: "10.0.2.1/24" }, b: { port: "eth0", address: "10.0.2.10/24" } } },
  ],
};
export const describe = ({ nodes, edges }: Saved) => ({
  devices: nodes.map(({ id, data: { live: _, ...d } }) => ({ name: id, ...d })), // eslint-disable-line @typescript-eslint/no-unused-vars -- live state is not part of the plan
  links: edges.map((e) => ({ a: { device: e.source, ...e.data!.a }, b: { device: e.target, ...e.data!.b }, down: !!e.data!.down })),
});
const field = "h-7 w-full rounded-tile border border-line px-2 text-label";
const tests = [
  ["Ping", (to: string) => `ping -c 3 -W 2 ${q(to)}`], ["Traceroute", (to: string) => `traceroute -n -w 1 -q 1 -m 10 ${q(to)}`],
  ["DNS lookup", (to: string) => `dig +time=2 +tries=1 ${q(to)}`], ["HTTP request", (to: string) => `curl -sS -i -m 5 http://${q(to)}/`],
] as const;

export default function NetworkLab() {
  const { bridge, epoch, notify, setDirty } = useLab();
  const { busy, act } = useAction();
  const [nodes, setNodes, onNodes] = useNodesState<DeviceNode>([]);
  const [edges, setEdges, onEdges] = useEdgesState<CableEdge>([]);
  const [saved, setSaved] = useState("");
  const [built, setBuilt] = useState("");
  const [bottom, setBottom] = useState<"tests" | "capture" | "terminal">("tests");
  const [steps, setSteps] = useState<Step[]>();
  const [shell, setShell] = useState<Shell>();
  const [log, setLog] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const loaded = useRef(false);
  const flow = useRef<ReactFlowInstance<DeviceNode, CableEdge>>(undefined);
  const version = useRef<string>(undefined); // Of the saved file this page started from.
  const plan = useMemo(() => JSON.stringify(describe({ nodes, edges })), [nodes, edges]);
  const layout = useMemo(() => JSON.stringify({ nodes: nodes.map(({ id, type, position, data: { live: _, ...data } }) => ({ id, type, position, data })), edges: edges.map(({ id, source, target, data }) => ({ id, source, target, data })) }), [nodes, edges]); // eslint-disable-line @typescript-eslint/no-unused-vars
  const node = nodes.find((n) => n.selected);
  const edge = !node && edges.find((e) => e.selected);
  const up = !!built;
  const show = useCallback((status: Status) => {
    setNodes((all) => all.map((n) => ({ ...n, data: { ...n.data, live: status.devices[n.id] } })));
  }, [setNodes]);
  useEffect(() => {
    if (!epoch) return;
    void act("load", async () => {
      if (!loaded.current) {
        const text = await bridge.ask<{ text: string; version: string }>("fs.read", { path: file }).then((f) => { version.current = f.version; return f.text; }, () => "");
        const start = text ? (JSON.parse(text) as Saved) : example;
        loaded.current = true;
        setNodes(start.nodes);
        setEdges(start.edges);
        setSaved(text ? JSON.stringify(start) : "");
        const status = await bridge.ask<Status & { topology?: unknown }>("net", { action: "status" });
        if (status.up) setBuilt(JSON.stringify(status.topology));
        show(status);
      }
    });
  }, [epoch, bridge, act, setNodes, setEdges, show]);
  const dirty = loaded.current && layout !== saved;
  useEffect(() => {
    setDirty("network", dirty);
    return () => setDirty("network", false);
  }, [dirty, setDirty]);
  useEffect(() => {
    if (!epoch || !up) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void bridge.ask<Status>("net", { action: "status" }).then(show, () => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [epoch, up, bridge, show]);
  const save = async () => {
    const write = async (more: object) => {
      version.current = (await bridge.ask<{ version: string }>("fs.write", { path: file, text: JSON.stringify(JSON.parse(layout), null, 2), ...more })).version;
      setSaved(layout);
    };
    try {
      await write(version.current ? { expected: version.current } : {});
    } catch (e) {
      const code = codeOf(e);
      if (code === "gone") return write({});
      if (code !== "changed" && code !== "exists") throw e;
      const answer = await choose({ title: "The saved network was changed in another window", text: "Load the newer network, or replace it with the one on this page.",
        answers: [{ key: "load", label: "Load the newer network" }, { key: "replace", label: "Replace with this page", danger: true }] });
      if (!answer) throw Error("The network was not saved.");
      if (answer.key === "replace") return write({ overwrite: true });
      const newer = await bridge.ask<{ text: string; version: string }>("fs.read", { path: file });
      const start = JSON.parse(newer.text) as Saved;
      version.current = newer.version;
      setNodes(start.nodes);
      setEdges(start.edges);
      setSaved(JSON.stringify(start));
      throw Error("The newer network was loaded. Nothing was replaced.");
    }
  };
  /** The first free place below the network. A device with two addresses is about 120 by 110 pixels. */
  const place = (all: DeviceNode[]) => {
    for (let i = 0; ; i++) {
      const spot = { x: (i % 4) * 200, y: 320 + Math.floor(i / 4) * 160 };
      if (all.every((n) => Math.abs(n.position.x - spot.x) >= 150 || Math.abs(n.position.y - spot.y) >= 130)) return spot;
    }
  };
  const add = (kind: Kind) => {
    setTimeout(() => void flow.current?.fitView({ padding: 0.15, duration: 200 }), 50);
    let n = 1;
    while (nodes.some((d) => d.id === kinds[kind][2] + n)) n++;
    setNodes((all) => [...all, { id: kinds[kind][2] + n, type: "device", position: place(all), data: { kind, routes: [], ...(kind === "server" ? { http: 80 } : {}) } }]);
  };
  const port = (device: string, plus: CableEdge[] = edges) => {
    const taken = plus.flatMap((e) => [e.source === device ? e.data!.a.port : "", e.target === device ? e.data!.b.port : ""]);
    const start = nodes.find((n) => n.id === device)?.data.kind === "switch" ? ["p", 1] as const : ["eth", 0] as const;
    let n: number = start[1];
    while (taken.includes(start[0] + n)) n++;
    return start[0] + n;
  };
  const connect = (c: Connection) => {
    if (c.source !== c.target) setEdges((all) => addEdge({ ...c, id: "c" + Date.now(), data: { a: { port: port(c.source) }, b: { port: port(c.target) } } }, all) as CableEdge[]);
  };
  const change = (id: string, data: Partial<Device>) => setNodes((all) => all.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)));
  const cable = (id: string, data: Partial<Cable>) => setEdges((all) => all.map((e) => (e.id === id ? { ...e, data: { ...e.data!, ...data } } : e)));
  const apply = () => act("apply", async () => {
    await save();
    try {
      const status = await bridge.ask<Status & { warnings: string[] }>("net", { action: "apply", topology: JSON.parse(plan) });
      setBuilt(plan);
      show(status);
      notify(status.warnings.join("\n"));
    } catch (e) {
      // A refused plan leaves the old network running. A failure while building leaves none.
      const status = await bridge.ask<Status>("net", { action: "status" });
      if (!status.up) setBuilt("");
      show(status);
      throw e;
    }
  });
  const test = (name: string, cmd: string) => act(name, async () => {
    setBottom("tests");
    setLog((l) => l + `\n${from}$ ${cmd}\n`);
    try {
      const done = await bridge.ask<Done>("exec", { cmd: `sudo -n ip netns exec ${q("lab-" + from)} env -u http_proxy -u HTTP_PROXY -u https_proxy -u HTTPS_PROXY ${cmd}`, timeout: 30 });
      setLog((l) => (l + done.out + done.err + `[exit code ${done.code}, ${done.ms} ms]\n`).slice(-50000));
    } catch (e) {
      setLog((l) => l + message(e) + "\n");
    }
  });
  const diagnose = () => act("diagnose", async () => {
    setBottom("tests");
    setSteps(undefined);
    setSteps((await bridge.ask<{ steps: Step[] }>("net", { action: "diagnose", topology: { from, to: to.trim() } })).steps);
  });
  const rows: CableEdge[] = edges.map((e) => ({ ...e, label: [e.data!.a.port, e.data!.b.port].join(" – "), animated: up && !e.data!.down, style: e.data!.down ? { strokeDasharray: 4, stroke: "var(--color-danger-fill)" } : { strokeWidth: 2 } }));
  const ends = node ? edges.flatMap((e) => (e.source === node.id ? [{ e, side: "a" as const }] : []).concat(e.target === node.id ? [{ e, side: "b" as never }] : [])) : [];
  const devices = nodes.filter((n) => n.data.kind !== "switch");
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface text-body text-ink" data-testid="network-lab">
      <Bar>
        <Tool className="bg-action text-white hover:bg-action-hover" disabled={!!busy || !epoch || !nodes.length} onClick={() => void apply()}><Play size={13} /> {busy === "apply" ? "Building…" : up ? "Apply changes" : "Start network"}</Tool>
        <Tool disabled={!!busy || !up} onClick={() => void act("down", async () => { show(await bridge.ask<Status>("net", { action: "down" })); setBuilt(""); })}><Square size={13} /> Stop network</Tool>
        <Tool disabled={!!busy || !dirty} onClick={() => void act("save", save)}><Save size={14} /> Save</Tool>
        <span role="status" className="px-2 text-label" data-testid="network-state">{!up ? "Network stopped" : built === plan ? "Network running" : "Network running · changes not applied"}</span>
        <span className="ml-auto text-caption text-muted">Emulated devices in your own Linux machine. Packets, routing, DNS and HTTP are real.</span>
      </Bar>
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Devices" className="w-32 shrink-0 space-y-1 border-r border-line p-2">
          <p className="text-label font-medium">Add device</p>
          {(Object.keys(kinds) as Kind[]).map((k) => { const [name, Icon] = kinds[k]; return <button type="button" key={k} onClick={() => add(k)} className="flex w-full items-center gap-2 rounded-tile border border-line p-2 text-label hover:bg-surface-2"><Icon size={18} />{name}</button>; })}
          <p className="text-caption text-muted">Drag from one device’s edge to another to connect them.</p>
        </aside>
        <div className="min-w-0 flex-1" data-testid="canvas">
          {nodes.length > 0 && <ReactFlow nodes={nodes} edges={rows} onNodesChange={onNodes} onEdgesChange={onEdges} onConnect={connect} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.15 }} minZoom={0.2} maxZoom={2.5} onInit={(made) => { flow.current = made; }} onNodeClick={(_, n) => n.data.kind !== "switch" && setFrom(n.id)}><Background /><Controls showInteractive={false} fitViewOptions={{ padding: 0.15 }} /></ReactFlow>}
        </div>
        <aside aria-label="Configuration" className="w-80 shrink-0 space-y-3 overflow-auto border-l border-line p-3 text-label">
          {node ? <>
            <div className="flex items-center"><h3 className="mr-auto text-heading font-semibold">{kinds[node.data.kind][0]} {node.id}</h3><Tool title="Remove device" onClick={() => { setNodes((all) => all.filter((n) => n.id !== node.id)); setEdges((all) => all.filter((e) => e.source !== node.id && e.target !== node.id)); }}><Trash2 size={14} /></Tool></div>
            <p className="font-medium">Interfaces</p>
            {ends.map(({ e, side }) => <label key={e.id + side} className="block">{e.data![side].port} → {side === "a" ? e.target : e.source}
              {node.data.kind !== "switch" && <input className={field} aria-label={"Address of " + e.data![side].port} placeholder="10.0.1.5/24 or dhcp" value={e.data![side].address ?? ""} onChange={(v) => cable(e.id, { [side]: { ...e.data![side], address: v.target.value.trim() || undefined } })} />}
              {node.data.kind === "switch" && <input className={field} aria-label={"VLAN of " + e.data![side].port} placeholder="VLAN: 10, trunk or trunk 10,20" value={e.data![side].vlan ?? ""} onChange={(v) => cable(e.id, { [side]: { ...e.data![side], vlan: v.target.value.trimStart() || undefined } })} />}</label>)}
            {node.data.kind === "switch" && <p className="text-caption text-muted">A number makes an access port. A trunk carries several VLANs with their tags. Empty is VLAN 1.</p>}
            {(node.data.kind === "router" || node.data.kind === "firewall") && <>
              <p className="font-medium">VLAN interfaces</p>
              {(node.data.vlans ?? []).map((x, i) => { const set = (more: Partial<Vlan>) => change(node.id, { vlans: node.data.vlans!.map((y, j) => (j === i ? { ...y, ...more } : y)) }); return <div key={i} className="flex gap-1">
                <select aria-label={`VLAN ${i + 1} interface`} className={cn(field, "w-20 shrink-0")} value={x.port} onChange={(v) => set({ port: v.target.value })}><option value="">Port</option>{ends.map(({ e, side }) => <option key={e.id}>{e.data![side].port}</option>)}</select>
                <input aria-label={`VLAN ${i + 1} number`} className={cn(field, "w-14 shrink-0")} placeholder="10" value={x.id} onChange={(v) => set({ id: v.target.value.trim() })} /><input aria-label={`VLAN ${i + 1} address`} className={field} placeholder="10.0.10.1/24" value={x.address} onChange={(v) => set({ address: v.target.value.trim() })} />
                <button type="button" aria-label={"Remove VLAN " + (i + 1)} onClick={() => change(node.id, { vlans: node.data.vlans!.filter((_, j) => j !== i) })}><Trash2 size={13} /></button></div>; })}
              <button type="button" className="text-brand" onClick={() => change(node.id, { vlans: [...(node.data.vlans ?? []), { port: ends[0] ? ends[0].e.data![ends[0].side].port : "", id: "", address: "" }] })}>+ Add VLAN interface</button>
            </>}
            {(node.data.kind === "router" || node.data.kind === "server") && <>
              <p className="font-medium">DHCP ranges</p>
              {(node.data.dhcp ?? []).map((x, i) => <div key={i} className="grid grid-cols-2 gap-1 rounded-tile border border-line p-1.5">
                {([["start", "First address"], ["end", "Last address"], ["router", "Gateway to give"], ["dns", "DNS server to give"]] as const).map(([k, label]) => <input key={k} aria-label={`DHCP ${i + 1} ${label.toLowerCase()}`} title={label} placeholder={label} className={field} value={x[k] ?? ""} onChange={(v) => change(node.id, { dhcp: node.data.dhcp!.map((y, j) => (j === i ? { ...y, [k]: v.target.value.trim() } : y)) })} />)}
                <button type="button" className="col-span-2 text-left text-danger" onClick={() => change(node.id, { dhcp: node.data.dhcp!.filter((_, j) => j !== i) })}>Remove range {i + 1}</button></div>)}
              <button type="button" className="text-brand" onClick={() => change(node.id, { dhcp: [...(node.data.dhcp ?? []), { start: "", end: "" }] })}>+ Add DHCP range</button>
            </>}
            {!ends.length && <p className="text-muted">Not connected.</p>}
            {node.data.kind !== "switch" && <>
              <p className="font-medium">Routes</p>
              {node.data.routes.map((r, i) => <div key={i} className="flex gap-1">
                <input aria-label={"Route " + (i + 1) + " network"} className={field} placeholder="default" value={r.to} onChange={(v) => change(node.id, { routes: node.data.routes.map((x, j) => (j === i ? { ...x, to: v.target.value.trim() } : x)) })} />
                <input aria-label={"Route " + (i + 1) + " gateway"} className={field} placeholder="via 10.0.1.1" value={r.via} onChange={(v) => change(node.id, { routes: node.data.routes.map((x, j) => (j === i ? { ...x, via: v.target.value.trim() } : x)) })} />
                <button type="button" aria-label={"Remove route " + (i + 1)} onClick={() => change(node.id, { routes: node.data.routes.filter((_, j) => j !== i) })}><Trash2 size={13} /></button></div>)}
              <button type="button" className="text-brand" onClick={() => change(node.id, { routes: [...node.data.routes, { to: "default", via: "" }] })}>+ Add route</button>
              <label className="block">DNS server<input className={field} placeholder="10.0.2.10" value={node.data.dns ?? ""} onChange={(v) => change(node.id, { dns: v.target.value.trim() || undefined })} /></label>
            </>}
            {node.data.kind === "server" && <>
              <label className="block">HTTP server port<input className={field} type="number" value={node.data.http ?? ""} onChange={(v) => change(node.id, { http: Number(v.target.value) || undefined })} /></label>
              <p className="font-medium">DNS records</p>
              {(node.data.records ?? []).map((r, i) => <div key={i} className="flex gap-1">{(["name", "address"] as const).map((k) => <input key={k} aria-label={`Record ${i + 1} ${k}`} className={field} placeholder={k === "name" ? "web.lab" : "10.0.2.10"} value={r[k]} onChange={(v) => change(node.id, { records: node.data.records!.map((x, j) => (j === i ? { ...x, [k]: v.target.value.trim() } : x)) })} />)}
                <button type="button" aria-label={"Remove record " + (i + 1)} onClick={() => change(node.id, { records: node.data.records!.filter((_, j) => j !== i) })}><Trash2 size={13} /></button></div>)}
              <button type="button" className="text-brand" onClick={() => change(node.id, { records: [...(node.data.records ?? []), { name: "", address: "" }] })}>+ Add record</button>
            </>}
            {node.data.kind === "firewall" && <>
              <label className="flex items-center gap-2 font-medium">Other traffic<select className={field} value={node.data.policy ?? "accept"} onChange={(v) => change(node.id, { policy: v.target.value as "accept" })}><option value="accept">Allow</option><option value="drop">Block</option></select></label>
              {(node.data.rules ?? []).map((r, i) => { const set = (more: Partial<Rule>) => change(node.id, { rules: node.data.rules!.map((x, j) => (j === i ? { ...x, ...more } : x)) }); return <div key={i} className="grid grid-cols-2 gap-1 rounded-tile border border-line p-1.5">
                <select aria-label={`Rule ${i + 1} action`} className={field} value={r.action} onChange={(v) => set({ action: v.target.value as "drop" })}><option value="accept">Allow</option><option value="drop">Block</option></select>
                <select aria-label={`Rule ${i + 1} protocol`} className={field} value={r.proto} onChange={(v) => set({ proto: v.target.value as "tcp", port: undefined })}>{["any", "tcp", "udp", "icmp"].map((p) => <option key={p}>{p}</option>)}</select>
                <input aria-label={`Rule ${i + 1} source`} className={field} placeholder="from any" value={r.from ?? ""} onChange={(v) => set({ from: v.target.value.trim() || undefined })} />
                <input aria-label={`Rule ${i + 1} destination`} className={field} placeholder="to any" value={r.to ?? ""} onChange={(v) => set({ to: v.target.value.trim() || undefined })} />
                {["tcp", "udp"].includes(r.proto) && <input aria-label={`Rule ${i + 1} port`} className={field} type="number" placeholder="port" value={r.port ?? ""} onChange={(v) => set({ port: Number(v.target.value) || undefined })} />}
                <button type="button" className="text-danger" onClick={() => change(node.id, { rules: node.data.rules!.filter((_, j) => j !== i) })}>Remove rule {i + 1}</button></div>; })}
              <button type="button" className="text-brand" onClick={() => change(node.id, { rules: [...(node.data.rules ?? []), { action: "drop", proto: "tcp", port: 80 }] })}>+ Add rule</button>
            </>}
            {node.data.live && <div data-testid="live"><p className="font-medium">Live state</p>
              {node.data.live.ports.map((p) => <p key={p.name}>{p.name} {p.state} {p.addresses.join(" ")}{p.vlans ? " · VLAN " + p.vlans : ""}<br /><span className="text-caption text-muted">{p.mac} · received {p.rx} B · sent {p.tx} B</span></p>)}
              {node.data.live.routes.map((r) => <p key={r} className="font-mono text-caption">{r}</p>)}
              {!!node.data.live.neighbours?.length && <><p className="mt-2 font-medium">Neighbours (ARP)</p>{node.data.live.neighbours.map((r) => <p key={r} className="font-mono text-caption">{r}</p>)}</>}
              {!!node.data.live.leases?.length && <><p className="mt-2 font-medium">Addresses given by DHCP</p>{node.data.live.leases.map((l) => <p key={l.mac} className="font-mono text-caption">{l.address} {l.name} {l.mac}</p>)}</>}
              {node.data.live.listening.length > 0 && <p>Listening on {node.data.live.listening.join(", ")}</p>}</div>}
          </> : edge ? <><h3 className="text-heading font-semibold">Cable {edge.source} – {edge.target}</h3>
            <label className="flex items-center gap-2"><input type="checkbox" checked={!edge.data!.down} onChange={(e) => cable(edge.id, { down: !e.target.checked })} /> Connected</label>
            <button type="button" className="text-danger" onClick={() => setEdges((all) => all.filter((e) => e.id !== edge.id))}>Remove cable</button>
          </> : <p className="text-muted">Select a device or a cable to configure it.</p>}
        </aside>
      </div>
      <div className="flex h-64 shrink-0 flex-col border-t border-line">
        <Bar dark>
          <Tool dark active={bottom === "tests"} onClick={() => setBottom("tests")}>Connectivity tests</Tool><Tool dark active={bottom === "capture"} onClick={() => setBottom("capture")}>Packet capture</Tool><Tool dark active={bottom === "terminal"} onClick={() => setBottom("terminal")}>Device terminals</Tool>
          <label className="ml-4 text-label">From <select aria-label="From device" className="rounded-tile bg-term-line px-1" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose</option>{(bottom === "capture" ? nodes : devices).map((n) => <option key={n.id}>{n.id}</option>)}</select></label>
          {bottom !== "capture" && <><input aria-label="Destination" placeholder="Address or name" className="h-7 w-40 rounded-tile bg-term-line px-2 text-label" value={to} onChange={(e) => setTo(e.target.value)} />
          {tests.map(([name, cmd]) => <Tool dark key={name} disabled={!up || !from || !to || !!busy} onClick={() => void test(name, cmd(to.trim()))}>{name}</Tool>)}
          <Tool dark disabled={!up || !from || !to || !!busy} onClick={() => void diagnose()}><Stethoscope size={13} /> {busy === "diagnose" ? "Checking…" : "Diagnose"}</Tool></>}
          <Tool dark className="ml-auto" disabled={!up || !from} onClick={() => { setBottom("terminal"); setShell({ title: from, argv: ["sudo", "ip", "netns", "exec", "lab-" + from, "env", "-u", "http_proxy", "-u", "HTTP_PROXY", "PS1=" + from + "# ", "bash", "--norc"] }); }}>Open terminal on {from || "device"}</Tool>
        </Bar>
        {bottom === "tests" && steps && <div className="max-h-40 shrink-0 overflow-auto border-b border-line bg-surface p-3 text-label" data-testid="diagnosis"><p className="mb-1 flex font-medium"><span className="mr-auto">Diagnosis</span><Tool onClick={() => setSteps(undefined)}>Close</Tool></p>
          <ol className="space-y-1">{steps.map((x) => <li key={x.name}><span className={x.ok ? "text-success" : "text-danger"}>{x.ok ? "✓" : "✗"} {x.name}:</span> {x.text}{x.advice && <p className="pl-4">{x.advice}</p>}</li>)}</ol></div>}
        {bottom === "capture" && <Capture up={up} device={from} ports={nodes.find((n) => n.id === from)?.data.live?.ports.map((p) => p.name) ?? []} />}
        {bottom === "tests" && <Log className="min-h-0 flex-1" label="Connectivity results" text={log.trim() || "Start the network, choose a device and a destination, then run a test."} />}
        <div className={cn("min-h-0 flex-1", bottom !== "terminal" && "hidden")}><Terminals prefix="net:" auto={false} request={shell} shell={{ title: "machine" }} /></div>
      </div>
    </div>
  );
}

const filters = [["", "Everything"], ["icmp", "Ping (ICMP)"], ["arp", "ARP"], ["port 53", "DNS"], ["port 67 or port 68", "DHCP"], ["tcp port 80", "HTTP"], ["vlan", "Tagged frames (VLAN)"]];
/** tcpdump on one interface: shown line by line, and kept as a file that Wireshark opens. */
function Capture({ up, device, ports }: { up: boolean; device: string; ports: string[] }) {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const { jobs, start } = useJobs("capture");
  const log = useJob(jobs[0]?.id);
  const [port, setPort] = useState("");
  const [filter, setFilter] = useState("");
  const running = (log.info?.state ?? jobs[0]?.state) === "Running";
  const { data: files = [] } = useLoad(async () => (await bridge.ask<Item[]>("fs.find", { ext: [".pcap"] })).filter((f) => f.rel?.startsWith("captures/")).sort((a, b) => b.time - a.time).slice(0, 12), "pcap" + running, 8000);
  const own = ports.includes(port) ? port : (ports[0] ?? "");
  const begin = () => act("capture", async () => {
    const name = `captures/${device}-${own}-${new Date().toTimeString().slice(0, 8).replaceAll(":", "")}.pcap`;
    await start(`mkdir -p captures && sudo -n ip netns exec ${q("lab-" + device)} timeout 120 tcpdump -n -U -c 1000 -i ${q(own)} -w - ${filter ? q(filter) : ""} | tee ${q(name)} | tcpdump -n -e -l -r -`, `${device} ${own}${filter ? ", " + filter : ""}`);
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="capture">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-1.5 text-label">
        <label>Interface <select aria-label="Interface" className="h-7 rounded-tile border border-line px-1" value={own} onChange={(e) => setPort(e.target.value)}>{ports.map((p) => <option key={p}>{p}</option>)}</select></label>
        <label>Show <select aria-label="Filter" className="h-7 rounded-tile border border-line px-1" value={filter} onChange={(e) => setFilter(e.target.value)}>{filters.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>
        {running ? <Tool className="text-danger" onClick={() => void bridge.ask("job.stop", { job: jobs[0].id })}><Square size={13} /> Stop capture</Tool> : <Tool disabled={!up || !device || !own || !!busy} onClick={() => void begin()}><Play size={13} /> Start capture</Tool>}
        <span className="text-caption text-muted">{running ? "Capturing. Send some traffic from a terminal or a test." : "Ends by itself after 2 minutes or 1000 packets."}</span>
        {files.length > 0 && <span className="ml-auto flex items-center gap-1 overflow-x-auto">{files.slice(0, 4).map((f) => <Tool key={f.path} title={`Download ${f.name} for Wireshark`} disabled={!!busy} onClick={() => void act("get", () => downloadFile(bridge, f.path))}><Download size={13} /> {f.name} · {clock(f.time)}</Tool>)}</span>}
      </div>
      <Log className="min-h-0 flex-1" label="Captured packets" text={plain(log.text) || "Choose a device and an interface, then Start capture."} />
    </div>
  );
}
