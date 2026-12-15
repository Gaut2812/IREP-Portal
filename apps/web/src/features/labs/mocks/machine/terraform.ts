/**
 * The Cloud lab's `terraform` (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §2.2, §6) on the mock cloud: a small
 * HCL parser (blocks, attributes, strings with `${}` interpolation, heredocs, lists, objects, references,
 * `jsonencode`, `file`, `var.`, `local.`), and `init`, `validate`, `plan`, `apply`, `destroy`, `show`, `state list`,
 * `output`, `fmt` and `version` with Terraform 1.10's output and error boxes. State lives in `terraform.tfstate`
 * next to the configuration, as with the local backend; resources deleted outside Terraform are planned again.
 *
 * Resource types: the S3 bucket and its settings (public access block, versioning, encryption, lifecycle, website,
 * policy, ACL, objects), DynamoDB tables, IAM users, roles, policies and attachments, Lambda functions and function
 * URLs, and NAT gateways. `apply` asks for "yes" (piped: `echo yes | terraform apply`) unless `-auto-approve`.
 */
import { ACCOUNT, CloudError, type LifecycleRule, type MockCloud, REGION } from "./cloud";
import { readZip } from "../zip";
import { type Command, type Ctx, ok, type Result } from "./shell";

const TF_VERSION = "1.10.3";
const AWS_PROVIDER = "5.80.0";

// ---------------------------------------------------------------- HCL

type Expr =
  | { k: "lit"; v: unknown }
  | { k: "tmpl"; parts: (string | Expr)[] }
  | { k: "ref"; path: string[] }
  | { k: "list"; items: Expr[] }
  | { k: "obj"; entries: [string, Expr][] }
  | { k: "call"; name: string; args: Expr[] };
interface Body { attrs: Map<string, { e: Expr; line: number }>; blocks: Block[] }
interface Block { type: string; labels: string[]; body: Body; line: number; file: string }

export class HclError extends Error {
  constructor(readonly summary: string, readonly detail: string, readonly file: string, readonly line: number) { super(summary); }
}

/** Parses one .tf file into its top-level blocks. */
export function parseHcl(src: string, file: string): Block[] {
  let i = 0;
  const lineAt = (p: number) => src.slice(0, p).split("\n").length;
  const err = (summary: string, detail: string): never => { throw new HclError(summary, detail, file, lineAt(i)); };
  const skip = (newlines: boolean) => {
    for (;;) {
      const c = src[i];
      if (c === " " || c === "\t" || c === "\r" || (newlines && c === "\n")) { i++; continue; }
      if (c === "#" || (c === "/" && src[i + 1] === "/")) { while (i < src.length && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
      return;
    }
  };
  const ident = () => {
    const m = /^[A-Za-z_][\w-]*/.exec(src.slice(i));
    if (!m) return undefined;
    i += m[0].length;
    return m[0];
  };
  const str = (): Expr => {
    i++;   // opening quote
    const parts: (string | Expr)[] = [];
    let buf = "";
    for (;;) {
      if (i >= src.length || src[i] === "\n") err("Unterminated template string", "No closing marker was found for the string.");
      const c = src[i];
      if (c === '"') { i++; break; }
      if (c === "\\") { const n = src[i + 1]; buf += n === "n" ? "\n" : n === "t" ? "\t" : n; i += 2; continue; }
      if (c === "$" && src[i + 1] === "{") {
        if (buf) parts.push(buf);
        buf = "";
        i += 2;
        skip(true);
        parts.push(expr());
        skip(true);
        if (src[i] !== "}") err("Invalid template interpolation", "Expected a closing brace to end the interpolation expression.");
        i++;
        continue;
      }
      buf += c;
      i++;
    }
    if (buf || !parts.length) parts.push(buf);
    return parts.length === 1 && typeof parts[0] === "string" ? { k: "lit", v: parts[0] } : { k: "tmpl", parts };
  };
  const heredoc = (): Expr => {
    const m = /^<<(-?)([A-Za-z_]\w*)[ \t]*\r?\n/.exec(src.slice(i));
    if (!m) return err("Invalid expression", "Expected the start of an expression, but found an invalid expression token.");
    i += m[0].length;
    const lines: string[] = [];
    for (;;) {
      if (i >= src.length) err("Unterminated template string", `No closing marker was found for the heredoc ${m[2]}.`);
      const end = src.indexOf("\n", i);
      const line = src.slice(i, end < 0 ? src.length : end).replace(/\r$/, "");
      i = end < 0 ? src.length : end + 1;
      if (line.trim() === m[2]) break;
      lines.push(line);
    }
    let text = lines.join("\n") + "\n";
    if (m[1]) {
      const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
      text = lines.map((l) => l.slice(pad)).join("\n") + "\n";
    }
    return { k: "lit", v: text };
  };
  const primary = (): Expr => {
    skip(false);
    const c = src[i];
    if (c === '"') return str();
    if (c === "<" && src[i + 1] === "<") return heredoc();
    if (c === "[") {
      i++;
      const items: Expr[] = [];
      for (;;) {
        skip(true);
        if (src[i] === "]") { i++; break; }
        items.push(expr());
        skip(true);
        if (src[i] === ",") i++;
        else if (src[i] !== "]") err("Missing item separator", "Expected a comma to mark the beginning of the next item.");
      }
      return { k: "list", items };
    }
    if (c === "{") {
      i++;
      const entries: [string, Expr][] = [];
      for (;;) {
        skip(true);
        if (src[i] === "}") { i++; break; }
        const key = src[i] === '"' ? String((str() as { v: unknown }).v) : ident() ?? err("Invalid object key", "Expected an attribute name or a quoted key.");
        skip(false);
        if (src[i] !== "=" && src[i] !== ":") err("Missing key/value separator", "Expected an equals sign (\"=\") to mark the beginning of the attribute value.");
        i++;
        entries.push([key, expr()]);
        skip(false);
        if (src[i] === ",") i++;
      }
      return { k: "obj", entries };
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num) { i += num[0].length; return { k: "lit", v: Number(num[0]) }; }
    const id = ident();
    if (!id) return err("Invalid expression", "Expected the start of an expression, but found an invalid expression token.");
    if (id === "true" || id === "false") return { k: "lit", v: id === "true" };
    if (id === "null") return { k: "lit", v: null };
    if (src[i] === "(") {
      i++;
      const args: Expr[] = [];
      for (;;) {
        skip(true);
        if (src[i] === ")") { i++; break; }
        args.push(expr());
        skip(true);
        if (src[i] === ",") i++;
      }
      return { k: "call", name: id, args };
    }
    const path = [id];
    while (src[i] === "." || src[i] === "[") {
      if (src[i] === ".") {
        i++;
        const name = ident();
        if (name) { path.push(name); continue; }
        const digits = /^\d+/.exec(src.slice(i))?.[0];
        if (!digits) err("Invalid attribute name", "An attribute name is required after a dot.");
        path.push(digits!);
        i += digits!.length;
        continue;
      }
      const m = /^\[(\d+)\]/.exec(src.slice(i));
      if (!m) break;
      path.push(m[1]);
      i += m[0].length;
    }
    return { k: "ref", path };
  };
  const expr = (): Expr => primary();
  const body = (top: boolean): Body => {
    const b: Body = { attrs: new Map(), blocks: [] };
    for (;;) {
      skip(true);
      if (i >= src.length) { if (top) return b; err("Unclosed configuration block", "There is no closing brace for this block before the end of the file."); }
      if (src[i] === "}") { if (top) err("Argument or block definition required", "An argument or block definition is required here."); i++; return b; }
      const start = i;
      const name = ident();
      if (!name) err("Argument or block definition required", "An argument or block definition is required here.");
      skip(false);
      if (src[i] === "=") {
        i++;
        const e = expr();
        b.attrs.set(name!, { e, line: lineAt(start) });
        skip(false);
        if (src[i] !== "\n" && src[i] !== "}" && src[i] !== undefined) err("Missing newline after argument", "An argument definition must end with a newline.");
        continue;
      }
      const labels: string[] = [];
      while (src[i] === '"') { labels.push(String((str() as { v: unknown }).v)); skip(false); }
      if (src[i] !== "{") err("Invalid block definition", "Either a quoted string block label or an opening brace (\"{\") is expected here.");
      i++;
      b.blocks.push({ type: name!, labels, body: body(false), line: lineAt(start), file });
    }
  };
  return body(true).blocks;
}

// ---------------------------------------------------------------- evaluation

const UNKNOWN: unique symbol = Symbol("known after apply");
type Value = unknown;
type Cfg = Record<string, Value>;

class EvalError extends Error {}

interface Scope { resolve(path: string[]): Value; readFile(p: string): string }

function evalExpr(e: Expr, s: Scope): Value {
  switch (e.k) {
    case "lit": return e.v;
    case "list": return e.items.map((x) => evalExpr(x, s));
    case "obj": return Object.fromEntries(e.entries.map(([k, v]) => [k, evalExpr(v, s)]));
    case "ref": return s.resolve(e.path);
    case "tmpl": {
      const parts = e.parts.map((p) => (typeof p === "string" ? p : evalExpr(p, s)));
      return parts.includes(UNKNOWN) ? UNKNOWN : parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join("");
    }
    case "call": {
      const args = e.args.map((a) => evalExpr(a, s));
      if (args.includes(UNKNOWN)) return UNKNOWN;
      if (e.name === "jsonencode") return JSON.stringify(args[0]);
      if (e.name === "jsondecode") return JSON.parse(String(args[0]));
      if (e.name === "file") return s.readFile(String(args[0]));
      if (e.name === "filemd5" || e.name === "filebase64sha256") return hash(s.readFile(String(args[0])));
      if (e.name === "lower") return String(args[0]).toLowerCase();
      if (e.name === "upper") return String(args[0]).toUpperCase();
      if (e.name === "length") return Array.isArray(args[0]) ? args[0].length : String(args[0]).length;
      throw new EvalError(`Call to unknown function: There is no function named "${e.name}" in this lab's Terraform.`);
    }
  }
}

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, "0").repeat(4);
}

