/**
 * The mock lab's cloud (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §2.2, §6, decision D3): an in-memory stand-in
 * for the AWS-compatible emulator (moto server) the real Cloud lab runs inside the lab machine. Region ap-south-1,
 * account 000000000000. It keeps what the plan's two stories need:
 *
 * - S3: buckets, objects, bucket policies, ACLs, public access block, versioning, default encryption, lifecycle
 *   rules, static website hosting.
 * - IAM: users, AWS-managed and customer policies, attached and inline policies, and a small policy evaluator
 *   (Allow/Deny, wildcards; no conditions) for `simulate-principal-policy` and the `aws_iam_user_policy` check.
 * - DynamoDB tables and items, Lambda functions (the handler's `return {...}` literal is the reply) with function
 *   URLs, and NAT gateways (the expensive mistake of §2.2).
 *
 * Errors are `CloudError`s with the service's error code, so the `aws` CLI and Terraform print them as AWS does.
 * Everything here is mock-only: production builds never include it (`labs-bundle-check.mjs`).
 */
import { mockNow } from "../clock";

export const REGION = "ap-south-1";
export const ACCOUNT = "000000000000";

export class CloudError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) { super(message); }
}

export interface S3Object { key: string; body: string; lastModified: number; storageClass: string; contentType?: string }
export interface PublicAccessBlock { BlockPublicAcls: boolean; IgnorePublicAcls: boolean; BlockPublicPolicy: boolean; RestrictPublicBuckets: boolean }
export interface LifecycleRule { ID?: string; Status: "Enabled" | "Disabled"; Prefix?: string; Transitions: { Days: number; StorageClass: string }[]; ExpirationDays?: number }
export interface Bucket {
  name: string;
  createdAt: number;
  objects: Map<string, S3Object>;
  acl: "private" | "public-read";
  policy?: string;
  publicAccessBlock?: PublicAccessBlock;
  versioning?: "Enabled" | "Suspended";
  encryption?: "AES256" | "aws:kms";
  lifecycle?: LifecycleRule[];
  website?: { index: string; error?: string };
  /** "BucketOwnerEnforced" (the default since 2023): ACLs are off. */
  ownership: "BucketOwnerEnforced" | "BucketOwnerPreferred" | "ObjectWriter";
}
export interface IamUser { name: string; userId: string; createdAt: number; attached: Set<string>; inline: Map<string, string> }
export interface ManagedPolicy { arn: string; name: string; document: string; createdAt: number }
export type AttrValue = Record<string, unknown>;
export interface Table { name: string; createdAt: number; hashKey: string; hashType: string; rangeKey?: string; billing: string; items: Record<string, AttrValue>[] }
export interface LambdaFn { name: string; runtime: string; handler: string; role: string; code: Record<string, string>; createdAt: number; url?: { id: string; authType: string } }
export interface NatGateway { id: string; subnetId: string; allocationId?: string; createdAt: number }

/** The contract's `CloudResource` (Console tab). */
export interface CloudResourceView {
  service: "s3" | "iam" | "lambda" | "dynamodb" | "ec2" | "vpc";
  type: string; id: string; name: string; region: string; status: string;
  flags: ("public" | "admin_access" | "unencrypted" | "no_versioning" | "no_lifecycle" | "costly")[];
  createdAt: string; details?: Record<string, string>;
}

/**
 * The cost card's price list: ap-south-1 list prices (USD) and a fixed rupee rate, dated. A teaching estimate: the
 * fest site of §2.2 (website bucket, table, function) comes to about ₹180/month; a NAT gateway is $0.056/hour.
 */
export const PRICES = {
  date: "2026-12-01", inrPerUsd: 84, s3GbMonthUsd: 0.025, natHourUsd: 0.056,
  websiteInr: 94, dynamoInr: 60, lambdaInr: 25,
};

interface Statement { Effect?: unknown; Action?: unknown; NotAction?: unknown; Resource?: unknown; Principal?: unknown }

