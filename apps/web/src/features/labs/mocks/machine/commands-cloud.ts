/**
 * The Cloud lab's `aws` CLI v2 subset and `zip` (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §2.2, §6), on the
 * mock cloud (`cloud.ts`). Output follows aws-cli 2: JSON with 4-space indents, `--query` (dotted paths with `[]`
 * and `[n]`), `--output text` for simple results, the high-level `aws s3` lines ("upload: …"), and errors as
 * "An error occurred (Code) when calling the Operation operation: …" (exit 254) or argument errors (exit 252).
 *
 * Supported: s3 ls/mb/rb/cp/sync/rm/website; s3api bucket settings, policies, ACLs and objects; iam users,
 * policies and simulate-principal-policy; dynamodb tables and items; lambda functions, invoke and function URLs;
 * ec2 NAT gateways and the default VPC; sts get-caller-identity; configure list. Anything else says what is there.
 */
import { makeZip, readZip } from "../zip";
import { ACCOUNT, awsPolicyArn, CloudError, type LifecycleRule, MockCloud, parsePolicy, REGION } from "./cloud";
import { type Command, type Ctx, fail, ok, type Result } from "./shell";
import { terraform } from "./terraform";

const VERSION = "aws-cli/2.22.12 Python/3.12.6 Linux/6.8.0-49-generic exe/x86_64.ubuntu.24";
const USAGE = `usage: aws [options] <command> <subcommand> [<subcommand> ...] [parameters]
To see help text, you can run:

  aws help
  aws <command> help
  aws <command> <subcommand> help
`;
const usageError = (msg: string): Result => ({ out: "", err: `\n${USAGE}\naws: error: ${msg}\n`, code: 252 });
const awsError = (op: string, e: CloudError): Result => ({ out: "", err: `\nAn error occurred (${e.code}) when calling the ${op} operation: ${e.message}\n`, code: 254 });

/** Boolean options (no value). Every other `--name` takes one value; LIST options take every value up to the next `--`. */
const FLAGS = new Set(["recursive", "force", "delete", "dryrun", "quiet", "no-cli-pager", "no-paginate", "debug", "exact-timestamps", "no-verify-ssl", "dry-run", "version"]);
const LIST = new Set(["attribute-definitions", "key-schema", "action-names", "resource-arns", "nat-gateway-ids", "subnet-ids"]);

interface Parsed { pos: string[]; o: Map<string, string | string[] | true> }

function parse(args: string[]): Parsed | string {
  const pos: string[] = [];
  const o = new Map<string, string | string[] | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--") || a === "--") { pos.push(a); continue; }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (FLAGS.has(name)) { o.set(name, true); continue; }
    if (eq > 0) { o.set(name, LIST.has(name) ? [a.slice(eq + 1)] : a.slice(eq + 1)); continue; }
    if (LIST.has(name)) {
      const vals: string[] = [];
      while (i + 1 < args.length && !args[i + 1].startsWith("--")) vals.push(args[++i]);
      if (!vals.length) return `argument --${name}: expected at least one argument`;
      o.set(name, vals);
      continue;
    }
    if (i + 1 >= args.length) return `argument --${name}: expected one argument`;
    o.set(name, args[++i]);
  }
  return { pos, o };
}

class ArgError extends Error {}

/** One call's options: required ones, `file://` and `fileb://` values, JSON or shorthand structures. */
class Opts {
  constructor(private ctx: Ctx, private o: Parsed["o"]) {}

  has(name: string): boolean { return this.o.has(name); }

  str(name: string): string | undefined {
    const v = this.o.get(name);
    if (v === undefined || v === true) return undefined;
    const s = Array.isArray(v) ? v[0] : v;
    const file = /^fileb?:\/\/(.+)$/.exec(s);
    if (!file) return s;
    try {
      return this.ctx.m.fs.read(this.ctx.abs(file[1]), this.ctx.actor);
    } catch {
      throw new ArgError(`Error parsing parameter '--${name}': Unable to load paramfile ${s}: [Errno 2] No such file or directory: '${file[1]}'`);
    }
  }

  need(name: string): string {
    const v = this.str(name);
    if (v === undefined) throw new ArgError(`the following arguments are required: --${name}`);
    return v;
  }

  list(name: string): string[] {
    const v = this.o.get(name);
    return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  }

  /** A structure parameter: JSON, or the CLI's shorthand `Key=Value,Key2=Value2`. */
  struct(name: string, required = true): Record<string, unknown> | undefined {
    const text = required ? this.need(name) : this.str(name);
    if (text === undefined) return undefined;
    return structOf(name, text);
  }
}

function structOf(name: string, text: string): Record<string, unknown> {
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try { return JSON.parse(t) as Record<string, unknown>; } catch (e) {
      throw new ArgError(`Error parsing parameter '--${name}': Invalid JSON:\n${e instanceof Error ? e.message : String(e)}\nJSON received: ${t}`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const part of t.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) throw new ArgError(`Error parsing parameter '--${name}': Expected: '=', received: 'EOF' for input:\n${t}`);
    const v = part.slice(eq + 1);
    out[part.slice(0, eq)] = v === "true" ? true : v === "false" ? false : /^\d+$/.test(v) ? Number(v) : v;
  }
  return out;
}

// ---------------------------------------------------------------- output

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+00:00");
/** "2026-12-14 10:30:00" in IST, as `aws s3 ls` prints local time. */
const localTime = (ms: number) => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");

