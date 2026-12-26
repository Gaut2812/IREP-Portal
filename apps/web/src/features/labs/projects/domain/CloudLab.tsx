"use client";
import { useMemo, useRef, useState } from "react";
import { Activity, Boxes, Cloud, Cpu, Database, Download, FileCode2, Gauge, HardDrive, KeyRound, Network, RefreshCw, SquareTerminal, Trash2 } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { cloud, rupees } from "../access";
import { q, useAction, useLab, useLoad, type Item } from "./bridge";
import { useDocs } from "./docs";
import { Editors } from "./Files";
import { Grid, Head, jobTone, Log, mib, Nav, plain, Tile, Tool, useJob, useJobs, Wrong } from "./kit";
import { fetchObject, sendObjects } from "./objects";
import OtherCloud from "./OtherClouds";
import Terminals, { type Shell } from "./Terminals";

type Section = "overview" | "compute" | "storage" | "network" | "databases" | "identity" | "azure" | "google" | "code" | "shell" | "monitoring" | "usage";
const icon = 16;
const sections: { key: Section; name: string; icon: React.ReactNode }[] = [
  { key: "overview", name: "Overview", icon: <Cloud size={icon} /> }, { key: "compute", name: "Compute", icon: <Cpu size={icon} /> }, { key: "storage", name: "Object storage", icon: <HardDrive size={icon} /> },
  { key: "network", name: "Networking", icon: <Network size={icon} /> }, { key: "databases", name: "Databases", icon: <Database size={icon} /> }, { key: "identity", name: "Identity and access", icon: <KeyRound size={icon} /> },
  { key: "azure", name: "Azure storage", icon: <Boxes size={icon} /> }, { key: "google", name: "Google storage", icon: <Boxes size={icon} /> },
  { key: "code", name: "Infrastructure as code", icon: <FileCode2 size={icon} /> }, { key: "shell", name: "Cloud Shell", icon: <SquareTerminal size={icon} /> }, { key: "monitoring", name: "Monitoring", icon: <Activity size={icon} /> }, { key: "usage", name: "Resource usage", icon: <Gauge size={icon} /> },
];
type Tags = { Tags?: { Key: string; Value: string }[] };
type Instance = Tags & { InstanceId: string; InstanceType: string; ImageId: string; State: { Name: string }; PrivateIpAddress?: string; PublicIpAddress?: string; SubnetId?: string; VpcId?: string; LaunchTime?: string; KeyName?: string; Placement?: { AvailabilityZone?: string }; SecurityGroups?: { GroupId: string; GroupName: string }[] };
type Vpc = Tags & { VpcId: string; CidrBlock: string; IsDefault: boolean };
type Subnet = Tags & { SubnetId: string; VpcId: string; CidrBlock: string; AvailabilityZone: string };
type Group = { GroupId: string; GroupName: string; VpcId: string; IpPermissions: { IpProtocol: string; FromPort?: number; ToPort?: number; IpRanges: { CidrIp: string }[] }[] };
type Deployed = { ID: string; Names: string; Image: string; State: string; Ports: string };
const named = (x: Tags) => x.Tags?.find((t) => t.Key === "Name")?.Value ?? "";
const real = (mode: Mode) => mode === "company";
type Mode = "local" | "company";
/** `user`: the IAM user whose rights the console uses in the sandbox. Nobody means the owner. */
type Props = { mode: Mode; region: string; tag: string; user?: string; become?: (user: string) => void };
const profile = (user: string) => "irep-" + user;
const field = "h-8 rounded-tile border border-line px-2 text-label";
const cidr = /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/;

/** The aws command in the student's machine. Local mode reaches the emulators, the company profile the real cloud. */
function useAws({ mode, region, user }: Props) {
  const { bridge } = useLab();
  const flags = real(mode) ? ` --profile company --region ${region}` : user ? ` --profile ${q(profile(user))}` : "";
  return {
    json: <T,>(cmd: string) => bridge.json<T>("aws " + cmd + flags + " --output json", 45),
    run: (cmd: string) => bridge.run("aws " + cmd + flags, 60),
    flags,
  };
}
function Origin({ mode, what = "Emulated. A record in Moto, no computer runs." }: { mode: Mode; what?: string }) {
  return <Badge tone={real(mode) ? "warning" : "violet"}>{real(mode) ? "Real AWS" : what}</Badge>;
}
const tagged = ({ mode, tag }: Props, kind: string, name: string) => `ResourceType=${kind},Tags=[{Key=Name,Value=${name}}${real(mode) && tag ? `,{Key=irep-request,Value=${tag}}` : ""}]`;