/** A block's body as plain values: attributes, and nested blocks as lists (Terraform's own model). */
function evalBody(b: Body, s: Scope): Cfg {
  const out: Cfg = {};
  for (const [k, { e }] of b.attrs) out[k] = evalExpr(e, s);
  for (const nb of b.blocks) {
    const list = (out[nb.type] as Cfg[] | undefined) ?? [];
    list.push(evalBody(nb.body, s));
    out[nb.type] = list;
  }
  return out;
}

// ---------------------------------------------------------------- resource types

const first = (v: Value): Cfg => (Array.isArray(v) ? (v[0] as Cfg | undefined) ?? {} : (v as Cfg | undefined) ?? {});
const str = (v: Value) => (v === undefined || v === null ? undefined : String(v));
const s3arn = (b: string) => `arn:aws:s3:::${b}`;

interface Kind {
  name: string;                      // for error messages: "S3 Bucket"
  required: string[];
  /** Attributes that force a replacement when they change. */
  identity: string[];
  /** Attributes Terraform works out (id, arn, ...): UNKNOWN until apply when they depend on the cloud. */
  computed(cfg: Cfg): Cfg;
  /** Creates (`updating` false), or updates in place (setters are idempotent). Returns attributes known only after apply. */
  apply(c: MockCloud, cfg: Cfg, ctx: Ctx, dir: string, updating: boolean): Cfg | void;
  destroy(c: MockCloud, attrs: Cfg): void;
  /** Still there (refresh): a resource deleted outside Terraform is planned again. */
  exists(c: MockCloud, attrs: Cfg): boolean;
  /** Deletion order: lower first when destroying (settings before their bucket). */
  order: number;
}

const bucketSetting = (name: string, set: (c: MockCloud, cfg: Cfg) => void, unset: (c: MockCloud, bucket: string) => void, has: (c: MockCloud, bucket: string) => boolean): Kind => ({
  name, required: ["bucket"], identity: ["bucket"], order: 1,
  computed: (cfg) => ({ id: cfg.bucket }),
  apply: (c, cfg) => set(c, cfg),
  destroy: (c, a) => { if (c.buckets.has(String(a.bucket))) unset(c, String(a.bucket)); },
  exists: (c, a) => c.buckets.has(String(a.bucket)) && has(c, String(a.bucket)),
});