/** `--query` for the common cases: `Buckets[].Name`, `Policy`, `Users[0].Arn`, `FunctionUrl`. */
function query(v: unknown, q: string): unknown {
  let cur: unknown[] = [v];
  let flat = false;
  for (const seg of q.split(".")) {
    const m = /^([\w-]*)(\[(\d*|\*)\])?$/.exec(seg);
    if (!m) return null;
    const take = (x: unknown) => (m[1] ? (x as Record<string, unknown> | null)?.[m[1]] : x);
    let next = cur.map(take);
    if (m[2]) {
      const idx = m[3];
      next = next.flatMap((x) => (Array.isArray(x) ? (idx === "" || idx === "*" ? (flat = true, x) : [x[Number(idx)]]) : []));
    }
    cur = next;
  }
  return flat ? cur : cur[0] ?? null;
}

function print(p: Parsed, value: unknown): Result {
  if (value === undefined) return ok();
  const q = p.o.get("query");
  const v = typeof q === "string" ? query(value, q.replace(/^['"]|['"]$/g, "")) : value;
  if (p.o.get("output") === "text") {
    if (v === null || typeof v !== "object") return ok(`${v === null ? "None" : String(v)}\n`);
    if (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object")) return ok(`${v.map(String).join("\t")}\n`);
  }
  return ok(`${JSON.stringify(v, null, 4)}\n`);
}

// ---------------------------------------------------------------- aws s3 (high level)

const s3url = (u: string) => /^s3:\/\/([^/]+)\/?(.*)$/.exec(u);
const TYPES: Record<string, string> = { html: "text/html", css: "text/css", js: "application/javascript", json: "application/json", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml", txt: "text/plain", csv: "text/csv" };
const typeOf = (key: string) => TYPES[key.slice(key.lastIndexOf(".") + 1).toLowerCase()] ?? "binary/octet-stream";

function s3(ctx: Ctx, cloud: MockCloud, p: Parsed): Result {
  const [, sub, a, b] = p.pos;
  const o = new Opts(ctx, p.o);
  const lines: string[] = [];
  const op = (name: string, fn: () => void, failedPrefix?: string): Result | undefined => {
    try { fn(); return undefined; } catch (e) {
      if (!(e instanceof CloudError)) throw e;
      if (failedPrefix) return { out: lines.join(""), err: `${failedPrefix} An error occurred (${e.code}) when calling the ${name} operation: ${e.message}\n`, code: 1 };
      return { out: lines.join(""), err: `\nAn error occurred (${e.code}) when calling the ${name} operation: ${e.message}\n`, code: 254 };
    }
  };
  switch (sub) {
    case "ls": {
      if (!a) return ok([...cloud.buckets.values()].sort((x, y) => x.name.localeCompare(y.name)).map((x) => `${localTime(x.createdAt)} ${x.name}\n`).join(""));
      const u = s3url(a);
      if (!u) return usageError(`argument paths: Invalid argument type`);
      let out = "";
      const r = op("ListObjectsV2", () => {
        const bucket = cloud.bucket(u[1]);
        const prefix = u[2];
        const dirs = new Set<string>();
        for (const obj of [...bucket.objects.values()].sort((x, y) => x.key.localeCompare(y.key))) {
          if (!obj.key.startsWith(prefix)) continue;
          const rest = obj.key.slice(prefix.length);
          if (!o.has("recursive") && rest.includes("/")) { dirs.add(rest.slice(0, rest.indexOf("/") + 1)); continue; }
          out += `${localTime(obj.lastModified)} ${String(obj.body.length).padStart(10)} ${o.has("recursive") ? obj.key : rest}\n`;
        }
        out = [...dirs].map((d) => `${"PRE".padStart(30)} ${d}\n`).join("") + out;
      });
      return r ?? ok(out);
    }
    case "mb": {
      const u = a && s3url(a);
      if (!u) return usageError("the following arguments are required: path");
      return op("CreateBucket", () => { cloud.createBucket(u[1]); }, `make_bucket failed: ${a}`) ?? ok(`make_bucket: ${u[1]}\n`);
    }
    case "rb": {
      const u = a && s3url(a);
      if (!u) return usageError("the following arguments are required: path");
      const r = op("DeleteBucket", () => {
        const bucket = cloud.bucket(u[1]);
        if (o.has("force")) for (const k of [...bucket.objects.keys()]) { lines.push(`delete: s3://${u[1]}/${k}\n`); bucket.objects.delete(k); }
        cloud.deleteBucket(u[1]);
      }, `remove_bucket failed: ${a}`);
      return r ?? ok(`${lines.join("")}remove_bucket: ${u[1]}\n`);
    }
    case "rm": {
      const u = a && s3url(a);
      if (!u) return usageError("the following arguments are required: paths");
      const r = op("DeleteObject", () => {
        const bucket = cloud.bucket(u[1]);
        const keys = o.has("recursive") ? [...bucket.objects.keys()].filter((k) => k.startsWith(u[2])) : [u[2]];
        for (const k of keys) { bucket.objects.delete(k); lines.push(`delete: s3://${u[1]}/${k}\n`); }
      });
      return r ?? ok(lines.join(""));
    }
    case "website": {
      const u = a && s3url(a);
      if (!u) return usageError("the following arguments are required: paths");
      try {
        const index = o.str("index-document");
        return op("PutBucketWebsite", () => {
          const bucket = cloud.bucket(u[1]);
          if (!index) throw new CloudError("InvalidArgument", "A value for IndexDocument Suffix must be provided if RedirectAllRequestsTo is empty");
          bucket.website = { index, error: o.str("error-document") };
        }) ?? ok();
      } catch (e) { if (e instanceof ArgError) return usageError(e.message); throw e; }
    }
    case "cp":
    case "sync":
    case "mv": {
      if (!a || !b) return usageError("the following arguments are required: paths");
      const src = s3url(a), dst = s3url(b);
      const fs = ctx.m.fs;
      // local -> s3
      if (!src && dst) {
        const from = ctx.abs(a);
        if (!fs.exists(from)) return { out: "", err: `\nThe user-provided path ${a} does not exist.\n`, code: 255 };
        const recursive = sub === "sync" || o.has("recursive");
        const files = fs.isDir(from)
          ? (recursive ? fs.descendants(from).filter((f) => !fs.isDir(f)).sort() : [])
          : [from];
        if (fs.isDir(from) && !recursive) return { out: "", err: `\nupload failed: ${a} to ${b} [Errno 21] Is a directory: '${from}'\n`, code: 1 };
        const r = op("PutObject", () => {
          const bucket = cloud.bucket(dst[1]);
          const base = dst[2];
          const wanted = new Set<string>();
          for (const f of files) {
            const rel = fs.isDir(from) ? f.slice(from.length + 1) : f.slice(f.lastIndexOf("/") + 1);
            const key = fs.isDir(from) ? `${base ? base.replace(/\/?$/, "/") : ""}${rel}` : (base && !base.endsWith("/") ? base : `${base}${rel}`);
            wanted.add(key);
            const body = fs.read(f, ctx.actor);
            if (sub === "sync" && bucket.objects.get(key)?.body === body) continue;
            cloud.putObject(dst[1], key, body, o.str("content-type") ?? typeOf(key));
            // as aws-cli prints it: "site/index.html" for a folder, "./index.html" for a bare file name
            const shown = fs.isDir(from) ? `${a.replace(/\/$/, "")}/${rel}` : a.includes("/") ? a : `./${a}`;
            lines.push(`upload: ${shown} to s3://${dst[1]}/${key}\n`);
          }
          if (sub === "sync" && o.has("delete")) {
            for (const k of [...bucket.objects.keys()]) {
              if (k.startsWith(base) && !wanted.has(k)) { bucket.objects.delete(k); lines.push(`delete: s3://${dst[1]}/${k}\n`); }
            }
          }
          if (sub === "mv") for (const f of files) fs.remove(f, ctx.actor);
        }, sub === "sync" ? undefined : `upload failed: ${a} to ${b}`);
        return r ?? ok(lines.join(""));
      }
      // s3 -> local
      if (src && !dst) {
        const r = op("GetObject", () => {
          const bucket = cloud.bucket(src[1]);
          const keys = sub === "sync" || o.has("recursive")
            ? [...bucket.objects.keys()].filter((k) => k.startsWith(src[2])).sort()
            : [cloud.getObject(src[1], src[2]).key];
          const to = ctx.abs(b);
          for (const k of keys) {
            const rel = sub === "sync" || o.has("recursive") ? k.slice(src[2].length).replace(/^\//, "") : k.slice(k.lastIndexOf("/") + 1);
            const path = sub === "sync" || o.has("recursive") || fs.isDir(to) || b.endsWith("/") ? `${to.replace(/\/$/, "")}/${rel}` : to;
            const dir = path.slice(0, path.lastIndexOf("/"));
            if (!fs.exists(dir)) fs.mkdir(dir, ctx.actor, { parents: true });
            fs.write(path, bucket.objects.get(k)!.body, ctx.actor);
            lines.push(`download: s3://${src[1]}/${k} to ${b.replace(/\/$/, "")}${path === to ? "" : `/${rel}`}\n`);
          }
        }, sub === "sync" ? undefined : `download failed: ${a} to ${b}`);
        return r ?? ok(lines.join(""));
      }
      if (src && dst) {
        const r = op("CopyObject", () => {
          const obj = cloud.getObject(src[1], src[2]);
          const key = !dst[2] || dst[2].endsWith("/") ? `${dst[2]}${src[2].slice(src[2].lastIndexOf("/") + 1)}` : dst[2];
          cloud.putObject(dst[1], key, obj.body, obj.contentType);
          lines.push(`copy: ${a} to s3://${dst[1]}/${key}\n`);
        }, `copy failed: ${a} to ${b}`);
        return r ?? ok(lines.join(""));
      }
      return usageError("Invalid argument type: both paths are local. Use cp for files on this machine.");
    }
    default:
      return usageError(`argument subcommand: Invalid choice: '${sub ?? ""}'. This lab supports: ls, mb, rb, cp, sync, mv, rm, website`);
  }
}

// ---------------------------------------------------------------- low-level services

type Op = (o: Opts, cloud: MockCloud, ctx: Ctx, p: Parsed) => unknown;
/** CLI name -> [API operation name, handler]. */
type Service = Record<string, [string, Op]>;

const bool = (v: unknown) => v === true || v === "true";

const S3API: Service = {
  "list-buckets": ["ListBuckets", (_o, c) => ({
    Buckets: [...c.buckets.values()].map((b) => ({ Name: b.name, CreationDate: iso(b.createdAt) })),
    Owner: { DisplayName: "irep-lab", ID: "75aa57f09aa0c8caeab4f8c24e99d10f8e7faeebf76c078efc7c6caea54ba06a" },
  })],
  "create-bucket": ["CreateBucket", (o, c) => { const n = o.need("bucket"); c.createBucket(n); return { Location: `http://${n}.s3.localhost.localstack.cloud:4566/` }; }],
  "delete-bucket": ["DeleteBucket", (o, c) => { c.deleteBucket(o.need("bucket")); }],
  "head-bucket": ["HeadBucket", (o, c) => { c.bucket(o.need("bucket")); return { BucketRegion: REGION, AccessPointAlias: false }; }],
  "put-public-access-block": ["PutPublicAccessBlock", (o, c) => {
    const cfg = o.struct("public-access-block-configuration")!;
    c.setPublicAccessBlock(o.need("bucket"), { BlockPublicAcls: bool(cfg.BlockPublicAcls), IgnorePublicAcls: bool(cfg.IgnorePublicAcls), BlockPublicPolicy: bool(cfg.BlockPublicPolicy), RestrictPublicBuckets: bool(cfg.RestrictPublicBuckets) });
  }],
  "get-public-access-block": ["GetPublicAccessBlock", (o, c) => {
    const b = c.bucket(o.need("bucket"));
    if (!b.publicAccessBlock) throw new CloudError("NoSuchPublicAccessBlockConfiguration", "The public access block configuration was not found", 404);
    return { PublicAccessBlockConfiguration: b.publicAccessBlock };
  }],
  "delete-public-access-block": ["DeletePublicAccessBlock", (o, c) => { c.bucket(o.need("bucket")).publicAccessBlock = undefined; }],
  "put-bucket-versioning": ["PutBucketVersioning", (o, c) => {
    const status = o.struct("versioning-configuration")!.Status;
    if (status !== "Enabled" && status !== "Suspended") throw new CloudError("MalformedXML", "The XML you provided was not well-formed or did not validate against our published schema");
    c.bucket(o.need("bucket")).versioning = status;
  }],
  "get-bucket-versioning": ["GetBucketVersioning", (o, c) => { const v = c.bucket(o.need("bucket")).versioning; return v ? { Status: v } : {}; }],
  "put-bucket-encryption": ["PutBucketEncryption", (o, c) => {
    const cfg = o.struct("server-side-encryption-configuration")! as { Rules?: { ApplyServerSideEncryptionByDefault?: { SSEAlgorithm?: string } }[] };
    const alg = cfg.Rules?.[0]?.ApplyServerSideEncryptionByDefault?.SSEAlgorithm;
    if (alg !== "AES256" && alg !== "aws:kms") throw new CloudError("MalformedXML", "The XML you provided was not well-formed or did not validate against our published schema");
    c.bucket(o.need("bucket")).encryption = alg;
  }],
  "get-bucket-encryption": ["GetBucketEncryption", (o, c) => {
    const e = c.bucket(o.need("bucket")).encryption;
    if (!e) throw new CloudError("ServerSideEncryptionConfigurationNotFoundError", "The server side encryption configuration was not found", 404);
    return { ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: e }, BucketKeyEnabled: false }] } };
  }],
  "delete-bucket-encryption": ["DeleteBucketEncryption", (o, c) => { c.bucket(o.need("bucket")).encryption = undefined; }],
  "put-bucket-lifecycle-configuration": ["PutBucketLifecycleConfiguration", (o, c) => {
    const cfg = o.struct("lifecycle-configuration")! as { Rules?: Record<string, unknown>[] };
    if (!Array.isArray(cfg.Rules)) throw new CloudError("MalformedXML", "The XML you provided was not well-formed or did not validate against our published schema");
    c.setLifecycle(o.need("bucket"), cfg.Rules.map(lifecycleRule));
  }],
  "get-bucket-lifecycle-configuration": ["GetBucketLifecycleConfiguration", (o, c) => {
    const rules = c.bucket(o.need("bucket")).lifecycle;
    if (!rules?.length) throw new CloudError("NoSuchLifecycleConfiguration", "The lifecycle configuration does not exist", 404);
    return { Rules: rules.map((r) => ({ ...(r.ID ? { ID: r.ID } : {}), Filter: { Prefix: r.Prefix ?? "" }, Status: r.Status, ...(r.Transitions.length ? { Transitions: r.Transitions } : {}), ...(r.ExpirationDays ? { Expiration: { Days: r.ExpirationDays } } : {}) })) };
  }],
  "delete-bucket-lifecycle": ["DeleteBucketLifecycle", (o, c) => { c.bucket(o.need("bucket")).lifecycle = undefined; }],
  "put-bucket-policy": ["PutBucketPolicy", (o, c) => { c.putBucketPolicy(o.need("bucket"), o.need("policy")); }],
  "get-bucket-policy": ["GetBucketPolicy", (o, c) => {
    const p = c.bucket(o.need("bucket")).policy;
    if (!p) throw new CloudError("NoSuchBucketPolicy", "The bucket policy does not exist", 404);
    return { Policy: JSON.stringify(JSON.parse(p)) };
  }],
  "delete-bucket-policy": ["DeleteBucketPolicy", (o, c) => { c.bucket(o.need("bucket")).policy = undefined; }],
  "get-bucket-policy-status": ["GetBucketPolicyStatus", (o, c) => {
    const b = c.bucket(o.need("bucket"));
    if (!b.policy) throw new CloudError("NoSuchBucketPolicy", "The bucket policy does not exist", 404);
    const st = parsePolicy(b.policy);
    return { PolicyStatus: { IsPublic: typeof st !== "string" && MockCloud.policyIsPublic(st) && !b.publicAccessBlock?.RestrictPublicBuckets } };
  }],
  "put-bucket-ownership-controls": ["PutBucketOwnershipControls", (o, c) => {
    const cfg = o.struct("ownership-controls")! as { Rules?: { ObjectOwnership?: string }[] };
    const own = cfg.Rules?.[0]?.ObjectOwnership;
    if (own !== "BucketOwnerEnforced" && own !== "BucketOwnerPreferred" && own !== "ObjectWriter") throw new CloudError("MalformedXML", "The XML you provided was not well-formed or did not validate against our published schema");
    c.bucket(o.need("bucket")).ownership = own;
  }],
  "get-bucket-ownership-controls": ["GetBucketOwnershipControls", (o, c) => ({ OwnershipControls: { Rules: [{ ObjectOwnership: c.bucket(o.need("bucket")).ownership }] } })],
  "put-bucket-acl": ["PutBucketAcl", (o, c) => { c.putBucketAcl(o.need("bucket"), o.need("acl")); }],
  "get-bucket-acl": ["GetBucketAcl", (o, c) => {
    const b = c.bucket(o.need("bucket"));
    const owner = { DisplayName: "irep-lab", ID: "75aa57f09aa0c8caeab4f8c24e99d10f8e7faeebf76c078efc7c6caea54ba06a" };
    return {
      Owner: owner,
      Grants: [{ Grantee: { ...owner, Type: "CanonicalUser" }, Permission: "FULL_CONTROL" },
        ...(b.acl === "public-read" ? [{ Grantee: { Type: "Group", URI: "http://acs.amazonaws.com/groups/global/AllUsers" }, Permission: "READ" }] : [])],
    };
  }],
  "put-bucket-website": ["PutBucketWebsite", (o, c) => {
    const cfg = o.struct("website-configuration")! as { IndexDocument?: { Suffix?: string }; ErrorDocument?: { Key?: string } };
    if (!cfg.IndexDocument?.Suffix) throw new CloudError("InvalidArgument", "A value for IndexDocument Suffix must be provided if RedirectAllRequestsTo is empty");
    c.bucket(o.need("bucket")).website = { index: cfg.IndexDocument.Suffix, error: cfg.ErrorDocument?.Key };
  }],
  "get-bucket-website": ["GetBucketWebsite", (o, c) => {
    const w = c.bucket(o.need("bucket")).website;
    if (!w) throw new CloudError("NoSuchWebsiteConfiguration", "The specified bucket does not have a website configuration", 404);
    return { IndexDocument: { Suffix: w.index }, ...(w.error ? { ErrorDocument: { Key: w.error } } : {}) };
  }],
  "list-objects-v2": ["ListObjectsV2", (o, c) => {
    const b = c.bucket(o.need("bucket"));
    const prefix = o.str("prefix") ?? "";
    const objs = [...b.objects.values()].filter((x) => x.key.startsWith(prefix)).sort((x, y) => x.key.localeCompare(y.key));
    return {
      ...(objs.length ? { Contents: objs.map((x) => ({ Key: x.key, LastModified: iso(x.lastModified), ETag: `"${etag(x.body)}"`, Size: x.body.length, StorageClass: x.storageClass })) } : {}),
      RequestCharged: null, Prefix: prefix, Name: b.name, KeyCount: objs.length, MaxKeys: 1000,
    };
  }],
  "put-object": ["PutObject", (o, c, ctx) => {
    // --body is a file to upload, as in the real CLI
    let body = "";
    const file = o.str("body");
    if (file !== undefined) {
      try { body = ctx.m.fs.read(ctx.abs(file), ctx.actor); } catch { throw new ArgError(`Error parsing parameter '--body': Blob values must be a path to a file.`); }
    }
    const obj = c.putObject(o.need("bucket"), o.need("key"), body, o.str("content-type"));
    return { ETag: `"${etag(obj.body)}"`, ServerSideEncryption: c.bucket(o.need("bucket")).encryption ?? "AES256" };
  }],
  "get-object": ["GetObject", (o, c, ctx, p) => {
    const obj = c.getObject(o.need("bucket"), o.need("key"));
    const outfile = p.pos[2];
    if (!outfile) throw new ArgError("the following arguments are required: outfile");
    ctx.m.fs.write(ctx.abs(outfile), obj.body, ctx.actor);
    return { AcceptRanges: "bytes", LastModified: iso(obj.lastModified), ContentLength: obj.body.length, ETag: `"${etag(obj.body)}"`, ContentType: obj.contentType ?? "binary/octet-stream", Metadata: {} };
  }],
  "delete-object": ["DeleteObject", (o, c) => { c.bucket(o.need("bucket")).objects.delete(o.need("key")); }],
};

/** A tiny stable hash for ETags (not MD5: nothing checks it in the lab). */
function etag(body: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < body.length; i++) { h1 = Math.imul(h1 ^ body.charCodeAt(i), 16777619); h2 = Math.imul(h2 ^ body.charCodeAt(i), 2246822519); }
  return [h1, h2, h1 ^ h2, h2 + h1].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

function lifecycleRule(r: Record<string, unknown>): LifecycleRule {
  const transitions = (Array.isArray(r.Transitions) ? r.Transitions : r.Transition ? [r.Transition] : []) as { Days?: number; StorageClass?: string }[];
  const filter = r.Filter as { Prefix?: string } | undefined;
  return {
    ID: r.ID as string | undefined,
    Status: r.Status as "Enabled" | "Disabled",
    Prefix: filter?.Prefix ?? (r.Prefix as string | undefined),
    Transitions: transitions.map((t) => ({ Days: Number(t.Days ?? 0), StorageClass: String(t.StorageClass ?? "") })),
    ExpirationDays: (r.Expiration as { Days?: number } | undefined)?.Days,
  };
}

const userJson = (c: MockCloud, name: string) => {
  const u = c.user(name);
  return { Path: "/", UserName: u.name, UserId: u.userId, Arn: c.userArn(u.name), CreateDate: iso(u.createdAt) };
};

const IAM: Service = {
  "create-user": ["CreateUser", (o, c) => { c.createUser(o.need("user-name")); return { User: userJson(c, o.need("user-name")) }; }],
  "get-user": ["GetUser", (o, c) => ({ User: userJson(c, o.need("user-name")) })],
  "list-users": ["ListUsers", (_o, c) => ({ Users: [...c.users.keys()].sort().map((n) => userJson(c, n)) })],
  "delete-user": ["DeleteUser", (o, c) => { c.deleteUser(o.need("user-name")); }],
  "attach-user-policy": ["AttachUserPolicy", (o, c) => { c.attachUserPolicy(o.need("user-name"), o.need("policy-arn")); }],
  "detach-user-policy": ["DetachUserPolicy", (o, c) => { c.detachUserPolicy(o.need("user-name"), o.need("policy-arn")); }],
  "list-attached-user-policies": ["ListAttachedUserPolicies", (o, c) => ({
    AttachedPolicies: [...c.user(o.need("user-name")).attached].map((arn) => ({ PolicyName: arn.slice(arn.lastIndexOf("/") + 1), PolicyArn: arn })),
  })],
  "put-user-policy": ["PutUserPolicy", (o, c) => { c.putUserPolicy(o.need("user-name"), o.need("policy-name"), o.need("policy-document")); }],
  "get-user-policy": ["GetUserPolicy", (o, c) => {
    const doc = c.user(o.need("user-name")).inline.get(o.need("policy-name"));
    if (doc === undefined) throw new CloudError("NoSuchEntity", `The user policy with name ${o.need("policy-name")} cannot be found.`, 404);
    return { UserName: o.need("user-name"), PolicyName: o.need("policy-name"), PolicyDocument: JSON.parse(doc) as unknown };
  }],
  "list-user-policies": ["ListUserPolicies", (o, c) => ({ PolicyNames: [...c.user(o.need("user-name")).inline.keys()] })],
  "delete-user-policy": ["DeleteUserPolicy", (o, c) => { c.deleteUserPolicy(o.need("user-name"), o.need("policy-name")); }],
  "create-policy": ["CreatePolicy", (o, c) => {
    const p = c.createPolicy(o.need("policy-name"), o.need("policy-document"));
    return { Policy: { PolicyName: p.name, PolicyId: `ANPA${etag(p.arn).slice(0, 17).toUpperCase()}`, Arn: p.arn, Path: "/", DefaultVersionId: "v1", AttachmentCount: 0, PermissionsBoundaryUsageCount: 0, IsAttachable: true, CreateDate: iso(p.createdAt), UpdateDate: iso(p.createdAt) } };
  }],
  "list-policies": ["ListPolicies", (o, c) => {
    const local = [...c.policies.values()].map((p) => ({ PolicyName: p.name, Arn: p.arn, DefaultVersionId: "v1", IsAttachable: true }));
    const aws = ["AdministratorAccess", "AmazonS3FullAccess", "AmazonS3ReadOnlyAccess", "ReadOnlyAccess", "AmazonDynamoDBFullAccess", "AWSLambdaBasicExecutionRole"]
      .map((n) => ({ PolicyName: n, Arn: awsPolicyArn(n), DefaultVersionId: "v1", IsAttachable: true }));
    return { Policies: o.str("scope") === "Local" ? local : o.str("scope") === "AWS" ? aws : [...aws, ...local] };
  }],
  "simulate-principal-policy": ["SimulatePrincipalPolicy", (o, c) => {
    const arn = o.need("policy-source-arn");
    const user = /^arn:aws:iam::\d{12}:user\/(.+)$/.exec(arn)?.[1];
    if (!user) throw new CloudError("InvalidInput", `Invalid ARN: ${arn}. This lab simulates users only.`);
    const actions = o.list("action-names");
    if (!actions.length) throw new ArgError("the following arguments are required: --action-names");
    const resources = o.list("resource-arns").length ? o.list("resource-arns") : ["*"];
    return {
      EvaluationResults: actions.flatMap((a) => resources.map((r) => ({
        EvalActionName: a, EvalResourceName: r, EvalDecision: c.simulate(user, a, r), MatchedStatements: [], MissingContextValues: [],
      }))),
    };
  }],
};

/** DynamoDB's shorthand lists: `AttributeName=email,AttributeType=S`. */
const shorthandList = (o: Opts, name: string) => o.list(name).flatMap((v) => {
  const s = structOf(name, v);
  return Array.isArray(s) ? (s as Record<string, unknown>[]) : [s];
});

const tableJson = (c: MockCloud, name: string) => {
  const t = c.table(name);
  return {
    AttributeDefinitions: [{ AttributeName: t.hashKey, AttributeType: t.hashType }],
    TableName: t.name, KeySchema: [{ AttributeName: t.hashKey, KeyType: "HASH" }, ...(t.rangeKey ? [{ AttributeName: t.rangeKey, KeyType: "RANGE" }] : [])],
    TableStatus: "ACTIVE", CreationDateTime: iso(t.createdAt), ItemCount: t.items.length,
    TableArn: `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${t.name}`, BillingModeSummary: { BillingMode: t.billing },
  };
};

const DYNAMODB: Service = {
  "create-table": ["CreateTable", (o, c) => {
    const name = o.need("table-name");
    const attrs = shorthandList(o, "attribute-definitions");
    const keys = shorthandList(o, "key-schema");
    if (!keys.length) throw new ArgError("the following arguments are required: --key-schema");
    const hash = keys.find((k) => k.KeyType === "HASH");
    if (!hash) throw new CloudError("ValidationException", "1 validation error detected: Invalid KeySchema: Some index key attribute have no definition");
    const type = attrs.find((a) => a.AttributeName === hash.AttributeName)?.AttributeType;
    if (!type) throw new CloudError("ValidationException", "One or more parameter values were invalid: Some index key attributes are not defined in AttributeDefinitions. Keys: [" + String(hash.AttributeName) + "], AttributeDefinitions: []");
    const billing = o.str("billing-mode") ?? "PROVISIONED";
    if (billing === "PROVISIONED" && !o.has("provisioned-throughput")) throw new CloudError("ValidationException", "One or more parameter values were invalid: ReadCapacityUnits and WriteCapacityUnits must both be specified when BillingMode is PROVISIONED");
    c.createTable({ name, hashKey: String(hash.AttributeName), hashType: String(type), rangeKey: keys.find((k) => k.KeyType === "RANGE")?.AttributeName as string | undefined, billing });
    return { TableDescription: { ...tableJson(c, name), TableStatus: "CREATING" } };
  }],
  "describe-table": ["DescribeTable", (o, c) => ({ Table: tableJson(c, o.need("table-name")) })],
  "list-tables": ["ListTables", (_o, c) => ({ TableNames: [...c.tables.keys()].sort() })],
  "delete-table": ["DeleteTable", (o, c) => { const d = tableJson(c, o.need("table-name")); c.tables.delete(o.need("table-name")); return { TableDescription: { ...d, TableStatus: "DELETING" } }; }],
  "put-item": ["PutItem", (o, c) => { c.putItem(o.need("table-name"), o.struct("item")! as Record<string, Record<string, unknown>>); }],
  "get-item": ["GetItem", (o, c) => {
    const t = c.table(o.need("table-name"));
    const key = o.struct("key")!;
    const item = t.items.find((i) => JSON.stringify(i[t.hashKey]) === JSON.stringify(key[t.hashKey]));
    return item ? { Item: item } : {};
  }],
  scan: ["Scan", (o, c) => { const t = c.table(o.need("table-name")); return { Items: t.items, Count: t.items.length, ScannedCount: t.items.length, ConsumedCapacity: null }; }],
};

const fnJson = (c: MockCloud, name: string) => {
  const f = c.fn(name);
  const size = Object.values(f.code).reduce((n, s) => n + s.length, 0);
  return {
    FunctionName: f.name, FunctionArn: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${f.name}`, Runtime: f.runtime, Role: f.role, Handler: f.handler,
    CodeSize: size, Description: "", Timeout: 3, MemorySize: 128, LastModified: iso(f.createdAt).replace("+00:00", ".000+0000"),
    Version: "$LATEST", State: "Active", PackageType: "Zip", Architectures: ["x86_64"],
  };
};

const LAMBDA: Service = {
  "create-function": ["CreateFunction", (o, c) => {
    const name = o.need("function-name");
    const runtime = o.need("runtime");
    const handler = o.need("handler");
    const role = o.need("role");
    const zipArg = o.need("zip-file");
    const bytes = Uint8Array.from(zipArg, (ch) => ch.charCodeAt(0) & 0xff);
    const files = readZip(bytes);
    if (!files) throw new CloudError("InvalidParameterValueException", "Could not unzip uploaded file. Please check your file, then try to upload again.");
    c.createFunction({ name, runtime, handler, role, code: files });
    return { ...fnJson(c, name), State: "Pending" };
  }],
  "get-function": ["GetFunction", (o, c) => ({ Configuration: fnJson(c, o.need("function-name")) })],
  "list-functions": ["ListFunctions", (_o, c) => ({ Functions: [...c.functions.keys()].sort().map((n) => fnJson(c, n)) })],
  "delete-function": ["DeleteFunction", (o, c) => { c.fn(o.need("function-name")); c.functions.delete(o.need("function-name")); }],
  invoke: ["Invoke", (o, c, ctx, p) => {
    const outfile = p.pos[2];
    if (!outfile) throw new ArgError("the following arguments are required: outfile");
    const r = c.invoke(o.need("function-name"));
    ctx.m.fs.write(ctx.abs(outfile), r.payload, ctx.actor);
    return { StatusCode: 200, ...(r.error ? { FunctionError: r.error } : {}), ExecutedVersion: "$LATEST" };
  }],
  "create-function-url-config": ["CreateFunctionUrlConfig", (o, c) => {
    const name = o.need("function-name");
    const auth = o.need("auth-type");
    if (auth !== "NONE" && auth !== "AWS_IAM") throw new CloudError("ValidationException", `1 validation error detected: Value '${auth}' at 'authType' failed to satisfy constraint: Member must satisfy enum value set: [NONE, AWS_IAM]`);
    const url = c.createFunctionUrl(name, auth);
    return { FunctionUrl: url, FunctionArn: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${name}`, AuthType: auth, CreationTime: iso(c.fn(name).createdAt) };
  }],
  "get-function-url-config": ["GetFunctionUrlConfig", (o, c) => {
    const f = c.fn(o.need("function-name"));
    if (!f.url) throw new CloudError("ResourceNotFoundException", "The resource you requested does not exist.", 404);
    return { FunctionUrl: c.functionUrl(f), FunctionArn: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${f.name}`, AuthType: f.url.authType };
  }],
};

/** The lab's default VPC: three subnets, one per zone of ap-south-1. */
export const DEFAULT_VPC = "vpc-0a7f3c9e1b2d4f601";
export const DEFAULT_SUBNETS = [
  { id: "subnet-0c1d2e3f4a5b60711", az: "ap-south-1a", cidr: "172.31.32.0/20" },
  { id: "subnet-0c1d2e3f4a5b60722", az: "ap-south-1b", cidr: "172.31.0.0/20" },
  { id: "subnet-0c1d2e3f4a5b60733", az: "ap-south-1c", cidr: "172.31.16.0/20" },
];

const natJson = (g: { id: string; subnetId: string; allocationId?: string; createdAt: number }, state = "available") => ({
  CreateTime: iso(g.createdAt), NatGatewayAddresses: g.allocationId ? [{ AllocationId: g.allocationId }] : [], NatGatewayId: g.id, State: state,
  SubnetId: g.subnetId, VpcId: DEFAULT_VPC, ConnectivityType: "public",
});

const EC2: Service = {
  "describe-vpcs": ["DescribeVpcs", () => ({ Vpcs: [{ CidrBlock: "172.31.0.0/16", VpcId: DEFAULT_VPC, State: "available", IsDefault: true }] })],
  "describe-subnets": ["DescribeSubnets", () => ({
    Subnets: DEFAULT_SUBNETS.map((s) => ({ AvailabilityZone: s.az, CidrBlock: s.cidr, SubnetId: s.id, VpcId: DEFAULT_VPC, State: "available", DefaultForAz: true, MapPublicIpOnLaunch: true })),
  })],
  "create-nat-gateway": ["CreateNatGateway", (o, c) => ({ NatGateway: natJson(c.createNatGateway(o.need("subnet-id"), o.str("allocation-id")), "pending") })],
  "describe-nat-gateways": ["DescribeNatGateways", (_o, c) => ({ NatGateways: [...c.natGateways.values()].map((g) => natJson(g)) })],
  "delete-nat-gateway": ["DeleteNatGateway", (o, c) => { const id = o.need("nat-gateway-id"); c.deleteNatGateway(id); return { NatGatewayId: id }; }],
};

const STS: Service = {
  "get-caller-identity": ["GetCallerIdentity", () => ({ UserId: ACCOUNT, Account: ACCOUNT, Arn: `arn:aws:iam::${ACCOUNT}:root` })],
};

const SERVICES: Record<string, Service> = { s3api: S3API, iam: IAM, dynamodb: DYNAMODB, lambda: LAMBDA, ec2: EC2, sts: STS };

export const aws: Command = (ctx) => {
  const cloud = ctx.m.cloud;
  if (!cloud) return fail("aws: this lab has no cloud. Open the Cloud lab to use the aws CLI.", 1);
  const p = parse(ctx.args.slice(1));
  if (typeof p === "string") return usageError(p);
  if (p.o.has("version") || p.pos[0] === "--version") return ok(`${VERSION}\n`);
  const region = p.o.get("region");
  if (typeof region === "string" && region !== REGION) {
    return { out: "", err: `\nCould not connect to the endpoint URL: "http://localhost:4566/" (region ${region}): this lab's cloud runs in ${REGION} only.\n`, code: 255 };
  }
  const [service, sub] = p.pos;
  if (!service) return usageError("the following arguments are required: command");
  if (service === "help" || sub === "help") return ok(`This lab's aws CLI talks to the lab's own cloud (${REGION}). Services: s3, s3api, iam, dynamodb, lambda, ec2, sts.\nTry: aws s3 ls, aws iam list-users, aws dynamodb list-tables\n`);
  if (service === "configure") {
    if (sub === "list") {
      return ok(["      Name                    Value             Type    Location", "      ----                    -----             ----    --------",
        "   profile                <not set>             None    None", "access_key     ****************0000              env    ", "secret_key     ****************0000              env    ",
        `    region               ${REGION}              env    ['AWS_REGION', 'AWS_DEFAULT_REGION']`].join("\n") + "\n");
    }
    return ok("This lab's keys are set for you (see the Credentials tab). Nothing to configure.\n");
  }
  if (service === "s3") {
    try { return s3(ctx, cloud, p); } catch (e) { if (e instanceof ArgError) return usageError(e.message); throw e; }
  }
  const svc = SERVICES[service];
  if (!svc) return usageError(`argument command: Invalid choice: '${service}'. This lab supports: s3, s3api, iam, dynamodb, lambda, ec2, sts, configure`);
  const entry = sub ? svc[sub] : undefined;
  if (!entry) return usageError(`argument operation: Invalid choice: '${sub ?? ""}'. This lab supports: ${Object.keys(svc).join(", ")}`);
  const [op, fn] = entry;
  try {
    return print(p, fn(new Opts(ctx, p.o), cloud, ctx, p));
  } catch (e) {
    if (e instanceof ArgError) return e.message.startsWith("Error parsing") || e.message.startsWith("Unable") ? { out: "", err: `\n${e.message}\n`, code: 252 } : usageError(e.message);
    if (e instanceof CloudError) return awsError(op, e);
    throw e;
  }
};

/** `zip [-r] out.zip files...`: stored entries, so Lambda (and `unzip -l` in the real lab) can read them. */
export const zip: Command = (ctx) => {
  const args = ctx.args.slice(1).filter((a) => !a.startsWith("-"));
  const recursive = ctx.args.includes("-r");
  const [out, ...inputs] = args;
  if (!out || !inputs.length) return fail("zip error: Nothing to do! (try: zip -r function.zip app.py)", 12);
  const fs = ctx.m.fs;
  const entries: { path: string; content: string }[] = [];
  const lines: string[] = [];
  for (const rel of inputs) {
    const abs = ctx.abs(rel);
    if (!fs.exists(abs)) return fail(`\tzip warning: name not matched: ${rel}\n\nzip error: Nothing to do! (${out})`, 12);
    if (fs.isDir(abs)) {
      if (!recursive) { lines.push(`  adding: ${rel.replace(/\/?$/, "/")} (stored 0%)\n`); continue; }
      for (const f of fs.descendants(abs).filter((x) => !fs.isDir(x)).sort()) {
        const name = `${rel.replace(/\/$/, "")}/${f.slice(abs.length + 1)}`;
        entries.push({ path: name, content: fs.read(f, ctx.actor) });
        lines.push(`  adding: ${name} (stored 0%)\n`);
      }
    } else {
      entries.push({ path: rel.replace(/^\.\//, ""), content: fs.read(abs, ctx.actor) });
      lines.push(`  adding: ${rel.replace(/^\.\//, "")} (stored 0%)\n`);
    }
  }
  const bytes = makeZip(entries);
  fs.write(ctx.abs(out.endsWith(".zip") ? out : `${out}.zip`), Array.from(bytes, (b) => String.fromCharCode(b)).join(""), ctx.actor);
  return ok(lines.join(""));
};

export const CLOUD_COMMANDS: Record<string, Command> = { aws, zip, terraform };
