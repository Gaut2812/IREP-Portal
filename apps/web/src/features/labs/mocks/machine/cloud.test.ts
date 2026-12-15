/**
 * Cloud lab step C1 (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §2.2, §6): the mock cloud, the `aws` and
 * `terraform` subsets with their real output, and each AWS check failing before the work and passing after it.
 */
import { describe, expect, it } from "vitest";
import { runCheck } from "./checks";
import { evaluate, MockCloud, parsePolicy, pythonLiteral } from "./cloud";
import { HOME, MockMachine } from "./machine";
import { parseHcl } from "./terraform";

const lab = () => new MockMachine("cloud");
const write = (m: MockMachine, rel: string, text: string) => m.fs.write(`${HOME}/${rel}`, text, m.system.actor(m.user));
const check = (m: MockMachine, type: Parameters<typeof runCheck>[1]["type"], params: Record<string, string>) => runCheck(m, { type, params }).status;

const PUBLIC_READ = (bucket: string) => JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Sid: "PublicRead", Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: `arn:aws:s3:::${bucket}/*` }],
});
const READ_ONE_BUCKET = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Action: "s3:GetObject", Resource: "arn:aws:s3:::irep-college-records/*" }],
});

/** The assessment's setup (§2.2): a public bucket of student records and an intern with admin access. */
function leaky(m: MockMachine) {
  write(m, "public.json", PUBLIC_READ("irep-college-records"));
  write(m, "students-2026.csv", "register_no,name,phone\n2026AI001,Test Student,90000 00000\n");
  for (const line of [
    "aws s3 mb s3://irep-college-records",
    "aws s3api delete-public-access-block --bucket irep-college-records",
    "aws s3api put-bucket-policy --bucket irep-college-records --policy file://public.json",
    "aws s3 cp students-2026.csv s3://irep-college-records/",
    "aws iam create-user --user-name intern",
    "aws iam attach-user-policy --user-name intern --policy-arn arn:aws:iam::aws:policy/AdministratorAccess",
  ]) expect(m.run(line).code, line).toBe(0);
}

