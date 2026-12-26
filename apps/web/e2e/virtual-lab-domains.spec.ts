import { expect, test, type Locator, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/**
 * Every lab through the real portal, API, gateway and the student's own environment. Nothing is mocked.
 * Needs scripts/start-irep.ps1. Containers: --grep @container. GPU: --grep @gpu. Virtual machines, one at a time: --grep @machine --workers=1.
 */
test.skip(process.env.IREP_LOCAL_CHECK !== "1", "Requires the local lab services");
test.use({ trace: "off", actionTimeout: 20000, viewport: { width: 1600, height: 950 } });
test.setTimeout(300000);
const api = (process.env.PLAYWRIGHT_API_URL || "http://localhost:8018/api/v1") + "/dev/labs/workspaces";
const shot = (page: Page, name: string) => page.screenshot({ path: `../../docs/verification/domain-labs/ui-${name}.png` });

async function open(page: Page, lab: string, identifier: string, name: string) {
  const { token } = await loginAs(page, "student", { identifier });
  const headers = { Authorization: "Bearer " + token };
  const post = (action: string, data: object = {}) => page.request.post(api + "/" + action, { headers, data, timeout: 90000 });
  const { active } = await (await page.request.get(api, { headers })).json();
  if (active) await post("stop", { project: active.project });
  await page.goto("/student/labs");
  const card = page.getByTestId("lab-" + lab);
  await expect(card.getByText(name, { exact: true })).toBeVisible({ timeout: 60000 });
  const launch = card.getByRole("button", { name: "Launch Lab" });
  if (await launch.count()) await launch.click();
  else {
    await card.getByRole("button", { name: "New project" }).click();
    await page.getByLabel("Project name").fill("Domain check");
    for (let i = 0; i < 5; i++) await page.getByRole("dialog").getByRole("button", { name: "Next" }).click();
    await page.getByText("Create & open").click();
  }
  await page.waitForURL("**/labs/projects/*", { timeout: 60000 });
  const project = page.url().split("/").at(-1)!;
  await expect(page.getByLabel("Connection status")).toHaveText("Connected", { timeout: 150000 });
  return { project, post, token };
}
/** Run the body, keep a picture of a failure, and always delete the project. */
function lab(title: string, key: string, name: string, student: string, body: (page: Page, w: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  test(title, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const w = await open(page, key, student + "@demo.edu", name);
    try {
      await header(page);
      await body(page, w);
      expect(errors.filter((e) => !/ResizeObserver/.test(e))).toEqual([]);
    } catch (e) {
      await shot(page, "failed-" + key);
      throw e;
    } finally {
      await w.post("delete", { project: w.project });
    }
  });
}
async function header(page: Page) {
  const bar = page.getByTestId("lab-shell").locator("header");
  for (const title of ["Back to Virtual Labs", "Resource usage", "Help", "Restart workspace"]) await expect(bar.getByTitle(title, { exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Stop Workspace" })).toBeVisible();
  await expect(bar.getByTestId("save-status")).toBeVisible();
  await expect(bar.getByTitle("Resource usage")).toContainText(/\d+% CPU · \d/, { timeout: 30000 });
}
const rows = (scope: Page | Locator, n = 0) => scope.getByTestId("terminal").nth(n).locator(".xterm-rows");
async function type(page: Page, text: string, n = 0) {
  const input = page.getByTestId("terminal").nth(n).locator(".xterm-helper-textarea");
  await input.focus();
  await page.keyboard.insertText(text);
  await page.keyboard.press("Enter");
}
async function write(page: Page, text: string) {
  await page.locator(".monaco-editor .view-lines").first().click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(text);
}
async function resume(page: Page, key: string) {
  await page.getByRole("button", { name: "Stop Workspace" }).click();
  await expect(page.getByRole("heading", { name: /^Stopped/ })).toBeVisible({ timeout: 60000 });
  await page.getByRole("button", { name: "Back to Virtual Labs" }).last().click();
  const card = page.getByTestId("lab-" + key);
  await expect(card.getByText("Stopped", { exact: true })).toBeVisible({ timeout: 30000 });
  await card.getByRole("button", { name: "Resume Workspace" }).click();
  await expect(page.getByLabel("Connection status")).toHaveText("Connected", { timeout: 150000 });
}

test.describe("@container", () => {
  lab("Programming: main.py prints HI in the real terminal", "py", "Python Programming", "uma.s", async (page, { post, project }) => {
    const ide = page.frameLocator('iframe[title="OpenVSCode Server"]');
    await ide.getByRole("treeitem", { name: "main.py" }).dblclick({ timeout: 60000 });
    await expect(ide.getByRole("tab", { name: /main\.py/ })).toBeVisible();
    await ide.locator(".monaco-editor .view-lines").first().click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    await page.keyboard.insertText('print("HI")');
    await ide.getByRole("button", { name: /^Run File/ }).first().click();
    const out = ide.locator(".integrated-terminal .xterm-rows").last();
    await expect(out).toContainText("HI", { timeout: 30000 });
    await expect(out).toContainText("main.py exited with code 0");
    await shot(page, "programming");
    const { files } = await (await post("snapshot", { project })).json();
    expect(files.find((f: { path: string }) => f.path === "main.py").text).toBe('print("HI")');
  });

  lab("Web: edit, run, live preview, console, stop, persistence", "web", "Web Development", "vijay.r", async (page) => {
    await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30000 });
    await write(page, '<h1>IREP page one</h1><script>console.log("from the page"); console.error("a page error")</script>');
    await expect(page.getByTestId("save-status")).toHaveText("Unsaved changes");
    await page.keyboard.press("Control+s");
    await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    const app = page.frameLocator('iframe[title="Application preview"]');
    await expect(app.getByRole("heading", { name: "IREP page one" })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: /^Browser console/ }).click();
    const log = page.getByRole("list", { name: "Browser console" });
    await expect(log).toContainText("from the page");
    await expect(log).toContainText("a page error");
    await write(page, "<h1>IREP page two</h1>");
    await page.keyboard.press("Control+s");
    await expect(async () => {
      if (!(await app.getByRole("heading", { name: "IREP page two" }).isVisible())) await page.getByRole("button", { name: "Refresh", exact: false }).last().click();
      await expect(app.getByRole("heading", { name: "IREP page two" })).toBeVisible({ timeout: 4000 });
    }).toPass({ timeout: 30000 });
    await page.getByRole("button", { name: "Mobile" }).click();
    await expect(page.getByText("375 px")).toBeVisible();
    await shot(page, "web");
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByText("No application is running")).toBeVisible({ timeout: 30000 });
    await resume(page, "web");
    await expect(page.locator(".monaco-editor").first()).toContainText("IREP page two", { timeout: 30000 });
  });

  lab("Database: create, insert, query, error, CSV, persistence", "sql", "SQL and Database", "uma.s", async (page) => {
    await expect(page.getByRole("button", { name: /^PostgreSQL/ })).toBeVisible({ timeout: 60000 });
    page.on("dialog", (d) => void d.accept(d.message().startsWith("Script") ? "check.sql" : "marks"));
    await page.getByRole("button", { name: "+ New script" }).click();
    await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30000 });
    const run = async (sql: string) => {
      await write(page, sql);
      await page.getByRole("button", { name: "Run", exact: true }).click();
    };
    await run("CREATE TABLE learners (id serial PRIMARY KEY, name text NOT NULL);\nINSERT INTO learners(name) VALUES ('Asha'),('Kiran');\nSELECT name, id * 10 AS score FROM learners ORDER BY id;");
    await expect(page.getByRole("cell", { name: "Kiran" })).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole("cell", { name: "20", exact: true })).toBeVisible();
    await page.getByLabel("CSV file").setInputFiles({ name: "marks.csv", mimeType: "text/csv", buffer: Buffer.from("name,mark\nAsha,91\nKiran,84\n") });
    await expect(page.getByText(/2 rows imported/)).toBeVisible({ timeout: 20000 });
    await run("SELECT sum(mark::int) AS total FROM marks;");
    await expect(page.getByRole("cell", { name: "175" })).toBeVisible({ timeout: 20000 });
    await shot(page, "database");
    await run("SELECT * FROM missing_table;");
    await expect(page.getByText(/missing_table.*does not exist/)).toBeVisible({ timeout: 20000 });
    await resume(page, "sql");
    await page.getByRole("button", { name: "check.sql" }).click({ timeout: 60000 });
    await expect(page.getByRole("button", { name: "learners" })).toBeVisible({ timeout: 60000 });
    await run("SELECT name FROM learners ORDER BY id;");
    await expect(page.getByRole("cell", { name: "Asha" })).toBeVisible({ timeout: 20000 });
  });

  lab("Database: relationships and backup", "sql", "SQL and Database", "uma.s", async (page) => {
    page.on("dialog", (d) => void d.accept("check.sql"));
    await page.getByRole("button", { name: "+ New script" }).click({ timeout: 60000 });
    await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30000 });
    await write(page, "CREATE TABLE teams (id int PRIMARY KEY);\nCREATE TABLE players (id int PRIMARY KEY, team_id int REFERENCES teams(id));\nINSERT INTO teams VALUES (77);");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expect(page.getByRole("button", { name: "players" })).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Relationships" }).click();
    const diagram = page.getByLabel("Relationships", { exact: true });
    await expect(diagram).toContainText("team_id", { timeout: 20000 });
    await expect(diagram.locator(".react-flow__edge")).toHaveCount(1);
    await shot(page, "database-relationships");
    await page.getByTitle("Save the whole database as SQL in the project").click();
    const file = page.getByRole("button", { name: /(backup|dump).*\.sql/i }).first();
    await expect(file).toBeVisible({ timeout: 30000 });
    await file.click();
    await expect(page.locator(".monaco-editor").first()).toContainText("PostgreSQL database dump", { timeout: 20000 });
  });

  lab("Data science: run cells, variables, charts, restart", "data", "Data Science", "vijay.r", async (page) => {
    const jupyter = page.frameLocator('iframe[title="JupyterLab"]');
    await jupyter.getByText("analysis.ipynb").first().dblclick({ timeout: 90000 });
    await expect(page.getByTestId("kernel-state")).toContainText("idle", { timeout: 60000 });
    const cell = jupyter.locator(".jp-CodeCell .cm-content").first();
    await cell.click();
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText('import pandas as pd, matplotlib.pyplot as plt\ndf = pd.read_csv("sample.csv")\ntotal = int(df.value.sum())\ndf.plot.bar(x="label", y="value"); plt.savefig("chart.png")\nprint("TOTAL", total)');
    await page.keyboard.press("Shift+Enter");
    await expect(jupyter.locator(".jp-OutputArea-output", { hasText: "TOTAL 205" })).toBeVisible({ timeout: 60000 });
    const names = page.getByTestId("variables");
    await expect(names.getByRole("button", { name: /^total/ })).toContainText("205", { timeout: 20000 });
    await names.getByRole("button", { name: /^df/ }).click();
    await expect(names.getByRole("cell", { name: "North" })).toBeVisible();
    await shot(page, "data-science");
    await page.getByRole("button", { name: "Outputs" }).click();
    await expect(page.getByRole("img", { name: "chart.png" })).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "Datasets" }).click();
    await page.getByRole("button", { name: "sample.csv" }).click();
    await expect(page.getByText(/sample\.csv · 4 rows · 3 columns/)).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Variables" }).click();
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Restart kernel" }).click();
    await expect(page.getByText("Run a cell. Its variables appear here.")).toBeVisible({ timeout: 30000 });
  });

  lab("AI: train on the processor, metrics, checkpoint, stop, runtime choice", "ai", "Artificial Intelligence", "uma.s", async (page) => {
    await expect(page.getByLabel("Runtime")).toBeVisible();
    await expect(page.getByTestId("ai-lab")).toContainText("This runtime has no GPU");
    await page.getByRole("button", { name: "Start training" }).click({ timeout: 60000 });
    await expect(page.getByTestId("metrics")).toContainText(/accuracy 0\.\d+/, { timeout: 90000 });
    await expect(page.getByLabel("Training jobs")).toContainText("Succeeded", { timeout: 120000 });
    await expect(page.getByTitle(/^Download .*\.pt$/).first()).toBeVisible({ timeout: 20000 });
    await shot(page, "ai");
    const saved = page.waitForEvent("download");
    await page.getByTitle(/^Download .*\.pt$/).first().click();
    expect((await saved).suggestedFilename()).toMatch(/\.pt$/);
    await page.getByLabel("Script arguments").fill("--epochs 5000");
    await page.getByRole("button", { name: "Start training" }).click();
    await page.getByRole("button", { name: "Stop training" }).click({ timeout: 30000 });
    await expect(page.getByRole("button", { name: "Start training" })).toBeVisible({ timeout: 30000 });
    await page.getByTitle("analysis.ipynb", { exact: true }).click();
    await expect(page.frameLocator('iframe[title="JupyterLab"]').locator(".jp-Notebook")).toBeVisible({ timeout: 60000 });
  });
});