function Overview(p: Props) {
  const aws = useAws(p);
  const { stats } = useLab();
  const { jobs } = useJobs("terraform");
  const { data, error } = useLoad(async () => {
    const [vms, vpcs, buckets] = await Promise.all([
      aws.json<Instance[]>("ec2 describe-instances --query 'Reservations[].Instances[]'"), aws.json<Vpc[]>("ec2 describe-vpcs --query Vpcs"), aws.json<unknown[] | null>("s3api list-buckets --query Buckets")]);
    return { running: vms.filter((v) => v.State.Name === "running").length, stopped: vms.filter((v) => v.State.Name === "stopped").length, vpcs: vpcs.length, buckets: buckets?.length ?? 0 };
  }, "overview" + p.mode, 12000);
  return (
    <>
      <Head title="Overview" note={real(p.mode) ? "Real resources in the company AWS account." : "Your private practice cloud. It costs nothing and reaches no cloud provider."} />
      <Wrong>{error}</Wrong>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Tile label={real(p.mode) ? "Running instances" : "Running instances (emulated)"} value={data?.running ?? "…"} note={data ? data.stopped + " stopped" : ""} />
        <Tile label="Storage buckets" value={data?.buckets ?? "…"} note={real(p.mode) ? "Amazon S3" : "Real S3 server on your machine"} /><Tile label="Virtual networks" value={data?.vpcs ?? "…"} note={real(p.mode) ? "" : "Emulated"} />
        <Tile label="Deployments" value={jobs.filter((j) => j.state === "Succeeded").length} note={jobs.some((j) => j.state === "Running") ? "One is running" : "Successful Terraform or OpenTofu runs"} />
        <Tile label="Lab memory" value={stats ? mib(stats.memory) : "…"} note={stats?.memory_limit && "of " + mib(stats.memory_limit)} />
      </div>
      <Spending />
    </>
  );
}
function Spending() {
  const { data } = useLoad(() => cloud.get(), "cloud", 30000);
  const active = data?.requests.filter((r) => r.status === "active") ?? [];
  return (
    <section className="mt-5 rounded-card border border-line bg-surface p-3 text-label"><h3 className="font-semibold">Real cloud spending</h3>
      {active.length ? active.map((r) => <p key={r.id}>{r.provider.toUpperCase()} {r.template} in {r.region}: up to {rupees(r.budget_paise)} reserved for this request. Ends {r.expires_at && new Date(r.expires_at + "Z").toLocaleString("en-GB")}.</p>)
        : <p className="text-muted">No approved real cloud access, so there is no expenditure. {data?.providers.filter((x) => x.state !== "ready").map((x) => x.name + ": " + x.detail).join(" ")}</p>}
      <p className="text-caption text-muted">Reserved amounts are limits, not the provider’s invoice.</p></section>
  );
}

