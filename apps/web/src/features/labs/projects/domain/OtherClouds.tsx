"use client";
import { useRef, useState } from "react";
import { Download, Trash2 } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { q, useAction, useLab, useLoad } from "./bridge";
import { Grid, Head, Tool, Wrong } from "./kit";
import { fetchObject, sendObjects } from "./objects";

type Blob = { name: string; size: number; time: string };
type Store = {
  title: string; badge: string; note: string; box: string; start: string; name: RegExp; rule: string;
  list: string; boxes: (out: string) => string[]; objects: (box: string) => string; blobs: (out: string) => Blob[];
  make: (box: string) => string; drop: (box: string) => string; put: (box: string, path: string, key: string) => string; get: (box: string, key: string, path: string) => string; rm: (box: string, key: string) => string;
};
/** Each entry is the provider's own command line against the emulator in the student's machine. */
const stores: Record<"azure" | "google", Store> = {
  azure: {
    title: "Azure Blob Storage", badge: "Emulated by Azurite, from Microsoft", box: "Container", start: "lab-files", name: /^[a-z0-9](-?[a-z0-9]){2,62}$/, rule: "Use 3 to 63 small letters, digits and single hyphens.",
    note: "The az command works here as in the real service, for blob, queue and table storage. Azure has no local emulator for servers or networks.",
    list: "az storage container list --query '[].name' -o json", boxes: (o) => JSON.parse(o || "[]") as string[],
    objects: (b) => `az storage blob list -c ${q(b)} --query '[].{name:name,size:properties.contentLength,time:properties.lastModified}' -o json`, blobs: (o) => JSON.parse(o || "[]") as Blob[],
    make: (b) => `az storage container create -n ${q(b)} -o none`, drop: (b) => `az storage container delete -n ${q(b)} -o none`,
    put: (b, p, k) => `az storage blob upload -c ${q(b)} -f ${q(p)} -n ${q(k)} --overwrite --no-progress -o none`, get: (b, k, p) => `az storage blob download -c ${q(b)} -n ${q(k)} -f ${q(p)} --no-progress -o none`, rm: (b, k) => `az storage blob delete -c ${q(b)} -n ${q(k)} -o none`,
  },
  google: {
    title: "Google Cloud Storage", badge: "Emulated by fake-gcs-server", box: "Bucket", start: "lab-bucket", name: /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/, rule: "Use 3 to 63 small letters, digits, dots and hyphens.",
    note: "The gcloud storage command works here as in the real service. Google has no local emulator for servers or networks.",
    list: "curl -sf 'http://localhost:4443/storage/v1/b?project=irep-local'", boxes: (o) => ((JSON.parse(o || "{}") as { items?: { name: string }[] }).items ?? []).map((b) => b.name),
    objects: (b) => `curl -sf 'http://localhost:4443/storage/v1/b/'${q(b)}'/o'`, blobs: (o) => ((JSON.parse(o || "{}") as { items?: { name: string; size: string; updated: string }[] }).items ?? []).map((x) => ({ name: x.name, size: Number(x.size), time: x.updated })),
    make: (b) => `gcloud storage buckets create ${q("gs://" + b)}`, drop: (b) => `gcloud storage rm -r ${q("gs://" + b)}`,
    put: (b, p, k) => `gcloud storage cp ${q(p)} ${q(`gs://${b}/${k}`)}`, get: (b, k, p) => `gcloud storage cp ${q(`gs://${b}/${k}`)} ${q(p)}`, rm: (b, k) => `gcloud storage rm ${q(`gs://${b}/${k}`)}`,
  },
};

export default function OtherCloud({ provider }: { provider: "azure" | "google" }) {
  const c = stores[provider];
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const [chosen, setChosen] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { data: boxes = [], error, refresh } = useLoad(async () => c.boxes(await bridge.run(c.list, 45)), "boxes" + provider, 15000);
  const box = boxes.includes(chosen) ? chosen : "";
  const inside = useLoad(async () => (box ? c.blobs(await bridge.run(c.objects(box), 45)) : []), "blobs" + provider + box, 15000);
  const run = (label: string, cmd: string, then?: () => void) => act(label, async () => { await bridge.run(cmd, 90); then?.(); refresh(); inside.refresh(); });
  const kind = c.box.toLowerCase();
  return (
    <div data-testid={"cloud-" + provider}>
      <Head title={c.title} note={c.note}><Badge tone="violet">{c.badge}</Badge>
        <Button size="sm" disabled={!!busy} onClick={() => { const n = prompt(c.box + " name", c.start)?.trim(); if (!n) return; if (!c.name.test(n)) return notify(c.rule); if (boxes.includes(n)) return notify(`A ${kind} with this name already exists.`); void run("make", c.make(n), () => setChosen(n)); }}>{busy === "make" ? "Creating…" : "Create " + kind}</Button></Head>
      <Wrong>{error || inside.error}</Wrong>
      <div className="grid gap-4 lg:grid-cols-2">
        <Grid head={[c.box, ""]} empty={`No ${kind}s.`} rows={boxes.map((b) => ({ key: b, cells: [<button key="n" type="button" aria-pressed={b === box} className={cn("text-brand", b === box && "font-semibold")} onClick={() => setChosen(b)}>{b}</button>,
          <Tool key="d" title={"Delete " + b} className="text-danger" disabled={!!busy} onClick={() => confirm(`Delete the ${kind} ${b} and everything in it?`) && void run("drop", c.drop(b))}><Trash2 size={13} /></Tool>] }))} />
        {box && <div><div className="mb-2 flex items-center gap-2"><b className="mr-auto font-medium">{box}</b><Button size="sm" variant="secondary" disabled={!!busy} onClick={() => input.current?.click()}>{busy === "upload" ? "Uploading…" : "Upload object"}</Button>
          <input ref={input} type="file" hidden multiple aria-label="Upload object" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void act("upload", async () => {
            await sendObjects(bridge, files, box, async () => c.blobs(await bridge.run(c.objects(box), 45)).map((b) => b.name), (path, key) => bridge.run(c.put(box, path, key), 170), notify);
            inside.refresh();
          }); }} /></div>
          <Grid head={["Object", "Size", "Changed", ""]} empty={`This ${kind} is empty.`} rows={(inside.data ?? []).map((o) => ({ key: o.name, cells: [o.name, o.size + " B", new Date(o.time).toLocaleString("en-GB"), <span key="a" className="flex">
            <Tool title={"Download " + o.name} disabled={!!busy} onClick={() => void act("get", () => fetchObject(bridge, o.name, (path) => c.get(box, o.name, path)))}><Download size={13} /></Tool>
            <Tool title={"Delete " + o.name} className="text-danger" disabled={!!busy} onClick={() => confirm(`Delete ${o.name}?`) && void run("rm", c.rm(box, o.name))}><Trash2 size={13} /></Tool></span>] }))} /></div>}
      </div>
    </div>
  );
}