const KINDS: Record<string, Kind> = {
  aws_s3_bucket: {
    name: "S3 Bucket", required: [], identity: ["bucket"], order: 3,
    computed: (cfg) => ({ id: cfg.bucket ?? UNKNOWN, arn: cfg.bucket === undefined ? UNKNOWN : s3arn(String(cfg.bucket)), bucket: cfg.bucket ?? UNKNOWN, region: REGION }),
    // creating a bucket that exists fails as on AWS (BucketAlreadyOwnedByYou): import it instead
    apply: (c, cfg, _ctx, _dir, updating) => {
      if (updating) return;
      // no name: Terraform makes one up ("terraform-" and 26 digits); deterministic here
      const name = cfg.bucket === undefined ? `terraform-${String(20261201000000 + c.buckets.size).padEnd(26, "0")}` : String(cfg.bucket);
      c.createBucket(name);
      return { id: name, bucket: name, arn: s3arn(name) };
    },
    destroy: (c, a) => { if (c.buckets.has(String(a.bucket))) c.deleteBucket(String(a.bucket), a.force_destroy === true); },
    exists: (c, a) => c.buckets.has(String(a.bucket)),
  },
  aws_s3_bucket_public_access_block: bucketSetting("S3 Bucket Public Access Block",
    (c, cfg) => c.setPublicAccessBlock(String(cfg.bucket), { BlockPublicAcls: cfg.block_public_acls === true, IgnorePublicAcls: cfg.ignore_public_acls === true, BlockPublicPolicy: cfg.block_public_policy === true, RestrictPublicBuckets: cfg.restrict_public_buckets === true }),
    (c, b) => { c.bucket(b).publicAccessBlock = undefined; }, (c, b) => !!c.bucket(b).publicAccessBlock),
  aws_s3_bucket_versioning: bucketSetting("S3 Bucket Versioning",
    (c, cfg) => {
      const status = str(first(cfg.versioning_configuration).status);
      if (status !== "Enabled" && status !== "Suspended" && status !== "Disabled") throw new CloudError("MalformedXML", "versioning_configuration.status must be Enabled, Suspended or Disabled");
      c.bucket(String(cfg.bucket)).versioning = status === "Disabled" ? undefined : status;
    },
    (c, b) => { if (c.bucket(b).versioning === "Enabled") c.bucket(b).versioning = "Suspended"; }, (c, b) => !!c.bucket(b).versioning),
  aws_s3_bucket_server_side_encryption_configuration: bucketSetting("S3 Bucket Server-side Encryption Configuration",
    (c, cfg) => {
      const alg = str(first(first(cfg.rule).apply_server_side_encryption_by_default).sse_algorithm);
      if (alg !== "AES256" && alg !== "aws:kms") throw new CloudError("MalformedXML", "sse_algorithm must be AES256 or aws:kms");
      c.bucket(String(cfg.bucket)).encryption = alg;
    },
    (c, b) => { c.bucket(b).encryption = undefined; }, (c, b) => !!c.bucket(b).encryption),
  aws_s3_bucket_lifecycle_configuration: bucketSetting("S3 Bucket Lifecycle Configuration",
    (c, cfg) => c.setLifecycle(String(cfg.bucket), ((cfg.rule as Cfg[] | undefined) ?? []).map((r): LifecycleRule => ({
      ID: str(r.id), Status: String(r.status) as LifecycleRule["Status"], Prefix: str(first(r.filter).prefix),
      Transitions: ((r.transition as Cfg[] | undefined) ?? []).map((t) => ({ Days: Number(t.days ?? 0), StorageClass: String(t.storage_class ?? "") })),
      ExpirationDays: r.expiration ? Number(first(r.expiration).days) : undefined,
    }))),
    (c, b) => { c.bucket(b).lifecycle = undefined; }, (c, b) => !!c.bucket(b).lifecycle?.length),
  aws_s3_bucket_website_configuration: {
    ...bucketSetting("S3 Bucket Website Configuration",
      (c, cfg) => { c.bucket(String(cfg.bucket)).website = { index: String(first(cfg.index_document).suffix ?? "index.html"), error: str(first(cfg.error_document).key) }; },
      (c, b) => { c.bucket(b).website = undefined; }, (c, b) => !!c.bucket(b).website),
    computed: (cfg) => ({ id: cfg.bucket, website_endpoint: cfg.bucket === undefined ? UNKNOWN : `${String(cfg.bucket)}.s3-website.${REGION}.localhost:4566` }),
  },
  aws_s3_bucket_policy: bucketSetting("S3 Bucket Policy",
    (c, cfg) => c.putBucketPolicy(String(cfg.bucket), String(cfg.policy)),
    (c, b) => { c.bucket(b).policy = undefined; }, (c, b) => !!c.bucket(b).policy),
  aws_s3_bucket_ownership_controls: bucketSetting("S3 Bucket Ownership Controls",
    (c, cfg) => {
      const own = str(first(cfg.rule).object_ownership);
      if (own !== "BucketOwnerEnforced" && own !== "BucketOwnerPreferred" && own !== "ObjectWriter") throw new CloudError("MalformedXML", "rule.object_ownership must be BucketOwnerEnforced, BucketOwnerPreferred or ObjectWriter");
      c.bucket(String(cfg.bucket)).ownership = own;
    },
    (c, b) => { c.bucket(b).ownership = "BucketOwnerEnforced"; }, () => true),
  aws_s3_bucket_acl: bucketSetting("S3 Bucket ACL",
    (c, cfg) => c.putBucketAcl(String(cfg.bucket), String(cfg.acl ?? "private")),
    (c, b) => { c.bucket(b).acl = "private"; }, () => true),
  aws_s3_object: {
    name: "S3 Object", required: ["bucket", "key"], identity: ["bucket", "key"], order: 0,
    computed: (cfg) => ({ id: cfg.key }),
    apply: (c, cfg, ctx, dir) => {
      const body = cfg.source !== undefined ? ctx.m.fs.read(ctx.abs(`${dir}/${String(cfg.source)}`), ctx.actor) : String(cfg.content ?? "");
      c.putObject(String(cfg.bucket), String(cfg.key), body, str(cfg.content_type));
    },
    destroy: (c, a) => { c.buckets.get(String(a.bucket))?.objects.delete(String(a.key)); },
    exists: (c, a) => !!c.buckets.get(String(a.bucket))?.objects.has(String(a.key)),
  },
  aws_dynamodb_table: {
    name: "DynamoDB Table", required: ["name", "hash_key"], identity: ["name", "hash_key"], order: 3,
    computed: (cfg) => ({ id: cfg.name, arn: `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${String(cfg.name)}` }),
    apply: (c, cfg) => {
      const attrs = (cfg.attribute as Cfg[] | undefined) ?? [];
      const type = attrs.find((a) => a.name === cfg.hash_key)?.type;
      if (!type) throw new CloudError("ValidationException", `all attributes must be indexed. Unused attributes: [${attrs.map((a) => String(a.name)).join(" ")}]; or the hash_key "${String(cfg.hash_key)}" has no attribute block`);
      const t = c.tables.get(String(cfg.name));
      if (t) { t.billing = String(cfg.billing_mode ?? "PROVISIONED"); return; }
      c.createTable({ name: String(cfg.name), hashKey: String(cfg.hash_key), hashType: String(type), rangeKey: str(cfg.range_key), billing: String(cfg.billing_mode ?? "PROVISIONED") });
    },
    destroy: (c, a) => { c.tables.delete(String(a.name)); },
    exists: (c, a) => c.tables.has(String(a.name)),
  },
  aws_iam_user: {
    name: "IAM User", required: ["name"], identity: ["name"], order: 3,
    computed: (cfg) => ({ id: cfg.name, arn: `arn:aws:iam::${ACCOUNT}:user/${String(cfg.name)}`, unique_id: UNKNOWN }),
    apply: (c, cfg) => { if (!c.users.has(String(cfg.name))) c.createUser(String(cfg.name)); return { unique_id: c.user(String(cfg.name)).userId }; },
    destroy: (c, a) => { if (c.users.has(String(a.name))) c.deleteUser(String(a.name)); },
    exists: (c, a) => c.users.has(String(a.name)),
  },
  aws_iam_role: {
    // The mock cloud keeps no roles: a role only gives Lambda its ARN.
    name: "IAM Role", required: ["name", "assume_role_policy"], identity: ["name"], order: 3,
    computed: (cfg) => ({ id: cfg.name, arn: `arn:aws:iam::${ACCOUNT}:role/${String(cfg.name)}` }),
    apply: () => {}, destroy: () => {}, exists: () => true,
  },
  aws_iam_role_policy_attachment: { name: "IAM Role Policy Attachment", required: ["role", "policy_arn"], identity: ["role", "policy_arn"], order: 1, computed: (cfg) => ({ id: `${String(cfg.role)}-${String(cfg.policy_arn)}` }), apply: () => {}, destroy: () => {}, exists: () => true },
  aws_iam_policy: {
    name: "IAM Policy", required: ["name", "policy"], identity: ["name"], order: 2,
    computed: (cfg) => ({ id: `arn:aws:iam::${ACCOUNT}:policy/${String(cfg.name)}`, arn: `arn:aws:iam::${ACCOUNT}:policy/${String(cfg.name)}` }),
    apply: (c, cfg) => {
      const arn = `arn:aws:iam::${ACCOUNT}:policy/${String(cfg.name)}`;
      const p = c.policies.get(arn);
      if (p) { c.createPolicy("__check", String(cfg.policy)); c.policies.delete(`arn:aws:iam::${ACCOUNT}:policy/__check`); p.document = String(cfg.policy); return; }
      c.createPolicy(String(cfg.name), String(cfg.policy));
    },
    destroy: (c, a) => { c.policies.delete(String(a.arn)); },
    exists: (c, a) => c.policies.has(String(a.arn)),
  },
  aws_iam_user_policy_attachment: {
    name: "IAM User Policy Attachment", required: ["user", "policy_arn"], identity: ["user", "policy_arn"], order: 1,
    computed: (cfg) => ({ id: cfg.user === undefined || cfg.user === UNKNOWN ? UNKNOWN : `${String(cfg.user)}-${hash(String(cfg.policy_arn)).slice(0, 8)}` }),
    apply: (c, cfg) => c.attachUserPolicy(String(cfg.user), String(cfg.policy_arn)),
    destroy: (c, a) => { if (c.users.get(String(a.user))?.attached.has(String(a.policy_arn))) c.detachUserPolicy(String(a.user), String(a.policy_arn)); },
    exists: (c, a) => !!c.users.get(String(a.user))?.attached.has(String(a.policy_arn)),
  },
  aws_iam_user_policy: {
    name: "IAM User Policy", required: ["user", "policy"], identity: ["user", "name"], order: 1,
    computed: (cfg) => ({ id: `${String(cfg.user)}:${String(cfg.name ?? "terraform-policy")}` }),
    apply: (c, cfg) => c.putUserPolicy(String(cfg.user), String(cfg.name ?? "terraform-policy"), String(cfg.policy)),
    destroy: (c, a) => { if (c.users.get(String(a.user))?.inline.has(String(a.name ?? "terraform-policy"))) c.deleteUserPolicy(String(a.user), String(a.name ?? "terraform-policy")); },
    exists: (c, a) => !!c.users.get(String(a.user))?.inline.has(String(a.name ?? "terraform-policy")),
  },
  aws_lambda_function: {
    name: "Lambda Function", required: ["function_name", "role", "handler", "runtime", "filename"], identity: ["function_name"], order: 2,
    computed: (cfg) => ({ id: cfg.function_name, arn: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${String(cfg.function_name)}`, invoke_arn: UNKNOWN }),
    apply: (c, cfg, ctx, dir) => {
      let raw: string;
      try { raw = ctx.m.fs.read(ctx.abs(`${dir}/${String(cfg.filename)}`), ctx.actor); } catch { throw new CloudError("InvalidParameterValueException", `unable to load "${String(cfg.filename)}": open ${String(cfg.filename)}: no such file or directory`); }
      const files = readZip(Uint8Array.from(raw, (ch) => ch.charCodeAt(0) & 0xff));
      if (!files) throw new CloudError("InvalidParameterValueException", "Could not unzip uploaded file. Please check your file, then try to upload again.");
      const name = String(cfg.function_name);
      const old = c.functions.get(name);
      if (old) { Object.assign(old, { runtime: String(cfg.runtime), handler: String(cfg.handler), role: String(cfg.role), code: files }); return { invoke_arn: `arn:aws:apigateway:${REGION}:lambda:path/functions/${name}` }; }
      c.createFunction({ name, runtime: String(cfg.runtime), handler: String(cfg.handler), role: String(cfg.role), code: files });
      return { invoke_arn: `arn:aws:apigateway:${REGION}:lambda:path/functions/${name}` };
    },
    destroy: (c, a) => { c.functions.delete(String(a.function_name)); },
    exists: (c, a) => c.functions.has(String(a.function_name)),
  },
  aws_lambda_function_url: {
    name: "Lambda Function URL", required: ["function_name", "authorization_type"], identity: ["function_name"], order: 1,
    computed: (cfg) => ({ id: cfg.function_name, function_url: UNKNOWN }),
    apply: (c, cfg) => {
      const f = c.fn(String(cfg.function_name));
      if (f.url) { f.url.authType = String(cfg.authorization_type); return { function_url: c.functionUrl(f) }; }
      return { function_url: c.createFunctionUrl(String(cfg.function_name), String(cfg.authorization_type)) };
    },
    destroy: (c, a) => { const f = c.functions.get(String(a.function_name)); if (f) f.url = undefined; },
    exists: (c, a) => !!c.functions.get(String(a.function_name))?.url,
  },
  aws_nat_gateway: {
    name: "EC2 NAT Gateway", required: ["subnet_id"], identity: ["subnet_id"], order: 2,
    computed: () => ({ id: UNKNOWN }),
    apply: (c, cfg) => ({ id: c.createNatGateway(String(cfg.subnet_id), str(cfg.allocation_id)).id }),
    destroy: (c, a) => { if (c.natGateways.has(String(a.id))) c.deleteNatGateway(String(a.id)); },
    exists: (c, a) => c.natGateways.has(String(a.id)),
  },
};

const LAB_TYPES = Object.keys(KINDS).sort();

// ---------------------------------------------------------------- configuration and state

interface Resource { type: string; name: string; block: Block; addr: string }
interface Config {
  resources: Resource[];
  outputs: Block[];
  variables: Map<string, Expr | undefined>;
  locals: Map<string, Expr>;
  hasProvider: boolean;
}
interface StateRes { type: string; name: string; attrs: Cfg }
interface State { serial: number; lineage: string; resources: StateRes[]; outputs: Record<string, unknown> }

const statePath = (dir: string) => `${dir}/terraform.tfstate`;

function readState(ctx: Ctx, dir: string): State {
  const n = ctx.m.fs.stat(statePath(dir));
  if (n?.type !== "file") return { serial: 0, lineage: "", resources: [], outputs: {} };
  try {
    const raw = JSON.parse(n.content) as { serial: number; lineage: string; resources: { type: string; name: string; instances: { attributes: Cfg }[] }[]; outputs?: Record<string, { value: unknown }> };
    return {
      serial: raw.serial, lineage: raw.lineage,
      resources: raw.resources.map((r) => ({ type: r.type, name: r.name, attrs: r.instances[0]?.attributes ?? {} })),
      outputs: Object.fromEntries(Object.entries(raw.outputs ?? {}).map(([k, v]) => [k, v.value])),
    };
  } catch {
    return { serial: 0, lineage: "", resources: [], outputs: {} };
  }
}

function writeState(ctx: Ctx, dir: string, st: State): void {
  const json = {
    version: 4, terraform_version: TF_VERSION, serial: st.serial + 1, lineage: st.lineage || `${hash(dir).slice(0, 8)}-1a2b-4c3d-8e9f-${hash(String(st.serial)).slice(0, 12)}`,
    outputs: Object.fromEntries(Object.entries(st.outputs).map(([k, v]) => [k, { value: v, type: typeof v === "number" ? "number" : "string" }])),
    resources: st.resources.map((r) => ({
      mode: "managed", type: r.type, name: r.name, provider: 'provider["registry.terraform.io/hashicorp/aws"]',
      instances: [{ schema_version: 0, attributes: r.attrs, sensitive_attributes: [] }],
    })),
    check_results: null,
  };
  ctx.m.fs.write(statePath(dir), JSON.stringify(json, null, 2) + "\n", ctx.actor);
}

function loadConfig(ctx: Ctx, dir: string): Config | Result {
  const fs = ctx.m.fs;
  const files = fs.isDir(dir) ? fs.list(dir, ctx.actor).filter((f) => f.endsWith(".tf")).sort() : [];
  if (!files.length) return { out: "", err: "", code: -1 };
  const cfg: Config = { resources: [], outputs: [], variables: new Map(), locals: new Map(), hasProvider: false };
  const seen = new Map<string, Block>();
  for (const f of files) {
    const src = fs.read(`${dir}/${f}`, ctx.actor);
    let blocks: Block[];
    try { blocks = parseHcl(src, f); } catch (e) {
      if (e instanceof HclError) return errorBox(ctx, dir, e.summary, e.detail, { file: e.file, line: e.line });
      throw e;
    }
    for (const b of blocks) {
      if (b.type === "provider" || b.type === "terraform") { cfg.hasProvider ||= b.type === "provider" || b.type === "terraform"; continue; }
      if (b.type === "output") { cfg.outputs.push(b); continue; }
      if (b.type === "variable") { cfg.variables.set(b.labels[0], b.body.attrs.get("default")?.e); continue; }
      if (b.type === "locals") { for (const [k, v] of b.body.attrs) cfg.locals.set(k, v.e); continue; }
      if (b.type === "data") return errorBox(ctx, dir, "Data source not available in this lab", `The lab's Terraform has no data sources. Build the zip with "zip function.zip app.py" and use filename = "function.zip".`, { file: b.file, line: b.line, block: b });
      if (b.type !== "resource" || b.labels.length !== 2) {
        return errorBox(ctx, dir, "Unsupported block type", `Blocks of type "${b.type}" are not expected here.`, { file: b.file, line: b.line, block: b });
      }
      const [type, name] = b.labels;
      const addr = `${type}.${name}`;
      if (seen.has(addr)) return errorBox(ctx, dir, "Duplicate resource \"" + type + "\" configuration", `A ${type} resource named "${name}" was already declared at ${seen.get(addr)!.file}:${seen.get(addr)!.line}. Resource names must be unique per type in each module.`, { file: b.file, line: b.line, block: b });
      seen.set(addr, b);
      if (!KINDS[type]) {
        const detail = type.startsWith("aws_")
          ? `The lab's cloud has S3, DynamoDB, IAM, Lambda and NAT gateways. "${type}" is not in this lab. Types here: ${LAB_TYPES.join(", ")}.`
          : `The provider hashicorp/aws does not support resource type "${type}".`;
        return errorBox(ctx, dir, type.startsWith("aws_") ? "Resource type not available in this lab" : "Invalid resource type", detail, { file: b.file, line: b.line, block: b });
      }
      for (const req of KINDS[type].required) {
        if (!b.body.attrs.has(req)) return errorBox(ctx, dir, "Missing required argument", `The argument "${req}" is required, but no definition was found.`, { file: b.file, line: b.line, block: b });
      }
      cfg.resources.push({ type, name, block: b, addr });
    }
  }
  return cfg;
}

/** Terraform's error box: ╷ │ Error: … ╵ with the source line. */
function errorBox(ctx: Ctx, dir: string, summary: string, detail: string, at?: { file: string; line: number; block?: Block }): Result {
  const lines = ["╷", `│ Error: ${summary}`, "│ "];
  if (at) {
    let srcLine = "";
    try { srcLine = ctx.m.fs.read(`${dir}/${at.file}`, ctx.actor).split("\n")[at.line - 1] ?? ""; } catch { /* the file went away */ }
    lines.push(`│   on ${at.file} line ${at.line}${at.block ? `, in ${at.block.type} ${at.block.labels.map((l) => `"${l}"`).join(" ")}` : ""}:`, `│ ${String(at.line).padStart(4)}: ${srcLine}`, "│ ");
  }
  for (const l of detail.split("\n")) lines.push(`│ ${l}`);
  lines.push("╵");
  return { out: "", err: lines.join("\n") + "\n", code: 1 };
}

// ---------------------------------------------------------------- planning

type Action = "create" | "update" | "replace" | "delete";
interface Change { action: Action; addr: string; type: string; name: string; before?: Cfg; after?: Cfg; res?: Resource; why?: string[] }

/** Evaluates resource configurations in reference order; values of resources applied now come from `known`. */
class Evaluator {
  private done = new Map<string, Cfg>();
  private busy = new Set<string>();
  constructor(private cfg: Config, private ctx: Ctx, private dir: string, private known: Map<string, Cfg>) {}

  scope(): Scope {
    return {
      resolve: (path) => {
        if (path[0] === "var") {
          if (!this.cfg.variables.has(path[1])) throw new EvalError(`Reference to undeclared input variable: An input variable with the name "${path[1]}" has not been declared.`);
          const d = this.cfg.variables.get(path[1]);
          if (!d) throw new EvalError(`No value for required variable: The root module input variable "${path[1]}" is not set, and has no default value. Add a default in the variable block.`);
          return evalExpr(d, this.scope());
        }
        if (path[0] === "local") {
          const e = this.cfg.locals.get(path[1]);
          if (!e) throw new EvalError(`Reference to undeclared local value: A local value with the name "${path[1]}" has not been declared.`);
          return evalExpr(e, this.scope());
        }
        if (path[0] === "path") return ".";
        const r = this.cfg.resources.find((x) => x.type === path[0] && x.name === path[1]);
        if (!r) throw new EvalError(`Reference to undeclared resource: A managed resource "${path[0]}" "${path[1] ?? ""}" has not been declared in the root module.`);
        let v: Value = this.values(r);
        for (const seg of path.slice(2)) {
          if (v === UNKNOWN) return UNKNOWN;
          v = Array.isArray(v) ? v[Number(seg)] : (v as Cfg | undefined)?.[seg];
        }
        return v === undefined ? UNKNOWN : v;
      },
      readFile: (p) => {
        try { return this.ctx.m.fs.read(this.ctx.abs(`${this.dir}/${p}`), this.ctx.actor); } catch { throw new EvalError(`Invalid value for "path" parameter: no file exists at "${p}"; this function works only with files that are distributed as part of the configuration source code.`); }
      },
    };
  }

  /** The resource's configuration with its computed attributes (UNKNOWN where only apply can tell). */
  values(r: Resource): Cfg {
    const hit = this.done.get(r.addr);
    if (hit) return hit;
    if (this.busy.has(r.addr)) throw new EvalError(`Cycle: ${[...this.busy].join(", ")}`);
    this.busy.add(r.addr);
    const cfg = evalBody(r.block.body, this.scope());
    // what apply learnt (ids, URLs) fills the computed attributes; the configuration always wins
    const v = { ...KINDS[r.type].computed(cfg), ...(this.known.get(r.addr) ?? {}), ...cfg };
    this.busy.delete(r.addr);
    this.done.set(r.addr, v);
    return v;
  }

  config(r: Resource): Cfg { return evalBody(r.block.body, this.scope()); }

  /** The resources `r` refers to. */
  deps(r: Resource): string[] {
    const out = new Set<string>();
    const walk = (e: Expr) => {
      if (e.k === "ref" && KINDS[e.path[0]]) out.add(`${e.path[0]}.${e.path[1]}`);
      else if (e.k === "list") e.items.forEach(walk);
      else if (e.k === "obj") e.entries.forEach(([, x]) => walk(x));
      else if (e.k === "tmpl") e.parts.forEach((p) => { if (typeof p !== "string") walk(p); });
      else if (e.k === "call") e.args.forEach(walk);
    };
    const body = (b: Body) => { for (const { e } of b.attrs.values()) walk(e); b.blocks.forEach((x) => body(x.body)); };
    body(r.block.body);
    return [...out];
  }
}

const same = (a: Value, b: Value) => JSON.stringify(a) === JSON.stringify(b);

function plan(cfg: Config, st: State, cloud: MockCloud, ev: Evaluator, destroyAll: boolean): Change[] {
  const changes: Change[] = [];
  const live = st.resources.filter((r) => KINDS[r.type]?.exists(cloud, r.attrs));   // refresh
  const inState = new Map(live.map((r) => [`${r.type}.${r.name}`, r]));
  if (!destroyAll) {
    for (const r of cfg.resources) {
      const after = ev.values(r);
      const old = inState.get(r.addr);
      if (!old) { changes.push({ action: "create", addr: r.addr, type: r.type, name: r.name, after, res: r }); continue; }
      const conf = ev.config(r);
      const diff = Object.keys(conf).filter((k) => conf[k] !== UNKNOWN && !same(conf[k], old.attrs[k]));
      if (!diff.length) continue;
      const replace = diff.filter((k) => KINDS[r.type].identity.includes(k));
      // in place, what apply learnt stays; a replacement learns it again
      const shown = replace.length ? after : Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v === UNKNOWN && old.attrs[k] !== undefined ? old.attrs[k] : v]));
      changes.push({ action: replace.length ? "replace" : "update", addr: r.addr, type: r.type, name: r.name, before: old.attrs, after: shown, res: r, why: replace });
    }
  }
  const wanted = new Set(destroyAll ? [] : cfg.resources.map((r) => r.addr));
  for (const r of live) {
    const addr = `${r.type}.${r.name}`;
    if (!wanted.has(addr)) changes.push({ action: "delete", addr, type: r.type, name: r.name, before: r.attrs });
  }
  return changes;
}