function Details({ p, vm, changed }: { p: Props; vm: Instance; changed: () => void }) {
  const aws = useAws(p);
  const { busy, act } = useAction();
  const { data: image } = useLoad(async () => (await aws.json<{ Name?: string; Description?: string }[]>(`ec2 describe-images --image-ids ${q(vm.ImageId)} --query Images`))[0], "image" + vm.ImageId);
  const [tag, setTag] = useState({ key: "", value: "" });
  const facts: [string, React.ReactNode][] = [["Instance", vm.InstanceId], ["State", vm.State.Name], ["Type", vm.InstanceType], ["Image", vm.ImageId + (image?.Name ? " · " + image.Name : "")], ["Virtual network", vm.VpcId ?? "—"], ["Subnet", vm.SubnetId ?? "—"], ["Zone", vm.Placement?.AvailabilityZone ?? "—"],
    ["Private address", vm.PrivateIpAddress ?? "—"], ["Public address", vm.PublicIpAddress ?? "None"], ["Firewalls", vm.SecurityGroups?.map((g) => `${g.GroupName} (${g.GroupId})`).join(", ") || "None"], ["Started", vm.LaunchTime ? new Date(vm.LaunchTime).toLocaleString("en-GB") : "—"]];
  const run = (cmd: string) => act("tag", async () => { await aws.run(cmd); changed(); });
  return (
    <section aria-label="Instance details" className="mt-3 rounded-card border border-line bg-surface p-4 text-label">
      <h3 className="mb-2 font-semibold">{named(vm) || vm.InstanceId}</h3>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-caption text-muted">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl>
      <h4 className="mb-1 mt-3 text-caption text-muted">Tags</h4>
      <div className="flex flex-wrap items-center gap-2">{(vm.Tags ?? []).map((t) => <span key={t.Key} className="flex items-center gap-1 rounded-tile border border-line px-2">{t.Key} = {t.Value}{t.Key !== "Name" && t.Key !== "irep-request" && <Tool title={"Remove tag " + t.Key} disabled={!!busy} onClick={() => void run(`ec2 delete-tags --resources ${vm.InstanceId} --tags ${q("Key=" + t.Key)}`)}><Trash2 size={12} /></Tool>}</span>)}
        {vm.State.Name !== "terminated" && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!tag.key.trim() || tag.key === "irep-request") return; void run(`ec2 create-tags --resources ${vm.InstanceId} --tags ${q(JSON.stringify([{ Key: tag.key.trim(), Value: tag.value }]))}`).then(() => setTag({ key: "", value: "" })); }}>
          <input aria-label="Tag name" placeholder="Name" className={cn(field, "w-28")} value={tag.key} onChange={(e) => setTag({ ...tag, key: e.target.value })} /><input aria-label="Tag value" placeholder="Value" className={cn(field, "w-28")} value={tag.value} onChange={(e) => setTag({ ...tag, value: e.target.value })} /><Button size="sm" variant="secondary" type="submit" disabled={!!busy}>Add tag</Button></form>}</div>
    </section>
  );
}
function Compute(p: Props) {
  const aws = useAws(p);
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const [name, setName] = useState("web-1");
  const [type, setType] = useState("t3.micro");
  const [chosen, setChosen] = useState("");
  const [app, setApp] = useState({ image: "nginx:alpine", port: "8080:80" });
  const { data: vms = [], error, refresh } = useLoad(() => aws.json<Instance[]>("ec2 describe-instances --query 'Reservations[].Instances[]'"), "vms" + p.mode, 6000);
  const apps = useLoad(async () => (await bridge.run("docker ps -a --format json")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Deployed), "apps", 5000);
  const does = (verb: string, id: string) => act(verb + id, async () => { await aws.run(`ec2 ${verb}-instances --instance-ids ${id}`); refresh(); });
  return (
    <>
      <Head title="Virtual machines"><Origin mode={p.mode} /><Tool title="Refresh" onClick={refresh}><RefreshCw size={14} /></Tool></Head>
      <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (!/^[\w-]{1,40}$/.test(name)) return notify("Use letters, digits and - for the name.");
        if (real(p.mode) && !confirm("This starts a real, billable server in the company account. Continue?")) return;
        void act("create", async () => {
          const image = real(p.mode) ? "resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64" : (await aws.run("ec2 describe-images --owners amazon --query 'Images[0].ImageId' --output text")).trim();
          await aws.run(`ec2 run-instances --image-id ${image} --instance-type ${type} --tag-specifications '${tagged(p, "instance", name)}' '${tagged(p, "volume", name)}'`);
          refresh();
        });
      }}><input aria-label="Instance name" className={field} value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label="Instance type" className={field} value={type} onChange={(e) => setType(e.target.value)}>{["t3.micro", ...(real(p.mode) ? [] : ["t3.small", "t3.medium", "m5.large"])].map((t) => <option key={t}>{t}</option>)}</select>
        <Button size="sm" type="submit" disabled={!!busy}>{busy === "create" ? "Creating…" : "Create instance"}</Button></form>
      <Wrong>{error}</Wrong>
      <Grid head={["Name", "Instance", "State", "Type", "Address", "Actions"]} empty="No instances." rows={vms.map((v) => ({ key: v.InstanceId, cells: [<button key="n" type="button" aria-pressed={v.InstanceId === chosen} title="Show details" className={cn("text-brand", v.InstanceId === chosen && "font-semibold")} onClick={() => setChosen(v.InstanceId === chosen ? "" : v.InstanceId)}>{named(v) || "Unnamed"}</button>, <span key="i" className="font-mono text-caption">{v.InstanceId}</span>, <Badge key="s" tone={v.State.Name === "running" ? "success" : "neutral"}>{v.State.Name}</Badge>, v.InstanceType, v.PrivateIpAddress ?? "—",
        v.State.Name !== "terminated" && <span key="a" className="flex">{v.State.Name === "running" ? <Tool disabled={!!busy} onClick={() => void does("stop", v.InstanceId)}>Stop</Tool> : <Tool disabled={!!busy} onClick={() => void does("start", v.InstanceId)}>Start</Tool>}<Tool className="text-danger" disabled={!!busy} onClick={() => confirm("Terminate " + (named(v) || v.InstanceId) + "?") && void does("terminate", v.InstanceId)}>Terminate</Tool></span>] }))} />
      {vms.filter((v) => v.InstanceId === chosen).map((v) => <Details key={v.InstanceId} p={p} vm={v} changed={refresh} />)}
      {!real(p.mode) && <div className="mt-6">
        <Head title="Applications" note="Real containers on your own machine. Open them with Preview."><Badge tone="success">Real</Badge></Head>
        <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!/^\d{1,5}:\d{1,5}$/.test(app.port)) return notify("Write ports as 8080:80."); void act("deploy", async () => { await bridge.run(`docker run -d -p ${app.port} -- ${q(app.image)}`, 180); apps.refresh(); }); }}>
          <input aria-label="Application image" className={field} value={app.image} onChange={(e) => setApp({ ...app, image: e.target.value.trim() })} /><input aria-label="Application ports" className={field} value={app.port} onChange={(e) => setApp({ ...app, port: e.target.value.trim() })} /><Button size="sm" type="submit" disabled={!!busy}>{busy === "deploy" ? "Deploying…" : "Deploy application"}</Button></form>
        <Wrong>{apps.error}</Wrong>
        <Grid head={["Name", "Image", "State", "Ports", ""]} empty="No applications." rows={(apps.data ?? []).map((c) => ({ key: c.ID, cells: [c.Names, c.Image, <Badge key="s" tone={c.State === "running" ? "success" : "neutral"}>{c.State}</Badge>, c.Ports || "—", <Tool key="r" className="text-danger" disabled={!!busy} onClick={() => confirm("Remove " + c.Names + "?") && void act("rm", async () => { await bridge.run("docker rm -f " + q(c.ID)); apps.refresh(); })}>Remove</Tool>] }))} /></div>}
    </>
  );
}

