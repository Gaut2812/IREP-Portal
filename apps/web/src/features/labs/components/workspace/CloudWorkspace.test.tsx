// @vitest-environment jsdom
/**
 * Cloud Lab workspace, step C2 (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5.5): Console, Credentials and Cost
 * tabs, the bar's cloud summary, Reset cloud, and the Console refreshing as soon as a command changes the cloud.
 * Commands run on the session's mock machine, as the terminal would run them.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import type { CloudResource } from "../../api/schemas";
import { advanceMockClock } from "../../mocks/clock";
import { machineFor } from "../../mocks/db";
import { HOME } from "../../mocks/machine/machine";
import { setPreset } from "../../mocks/presets";
import { detailLine, groupResources } from "./CloudTabs";
import { languageFor } from "./FileEditor";
import SessionScreen from "./SessionScreen";
import { toolsFor } from "./Workspace";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./LabTerminal", () => ({ default: ({ terminalId }: { terminalId: string }) => <div data-testid={`terminal-${terminalId}`} /> }));
vi.mock("./FileEditor", async (orig) => ({ ...(await orig<typeof import("./FileEditor")>()), default: ({ path }: { path: string }) => <div data-testid={`editor-${path}`} /> }));

const PUBLIC = JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: "*", Action: "s3:GetObject", Resource: "arn:aws:s3:::irep-college-records/*" }] });

async function openCloudLab() {
  setPreset("happy");
  const s = await labsApi.startPractice({ kind: "cloud", stopActive: false }, newIdempotencyKey());
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><SessionScreen sessionId={s.sessionId} /></QueryClientProvider>);
  advanceMockClock(5000);
  await screen.findByTestId("lab-workspace", {}, { timeout: 5000 });
  const m = machineFor(s.sessionId)!;
  const run = (line: string) => { const r = m.run(line); expect(r.code, `${line}\n${r.err}`).toBe(0); return r; };
  return { m, run };
}

afterEach(() => cleanup());

describe("Cloud workspace (plan §5.5)", () => {
  it("adds Console, Credentials and Cost after the divider; assessments have no Cost tab", async () => {
    await openCloudLab();
    for (const t of ["console", "credentials", "cost"]) expect(screen.getByTestId(`tab-tool:${t}`)).toBeTruthy();
    expect(screen.queryByTestId("tab-tool:yaml")).toBeNull();
    expect(screen.getByTestId("cloud-summary").textContent).toBe("ap-south-1 · 0 resources · ≈ ₹0/month");
    expect(screen.getByTestId("cloud-reset").textContent).toBe("Reset cloud");
    expect(screen.queryByTestId("lab-reset")).toBeNull();
    expect(toolsFor({ kind: "cloud", mode: "assessment" })).toEqual(["files", "console", "credentials"]);
    expect(toolsFor({ kind: "linux", mode: "practice" })).toEqual([]);
  });

  it("shows a public bucket in red with what's wrong, and green as soon as the fix runs", async () => {
    const { m, run } = await openCloudLab();
    m.fs.write(`${HOME}/public.json`, PUBLIC, m.system.actor(m.user));
    run("aws s3 mb s3://irep-college-records");
    run("aws s3api delete-public-access-block --bucket irep-college-records");
    run("aws s3api put-bucket-policy --bucket irep-college-records --policy file://public.json");
    run("aws iam create-user --user-name intern");
    run("aws iam attach-user-policy --user-name intern --policy-arn arn:aws:iam::aws:policy/AdministratorAccess");

    fireEvent.click(screen.getByTestId("tab-tool:console"));
    const bucket = await screen.findByTestId("cloud-resource-irep-college-records");
    expect(within(bucket).getByTestId("cloud-public").dataset.public).toBe("true");
    expect(within(bucket).getByTestId("cloud-public").textContent).toBe("Public");
    expect(within(bucket).getByTestId("cloud-flag-unencrypted")).toBeTruthy();
    expect(within(screen.getByTestId("cloud-service-iam")).getByTestId("cloud-flag-admin_access")).toBeTruthy();
    expect(screen.getByTestId("cloud-service-s3").textContent).toContain("S3 (1)");
    fireEvent.click(within(bucket).getByTestId("cloud-whats-wrong"));
    expect(within(bucket).getByTestId("cloud-why").textContent).toContain("Anyone on the internet can read this bucket");
    await waitFor(() => expect(screen.getByTestId("console-count").textContent).toBe("2"), { timeout: 7000 });

    run("aws s3api put-public-access-block --bucket irep-college-records --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true");
    // the events stream says the cloud changed: no wait for the 5 s poll
    await waitFor(() => expect(within(screen.getByTestId("cloud-resource-irep-college-records")).getByTestId("cloud-public").dataset.public).toBe("false"), { timeout: 3000 });
    expect(within(screen.getByTestId("cloud-resource-irep-college-records")).getByTestId("cloud-public").textContent).toBe("Not public");
  });

  it("masks the secret key, shows it on request and warns on copy", async () => {
    await openCloudLab();
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    fireEvent.click(screen.getByTestId("tab-tool:credentials"));
    const secret = await screen.findByTestId("cloud-cred-secret");
    expect(secret.textContent).toMatch(/^•+$/);
    expect(screen.getByTestId("cloud-cred-region").textContent).toBe("ap-south-1");
    expect(screen.getByTestId("cloud-keys-note").textContent).toContain("These keys work only inside this lab.");
    fireEvent.click(screen.getByTestId("cloud-cred-show"));
    expect(secret.textContent).toContain("irep-lab-only");
    fireEvent.click(screen.getByTestId("cloud-copy-access"));
    await waitFor(() => expect(write).toHaveBeenCalledWith("AKIAIREPLAB000000000"));
    expect((await screen.findByText(/Never paste real keys into chats or code\./))).toBeTruthy();
  });

  it("prices the fest site, then the NAT gateway that surprises people", async () => {
    const { run } = await openCloudLab();
    run("aws s3 mb s3://techzon-2027-site");
    run("aws s3 website s3://techzon-2027-site --index-document index.html");
    run("aws dynamodb create-table --table-name registrations --attribute-definitions AttributeName=email,AttributeType=S --key-schema AttributeName=email,KeyType=HASH --billing-mode PAY_PER_REQUEST");
    run("cd register && zip ../function.zip app.py");
    run("aws lambda create-function --function-name register --runtime python3.12 --handler app.handler --role arn:aws:iam::000000000000:role/lambda-exec --zip-file fileb://function.zip");
    fireEvent.click(screen.getByTestId("tab-tool:cost"));
    await waitFor(() => expect(screen.getByTestId("cloud-cost-total").textContent).toBe("≈ ₹180/month on real AWS"), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId("cloud-summary").textContent).toBe("ap-south-1 · 3 resources · ≈ ₹180/month"), { timeout: 7000 });
    expect(screen.getByTestId("cloud-cost").textContent).toContain("Prices for ap-south-1 (Mumbai) as of 2026-12-01. Estimate for learning; real bills differ.");

    run("aws ec2 create-nat-gateway --subnet-id subnet-0c1d2e3f4a5b60711");
    await waitFor(() => expect(screen.getByTestId("cloud-cost-total").textContent).toBe("≈ ₹3,614/month on real AWS"), { timeout: 3000 });
    const nat = screen.getAllByTestId("cloud-cost-line").find((l) => l.dataset.costly === "true")!;
    expect(nat.textContent).toContain("₹3,434");
    expect(nat.textContent).toContain("on real AWS this is the line item that surprises people");
  });

  it("Reset cloud deletes every resource after confirming", async () => {
    const { m, run } = await openCloudLab();
    run("aws s3 mb s3://techzon-2027-site");
    fireEvent.click(screen.getByTestId("tab-tool:console"));
    await screen.findByTestId("cloud-resource-techzon-2027-site");
    fireEvent.click(screen.getByTestId("cloud-reset"));
    const dialog = await screen.findByTestId("reset-cloud-dialog");
    expect(dialog.textContent).toContain("Your files in ~/ stay, including your Terraform files");
    fireEvent.click(within(dialog).getByTestId("reset-cloud-confirm"));
    expect(await screen.findByText("Your cloud is empty again.")).toBeTruthy();
    expect(m.cloud!.resources()).toEqual([]);
    expect(await screen.findByTestId("cloud-console-empty", {}, { timeout: 3000 })).toBeTruthy();
    expect(m.fs.read(`${HOME}/main.tf`)).toContain("techzon-2027-site");   // the home folder stays
  });
});

describe("Cloud helpers", () => {
  const r = (p: Partial<CloudResource>): CloudResource => ({ service: "s3", type: "bucket", id: "x", name: "x", region: "ap-south-1", status: "available", flags: [], createdAt: "2026-12-14T00:00:00Z", ...p });

  it("groups by service in the console's order", () => {
    const g = groupResources([r({ service: "dynamodb", id: "d" }), r({ service: "iam", id: "u" }), r({ service: "s3", id: "a" }), r({ service: "s3", id: "b" })]);
    expect(g.map((x) => `${x.service}:${x.items.length}`)).toEqual(["s3:2", "iam:1", "dynamodb:1"]);
  });

  it("writes the short facts after a name", () => {
    expect(detailLine(r({ details: { objects: "3", website: "on", versioning: "Off", encryption: "None" } }))).toBe("3 objects · Website on");
    expect(detailLine(r({ service: "lambda", type: "function", details: { runtime: "python3.12", handler: "app.handler", url: "http://x/" } }))).toBe("python3.12 · Function URL");
    expect(detailLine(r({ service: "dynamodb", type: "table", details: { key: "email", items: "0", billing: "PAY_PER_REQUEST" } }))).toBe("0 items · key email");
  });

  it("highlights Terraform files as HCL", () => {
    expect(languageFor("main.tf")).toBe("hcl");
    expect(languageFor("prod.tfvars")).toBe("hcl");
    expect(languageFor(".terraform.lock.hcl")).toBe("hcl");
  });
});