const AWS_POLICIES: Record<string, Statement[]> = {
  AdministratorAccess: [{ Effect: "Allow", Action: "*", Resource: "*" }],
  AmazonS3FullAccess: [{ Effect: "Allow", Action: ["s3:*", "s3-object-lambda:*"], Resource: "*" }],
  AmazonS3ReadOnlyAccess: [{ Effect: "Allow", Action: ["s3:Get*", "s3:List*", "s3:Describe*", "s3-object-lambda:Get*", "s3-object-lambda:List*"], Resource: "*" }],
  ReadOnlyAccess: [{ Effect: "Allow", Action: ["*:Get*", "*:List*", "*:Describe*"], Resource: "*" }],
  AmazonDynamoDBFullAccess: [{ Effect: "Allow", Action: "dynamodb:*", Resource: "*" }],
  AWSLambdaBasicExecutionRole: [{ Effect: "Allow", Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"], Resource: "*" }],
};
export const awsPolicyArn = (name: string) => `arn:aws:iam::aws:policy/${name === "AWSLambdaBasicExecutionRole" ? "service-role/" : ""}${name}`;

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)]);
const glob = (pattern: string, value: string, caseless: boolean) => {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, caseless ? "i" : "");
  return re.test(value);
};

/** An identity or bucket policy's statements, or the reason the document is malformed. */
export function parsePolicy(text: string): Statement[] | string {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return "Syntax errors in policy."; }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "Syntax errors in policy.";
  const st = (doc as { Statement?: unknown }).Statement;
  if (!st) return "Missing required field Statement";
  const list = (Array.isArray(st) ? st : [st]) as Statement[];
  for (const s of list) {
    if (s.Effect !== "Allow" && s.Effect !== "Deny") return "Invalid effect: " + String(s.Effect ?? "");
    if (!s.Action && !s.NotAction) return "Missing required field Action";
    if (!s.Resource) return "Missing required field Resource";
  }
  return list;
}

/** IAM's evaluation, simplified: an explicit Deny wins, then any Allow; nothing matching is an implicit deny. */
export function evaluate(statements: Statement[], action: string, resource: string): "allowed" | "explicitDeny" | "implicitDeny" {
  let allowed = false;
  for (const s of statements) {
    const actionHit = s.Action !== undefined ? asList(s.Action).some((a) => glob(a, action, true)) : !asList(s.NotAction).some((a) => glob(a, action, true));
    const resourceHit = asList(s.Resource).some((r) => glob(r, resource, false));
    if (!actionHit || !resourceHit) continue;
    if (s.Effect === "Deny") return "explicitDeny";
    allowed = true;
  }
  return allowed ? "allowed" : "implicitDeny";
}

const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const hex = (n: number, len: number) => n.toString(16).padStart(len, "0").slice(-len);

export class MockCloud {
  readonly buckets = new Map<string, Bucket>();
  readonly users = new Map<string, IamUser>();
  readonly policies = new Map<string, ManagedPolicy>();   // customer-managed, by ARN
  readonly tables = new Map<string, Table>();
  readonly functions = new Map<string, LambdaFn>();
  readonly natGateways = new Map<string, NatGateway>();
  private seq = 0;

  /** Deterministic ids: the same commands give the same ids in every mock run. */
  private nextId(prefix: string, len = 17): string { return `${prefix}${hex(0x0a11ce + ++this.seq * 7919, len)}`; }

  reset(): void {
    for (const m of [this.buckets, this.users, this.policies, this.tables, this.functions, this.natGateways]) m.clear();
  }

  // ------------------------------------------------------------------ S3

  bucket(name: string): Bucket {
    const b = this.buckets.get(name);
    if (!b) throw new CloudError("NoSuchBucket", "The specified bucket does not exist", 404);
    return b;
  }