function Storage(p: Props) {
  const aws = useAws(p);
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const [chosen, setChosen] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const { data: buckets = [], error, refresh } = useLoad(async () => (await aws.json<{ Name: string }[] | null>("s3api list-buckets --query Buckets")) ?? [], "buckets" + p.mode, 10000);
  const bucket = buckets.some((b) => b.Name === chosen) ? chosen : "";
  const objects = useLoad(async () => (bucket ? ((await aws.json<{ Key: string; Size: number; LastModified: string }[] | null>(`s3api list-objects-v2 --bucket ${q(bucket)} --query Contents`)) ?? []) : []), "objects" + p.mode + bucket, 10000);
  const again = () => { refresh(); objects.refresh(); };
  return (
    <>
      <Head title="Object storage"><Origin mode={p.mode} what="Real S3 server on your machine, not Amazon S3" />
        <Button size="sm" disabled={!!busy} onClick={() => { const n = prompt("Bucket name", real(p.mode) ? `irep-${p.tag}-files` : "my-bucket")?.trim(); if (n) void act("mb", async () => { await aws.run("s3 mb " + q("s3://" + n)); again(); setChosen(n); }); }}>Create bucket</Button></Head>
      <Wrong>{error || objects.error}</Wrong>
      <div className="grid gap-4 lg:grid-cols-2">
        <Grid head={["Bucket", ""]} empty="No buckets." rows={buckets.map((b) => ({ key: b.Name, cells: [<button key="n" type="button" aria-pressed={b.Name === bucket} className={cn("text-brand", b.Name === bucket && "font-semibold")} onClick={() => setChosen(b.Name)}>{b.Name}</button>, <Tool key="d" title={"Delete " + b.Name} className="text-danger" disabled={!!busy} onClick={() => confirm("Delete the bucket " + b.Name + " and everything in it?") && void act("rb", async () => { await aws.run("s3 rb --force " + q("s3://" + b.Name)); again(); })}><Trash2 size={13} /></Tool>] }))} />
        {bucket && <div><div className="mb-2 flex items-center gap-2"><b className="mr-auto font-medium">{bucket}</b><Button size="sm" variant="secondary" disabled={!!busy} onClick={() => input.current?.click()}>{busy === "upload" ? "Uploading…" : "Upload object"}</Button>
          <input ref={input} type="file" hidden multiple aria-label="Upload object" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void act("upload", async () => {
              await sendObjects(bridge, files, bucket, async (name) => ((await aws.json<{ Key: string }[] | null>(`s3api list-objects-v2 --bucket ${q(bucket)} --prefix ${q(name)} --query Contents`)) ?? []).map((o) => o.Key),
                (path, key) => aws.run(`s3 cp ${q(path)} ${q(`s3://${bucket}/${key}`)}`), notify);
              objects.refresh();
            }); }} /></div>
          <Grid head={["Object", "Size", "Changed", ""]} empty="This bucket is empty." rows={(objects.data ?? []).map((o) => ({ key: o.Key, cells: [o.Key, o.Size + " B", new Date(o.LastModified).toLocaleString("en-GB"), <span key="a" className="flex">
            <Tool title={"Download " + o.Key} disabled={!!busy} onClick={() => void act("get", () => fetchObject(bridge, o.Key, (path) => `aws s3 cp --no-progress ${q(`s3://${bucket}/${o.Key}`)} ${q(path)}${aws.flags}`))}><Download size={13} /></Tool>
            <Tool title={"Delete " + o.Key} className="text-danger" disabled={!!busy} onClick={() => confirm("Delete " + o.Key + "?") && void act("rm", async () => { await aws.run("s3 rm " + q(`s3://${bucket}/${o.Key}`)); objects.refresh(); })}><Trash2 size={13} /></Tool></span>] }))} /></div>}
      </div>
    </>
  );
}

function Networking(p: Props) {
  const aws = useAws(p);
  const { notify } = useLab();
  const { busy, act } = useAction();
  const { data, error, refresh } = useLoad(async () => {
    const [vpcs, subnets, groups] = await Promise.all([aws.json<Vpc[]>("ec2 describe-vpcs --query Vpcs"), aws.json<Subnet[]>("ec2 describe-subnets --query Subnets"), aws.json<Group[]>("ec2 describe-security-groups --query SecurityGroups")]);
    return { vpcs, subnets, groups };
  }, "network" + p.mode, 10000);
  const run = (cmd: string) => act("network", async () => { await aws.run(cmd); refresh(); });
  const range = (text: string, start: string) => { const v = prompt(text, start)?.trim(); if (v && !cidr.test(v)) notify("Write an address range such as " + start + "."); return v && cidr.test(v) ? v : null; };
  const remove = (label: string, cmd: string) => <Tool className="text-danger" title={"Delete " + label} disabled={!!busy} onClick={() => confirm("Delete " + label + "?") && void run(cmd)}><Trash2 size={13} /></Tool>;
  return (
    <>
      <Head title="Networking"><Origin mode={p.mode} what="Emulated. Records in Moto, no packets travel." />{!real(p.mode) && <Button size="sm" disabled={!!busy} onClick={() => { const c = range("Address range of the network", "10.0.0.0/16"); if (c) void run(`ec2 create-vpc --cidr-block ${c} --tag-specifications '${tagged(p, "vpc", "lab")}'`); }}>Create virtual network</Button>}</Head>
      <Wrong>{error}</Wrong>
      <div className="space-y-4">
        <Grid head={["Virtual network", "Address range", "Name", ""]} empty="No networks." rows={(data?.vpcs ?? []).map((v) => ({ key: v.VpcId, cells: [v.VpcId, v.CidrBlock, v.IsDefault ? "Default" : named(v), !real(p.mode) && <span key="a" className="flex"><Tool disabled={!!busy} onClick={() => { const c = range("Address range of the subnet", v.CidrBlock.replace(/\/\d+$/, "/24")); if (c) void run(`ec2 create-subnet --vpc-id ${v.VpcId} --cidr-block ${c}`); }}>Add subnet</Tool>
          <Tool disabled={!!busy} onClick={() => { const n = prompt("Firewall name", "web")?.trim(); if (n) void run(`ec2 create-security-group --vpc-id ${v.VpcId} --group-name ${q(n)} --description ${q(n)}`); }}>Add firewall</Tool>{!v.IsDefault && remove(v.VpcId, "ec2 delete-vpc --vpc-id " + v.VpcId)}</span>] }))} />
        <Grid head={["Subnet", "Network", "Address range", "Zone", ""]} empty="No subnets." rows={(data?.subnets ?? []).map((s) => ({ key: s.SubnetId, cells: [s.SubnetId, s.VpcId, s.CidrBlock, s.AvailabilityZone, !real(p.mode) && remove(s.SubnetId, "ec2 delete-subnet --subnet-id " + s.SubnetId)] }))} />
        <Grid head={["Firewall (security group)", "Network", "Allowed inbound", ""]} empty="No firewalls." rows={(data?.groups ?? []).map((g) => ({ key: g.GroupId, cells: [g.GroupName, g.VpcId, g.IpPermissions.map((r) => `${r.IpProtocol === "-1" ? "all" : r.IpProtocol} ${r.FromPort ?? ""} from ${r.IpRanges.map((x) => x.CidrIp).join(", ") || "group"}`).join("; ") || "Nothing",
          !real(p.mode) && <span key="a" className="flex"><Tool disabled={!!busy} onClick={() => { const port = prompt("Allow TCP port from anywhere", "443")?.trim(); if (port && /^\d{1,5}$/.test(port)) void run(`ec2 authorize-security-group-ingress --group-id ${g.GroupId} --protocol tcp --port ${port} --cidr 0.0.0.0/0`); }}>Allow port</Tool>{g.GroupName !== "default" && remove(g.GroupName, "ec2 delete-security-group --group-id " + g.GroupId)}</span>] }))} />
      </div>
    </>
  );
}

function Databases(p: Props) {
  const aws = useAws(p);
  const { busy, act } = useAction();
  const { data = [], error, refresh } = useLoad(async () => (real(p.mode) ? [] : aws.json<{ DBInstanceIdentifier: string; Engine: string; DBInstanceStatus: string; DBInstanceClass: string }[]>("rds describe-db-instances --query DBInstances")), "rds" + p.mode, 8000);
  const run = (cmd: string) => act("rds", async () => { await aws.run(cmd); refresh(); });
  if (real(p.mode)) return <><Head title="Databases" /><p className="text-label text-muted">Managed databases are not part of the approved real AWS templates.</p></>;
  return (
    <>
      <Head title="Databases" note="Practise the RDS API here. For a real SQL server, open the Database lab."><Origin mode={p.mode} what="Emulated. A record in Moto, no database runs." />
        <Button size="sm" disabled={!!busy} onClick={() => { const n = prompt("Database name", "orders-db")?.trim(); if (n) void run(`rds create-db-instance --db-instance-identifier ${q(n)} --engine postgres --db-instance-class db.t3.micro --allocated-storage 20 --master-username student --master-user-password irep-local-only`); }}>Create database</Button></Head>
      <Wrong>{error}</Wrong>
      <Grid head={["Name", "Engine", "State", "Size", ""]} empty="No databases." rows={data.map((d) => ({ key: d.DBInstanceIdentifier, cells: [d.DBInstanceIdentifier, d.Engine, d.DBInstanceStatus, d.DBInstanceClass, <Tool key="d" className="text-danger" disabled={!!busy} onClick={() => confirm("Delete " + d.DBInstanceIdentifier + "?") && void run(`rds delete-db-instance --skip-final-snapshot --db-instance-identifier ${q(d.DBInstanceIdentifier)}`)}>Delete</Tool>] }))} />
    </>
  );
}

const policies = ["ReadOnlyAccess", "AmazonEC2FullAccess", "AmazonEC2ReadOnlyAccess", "AmazonS3FullAccess", "AmazonS3ReadOnlyAccess", "AmazonRDSFullAccess", "IAMFullAccess", "PowerUserAccess", "AdministratorAccess"];
const managed = (name: string) => "arn:aws:iam::aws:policy/" + name;
type User = { UserName: string; Arn: string; GroupList?: string[]; UserPolicyList?: { PolicyName: string }[]; AttachedManagedPolicies?: { PolicyName: string; PolicyArn: string }[] };
const checks: [string, string][] = [["ec2:DescribeInstances", "*"], ["ec2:RunInstances", "*"], ["ec2:TerminateInstances", "*"], ["ec2:CreateVpc", "*"], ["s3:ListAllMyBuckets", "*"], ["s3:GetObject", "arn:aws:s3:::my-bucket/*"], ["s3:PutObject", "arn:aws:s3:::my-bucket/*"], ["s3:DeleteBucket", "arn:aws:s3:::my-bucket"], ["rds:DeleteDBInstance", "*"], ["iam:CreateUser", "*"]];

/** Asks the sandbox itself. It uses the same rules as for a real request. */
function Permissions({ users }: { users: string[] }) {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const [form, setForm] = useState({ user: "", action: checks[1][0], resource: "*" });
  const [answer, setAnswer] = useState<{ user: string; action: string; resource: string; allowed: boolean; reason: string }>();
  const user = users.includes(form.user) ? form.user : (users[0] ?? "");
  if (!user) return null;
  return (
    <form className="mt-4 rounded-card border border-line bg-surface p-3 text-label" aria-label="Test permissions" onSubmit={(e) => { e.preventDefault(); void act("test", async () => {
      const out = await bridge.run(`curl -sG localhost:5000/irep/simulate ${Object.entries({ ...form, user }).map(([k, v]) => "--data-urlencode " + q(k + "=" + v.trim())).join(" ")}`);
      const got = JSON.parse(out) as NonNullable<typeof answer> & { error?: string };
      if (got.error) throw new Error(got.error);
      setAnswer(got);
    }); }}>
      <h3 className="mb-2 font-semibold">Test permissions</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="User to test" className={field} value={user} onChange={(e) => setForm({ ...form, user: e.target.value })}>{users.map((u) => <option key={u}>{u}</option>)}</select>
        <input aria-label="Action" list="iam-actions" className={cn(field, "w-56")} value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value, resource: checks.find(([a]) => a === e.target.value)?.[1] ?? form.resource })} /><datalist id="iam-actions">{checks.map(([a]) => <option key={a} value={a} />)}</datalist>
        <input aria-label="Resource" className={cn(field, "w-64")} value={form.resource} onChange={(e) => setForm({ ...form, resource: e.target.value })} />
        <Button size="sm" variant="secondary" type="submit" disabled={!!busy || !/^[\w-]+:[\w*]+$/.test(form.action.trim())}>Test</Button>
        {answer && <span role="status" className="flex items-center gap-2"><Badge tone={answer.allowed ? "success" : "danger"}>{answer.allowed ? "Allowed" : "Refused"}</Badge>{answer.user}, {answer.action}: {answer.reason}</span>}
      </div>
    </form>
  );
}