// ---------------------------------------------------------------- rendering

const SYMBOL: Record<Action, string> = { create: "+", update: "~", replace: "-/+", delete: "-" };
const VERB: Record<Action, string> = { create: "will be created", update: "will be updated in-place", replace: "must be replaced", delete: "will be destroyed" };

function lit(v: Value): string {
  if (v === UNKNOWN) return "(known after apply)";
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return v.includes("\n") ? JSON.stringify(v) : `"${v}"`;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** The body of one resource in the plan, nested blocks as blocks. */
function renderBody(sign: string, v: Cfg, pad: string, before?: Cfg, forces: string[] = []): string[] {
  const out: string[] = [];
  const scalars = Object.keys(v).filter((k) => !(Array.isArray(v[k]) && (v[k] as unknown[]).every((x) => x && typeof x === "object" && !Array.isArray(x)) && (v[k] as unknown[]).length)).sort();
  const blocks = Object.keys(v).filter((k) => !scalars.includes(k)).sort();
  const w = Math.max(0, ...scalars.map((k) => k.length));
  let hidden = 0;
  for (const k of scalars) {
    if (before) {
      if (same(before[k], v[k])) { hidden++; continue; }
      const s = before[k] === undefined ? "+" : "~";
      out.push(`${pad}${s} ${k.padEnd(w)} = ${before[k] === undefined ? "" : `${lit(before[k])} -> `}${lit(v[k])}${forces.includes(k) ? " # forces replacement" : ""}`);
    } else out.push(`${pad}${sign} ${k.padEnd(w)} = ${sign === "-" ? `${lit(v[k])} -> null` : lit(v[k])}`);
  }
  if (hidden) out.push(`${pad}  # (${hidden} unchanged attribute${hidden === 1 ? "" : "s"} hidden)`);
  for (const k of blocks) {
    const list = v[k] as Cfg[];
    const old = before?.[k] as Cfg[] | undefined;
    list.forEach((b, i) => {
      if (before && same(old?.[i], b)) return;
      const s = before ? (old?.[i] ? "~" : "+") : sign;
      out.push("", `${pad}${s} ${k} {`, ...renderBody(s === "~" ? "~" : sign, b, `${pad}    `, before ? old?.[i] : undefined), `${pad}  }`);
    });
  }
  return out;
}

function renderPlan(changes: Change[]): string {
  if (!changes.length) {
    return "\nNo changes. Your infrastructure matches the configuration.\n\nTerraform has compared your real infrastructure against your configuration\nand found no differences, so no changes are needed.\n";
  }
  const kinds = [...new Set(changes.map((c) => c.action))];
  const legend = kinds.map((a) => `  ${SYMBOL[a].padStart(a === "replace" ? 3 : 1)} ${a === "replace" ? "destroy and then create replacement" : a === "update" ? "update in-place" : a === "delete" ? "destroy" : "create"}`);
  const lines = ["", "Terraform used the selected providers to generate the following execution", "plan. Resource actions are indicated with the following symbols:", ...legend, "", "Terraform will perform the following actions:"];
  for (const c of changes) {
    const v = c.action === "delete" ? c.before! : c.after!;
    const sign = SYMBOL[c.action];
    lines.push("", `  # ${c.addr} ${VERB[c.action]}`, `${c.action === "replace" ? "" : "  "}${sign} resource "${c.type}" "${c.name}" {`,
      ...renderBody(c.action === "replace" ? "~" : sign, v, "      ", c.action === "update" || c.action === "replace" ? c.before : undefined, c.why),
      "    }");
  }
  const n = (a: Action[]) => changes.filter((c) => a.includes(c.action)).length;
  lines.push("", `Plan: ${n(["create", "replace"])} to add, ${n(["update"])} to change, ${n(["delete", "replace"])} to destroy.`);
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------- applying

function topo(changes: Change[], ev: Evaluator): Change[] {
  const creates = changes.filter((c) => c.action !== "delete");
  const order: Change[] = [];
  const placed = new Set<string>();
  const visit = (c: Change, stack: Set<string>) => {
    if (placed.has(c.addr) || stack.has(c.addr)) return;
    stack.add(c.addr);
    for (const d of ev.deps(c.res!)) { const dep = creates.find((x) => x.addr === d); if (dep) visit(dep, stack); }
    placed.add(c.addr);
    order.push(c);
  };
  // base resources (buckets, users, tables) first when nothing refers by address: sub-resources often name a bucket literally
  for (const c of [...creates].sort((a, b) => KINDS[b.type].order - KINDS[a.type].order)) visit(c, new Set());
  const deletes = changes.filter((c) => c.action === "delete").sort((a, b) => KINDS[a.type].order - KINDS[b.type].order);
  return [...deletes, ...order];
}

function cloudMessage(e: CloudError, kind: Kind, verb: string, id: string): string {
  return `${verb} ${kind.name} (${id}): operation error: https response error StatusCode: ${e.status}, ${e.code}: ${e.message}`;
}

function runApply(ctx: Ctx, cloud: MockCloud, dir: string, cfg: Config, st: State, changes: Change[], ev: Evaluator, destroying: boolean): Result {
  const lines: string[] = [];
  const known = new Map<string, Cfg>();
  const resources = new Map(st.resources.filter((r) => KINDS[r.type]?.exists(cloud, r.attrs)).map((r) => [`${r.type}.${r.name}`, r]));
  let added = 0, changed = 0, destroyed = 0;
  const save = () => {
    const outputs: Record<string, unknown> = {};
    if (!destroying) {
      const ev2 = new Evaluator(cfg, ctx, dir, new Map([...resources].map(([k, v]) => [k, v.attrs])));
      for (const o of cfg.outputs) {
        try { const v = evalExpr(o.body.attrs.get("value")!.e, ev2.scope()); if (v !== UNKNOWN) outputs[o.labels[0]] = v; } catch { /* left out */ }
      }
    }
    writeState(ctx, dir, { ...st, resources: [...resources.values()], outputs });
    return outputs;
  };
  for (const c of topo(changes, ev)) {
    const kind = KINDS[c.type];
    try {
      if (c.action === "delete" || c.action === "replace") {
        const id = String(c.before!.id ?? c.name);
        lines.push(`${c.addr}: Destroying... [id=${id}]`);
        kind.destroy(cloud, c.before!);
        resources.delete(c.addr);
        lines.push(`${c.addr}: Destruction complete after 0s`);
        if (c.action === "delete") { destroyed++; continue; }
      }
      // evaluate again now: resources applied before this one are known
      const live = new Evaluator(cfg, ctx, dir, new Map([...known, ...[...resources].map(([k, v]) => [k, v.attrs] as [string, Cfg])]));
      const conf = live.config(c.res!);
      const unknown = Object.entries(conf).find(([, v]) => v === UNKNOWN);
      if (unknown) throw new EvalError(`Invalid value for "${unknown[0]}": a value it refers to is not known yet.`);
      const updating = c.action === "update";
      lines.push(`${c.addr}: ${updating ? "Modifying..." : "Creating..."}${updating ? ` [id=${String(c.before!.id ?? "")}]` : ""}`);
      const extra = kind.apply(cloud, conf, ctx, dir, updating) ?? {};
      const attrs = { ...kind.computed(conf), ...conf, ...extra };
      known.set(c.addr, attrs);
      resources.set(c.addr, { type: c.type, name: c.name, attrs });
      lines.push(`${c.addr}: ${updating ? "Modifications complete" : "Creation complete"} after 0s [id=${String(attrs.id)}]`);
      if (updating) changed++;
      else added++;
      if (c.action === "replace") destroyed++;
    } catch (e) {
      save();
      const msg = e instanceof CloudError ? cloudMessage(e, kind, c.action === "delete" ? "deleting" : c.action === "update" ? "updating" : "creating", String(c.after?.id ?? c.before?.id ?? c.name)) : e instanceof Error ? e.message : String(e);
      const box = errorBox(ctx, dir, msg, "", c.res ? { file: c.res.block.file, line: c.res.block.line, block: c.res.block } : undefined);
      return { out: lines.join("\n") + "\n", err: box.err.replace("│ \n│ \n╵", "│ \n╵"), code: 1 };
    }
  }
  const outputs = save();
  const tail = destroying
    ? `\nDestroy complete! Resources: ${destroyed} destroyed.\n`
    : `\nApply complete! Resources: ${added} added, ${changed} changed, ${destroyed} destroyed.\n`;
  const outs = Object.keys(outputs).length ? `\nOutputs:\n\n${Object.entries(outputs).map(([k, v]) => `${k} = ${lit(v)}`).join("\n")}\n` : "";
  return ok(`${lines.join("\n")}\n${tail}${outs}`);
}

// ---------------------------------------------------------------- the command

const INIT_OK = `
Initializing the backend...
Initializing provider plugins...
- Finding hashicorp/aws versions matching "~> 5.0"...
- Installing hashicorp/aws v${AWS_PROVIDER}...
- Installed hashicorp/aws v${AWS_PROVIDER} (from the lab's provider mirror)
Terraform has created a lock file .terraform.lock.hcl to record the provider
selections it made above. Include this file in your version control repository
so that Terraform can guarantee to make the same selections by default when
you run "terraform init" in the future.

Terraform has been successfully initialized!

You may now begin working with Terraform. Try running "terraform plan" to see
any changes that are required for your infrastructure. All Terraform commands
should now work.
`;
const NOT_INIT = `╷
│ Error: Inconsistent dependency lock file
│
│ The following dependency selections recorded in the lock file are
│ inconsistent with the current configuration:
│   - provider registry.terraform.io/hashicorp/aws: required by this configuration but no version is selected
│
│ To make the initial dependency selections that will initialize the
│ dependency lock file, run:
│   terraform init
╵
`;
const NO_CONFIG = (what: string) => `╷
│ Error: No configuration files
│
│ ${what} requires configuration to be present. Planning without a configuration
│ would mark everything for destruction, which is normally not what is desired.
│ If you would like to destroy everything, run '${what.toLowerCase()} -destroy'. Otherwise,
│ create a Terraform configuration file (.tf file) and try again.
╵
`;
const CONFIRM = (destroy: boolean) => destroy
  ? "\nDo you really want to destroy all resources?\n  Terraform will destroy all your managed infrastructure, as shown above.\n  There is no undo. Only 'yes' will be accepted to confirm.\n\n  Enter a value: "
  : "\nDo you want to perform these actions?\n  Terraform will perform the actions described above.\n  Only 'yes' will be accepted to approve.\n\n  Enter a value: ";

export const terraform: Command = (ctx) => {
  const cloud = ctx.m.cloud;
  const args = ctx.args.slice(1);
  const sub = args.find((a) => !a.startsWith("-"));
  const flags = new Set(args.filter((a) => a.startsWith("-")).map((a) => a.replace(/^--?/, "")));
  const dir = ctx.sh.cwd;
  const fs = ctx.m.fs;
  const initialised = () => fs.exists(`${dir}/.terraform`) && fs.exists(`${dir}/.terraform.lock.hcl`);

  if (!sub || sub === "help" || flags.has("help")) {
    return ok("Usage: terraform [global options] <subcommand> [args]\n\nMain commands:\n  init          Prepare your working directory for other commands\n  validate      Check whether the configuration is valid\n  plan          Show changes required by the current configuration\n  apply         Create or update infrastructure\n  destroy       Destroy previously-created infrastructure\n\nAll other commands:\n  fmt           Reformat your configuration in the standard style\n  output        Show output values from your root module\n  show          Show the current state or a saved plan\n  state         Advanced state management (state list)\n  version       Show the current Terraform version\n");
  }
  if (sub === "version" || flags.has("version")) {
    return ok(`Terraform v${TF_VERSION}\non linux_amd64${initialised() ? `\n+ provider registry.terraform.io/hashicorp/aws v${AWS_PROVIDER}` : ""}\n`);
  }
  if (!cloud) return { out: "", err: "terraform: this lab has no cloud to talk to. Open the Cloud lab.\n", code: 1 };

  const loaded = loadConfig(ctx, dir);
  const noConfig = "code" in loaded && loaded.code === -1;
  if ("code" in loaded && !noConfig) return loaded;
  const cfg = noConfig ? undefined : (loaded as Config);

  switch (sub) {
    case "init": {
      if (!cfg) return ok("Terraform initialized in an empty directory!\n\nThe directory has no Terraform configuration files. You may begin working\nwith Terraform immediately by creating Terraform configuration files.\n");
      if (!fs.exists(`${dir}/.terraform`)) fs.mkdir(`${dir}/.terraform`, ctx.actor);
      fs.write(`${dir}/.terraform.lock.hcl`, `# This file is maintained automatically by "terraform init".\n# Manual edits may be lost in future updates.\n\nprovider "registry.terraform.io/hashicorp/aws" {\n  version     = "${AWS_PROVIDER}"\n  constraints = "~> 5.0"\n  hashes = [\n    "h1:${hash("aws" + AWS_PROVIDER)}=",\n  ]\n}\n`, ctx.actor);
      return ok(INIT_OK);
    }
    case "fmt":
      return ok();
    case "validate":
    case "plan":
    case "apply":
    case "destroy": {
      if (!cfg) return sub === "destroy" ? ok("\nNo changes. No objects need to be destroyed.\n") : { out: "", err: NO_CONFIG(sub === "validate" ? "Validate" : sub === "plan" ? "Plan" : "Apply"), code: 1 };
      if (!initialised()) return { out: "", err: NOT_INIT, code: 1 };
      const st = readState(ctx, dir);
      const ev = new Evaluator(cfg, ctx, dir, new Map(st.resources.map((r) => [`${r.type}.${r.name}`, r.attrs])));
      let changes: Change[];
      try {
        for (const r of cfg.resources) ev.values(r);
        if (sub === "validate") return ok("Success! The configuration is valid.\n\n");
        changes = plan(cfg, st, cloud, ev, sub === "destroy" || flags.has("destroy"));
      } catch (e) {
        if (!(e instanceof EvalError)) throw e;
        const [summary, ...rest] = e.message.split(": ");
        return errorBox(ctx, dir, summary, rest.join(": "));
      }
      const shown = renderPlan(changes);
      if (sub === "plan") {
        return ok(`${shown}${changes.length ? "\n─────────────────────────────────────────────────────────────────────────────\n\nNote: You didn't use the -out option to save this plan, so Terraform can't\nguarantee to take exactly these actions if you run \"terraform apply\" now.\n" : ""}`);
      }
      if (!changes.length) return ok(`${shown}\n${sub === "destroy" ? "Destroy" : "Apply"} complete! Resources: 0 ${sub === "destroy" ? "destroyed" : "added, 0 changed, 0 destroyed"}.\n`);
      const approved = flags.has("auto-approve") || ctx.stdin.trim().split("\n")[0] === "yes";
      if (!approved) {
        return { out: `${shown}${CONFIRM(sub === "destroy")}\n`, err: `\n${sub === "destroy" ? "Destroy" : "Apply"} cancelled.\n(This lab's terminal cannot answer prompts: run terraform ${sub} -auto-approve, or echo yes | terraform ${sub}.)\n`, code: 1 };
      }
      const r = runApply(ctx, cloud, dir, cfg, st, changes, ev, sub === "destroy");
      return { ...r, out: `${shown}${flags.has("auto-approve") ? "" : `${CONFIRM(sub === "destroy")}yes\n`}\n${r.out}` };
    }
    case "output": {
      const st = readState(ctx, dir);
      const name = args.filter((a) => !a.startsWith("-"))[1];
      if (name) {
        if (!(name in st.outputs)) return errorBox(ctx, dir, "Output \"" + name + "\" not found", "The output variable requested could not be found in the state file. If you recently added this to your configuration, be sure to run `terraform apply`, since the state won't be updated with new output variables until that command is run.");
        return ok(`${flags.has("raw") ? String(st.outputs[name]) : lit(st.outputs[name])}\n`);
      }
      const entries = Object.entries(st.outputs);
      return entries.length ? ok(entries.map(([k, v]) => `${k} = ${lit(v)}`).join("\n") + "\n") : { out: "", err: "╷\n│ Warning: No outputs found\n│ \n│ The state file either has no outputs defined, or all the defined outputs\n│ are empty. Please define an output in your configuration with the `output`\n│ keyword and run `terraform refresh` for it to become available.\n╵\n", code: 0 };
    }
    case "state": {
      const st = readState(ctx, dir);
      if (args[1] !== "list") return ok("Usage: terraform state list (the other state commands are in the real lab)\n");
      return ok(st.resources.map((r) => `${r.type}.${r.name}\n`).join(""));
    }
    case "show": {
      const st = readState(ctx, dir);
      if (!st.resources.length) return ok("The state file is empty. No resources are represented.\n");
      return ok(st.resources.map((r) => [`# ${r.type}.${r.name}:`, `resource "${r.type}" "${r.name}" {`, ...renderBody(" ", r.attrs, "  ").map((l) => l.replace(/^ {2} {2}/, "    ").replace(/^(\s*) {2}/, "$1")), "}"].join("\n")).join("\n\n") + "\n");
    }
    default:
      return { out: "", err: `Terraform has no command named "${sub}".\n\nTo see all of Terraform's top-level commands, run:\n  terraform -help\n\n`, code: 1 };
  }
};