describe("aws CLI: the fest site of §2.2", () => {
  it("prints what aws-cli 2 prints", () => {
    const m = lab();
    expect(m.run("aws --version").out).toMatch(/^aws-cli\/2\.\d+\.\d+ Python\/3\.12/);
    expect(JSON.parse(m.run("aws sts get-caller-identity").out)).toMatchObject({ Account: "000000000000" });
    expect(m.run("aws s3 mb s3://techzon-2027-site").out).toBe("make_bucket: techzon-2027-site\n");
    expect(m.run("aws s3 mb s3://techzon-2027-site")).toMatchObject({ code: 1, err: expect.stringContaining("make_bucket failed: s3://techzon-2027-site An error occurred (BucketAlreadyOwnedByYou) when calling the CreateBucket operation") });
    expect(m.run("aws s3 ls").out).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} techzon-2027-site\n$/);
    expect(m.run("aws s3 sync site/ s3://techzon-2027-site").out).toBe("upload: site/index.html to s3://techzon-2027-site/index.html\n");
    expect(m.run("aws s3 sync site/ s3://techzon-2027-site").out).toBe("");   // nothing changed
    expect(m.run("aws s3 ls s3://techzon-2027-site").out).toMatch(/ index\.html\n$/);
    expect(m.run("aws s3 website s3://techzon-2027-site --index-document index.html")).toMatchObject({ code: 0, out: "" });
  });

  it("keeps a new bucket private until its public access block is lifted, as AWS does since 2023", () => {
    const m = lab();
    m.run("aws s3 mb s3://techzon-2027-site");
    m.run("aws s3 sync site/ s3://techzon-2027-site");
    m.run("aws s3 website s3://techzon-2027-site --index-document index.html");
    write(m, "public.json", PUBLIC_READ("techzon-2027-site"));
    const denied = m.run("aws s3api put-bucket-policy --bucket techzon-2027-site --policy file://public.json");
    expect(denied.code).toBe(254);
    expect(denied.err).toContain("An error occurred (AccessDenied) when calling the PutBucketPolicy operation");
    expect(denied.err).toContain("public policies are blocked by the BlockPublicPolicy block public access setting");
    expect(m.run("curl http://techzon-2027-site.s3-website.ap-south-1.localhost:4566/").out).toContain("403 Forbidden");
    expect(m.run("aws s3api delete-public-access-block --bucket techzon-2027-site").code).toBe(0);
    expect(m.run("aws s3api put-bucket-policy --bucket techzon-2027-site --policy file://public.json").code).toBe(0);
    expect(m.run("curl http://techzon-2027-site.s3-website.ap-south-1.localhost:4566/").out).toContain("<h1>Techzon 2027</h1>");
    expect(JSON.parse(m.run("aws s3api get-bucket-policy-status --bucket techzon-2027-site").out)).toEqual({ PolicyStatus: { IsPublic: true } });
    expect(m.run("aws s3api put-bucket-acl --bucket techzon-2027-site --acl public-read").err).toContain("(AccessControlListNotSupported)");
  });

  it("creates the registrations table, the register function and its URL", () => {
    const m = lab();
    const table = m.run("aws dynamodb create-table --table-name registrations --attribute-definitions AttributeName=email,AttributeType=S --key-schema AttributeName=email,KeyType=HASH --billing-mode PAY_PER_REQUEST");
    expect(table.code).toBe(0);
    expect(JSON.parse(table.out).TableDescription).toMatchObject({ TableName: "registrations", KeySchema: [{ AttributeName: "email", KeyType: "HASH" }] });
    expect(m.run(`aws dynamodb put-item --table-name registrations --item '{"email": {"S": "priya.r@demo.edu"}}'`).code).toBe(0);
    expect(JSON.parse(m.run("aws dynamodb scan --table-name registrations").out)).toMatchObject({ Count: 1 });
    expect(m.run("aws dynamodb list-tables --query TableNames[0] --output text").out).toBe("registrations\n");

    expect(m.run("cd register && zip ../function.zip app.py").out).toBe("  adding: app.py (stored 0%)\n");
    const fn = m.run("aws lambda create-function --function-name register --runtime python3.12 --handler app.handler --role arn:aws:iam::000000000000:role/lambda-exec --zip-file fileb://function.zip");
    expect(fn.code).toBe(0);
    expect(JSON.parse(fn.out)).toMatchObject({ FunctionName: "register", Runtime: "python3.12", Handler: "app.handler" });
    expect(m.run("aws lambda invoke --function-name register out.json").out).toContain('"StatusCode": 200');
    expect(m.run("cat out.json").out).toBe(JSON.stringify({ statusCode: 200, body: '{"message": "registered"}' }));
    const url = m.run("aws lambda create-function-url-config --function-name register --auth-type NONE --query FunctionUrl --output text").out.trim();
    expect(url).toMatch(/^http:\/\/[0-9a-f]{32}\.lambda-url\.ap-south-1\.localhost:4566\/$/);
    expect(m.run(`curl ${url}`).out).toBe('{"message": "registered"}');

    // the cost card: ≈ ₹180/month once the site bucket hosts a website
    m.run("aws s3 mb s3://techzon-2027-site");
    m.run("aws s3 website s3://techzon-2027-site --index-document index.html");
    expect(m.cloud!.cost().monthlyInr).toBe(180);
  });

  it("explains its errors the way the real CLI does", () => {
    const m = lab();
    m.run("aws iam create-user --user-name intern");
    write(m, "bad.json", '{"Version": "2012-10-17", "Statement": [{"Effect": "Allow" "Action": "s3:GetObject"}]}');
    const bad = m.run("aws iam put-user-policy --user-name intern --policy-name read --policy-document file://bad.json");
    expect(bad).toMatchObject({ code: 254, err: "\nAn error occurred (MalformedPolicyDocument) when calling the PutUserPolicy operation: Syntax errors in policy.\n" });
    expect(m.run("aws s3api get-bucket-policy --bucket nope")).toMatchObject({ code: 254, err: expect.stringContaining("(NoSuchBucket) when calling the GetBucketPolicy operation: The specified bucket does not exist") });
    expect(m.run("aws s3api put-bucket-versioning --versioning-configuration Status=Enabled")).toMatchObject({ code: 252, err: expect.stringContaining("aws: error: the following arguments are required: --bucket") });
    expect(m.run("aws s3api put-bucket-lifecycle-configuration --bucket b --lifecycle-configuration '{oops'").err).toContain("Error parsing parameter '--lifecycle-configuration': Invalid JSON");
    expect(m.run("aws iam put-user-policy --user-name intern --policy-name x --policy-document file://missing.json").err).toContain("Unable to load paramfile file://missing.json");
    expect(m.run("aws ec2 run-instances").err).toContain("Invalid choice: 'run-instances'. This lab supports:");
    expect(m.run("aws s3 ls --region us-east-1").err).toContain("this lab's cloud runs in ap-south-1 only");
  });

  it("puts a NAT gateway on the cost card", () => {
    const m = lab();
    const subnet = m.run("aws ec2 describe-subnets --query Subnets[0].SubnetId --output text").out.trim();
    expect(m.run(`aws ec2 create-nat-gateway --subnet-id ${subnet}`).code).toBe(0);
    const cost = m.cloud!.cost();
    expect(cost.lines[0]).toMatchObject({ monthlyInr: 3434, note: expect.stringContaining("line item that surprises people") });
    expect(m.cloud!.resources()[0]).toMatchObject({ service: "vpc", type: "nat_gateway", flags: ["costly"] });
  });

  it("is only in the Cloud lab", () => {
    expect(new MockMachine("linux").run("aws s3 ls").code).toBe(127);
  });
});