function Identity(p: Props) {
  const aws = useAws(p);
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const { data, error, refresh } = useLoad(async () => {
    const me = await aws.json<{ Arn: string; Account: string }>("sts get-caller-identity");
    if (real(p.mode)) return { me, users: [] };
    return { me, users: (await aws.json<User[] | null>("iam get-account-authorization-details --filter User --query UserDetailList")) ?? [] };
  }, "iam" + p.mode + (p.user ?? ""), 10000);
  const run = (cmd: string) => act("iam", async () => { await aws.run(cmd); refresh(); });
  /** Only the owner can make keys. The secret stays in the machine. */
  const become = (name: string) => act("become", async () => {
    if (!/^[\w.-]+$/.test(name)) throw new Error("This works for names with letters, digits, dots, - and _.");
    const own = profile(name);
    await bridge.run(`aws sts get-caller-identity --profile ${own} >/dev/null 2>&1 || {
  set -e; keys=$(aws iam create-access-key --user-name ${q(name)} --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text); set -- $keys
  aws configure set aws_access_key_id "$1" --profile ${own}; aws configure set aws_secret_access_key "$2" --profile ${own}
  grep -qF '[profile ${own}]' ~/.aws/config || printf '\\n[profile ${own}]\\nregion = ap-south-1\\nendpoint_url = http://localhost:5000\\nservices = irep-users\\n' >> ~/.aws/config; }`, 60);
    p.become?.(name);
    notify(`The console and new Cloud Shell tabs now have the rights of ${name}.`);
  });
  const remove = (shown: User) => confirm("Delete " + shown.UserName + "?") && void act("iam", async () => {
    const name = q(shown.UserName);
    // The page can be a few seconds old, and Cloud Shell changes users too. AWS deletes only a user without policies and keys.
    const u = (await aws.json<User[] | null>(`iam get-account-authorization-details --filter User --query ${q(`UserDetailList[?UserName=='${shown.UserName}']`)}`))?.[0] ?? shown;
    for (const x of u.AttachedManagedPolicies ?? []) await aws.run(`iam detach-user-policy --user-name ${name} --policy-arn ${q(x.PolicyArn)}`);
    for (const x of u.UserPolicyList ?? []) await aws.run(`iam delete-user-policy --user-name ${name} --policy-name ${q(x.PolicyName)}`);
    for (const x of u.GroupList ?? []) await aws.run(`iam remove-user-from-group --user-name ${name} --group-name ${q(x)}`);
    for (const id of await aws.json<string[]>(`iam list-access-keys --user-name ${name} --query 'AccessKeyMetadata[].AccessKeyId'`)) await aws.run(`iam delete-access-key --user-name ${name} --access-key-id ${q(id)}`);
    await aws.run("iam delete-user --user-name " + name);
    refresh();
  });
  return (
    <>
      <Head title="Identity and access" note={data && "You are " + data.me.Arn}><Origin mode={p.mode} what="Emulated. Policies count for every request made with a user’s access key." />
        {!real(p.mode) && <Button size="sm" disabled={!!busy} onClick={() => { const n = prompt("User name", "developer")?.trim(); if (n) void run("iam create-user --user-name " + q(n)); }}>Create user</Button>}</Head>
      <Wrong>{error}</Wrong>
      {!real(p.mode) && <><Grid head={["User", "Identifier", "Policies", ""]} empty="No users." rows={(data?.users ?? []).map((u) => ({ key: u.UserName, cells: [u.UserName, <span key="a" className="font-mono text-caption">{u.Arn}</span>,
        <span key="p" className="flex flex-wrap items-center gap-1">{(u.AttachedManagedPolicies ?? []).map((x) => <span key={x.PolicyArn} className="flex items-center rounded-tile border border-line pl-2">{x.PolicyName}<Tool title={`Detach ${x.PolicyName} from ${u.UserName}`} disabled={!!busy} onClick={() => void run(`iam detach-user-policy --user-name ${q(u.UserName)} --policy-arn ${q(x.PolicyArn)}`)}><Trash2 size={12} /></Tool></span>)}
          {(u.UserPolicyList ?? []).map((x) => <Badge key={x.PolicyName}>{x.PolicyName} (inline)</Badge>)}{(u.GroupList ?? []).map((g) => <Badge key={g}>Group {g}</Badge>)}{!u.AttachedManagedPolicies?.length && !u.UserPolicyList?.length && !u.GroupList?.length && <span className="text-muted">None. This user may do nothing.</span>}</span>,
        <span key="b" className="flex flex-wrap items-center gap-1"><select aria-label={"Attach a policy to " + u.UserName} className={field} value="" disabled={!!busy} onChange={(e) => void run(`iam attach-user-policy --user-name ${q(u.UserName)} --policy-arn ${managed(e.target.value)}`)}><option value="">Attach policy…</option>{policies.filter((x) => !u.AttachedManagedPolicies?.some((a) => a.PolicyName === x)).map((x) => <option key={x}>{x}</option>)}</select>
          {!u.AttachedManagedPolicies?.some((a) => a.PolicyName === "ReadOnlyAccess") && <Tool disabled={!!busy} onClick={() => void run(`iam attach-user-policy --user-name ${q(u.UserName)} --policy-arn ${managed("ReadOnlyAccess")}`)}>Give read-only access</Tool>}
          {!p.user && <Tool disabled={!!busy} onClick={() => void become(u.UserName)}>{busy === "become" ? "Switching…" : "Act as this user"}</Tool>}<Tool className="text-danger" disabled={!!busy} onClick={() => remove(u)}>Delete</Tool></span>] }))} />
        <Permissions users={(data?.users ?? []).map((u) => u.UserName)} /></>}
    </>
  );
}