test.describe("@gpu", () => {
  lab("AI on the GPU: change the runtime, train, see the GPU in use", "ai", "Artificial Intelligence", "uma.s", async (page) => {
    const runtime = page.getByLabel("Runtime");
    test.skip(!(await runtime.locator("option", { hasText: "GPU Standard" }).count()), "No GPU on this server");
    page.on("dialog", (d) => void d.accept());
    await runtime.selectOption({ value: "GPU Standard" });
    await expect(page.getByLabel("Connection status")).toHaveText("Starting", { timeout: 20000 });
    await expect(page.getByLabel("Connection status")).toHaveText("Connected", { timeout: 150000 });
    await expect(page.getByLabel("Resources and metrics")).toContainText(/NVIDIA/, { timeout: 30000 });
    await expect(page.getByLabel("Resources and metrics")).toContainText("GPU memory");
    await page.getByRole("button", { name: "Start training" }).click();
    await expect(page.getByLabel("Training log")).toContainText("cuda", { timeout: 60000 });
    await expect(page.getByLabel("Training jobs")).toContainText("Succeeded", { timeout: 120000 });
    await shot(page, "ai-gpu");
  });
});

test.describe("@machine", () => {
  lab("Linux: root terminal, tabs, clear, interrupt, exercise, reconnect, persistence", "linux", "Linux Administration", "vijay.r", async (page) => {
    await expect(rows(page)).toContainText("$", { timeout: 30000 });
    await type(page, "mkdir irep-project && echo 'My notes' > irep-project/notes.txt && cat irep-project/notes.txt && uname -s && sudo id -u");
    await expect(rows(page)).toContainText("My notes");
    await expect(rows(page)).toContainText("Linux");
    await page.getByRole("button", { name: "Check", exact: true }).first().click();
    await expect(page.getByRole("status").filter({ hasText: "Done" })).toBeVisible();
    await shot(page, "linux");
    await type(page, "sleep 300");
    await page.waitForTimeout(800);
    await page.keyboard.press("Control+c");
    await type(page, "echo code=$?");
    await expect(rows(page)).toContainText("code=130");
    await page.getByRole("button", { name: "Split" }).click();
    await expect(page.getByTestId("terminal")).toHaveCount(2);
    await type(page, "exit", 1);
    // A reload is a lost connection. The same shell goes on.
    await type(page, "LAB_MARK=kept");
    await page.reload();
    await expect(page.getByLabel("Connection status")).toHaveText("Connected", { timeout: 60000 });
    await type(page, "echo mark-$LAB_MARK");
    await expect(rows(page)).toContainText("mark-kept", { timeout: 15000 });
    await resume(page, "linux");
    await type(page, "cat irep-project/notes.txt");
    await expect(rows(page)).toContainText("My notes", { timeout: 15000 });
  });

  lab("Networking: build, ping, routes, cut a cable, restore", "net", "Networking", "vijay.r", async (page) => {
    await expect(page.getByTestId("canvas").getByText("srv1")).toBeVisible({ timeout: 30000 });
    await page.getByRole("button", { name: "Start network" }).click();
    await expect(page.getByTestId("network-state")).toHaveText("Network running", { timeout: 60000 });
    await page.getByLabel("From device").selectOption("pc1");
    const target = page.getByLabel("Destination");
    const log = page.getByLabel("Connectivity results");
    await target.fill("10.0.1.12");
    await page.getByRole("button", { name: /^Ping/ }).click();
    await expect(log).toContainText("0% packet loss", { timeout: 20000 });
    await target.fill("web.lab");
    await page.getByRole("button", { name: /HTTP/ }).click();
    await expect(log).toContainText(/200/, { timeout: 20000 });
    await page.getByTestId("canvas").getByText("r1", { exact: true }).click();
    await expect(page.getByTestId("live")).toContainText("10.0.2.0/24", { timeout: 15000 });
    await shot(page, "networking");
    await page.getByLabel("From device").selectOption("pc1");
    await page.getByRole("button", { name: "Open terminal on pc1" }).click();
    await expect(rows(page)).toContainText("pc1#", { timeout: 20000 });
    await type(page, "ip -br address; ip route");
    await expect(rows(page)).toContainText("default via 10.0.1.1");
    // Remove the router: the server can no longer be reached.
    await page.getByTitle("Remove device").click();
    await page.getByRole("button", { name: "Apply changes" }).click();
    await expect(page.getByTestId("network-state")).toHaveText("Network running", { timeout: 60000 });
    await page.getByRole("button", { name: "Connectivity tests" }).click();
    await target.fill("10.0.2.10");
    await page.getByRole("button", { name: /^Ping/ }).click();
    await expect(log).toContainText("100% packet loss", { timeout: 30000 });
    await resume(page, "net");
    await expect(page.getByTestId("canvas").getByText("srv1")).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId("canvas").getByText("r1", { exact: true })).toHaveCount(0);
  });

  lab("Cloud: local sandbox server, storage, real application, Terraform", "cloud", "Cloud Computing", "vijay.r", async (page) => {
    await expect(page.getByTestId("cloud-mode")).toContainText("emulated on your own machine");
    await expect(page.getByLabel("Real AWS")).toBeDisabled({ timeout: 20000 });
    await expect(page.getByText("no approved real cloud access", { exact: false })).toBeVisible({ timeout: 30000 });
    await shot(page, "cloud-overview");
    const nav = page.getByRole("navigation");
    await nav.getByRole("button", { name: "Compute" }).click();
    await page.getByLabel("Instance name").fill("web-check");
    await page.getByRole("button", { name: "Create instance" }).click();
    const row = page.getByRole("row", { name: /web-check/ });
    await expect(row).toContainText("running", { timeout: 60000 });
    await row.getByRole("button", { name: "Stop" }).click();
    await expect(row).toContainText("stopped", { timeout: 30000 });
    page.on("dialog", (d) => void d.accept(d.type() === "prompt" ? "irep-check" : undefined));
    await row.getByRole("button", { name: "Terminate" }).click();
    await expect(row).toContainText("terminated", { timeout: 30000 });
    await page.getByRole("button", { name: "Deploy application" }).click();
    await expect(page.getByRole("row", { name: /nginx:alpine/ })).toContainText("running", { timeout: 180000 });
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.getByLabel("Preview port").selectOption("8080");
    await expect(page.frameLocator('iframe[title="Application preview"]').getByText("Welcome to nginx!")).toBeVisible({ timeout: 30000 });
    await shot(page, "cloud-compute");
    await page.getByTitle("Close preview").click();
    await nav.getByRole("button", { name: "Object storage" }).click();
    await page.getByRole("button", { name: "Create bucket" }).click();
    await expect(page.getByRole("button", { name: "irep-check", exact: true })).toBeVisible({ timeout: 30000 });
    await page.getByLabel("Upload object").setInputFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hello cloud") });
    await expect(page.getByRole("row", { name: /hello\.txt.*11 B/ })).toBeVisible({ timeout: 30000 });
    await nav.getByRole("button", { name: "Cloud Shell" }).click();
    await type(page, "aws s3 cp s3://irep-check/hello.txt -; docker ps");
    await expect(rows(page)).toContainText("hello cloud", { timeout: 40000 });
    await nav.getByRole("button", { name: "Infrastructure as code" }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText(/Apply complete/)).toBeVisible({ timeout: 150000 });
    await shot(page, "cloud-terraform");
  });

  lab("DevOps: image, container, pipeline, Kubernetes", "ops", "DevOps", "uma.s", async (page) => {
    const nav = page.getByRole("navigation");
    await nav.getByRole("button", { name: "Images" }).click();
    await page.getByLabel("Dockerfile").selectOption("app/Dockerfile");
    await page.getByLabel("Image name").fill("irep-app:1");
    await page.getByRole("button", { name: "Build image" }).click();
    await expect(page.getByRole("row", { name: /irep-app/ })).toBeVisible({ timeout: 180000 });
    await nav.getByRole("button", { name: "Containers" }).click();
    await page.getByLabel("Image, for example nginx:alpine").fill("irep-app:1");
    await page.getByLabel("Name (optional)").fill("shop");
    await page.getByLabel("Ports, 8080:80").fill("8000:8000");
    await page.getByRole("button", { name: "Run container" }).click();
    const box = page.getByRole("row", { name: /shop/ });
    await expect(box).toContainText("running", { timeout: 60000 });
    await shot(page, "devops-containers");
    page.on("dialog", (d) => void d.accept());
    await box.getByTitle("Remove shop").click();
    await expect(box).toHaveCount(0, { timeout: 30000 });
    await nav.getByRole("button", { name: "Pipelines" }).click();
    await page.getByRole("main").getByRole("button", { name: /^Run/ }).first().click();
    await expect(page.getByTestId("pipeline-state")).toHaveText("Succeeded", { timeout: 240000 });
    await shot(page, "devops-pipeline");
    await nav.getByRole("button", { name: "Kubernetes" }).click();
    await page.getByRole("button", { name: "Start cluster" }).click();
    await expect(page.getByRole("row", { name: /Ready/ }).first()).toBeVisible({ timeout: 180000 });
    await page.getByRole("button", { name: "Apply", exact: true }).first().click();
    const deployment = page.getByRole("row", { name: /^irep-app \d of 2/ });
    await expect(deployment).toBeVisible({ timeout: 60000 });
    // The image is built in Docker. The cluster of this machine uses the same images.
    await expect(deployment).toContainText("2 of 2", { timeout: 120000 });
    await page.getByLabel("More irep-app").click();
    await expect(page.getByRole("row", { name: /^irep-app 3 of 3/ })).toBeVisible({ timeout: 60000 });
    await shot(page, "devops-kubernetes");
  });

  lab("Cloud pages: networking, databases, identity, monitoring, usage", "cloud", "Cloud Computing", "vijay.r", async (page) => {
    const nav = page.getByRole("navigation");
    page.on("dialog", (d) => void d.accept(d.type() === "prompt" ? d.defaultValue().replace("10.0.0.0/16", "10.9.0.0/16") : undefined));
    await nav.getByRole("button", { name: "Networking" }).click();
    await page.getByRole("button", { name: "Create virtual network" }).click();
    const vpc = page.getByRole("row", { name: /10\.9\.0\.0\/16/ });
    await vpc.getByRole("button", { name: "Add subnet" }).click({ timeout: 60000 });
    await expect(page.getByRole("row", { name: /10\.9\.0\.0\/24/ })).toBeVisible({ timeout: 30000 });
    await vpc.getByRole("button", { name: "Add firewall" }).click();
    const wall = page.getByRole("row", { name: /^web / });
    await wall.getByRole("button", { name: "Allow port" }).click({ timeout: 30000 });
    await expect(wall).toContainText("tcp 443 from 0.0.0.0/0", { timeout: 30000 });
    await shot(page, "cloud-networking");
    await nav.getByRole("button", { name: "Databases" }).click();
    await page.getByRole("button", { name: "Create database" }).click();
    const rds = page.getByRole("row", { name: /orders-db/ });
    await expect(rds).toContainText("available", { timeout: 40000 });
    await rds.getByRole("button", { name: "Delete" }).click();
    await expect(rds).toHaveCount(0, { timeout: 30000 });
    await nav.getByRole("button", { name: "Identity and access" }).click();
    await page.getByRole("button", { name: "Create user" }).click();
    const user = page.getByRole("row", { name: /developer/ });
    await user.getByRole("button", { name: "Give read-only access" }).click({ timeout: 30000 });
    await user.getByRole("button", { name: "Delete" }).click();
    await expect(user).toHaveCount(0, { timeout: 30000 });
    await nav.getByRole("button", { name: "Monitoring" }).click();
    await expect(page.getByRole("row", { name: /Moto/ })).toContainText("active", { timeout: 30000 });
    await nav.getByRole("button", { name: "Resource usage" }).click();
    await expect(page.getByRole("main")).toContainText(/% of 4 cores/, { timeout: 20000 });
    await expect(page.getByRole("main")).toContainText("System disk");
  });

  lab("DevOps pages: repository, deployment, monitoring, logs", "ops", "DevOps", "uma.s", async (page) => {
    const nav = page.getByRole("navigation");
    page.on("dialog", (d) => void d.accept(d.type() === "prompt" ? "feature" : undefined));
    await nav.getByRole("button", { name: "Repositories" }).click();
    await page.getByRole("button", { name: "Initialize this workspace" }).click({ timeout: 30000 });
    await page.getByLabel("Commit message").fill("First commit", { timeout: 30000 });
    await page.getByRole("button", { name: "Commit all" }).click();
    await expect(page.getByRole("main")).toContainText(/[0-9a-f]{7} First commit/, { timeout: 30000 });
    await expect(page.getByText("0 changed files")).toBeVisible({ timeout: 20000 });
    await page.getByRole("button", { name: "New branch" }).click();
    await expect(page.getByLabel("Branch")).toHaveValue("feature", { timeout: 20000 });
    await shot(page, "devops-repository");
    await nav.getByRole("button", { name: "Deployments" }).click();
    await page.getByRole("button", { name: "Deploy", exact: true }).first().click({ timeout: 30000 });
    await nav.getByRole("button", { name: "Containers" }).click();
    const box = page.getByRole("row", { name: /running/ }).first();
    await expect(box).toBeVisible({ timeout: 180000 });
    await nav.getByRole("button", { name: "Monitoring" }).click();
    await expect(page.getByRole("cell", { name: /[KM]iB \/ / }).first()).toBeVisible({ timeout: 30000 });
    await shot(page, "devops-monitoring");
    await nav.getByRole("button", { name: "Logs" }).click();
    await expect(page.getByRole("main")).toContainText(/systemd|kernel/, { timeout: 20000 });
    const source = page.getByLabel("Log source");
    await source.selectOption({ label: "workspace-cache-1" });  // The web app prints nothing until it is called; Redis logs its start.
    await expect(page.getByRole("main")).toContainText("Ready to accept connections", { timeout: 20000 });
  });
});

test("@container A signed-out or wrong user cannot open a lab connection", async ({ page, request }) => {
  const none = await request.post(api + "/bridge", { data: { project: "x", session: "y" } });
  expect(none.status()).toBe(401);
  const { token } = await loginAs(page, "trainer");
  const wrong = await request.post(api + "/bridge", { headers: { Authorization: "Bearer " + token }, data: { project: "x", session: "y" } });
  expect(wrong.status()).toBe(403);
});