describe("aws checks: fail before the fix, pass after (Fix the leaky bucket)", () => {
  it("task 1: block all public access", () => {
    const m = lab();
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("fail");   // no bucket
    leaky(m);
    expect(m.cloud!.resources().find((r) => r.name === "irep-college-records")!.flags).toContain("public");
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("fail");
    m.run("aws s3api put-public-access-block --bucket irep-college-records --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=false");
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("fail");   // one left off: still public
    m.run("aws s3api put-public-access-block --bucket irep-college-records --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true");
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("pass");
    expect(m.cloud!.resources().find((r) => r.name === "irep-college-records")!.flags).not.toContain("public");
  });

  it("task 2: versioning and default encryption", () => {
    const m = lab();
    leaky(m);
    const p = { bucket: "irep-college-records", versioning: "Enabled", encryption: "AES256" };
    expect(check(m, "aws_s3_bucket_setting", p)).toBe("fail");
    m.run("aws s3api put-bucket-versioning --bucket irep-college-records --versioning-configuration Status=Enabled");
    expect(check(m, "aws_s3_bucket_setting", p)).toBe("fail");
    m.run(`aws s3api put-bucket-encryption --bucket irep-college-records --server-side-encryption-configuration '{"Rules": [{"ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]}'`);
    expect(check(m, "aws_s3_bucket_setting", p)).toBe("pass");
  });

  it("task 3: intern reads this one bucket and nothing more", () => {
    const m = lab();
    leaky(m);
    const p = { user: "intern", allow: "s3:GetObject arn:aws:s3:::irep-college-records/*", deny: "AdministratorAccess" };
    expect(check(m, "aws_iam_user_policy", p)).toBe("fail");   // admin
    m.run("aws iam detach-user-policy --user-name intern --policy-arn arn:aws:iam::aws:policy/AdministratorAccess");
    expect(check(m, "aws_iam_user_policy", p)).toBe("fail");   // nothing allowed
    m.run("aws iam attach-user-policy --user-name intern --policy-arn arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess");
    expect(check(m, "aws_iam_user_policy", p)).toBe("fail");   // every bucket
    m.run("aws iam detach-user-policy --user-name intern --policy-arn arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess");
    write(m, "read.json", READ_ONE_BUCKET);
    m.run("aws iam put-user-policy --user-name intern --policy-name read-records --policy-document file://read.json");
    expect(check(m, "aws_iam_user_policy", p)).toBe("pass");
    const sim = JSON.parse(m.run("aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::000000000000:user/intern --action-names s3:GetObject s3:PutObject --resource-arns arn:aws:s3:::irep-college-records/students-2026.csv").out);
    expect(sim.EvaluationResults.map((r: { EvalDecision: string }) => r.EvalDecision)).toEqual(["allowed", "implicitDeny"]);
  });

  it("task 4: a lifecycle rule to GLACIER after 30 days", () => {
    const m = lab();
    leaky(m);
    const p = { bucket: "irep-college-records", storageClass: "GLACIER", days: "30" };
    expect(check(m, "aws_s3_lifecycle_rule", p)).toBe("fail");
    write(m, "life.json", JSON.stringify({ Rules: [{ ID: "archive", Status: "Enabled", Filter: { Prefix: "" }, Transitions: [{ Days: 30, StorageClass: "GLACIER" }] }] }));
    expect(m.run("aws s3api put-bucket-lifecycle-configuration --bucket irep-college-records --lifecycle-configuration file://life.json").code).toBe(0);
    expect(check(m, "aws_s3_lifecycle_rule", p)).toBe("pass");
  });

  it("bucket, table, function and resource count", () => {
    const m = lab();
    expect(check(m, "aws_s3_bucket_exists", { bucket: "techzon-2027-site" })).toBe("fail");
    expect(check(m, "aws_dynamodb_table", { table: "registrations", key: "email" })).toBe("fail");
    expect(check(m, "aws_lambda_invoke", { function: "register", contains: "registered" })).toBe("fail");
    m.run("aws ec2 create-nat-gateway --subnet-id subnet-0c1d2e3f4a5b60711");
    expect(check(m, "aws_resource_count", { type: "nat_gateway", max: "0" })).toBe("fail");

    m.run("aws s3 mb s3://techzon-2027-site");
    m.run("aws dynamodb create-table --table-name registrations --attribute-definitions AttributeName=email,AttributeType=S --key-schema AttributeName=email,KeyType=HASH --billing-mode PAY_PER_REQUEST");
    m.run("cd register && zip ../function.zip app.py");
    m.run("aws lambda create-function --function-name register --runtime python3.12 --handler app.handler --role arn:aws:iam::000000000000:role/lambda-exec --zip-file fileb://function.zip");
    const nat = m.run("aws ec2 describe-nat-gateways --query NatGateways[0].NatGatewayId --output text").out.trim();
    m.run(`aws ec2 delete-nat-gateway --nat-gateway-id ${nat}`);
    expect(check(m, "aws_s3_bucket_exists", { bucket: "techzon-2027-site" })).toBe("pass");
    expect(check(m, "aws_dynamodb_table", { table: "registrations", key: "email" })).toBe("pass");
    expect(check(m, "aws_lambda_invoke", { function: "register", contains: "registered" })).toBe("pass");
    expect(check(m, "aws_resource_count", { type: "nat_gateway", max: "0" })).toBe("pass");
    expect(check(m, "aws_dynamodb_table", { table: "registrations", key: "phone" })).toBe("fail");
  });

  it("reports a broken check outside the Cloud lab", () => {
    expect(check(new MockMachine("linux"), "aws_s3_bucket_exists", { bucket: "x" })).toBe("error");
  });
});