function Code() {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const docs = useDocs("terraform");
  const { jobs, start } = useJobs("terraform");
  const log = useJob(jobs[0]?.id);
  const [tool, setTool] = useState("tofu");
  const { data: files = [] } = useLoad(async () => (await bridge.ask<Item[]>("fs.find", { ext: [".tf"] })).map((f) => f.rel!), "tf", 6000);
  const active = docs.active || files[0] || "";
  const folder = active.includes("/") ? active.slice(0, active.lastIndexOf("/")) : ".";
  const go = (label: string, cmd: string) => act(label, async () => { await docs.saveAll(); await start(`cd ${q(folder)} && ${tool} init -input=false -no-color && ${tool} ${cmd} -input=false -no-color`, label); });
  const state = log.info?.state ?? jobs[0]?.state;
  return (
    <div className="flex h-full flex-col">
      <Head title="Infrastructure as code" note="Runs in your machine. The starter files target the local emulators.">
        <select aria-label="Tool" className={field} value={tool} onChange={(e) => setTool(e.target.value)}><option value="tofu">OpenTofu</option><option value="terraform">Terraform</option></select>
        <Button size="sm" variant="secondary" disabled={!!busy || state === "Running" || !files.length} onClick={() => void go("Plan", "plan")}>Plan</Button><Button size="sm" disabled={!!busy || state === "Running" || !files.length} onClick={() => void go("Apply", "apply -auto-approve")}>Apply</Button>
        <Button size="sm" variant="danger" disabled={!!busy || state === "Running" || !files.length} onClick={() => confirm("Destroy everything this code created?") && void go("Destroy", "destroy -auto-approve")}>Destroy</Button></Head>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-card border border-line bg-surface"><ul className="w-52 shrink-0 border-r border-line p-2 text-label">{files.map((f) => <li key={f}><button type="button" className={cn("w-full truncate py-1 text-left", f === docs.active && "text-brand")} onClick={() => void docs.open(f)}>{f}</button></li>)}</ul><Editors docs={docs} empty="Open a .tf file on the left." /></div>
      {jobs[0] && <div className="mt-3"><p className="mb-1 flex items-center gap-2 text-label">{jobs[0].name}<Badge tone={jobTone(state!)}>{state}</Badge></p><Log className="h-56 rounded-card" text={plain(log.text)} /></div>}
    </div>
  );
}