  createBucket(name: string): Bucket {
    if (!BUCKET_NAME.test(name) || name.includes("..")) throw new CloudError("InvalidBucketName", "The specified bucket is not valid.");
    if (this.buckets.has(name)) {
      throw new CloudError("BucketAlreadyOwnedByYou", "Your previous request to create the named bucket succeeded and you already own it.", 409);
    }
    // As AWS creates buckets since April 2023: public access blocked and ACLs off, until someone changes them.
    const b: Bucket = {
      name, createdAt: mockNow(), objects: new Map(), acl: "private", ownership: "BucketOwnerEnforced",
      publicAccessBlock: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true },
    };
    this.buckets.set(name, b);
    return b;
  }

  deleteBucket(name: string, force = false): void {
    const b = this.bucket(name);
    if (b.objects.size && !force) throw new CloudError("BucketNotEmpty", "The bucket you tried to delete is not empty", 409);
    this.buckets.delete(name);
  }

  putObject(bucket: string, key: string, body: string, contentType?: string): S3Object {
    const b = this.bucket(bucket);
    const o: S3Object = { key, body, lastModified: mockNow(), storageClass: "STANDARD", contentType };
    b.objects.set(key, o);
    return o;
  }

  getObject(bucket: string, key: string): S3Object {
    const o = this.bucket(bucket).objects.get(key);
    if (!o) throw new CloudError("NoSuchKey", "The specified key does not exist.", 404);
    return o;
  }

  setPublicAccessBlock(bucket: string, pab: Partial<PublicAccessBlock>): void {
    const b = this.bucket(bucket);
    b.publicAccessBlock = {
      BlockPublicAcls: !!pab.BlockPublicAcls, IgnorePublicAcls: !!pab.IgnorePublicAcls,
      BlockPublicPolicy: !!pab.BlockPublicPolicy, RestrictPublicBuckets: !!pab.RestrictPublicBuckets,
    };
  }

  /** A bucket policy that grants anyone (`"Principal": "*"`) something. */
  static policyIsPublic(statements: Statement[]): boolean {
    return statements.some((s) => s.Effect === "Allow" && (s.Principal === "*" || (typeof s.Principal === "object" && s.Principal !== null && asList((s.Principal as { AWS?: unknown }).AWS).includes("*"))));
  }

  putBucketPolicy(bucket: string, text: string): void {
    const b = this.bucket(bucket);
    if (!text.trim().startsWith("{")) throw new CloudError("MalformedPolicy", "Policies must be valid JSON and the first byte must be '{'");
    const st = parsePolicy(text);
    if (typeof st === "string") throw new CloudError("MalformedPolicy", st);
    if (st.some((s) => s.Principal === undefined)) throw new CloudError("MalformedPolicy", "Missing required field Principal");
    const arn = `arn:aws:s3:::${bucket}`;
    if (st.some((s) => !asList(s.Resource).every((r) => r === arn || r.startsWith(`${arn}/`)))) throw new CloudError("MalformedPolicy", "Policy has invalid resource");
    if (b.publicAccessBlock?.BlockPublicPolicy && MockCloud.policyIsPublic(st)) {
      throw new CloudError("AccessDenied", "User: arn:aws:iam::000000000000:root is not authorized to perform: s3:PutBucketPolicy on resource: \"" + arn + "\" because public policies are blocked by the BlockPublicPolicy block public access setting.", 403);
    }
    b.policy = text;
  }

  putBucketAcl(bucket: string, acl: string): void {
    const b = this.bucket(bucket);
    if (acl !== "private" && acl !== "public-read") throw new CloudError("InvalidArgument", `Invalid canned ACL: ${acl}`);
    if (b.ownership === "BucketOwnerEnforced" && acl !== "private") throw new CloudError("AccessControlListNotSupported", "The bucket does not allow ACLs");
    if (acl === "public-read" && b.publicAccessBlock?.BlockPublicAcls) throw new CloudError("AccessDenied", "Access Denied", 403);
    b.acl = acl;
  }

  /** Public as the S3 console says it: a public policy or ACL that the public access block does not cancel. */
  isPublic(b: Bucket): boolean {
    const pab = b.publicAccessBlock;
    const st = b.policy ? parsePolicy(b.policy) : [];
    const byPolicy = typeof st !== "string" && MockCloud.policyIsPublic(st) && !pab?.RestrictPublicBuckets;
    const byAcl = b.acl === "public-read" && !pab?.IgnorePublicAcls;
    return byPolicy || byAcl;
  }

  /** Everyone can read `key` from outside (website hosting, a plain GET). */
  publicRead(b: Bucket, key: string): boolean {
    if (!this.isPublic(b)) return false;
    if (b.acl === "public-read" && !b.publicAccessBlock?.IgnorePublicAcls) return true;
    const st = b.policy ? parsePolicy(b.policy) : [];
    return typeof st !== "string" && evaluate(st.filter((s) => MockCloud.policyIsPublic([s])), "s3:GetObject", `arn:aws:s3:::${b.name}/${key}`) === "allowed";
  }

  setLifecycle(bucket: string, rules: LifecycleRule[]): void {
    const b = this.bucket(bucket);
    for (const r of rules) {
      if (r.Status !== "Enabled" && r.Status !== "Disabled") throw new CloudError("MalformedXML", "The XML you provided was not well-formed or did not validate against our published schema");
      for (const t of r.Transitions) {
        if (!["STANDARD_IA", "ONEZONE_IA", "INTELLIGENT_TIERING", "GLACIER", "GLACIER_IR", "DEEP_ARCHIVE"].includes(t.StorageClass)) {
          throw new CloudError("InvalidStorageClass", "The storage class you specified is not valid");
        }
        if (["STANDARD_IA", "ONEZONE_IA"].includes(t.StorageClass) && t.Days < 30) {
          throw new CloudError("InvalidArgument", `'Days' in Transition action must be greater than or equal to 30 for storageClass '${t.StorageClass}'`);
        }
      }
    }
    b.lifecycle = rules;
  }

  // ------------------------------------------------------------------ IAM

  user(name: string): IamUser {
    const u = this.users.get(name);
    if (!u) throw new CloudError("NoSuchEntity", `The user with name ${name} cannot be found.`, 404);
    return u;
  }

  createUser(name: string): IamUser {
    if (this.users.has(name)) throw new CloudError("EntityAlreadyExists", `User with name ${name} already exists.`, 409);
    const u: IamUser = { name, userId: `AIDA${this.nextId("", 17).toUpperCase()}`, createdAt: mockNow(), attached: new Set(), inline: new Map() };
    this.users.set(name, u);
    return u;
  }

  deleteUser(name: string): void {
    const u = this.user(name);
    if (u.attached.size || u.inline.size) throw new CloudError("DeleteConflict", "Cannot delete entity, must detach all policies first.", 409);
    this.users.delete(name);
  }

  userArn = (name: string) => `arn:aws:iam::${ACCOUNT}:user/${name}`;

  /** A policy's document by ARN: AWS-managed or the account's own. */
  policyDocument(arn: string): string {
    const managed = /^arn:aws:iam::aws:policy\/(?:service-role\/)?([\w+=,.@-]+)$/.exec(arn);
    if (managed && AWS_POLICIES[managed[1]]) return JSON.stringify({ Version: "2012-10-17", Statement: AWS_POLICIES[managed[1]] });
    const own = this.policies.get(arn);
    if (!own) throw new CloudError("NoSuchEntity", `Policy ${arn} does not exist or is not attachable.`, 404);
    return own.document;
  }

  createPolicy(name: string, document: string): ManagedPolicy {
    const st = parsePolicy(document);
    if (typeof st === "string") throw new CloudError("MalformedPolicyDocument", st);
    const arn = `arn:aws:iam::${ACCOUNT}:policy/${name}`;
    if (this.policies.has(arn)) throw new CloudError("EntityAlreadyExists", `A policy called ${name} already exists. Duplicate names are not allowed.`, 409);
    const p = { arn, name, document, createdAt: mockNow() };
    this.policies.set(arn, p);
    return p;
  }

  attachUserPolicy(user: string, arn: string): void {
    const u = this.user(user);
    this.policyDocument(arn);   // NoSuchEntity for an unknown policy
    u.attached.add(arn);
  }

  detachUserPolicy(user: string, arn: string): void {
    const u = this.user(user);
    if (!u.attached.delete(arn)) throw new CloudError("NoSuchEntity", `Policy ${arn} was not found.`, 404);
  }

  putUserPolicy(user: string, name: string, document: string): void {
    const u = this.user(user);
    const st = parsePolicy(document);
    if (typeof st === "string") throw new CloudError("MalformedPolicyDocument", st);
    u.inline.set(name, document);
  }

  deleteUserPolicy(user: string, name: string): void {
    const u = this.user(user);
    if (!u.inline.delete(name)) throw new CloudError("NoSuchEntity", `The user policy with name ${name} cannot be found.`, 404);
  }

  /** Every statement that applies to the user (attached and inline policies). */
  userStatements(name: string): Statement[] {
    const u = this.user(name);
    const docs = [...[...u.attached].map((a) => this.policyDocument(a)), ...u.inline.values()];
    return docs.flatMap((d) => { const st = parsePolicy(d); return typeof st === "string" ? [] : st; });
  }

  simulate(user: string, action: string, resource: string): "allowed" | "explicitDeny" | "implicitDeny" {
    return evaluate(this.userStatements(user), action, resource);
  }

  /** Full admin: AdministratorAccess, or any policy that allows every action on every resource. */
  isAdmin(user: string): boolean {
    const u = this.user(user);
    return u.attached.has(awsPolicyArn("AdministratorAccess"))
      || (this.simulate(user, "iam:CreateUser", "*") === "allowed" && this.simulate(user, "ec2:RunInstances", "*") === "allowed");
  }

  // ------------------------------------------------------------------ DynamoDB

  table(name: string): Table {
    const t = this.tables.get(name);
    if (!t) throw new CloudError("ResourceNotFoundException", "Requested resource not found", 400);
    return t;
  }

  createTable(t: Omit<Table, "createdAt" | "items">): Table {
    if (this.tables.has(t.name)) throw new CloudError("ResourceInUseException", `Table already exists: ${t.name}`);
    const table: Table = { ...t, createdAt: mockNow(), items: [] };
    this.tables.set(t.name, table);
    return table;
  }

  putItem(table: string, item: Record<string, AttrValue>): void {
    const t = this.table(table);
    if (!item[t.hashKey]) throw new CloudError("ValidationException", `One or more parameter values were invalid: Missing the key ${t.hashKey} in the item`);
    const key = JSON.stringify(item[t.hashKey]);
    const i = t.items.findIndex((x) => JSON.stringify(x[t.hashKey]) === key);
    if (i >= 0) t.items[i] = item;
    else t.items.push(item);
  }

  // ------------------------------------------------------------------ Lambda

  fn(name: string): LambdaFn {
    const f = this.functions.get(name);
    if (!f) throw new CloudError("ResourceNotFoundException", `Function not found: arn:aws:lambda:${REGION}:${ACCOUNT}:function:${name}`, 404);
    return f;
  }

  createFunction(f: Omit<LambdaFn, "createdAt">): LambdaFn {
    if (this.functions.has(f.name)) throw new CloudError("ResourceConflictException", `Function already exist: ${f.name}`, 409);
    if (!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(f.role)) {
      throw new CloudError("ValidationException", `1 validation error detected: Value '${f.role}' at 'role' failed to satisfy constraint: Member must satisfy regular expression pattern: arn:(aws[a-zA-Z-]*)?:iam::\\d{12}:role/?[a-zA-Z_0-9+=,.@\\-_/]+`);
    }
    // A missing module or handler is accepted, as AWS does: it fails at invoke with Lambda's own error.
    const fn: LambdaFn = { ...f, createdAt: mockNow() };
    this.functions.set(f.name, fn);
    return fn;
  }

  createFunctionUrl(name: string, authType: string): string {
    const f = this.fn(name);
    if (f.url) throw new CloudError("ResourceConflictException", `Failed to create function url config for [functionArn = arn:aws:lambda:${REGION}:${ACCOUNT}:function:${name}]. Error message:  FunctionUrlConfig exists for this Lambda function`, 409);
    f.url = { id: this.nextId("", 32), authType };
    return this.functionUrl(f);
  }

  functionUrl = (f: LambdaFn) => `http://${f.url!.id}.lambda-url.${REGION}.localhost:4566/`;

  /**
   * Runs the function: the mock does not run Python, it returns the handler's `return {...}` literal (a dict of
   * strings, numbers and booleans), as the lab's starter functions do. Anything else is the error Lambda reports.
   */
  invoke(name: string): { payload: string; error?: string } {
    const f = this.fn(name);
    const [file, fnName] = f.handler.split(".");
    const src = f.code[`${file}.py`];
    if (src === undefined) return { payload: JSON.stringify({ errorMessage: `Unable to import module '${file}': No module named '${file}'`, errorType: "Runtime.ImportModuleError", requestId: "", stackTrace: [] }), error: "Unhandled" };
    const body = new RegExp(`def\\s+${fnName}\\s*\\([^)]*\\)\\s*:([\\s\\S]*?)(?=\\ndef\\s|$)`).exec(src)?.[1];
    if (body === undefined) return { payload: JSON.stringify({ errorMessage: `Handler '${fnName}' missing on module '${file}'`, errorType: "Runtime.HandlerNotFound", requestId: "", stackTrace: [] }), error: "Unhandled" };
    const ret = /return\s+(\{[\s\S]*\})/.exec(body)?.[1];
    const value = ret ? pythonLiteral(ret) : undefined;
    return { payload: value === undefined ? "null" : JSON.stringify(value) };
  }

  // ------------------------------------------------------------------ EC2 / VPC

  createNatGateway(subnetId: string, allocationId?: string): NatGateway {
    if (!/^subnet-[0-9a-f]+$/.test(subnetId)) throw new CloudError("InvalidSubnetID.NotFound", `The subnet ID '${subnetId}' does not exist`);
    const g: NatGateway = { id: this.nextId("nat-"), subnetId, allocationId, createdAt: mockNow() };
    this.natGateways.set(g.id, g);
    return g;
  }

  deleteNatGateway(id: string): void {
    if (!this.natGateways.delete(id)) throw new CloudError("NatGatewayNotFound", `The Nat Gateway ${id} was not found`);
  }

  /** Resources by type for `aws_resource_count`: bucket, user, table, function, nat_gateway. */
  count(type: string): number {
    const m: Record<string, number> = {
      bucket: this.buckets.size, s3_bucket: this.buckets.size, user: this.users.size, iam_user: this.users.size,
      table: this.tables.size, dynamodb_table: this.tables.size, function: this.functions.size, lambda_function: this.functions.size,
      nat_gateway: this.natGateways.size,
    };
    return m[type] ?? 0;
  }

  // ------------------------------------------------------------------ Console and cost (plan §4.3)

  /** The Console tab's list: every resource with the flags the plan colours (red: public, admin access). */
  resources(): CloudResourceView[] {
    const iso = (ms: number) => new Date(ms).toISOString();
    const out: CloudResourceView[] = [];
    for (const b of [...this.buckets.values()].sort((x, y) => x.name.localeCompare(y.name))) {
      const flags: CloudResourceView["flags"] = [];
      if (this.isPublic(b)) flags.push("public");
      if (!b.encryption) flags.push("unencrypted");
      if (b.versioning !== "Enabled") flags.push("no_versioning");
      out.push({
        service: "s3", type: "bucket", id: `arn:aws:s3:::${b.name}`, name: b.name, region: REGION, status: "available", flags, createdAt: iso(b.createdAt),
        details: {
          objects: String(b.objects.size), website: b.website ? "on" : "off", versioning: b.versioning ?? "Off", encryption: b.encryption ?? "None",
          ...(b.lifecycle?.length ? { lifecycle: b.lifecycle.map((r) => r.Transitions.map((t) => `${t.StorageClass} after ${t.Days} days`).join(", ")).join("; ") } : {}),
        },
      });
    }
    for (const u of [...this.users.values()].sort((x, y) => x.name.localeCompare(y.name))) {
      const policies = [...[...u.attached].map((a) => a.slice(a.lastIndexOf("/") + 1)), ...u.inline.keys()];
      out.push({
        service: "iam", type: "user", id: this.userArn(u.name), name: u.name, region: "global", status: "active",
        flags: this.isAdmin(u.name) ? ["admin_access"] : [], createdAt: iso(u.createdAt), details: { policies: policies.join(", ") || "none" },
      });
    }
    for (const f of [...this.functions.values()].sort((x, y) => x.name.localeCompare(y.name))) {
      out.push({
        service: "lambda", type: "function", id: `arn:aws:lambda:${REGION}:${ACCOUNT}:function:${f.name}`, name: f.name, region: REGION, status: "Active",
        flags: [], createdAt: iso(f.createdAt), details: { runtime: f.runtime, handler: f.handler, ...(f.url ? { url: this.functionUrl(f) } : {}) },
      });
    }
    for (const t of [...this.tables.values()].sort((x, y) => x.name.localeCompare(y.name))) {
      out.push({
        service: "dynamodb", type: "table", id: `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${t.name}`, name: t.name, region: REGION, status: "ACTIVE",
        flags: [], createdAt: iso(t.createdAt), details: { key: t.hashKey, items: String(t.items.length), billing: t.billing },
      });
    }
    for (const g of this.natGateways.values()) {
      out.push({
        service: "vpc", type: "nat_gateway", id: g.id, name: g.id, region: REGION, status: "available", flags: ["costly"],
        createdAt: iso(g.createdAt), details: { subnet: g.subnetId },
      });
    }
    return out;
  }

  /** "≈ ₹180/month on real AWS": a teaching estimate from a dated price list, never a bill (plan §4.3). */
  cost(): { monthlyInr: number; lines: { resource: string; monthlyInr: number; note?: string }[]; priceDate: string } {
    const lines: { resource: string; monthlyInr: number; note?: string }[] = [];
    for (const b of this.buckets.values()) {
      const gb = [...b.objects.values()].reduce((n, o) => n + o.body.length, 0) / 1e9;
      const storage = Math.max(1, Math.round(gb * PRICES.s3GbMonthUsd * PRICES.inrPerUsd));
      lines.push(b.website
        ? { resource: `S3 bucket ${b.name}`, monthlyInr: storage + PRICES.websiteInr, note: "Website hosting: about 10 GB served a month" }
        : { resource: `S3 bucket ${b.name}`, monthlyInr: storage });
    }
    for (const t of this.tables.values()) lines.push({ resource: `DynamoDB table ${t.name}`, monthlyInr: PRICES.dynamoInr, note: "About 500,000 reads and writes a month, on demand" });
    for (const f of this.functions.values()) lines.push({ resource: `Lambda function ${f.name}`, monthlyInr: PRICES.lambdaInr, note: "About a million short calls a month, after the free tier" });
    for (const g of this.natGateways.values()) {
      lines.push({ resource: `NAT gateway ${g.id}`, monthlyInr: Math.round(PRICES.natHourUsd * 730 * PRICES.inrPerUsd), note: "Charged every hour it exists, used or not: on real AWS this is the line item that surprises people" });
    }
    if (this.users.size) lines.push({ resource: `IAM users (${this.users.size})`, monthlyInr: 0, note: "IAM is free" });
    return { monthlyInr: lines.reduce((n, l) => n + l.monthlyInr, 0), lines, priceDate: PRICES.date };
  }

  // ------------------------------------------------------------------ HTTP from inside the lab

  /** GET `http://<bucket>.s3-website.ap-south-1.localhost:4566/...` or a function URL. null: no such host. */
  http(host: string, path: string): { status: number; body: string; server: string } | null {
    const site = new RegExp(`^([a-z0-9.-]+)\\.s3-website[.-]${REGION}\\.localhost$`).exec(host);
    if (site) {
      const b = this.buckets.get(site[1]);
      if (!b) return { status: 404, body: "<html><body><h1>404 Not Found</h1><ul><li>Code: NoSuchBucket</li></ul></body></html>\n", server: "AmazonS3" };
      if (!b.website) return { status: 404, body: "<html><body><h1>404 Not Found</h1><ul><li>Code: NoSuchWebsiteConfiguration</li></ul></body></html>\n", server: "AmazonS3" };
      let key = decodeURIComponent(path.replace(/^\//, ""));
      if (!key || key.endsWith("/")) key += b.website.index;
      if (!this.publicRead(b, key)) return { status: 403, body: "<html><body><h1>403 Forbidden</h1><ul><li>Code: AccessDenied</li></ul></body></html>\n", server: "AmazonS3" };
      const o = b.objects.get(key) ?? (b.website.error ? b.objects.get(b.website.error) : undefined);
      return o ? { status: b.objects.has(key) ? 200 : 404, body: o.body, server: "AmazonS3" } : { status: 404, body: "<html><body><h1>404 Not Found</h1><ul><li>Code: NoSuchKey</li></ul></body></html>\n", server: "AmazonS3" };
    }
    const url = new RegExp(`^([0-9a-f]{32})\\.lambda-url\\.${REGION}\\.localhost$`).exec(host);
    if (url) {
      const f = [...this.functions.values()].find((x) => x.url?.id === url[1]);
      if (!f) return null;
      const r = this.invoke(f.name);
      if (r.error) return { status: 502, body: "Internal Server Error", server: "AWS Lambda" };
      const reply = JSON.parse(r.payload) as { statusCode?: number; body?: unknown } | null;
      const body = reply && typeof reply === "object" && "body" in reply ? reply.body : reply;
      return { status: reply?.statusCode ?? 200, body: typeof body === "string" ? body : JSON.stringify(body), server: "AWS Lambda" };
    }
    return null;
  }
}

/** A Python dict/list/str/number/bool/None literal as JSON, or undefined when it is anything more. */
/** Python's json.dumps with its default separators (", " and ": "), so replies read as the real runtime's. */
function pyDumps(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(pyDumps).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${pyDumps(x)}`).join(", ")}}`;
  return JSON.stringify(v ?? null);
}

export function pythonLiteral(src: string): unknown {
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const value = (): unknown => {
    ws();
    const c = src[i];
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++;
      const obj: Record<string, unknown> = {}, arr: unknown[] = [];
      ws();
      while (src[i] !== close) {
        if (c === "{") {
          const k = value();
          ws();
          if (src[i++] !== ":") throw new Error("expected :");
          obj[String(k)] = value();
        } else arr.push(value());
        ws();
        if (src[i] === ",") { i++; ws(); } else if (src[i] !== close) throw new Error("expected ,");
      }
      i++;
      return c === "{" ? obj : arr;
    }
    if (c === "'" || c === '"') {
      i++;
      let s = "";
      while (src[i] !== c) {
        if (i >= src.length) throw new Error("unterminated");
        if (src[i] === "\\") { i++; s += { n: "\n", t: "\t" }[src[i]] ?? src[i]; } else s += src[i];
        i++;
      }
      i++;
      return s;
    }
    if (src.startsWith("json.dumps(", i)) {
      i += "json.dumps(".length;
      const inner = value();
      ws();
      if (src[i++] !== ")") throw new Error("expected )");
      return pyDumps(inner);
    }
    const word = /^(True|False|None|-?\d+(?:\.\d+)?)/.exec(src.slice(i))?.[1];
    if (!word) throw new Error("not a literal");
    i += word.length;
    return word === "True" ? true : word === "False" ? false : word === "None" ? null : Number(word);
  };
  try {
    const v = value();
    ws();
    return i === src.length ? v : undefined;
  } catch {
    return undefined;
  }
}