describe("terraform", () => {
  const FIX_TF = `resource "aws_s3_bucket_public_access_block" "records" {
  bucket                  = "irep-college-records"
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "records" {
  bucket = "irep-college-records"
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "records" {
  bucket = "irep-college-records"
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "records" {
  bucket = "irep-college-records"
  rule {
    id     = "archive"
    status = "Enabled"
    filter {}
    transition {
      days          = 30
      storage_class = "GLACIER"
    }
  }
}
`;

  it("needs init, then plans, applies and shows no changes on the starter main.tf", () => {
    const m = lab();
    expect(m.run("terraform plan")).toMatchObject({ code: 1, err: expect.stringContaining("Error: Inconsistent dependency lock file") });
    expect(m.run("terraform init").out).toContain("Terraform has been successfully initialized!");
    const plan = m.run("terraform plan");
    expect(plan.code).toBe(0);
    expect(plan.out).toContain('  # aws_s3_bucket.site will be created\n  + resource "aws_s3_bucket" "site" {');
    expect(plan.out).toContain('      + bucket = "techzon-2027-site"');
    expect(plan.out).toContain("      + id     = (known after apply)".replace("(known after apply)", '"techzon-2027-site"'));
    expect(plan.out).toContain("Plan: 2 to add, 0 to change, 0 to destroy.");
    expect(m.cloud!.buckets.size).toBe(0);   // plan changes nothing

    const cancelled = m.run("terraform apply");
    expect(cancelled.code).toBe(1);
    expect(cancelled.err).toContain("Apply cancelled.");
    const applied = m.run("terraform apply -auto-approve");
    expect(applied.code).toBe(0);
    expect(applied.out).toContain("aws_s3_bucket.site: Creation complete after 0s [id=techzon-2027-site]");
    expect(applied.out).toContain("Apply complete! Resources: 2 added, 0 changed, 0 destroyed.");
    expect(m.cloud!.tables.get("registrations")?.hashKey).toBe("email");
    expect(m.run("terraform plan").out).toContain("No changes. Your infrastructure matches the configuration.");
    expect(m.run("terraform state list").out).toBe("aws_s3_bucket.site\naws_dynamodb_table.registrations\n");
  });

  it("fixes the leaky bucket: checks fail before apply and pass after; echo yes approves", () => {
    const m = lab();
    leaky(m);
    m.run("mkdir fix");
    write(m, "fix/main.tf", FIX_TF);
    m.run("cd fix && terraform init");
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("fail");
    const r = m.run("cd fix && echo yes | terraform apply");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Enter a value: yes");
    expect(r.out).toContain("Apply complete! Resources: 4 added, 0 changed, 0 destroyed.");
    expect(check(m, "aws_s3_public_access_blocked", { bucket: "irep-college-records" })).toBe("pass");
    expect(check(m, "aws_s3_bucket_setting", { bucket: "irep-college-records", versioning: "Enabled", encryption: "AES256" })).toBe("pass");
    expect(check(m, "aws_s3_lifecycle_rule", { bucket: "irep-college-records", storageClass: "GLACIER", days: "30" })).toBe("pass");
  });

  it("updates in place, replaces on a new name, and destroys", () => {
    const m = lab();
    write(m, "main.tf", 'resource "aws_dynamodb_table" "t" {\n  name         = "registrations"\n  billing_mode = "PAY_PER_REQUEST"\n  hash_key     = "email"\n  attribute {\n    name = "email"\n    type = "S"\n  }\n}\n');
    m.run("terraform init");
    m.run("terraform apply -auto-approve");
    write(m, "main.tf", m.fs.read(`${HOME}/main.tf`).replace('"PAY_PER_REQUEST"', '"PROVISIONED"'));
    const upd = m.run("terraform plan").out;
    expect(upd).toContain("# aws_dynamodb_table.t will be updated in-place");
    expect(upd).toContain('~ billing_mode = "PAY_PER_REQUEST" -> "PROVISIONED"');
    expect(upd).toContain("Plan: 0 to add, 1 to change, 0 to destroy.");
    write(m, "main.tf", m.fs.read(`${HOME}/main.tf`).replace('"registrations"', '"signups"'));
    const rep = m.run("terraform plan").out;
    expect(rep).toContain("# aws_dynamodb_table.t must be replaced");
    expect(rep).toContain('~ name         = "registrations" -> "signups" # forces replacement');
    expect(m.run("terraform apply -auto-approve").out).toContain("Apply complete! Resources: 1 added, 0 changed, 1 destroyed.");
    expect([...m.cloud!.tables.keys()]).toEqual(["signups"]);
    expect(m.run("terraform destroy -auto-approve").out).toContain("Destroy complete! Resources: 1 destroyed.");
    expect(m.cloud!.tables.size).toBe(0);
  });

  it("names a bucket that has no name, as Terraform does", () => {
    const m = lab();
    write(m, "main.tf", 'resource "aws_s3_bucket" "logs" {}\n');
    m.run("terraform init");
    expect(m.run("terraform plan").out).toContain("+ bucket = (known after apply)");
    expect(m.run("terraform apply -auto-approve").out).toMatch(/aws_s3_bucket\.logs: Creation complete after 0s \[id=terraform-\d{26}\]/);
    expect(m.run("terraform plan").out).toContain("No changes.");
  });

  it("plans again what was deleted outside Terraform (Reset cloud keeps the state file)", () => {
    const m = lab();
    m.run("terraform init");
    m.run("terraform apply -auto-approve");
    m.cloud!.reset();
    expect(m.run("terraform plan").out).toContain("Plan: 2 to add, 0 to change, 0 to destroy.");
  });

  it("builds a function from a zip with references, outputs and a URL", () => {
    const m = lab();
    m.run("cd register && zip ../function.zip app.py");
    write(m, "main.tf", `resource "aws_iam_role" "exec" {
  name               = "register-exec"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_lambda_function" "register" {
  function_name = "register"
  role          = aws_iam_role.exec.arn
  handler       = "app.handler"
  runtime       = "python3.12"
  filename      = "function.zip"
}

resource "aws_lambda_function_url" "register" {
  function_name      = aws_lambda_function.register.function_name
  authorization_type = "NONE"
}

output "register_url" {
  value = aws_lambda_function_url.register.function_url
}
`);
    m.run("terraform init");
    expect(m.run("terraform plan").out).toContain("+ function_url       = (known after apply)");
    const r = m.run("terraform apply -auto-approve");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/Outputs:\n\nregister_url = "http:\/\/[0-9a-f]{32}\.lambda-url\.ap-south-1\.localhost:4566\/"/);
    expect(m.cloud!.fn("register").role).toBe("arn:aws:iam::000000000000:role/register-exec");
    const url = m.run("terraform output -raw register_url").out.trim();
    expect(m.run(`curl ${url}`).out).toBe('{"message": "registered"}');
  });

  it("shows Terraform's error boxes", () => {
    const m = lab();
    write(m, "main.tf", 'resource "aws_instance" "web" {\n  ami = "ami-123"\n}\n');
    m.run("terraform init");
    expect(m.run("terraform plan").err).toContain('│ Error: Resource type not available in this lab\n│ \n│   on main.tf line 1, in resource "aws_instance" "web":\n│    1: resource "aws_instance" "web" {');
    write(m, "main.tf", 'resource "aws_s3_bucket_versioning" "v" {\n  versioning_configuration {\n    status = "Enabled"\n  }\n}\n');
    expect(m.run("terraform validate").err).toContain('The argument "bucket" is required, but no definition was found.');
    write(m, "main.tf", 'resource "aws_s3_bucket" "b" {\n  bucket = "unterminated\n}\n');
    expect(m.run("terraform plan").err).toContain("Error: Unterminated template string");
    write(m, "main.tf", 'resource "aws_s3_bucket" "b" {\n  bucket = "irep-college-records"\n}\n');
    m.run("terraform init");
    leaky(m);
    const clash = m.run("terraform apply -auto-approve");
    expect(clash.code).toBe(1);
    expect(clash.err).toContain("creating S3 Bucket (irep-college-records)");
    expect(clash.err).toContain("BucketAlreadyOwnedByYou");
    expect(m.run("terraform validate").out).toBe("Success! The configuration is valid.\n\n");
  });
});