function Monitoring() {
  const { bridge, stats, cpu } = useLab();
  const services = ["irep-moto", "irep-s3", "irep-azurite", "irep-gcs"];
  const names = ["AWS API emulator (Moto)", "S3 storage server (SeaweedFS)", "Azure Storage emulator (Azurite)", "Google Cloud Storage emulator"];
  const [unit, setUnit] = useState(services[0]);
  const { data, error } = useLoad(async () => (await bridge.ask<{ out: string }>("exec", { cmd: "systemctl is-active " + services.join(" ") })).out.trim().split("\n"), "services", 5000);
  const { data: log = "" } = useLoad(() => bridge.run(`journalctl -u ${unit} -n 200 --no-pager -o short-iso`), "journal" + unit, 4000);
  return (
    <>
      <Head title="Monitoring" note={`Your cloud machine: processor ${cpu.toFixed(0)}%, memory ${stats ? mib(stats.memory) : "…"}`} /><Wrong>{error}</Wrong>
      <Grid head={["Local service", "State", ""]} empty="" rows={services.map((s, i) => ({ key: s, cells: [names[i], <Badge key="s" tone={data?.[i] === "active" ? "success" : "warning"}>{data?.[i] ?? "…"}</Badge>, <Tool key="l" active={unit === s} onClick={() => setUnit(s)}>Logs</Tool>] }))} />
      <Log className="mt-3 h-96 rounded-card" text={log} />
    </>
  );
}
function Quota() {
  const { stats, cpu } = useLab();
  const bar = (name: string, used: number, total: number, text: string) => <div key={name} className="rounded-card border border-line bg-surface p-3 text-label"><p className="flex"><span className="mr-auto">{name}</span>{text}</p><div className="mt-1 h-2 rounded-full bg-line-soft"><div className="h-full rounded-full bg-brand" style={{ width: Math.min(100, (used / total) * 100) + "%" }} /></div></div>;
  return <><Head title="Resource usage" note="Limits of your own cloud machine, measured now." />{stats && <div className="max-w-2xl space-y-3">{bar("Processor", cpu, 100, `${cpu.toFixed(0)}% of ${stats.cores} cores`)}{bar("Memory", stats.memory, stats.memory_limit!, `${mib(stats.memory)} of ${mib(stats.memory_limit!)}`)}{stats.root_total && bar("System disk", stats.root_total - stats.root_free!, stats.root_total, `${mib(stats.root_total - stats.root_free!)} of ${mib(stats.root_total)}`)}</div>}<Spending /></>;
}