describe("cloud internals", () => {
  it("evaluates IAM policies: explicit deny wins, wildcards match", () => {
    const st = parsePolicy(JSON.stringify({ Statement: [{ Effect: "Allow", Action: "s3:*", Resource: "*" }, { Effect: "Deny", Action: "s3:DeleteObject", Resource: "arn:aws:s3:::b/*" }] }));
    if (typeof st === "string") throw new Error(st);
    expect(evaluate(st, "s3:GetObject", "arn:aws:s3:::b/x")).toBe("allowed");
    expect(evaluate(st, "s3:DeleteObject", "arn:aws:s3:::b/x")).toBe("explicitDeny");
    expect(evaluate(st, "iam:CreateUser", "*")).toBe("implicitDeny");
    expect(parsePolicy("{")).toBe("Syntax errors in policy.");
  });

  it("reads Python literals for Lambda replies", () => {
    expect(pythonLiteral(`{"ok": True, 'n': 2, "none": None, "body": json.dumps({"a": [1, 2]})}`)).toEqual({ ok: true, n: 2, none: null, body: '{"a": [1, 2]}' });
    expect(pythonLiteral("{'a': compute()}")).toBeUndefined();
  });

  it("parses HCL: heredocs, interpolation and nested blocks", () => {
    const [b] = parseHcl('resource "aws_s3_bucket_policy" "p" {\n  bucket = "x-${var.env}"\n  policy = <<-EOT\n    {"a": 1}\n  EOT\n  # comment\n  rule {\n    n = [1, 2]\n  }\n}\n', "main.tf");
    expect(b.labels).toEqual(["aws_s3_bucket_policy", "p"]);
    expect([...b.body.attrs.keys()]).toEqual(["bucket", "policy"]);
    expect(b.body.blocks[0].type).toBe("rule");
  });

  it("gives deterministic ids", () => {
    const a = new MockCloud(), b = new MockCloud();
    expect(a.createNatGateway("subnet-0c1d2e3f4a5b60711").id).toBe(b.createNatGateway("subnet-0c1d2e3f4a5b60711").id);
  });
});