export default function CloudLab() {
  const { bridge } = useLab();
  const [section, setSection] = useState<Section>("overview");
  const [mode, setMode] = useState<Mode>("local");
  const [user, setUser] = useState("");
  const { data: company } = useLoad(async () => (await bridge.ask<{ out: string }>("exec", { cmd: "aws configure list-profiles" })).out.split("\n").includes("company"), "profiles", 15000);
  const { data: access } = useLoad(() => cloud.get(), "requests", 30000);
  const active = access?.requests.find((r) => r.status === "active");
  const p: Props = { mode: company && active ? mode : "local", region: active?.region ?? "ap-south-1", tag: active?.id.slice(-10) ?? "", become: setUser };
  if (p.mode === "local" && user) p.user = user;
  // Without a user the plain shell is wanted. With one, a terminal whose aws command has that user's key.
  const shell = useMemo<Shell | undefined>(() => (user ? { title: "as " + user, argv: ["env", "-u", "AWS_ACCESS_KEY_ID", "-u", "AWS_SECRET_ACCESS_KEY", "AWS_PROFILE=" + profile(user), "bash", "-l"] } : undefined), [user]);
  const View = { overview: Overview, compute: Compute, storage: Storage, network: Networking, databases: Databases, identity: Identity }[section as "overview"];
  return (
    <div className="flex min-h-0 flex-1 bg-surface-2 text-body text-ink" data-testid="cloud-lab">
      <Nav items={sections} value={section} onChange={setSection} footer={<fieldset className="space-y-1 rounded-tile border border-line p-2 text-label"><legend className="px-1 text-caption text-muted">Practice mode</legend>
        <label className="flex gap-2"><input type="radio" checked={p.mode === "local"} onChange={() => setMode("local")} /> Local sandbox</label><label className={cn("flex gap-2", !(company && active) && "text-subtle")}><input type="radio" disabled={!(company && active)} checked={p.mode === "company"} onChange={() => setMode("company")} /> Real AWS</label>
        {!(company && active) && <p className="text-caption text-muted">Real AWS needs an approved request. Then choose Connect real cloud.</p>}</fieldset>} />
      <main className="min-w-0 flex-1 overflow-auto">
        <p role="note" data-testid="cloud-mode" className={cn("flex items-center gap-2 px-4 py-1.5 text-label", real(p.mode) ? "bg-warning-soft text-warning" : "bg-violet-soft text-violet")}><Boxes size={14} />{real(p.mode) ? "Real AWS account. Actions create real, billable resources in " + p.region + "." : "Local sandbox. AWS services here are emulated on your own machine. Nothing reaches a real cloud account."}</p>
        {p.user && <p role="status" data-testid="acting" className="flex items-center gap-2 bg-warning-soft px-4 py-1.5 text-label text-warning"><KeyRound size={14} />You act as the user {p.user}. The policies of this user decide what works. Terraform and Azure or Google storage do not use this identity.<Button size="sm" variant="secondary" onClick={() => setUser("")}>Back to owner</Button></p>}
        <div className={cn("p-4", ["code", "shell"].includes(section) && "h-[calc(100%-2.25rem)]")}>
          {View && <View key={p.mode + user} {...p} />}{(section === "azure" || section === "google") && <OtherCloud key={section} provider={section} />}{section === "code" && <Code />}{section === "monitoring" && <Monitoring />}{section === "usage" && <Quota />}
          {section === "shell" && <div className="h-full overflow-hidden rounded-card"><Terminals request={p.user ? shell : undefined} /></div>}
        </div>
      </main>
    </div>
  );
}
