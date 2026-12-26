import { test, expect, type Locator, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";
const local = process.env.IREP_LOCAL_CHECK === "1";
test.skip(!local && !process.env.IREP_WORKSPACE_KEY, "Requires local Docker Compose services");
test.use({ trace: "off", actionTimeout: 18000 });
test.setTimeout(180000);
const api = (process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1") + "/dev/labs/workspaces";
const shot = async (page: Page, name: string) =>
  page.screenshot({ path: "../../docs/verification/virtual-lab/" + (local ? "runtime-" : "live-") + name + ".png" });

async function runTerminal(terminal: Locator, command: string) {
  // Deliver a single paste to xterm so delayed workbench dialogs cannot steal individual keystrokes.
  await terminal.evaluate((target, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    target.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, command);
  await terminal.press("Enter");
}
async function create(page: Page, tool = "Code Workspace") {
  await page.goto("/student/labs");
  if (tool === "Create Project") await page.getByText(tool, { exact: true }).click();
  else await page.getByTestId("lab-py").getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Project name").fill("CPU practical");
  const wizard = page.getByRole("dialog");
  if (tool === "Create Project") await wizard.getByLabel("Lab type").selectOption("web");
  const next = wizard.getByRole("button", { name: "Next" });
  await next.click();
  // The web lab has its own screen. VS Code is still a choice there.
  if (tool === "Create Project") await wizard.getByText(/OpenVSCode/).first().click();
  for (let i = 0; i < 2; i++) await next.click();
  await wizard.getByText("Refresh runtime availability").click();
  await expect(wizard.getByText(/Manager online/)).toBeVisible();
  await expect(wizard.getByText(/Installed profiles/)).toContainText("web");
  const cpu = wizard.getByRole("button", { name: /CPU Standard.*2 vCPU.*2 GB RAM.*Available/ });
  await cpu.click();
  await shot(page, "wizard");
  await next.click();
  await next.click();
  await page.getByText("Create & open").click();
  await page.waitForURL("**/labs/projects/*");
  return page.url().split("/").at(-1)!;
}
test("Offline CPU exercise runners and persistent SQL database", async ({ page }) => {
  const { token } = await loginAs(page, "student");
  const headers = { Authorization: "Bearer " + token };
  const project = crypto.randomUUID();
  async function run(language: string, source: string) {
    const r = await page.request.post(api + "/practice", { headers, data: { project, language, source } });
    expect(r.ok()).toBeTruthy();
    const result = await r.json();
    expect(result.error, result.text).toBeFalsy();
    return result;
  }
  expect((await run("Python", "print(21*2)")).text).toContain("42");
  expect((await run("JavaScript", "console.log(21*2)")).text).toContain("42");
  expect((await run("C", '#include <stdio.h>\\nint main(){puts("42");}'.replace("\\n", "\n"))).text).toContain(
    "42",
  );
  expect(
    (await run("C++", "#include <iostream>\\nint main(){std::cout<<42;}".replace("\\n", "\n"))).text,
  ).toContain("42");
  expect(
    (await run("Java", "class Main { public static void main(String[] a){System.out.println(42);} }")).text,
  ).toContain("42");
  await run("SQL", "create table demo as select 42 as answer");
  expect((await run("SQL", "select * from demo")).rows).toEqual([["answer"], ["42"]]);
  if (!local) await page.request.post(api + "/delete", { headers, data: { project } });
});
test("OpenVSCode terminal, authenticated preview, volume, isolation and JupyterLab", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { token } = await loginAs(page, "student");
  const headers = { Authorization: "Bearer " + token };
  const project = await create(page);
  const post = (action: string, extra: object = {}) =>
    page.request.post(api + "/" + action, { headers, data: { project, ...extra } });
  try {
    page.on("response", (r) => {
      if (r.url().includes(".localhost:19842") && r.status() >= 400)
        console.log(r.status(), new URL(r.url()).pathname.slice(0, 90));
    });
    page.on("console", (m) => {
      if (m.type() === "error")
        console.log(
          m
            .text()
            .replace(/(token|tkn)=\S+/gi, "redacted")
            .slice(0, 180),
        );
    });
    const frame = page.frameLocator('iframe[title="OpenVSCode Server"]');
    await expect(frame.locator(".monaco-workbench")).toBeVisible({ timeout: 40000 });
    // Trust only this freshly created, test-owned fixture. Leave the product's default protection on.
    const trust = frame.getByText("Yes, I trust the authors", { exact: true }).first();
    if (await trust.waitFor({ timeout: 8500 }).then(() => true, () => false)) await trust.click();
    await frame.getByText("main.py", { exact: true }).first().dblclick();
    await page.waitForTimeout(1200);
    const host = page.frames().find((f) => f.url().includes(".localhost:19842"))!;
    expect(
      (
        await page.request.get("http://127.0.0.1:19842/", {
          headers: { host: new URL(host.url()).host, cookie: "" },
        })
      ).status(),
    ).toBe(403);
    await frame.locator(".monaco-editor").first().click();
    await page.keyboard.press("Control+Backquote");
    const terminal = frame.locator(".xterm-helper-textarea").first();
    await terminal.waitFor({ state: "attached", timeout: 50000 });
    await terminal.focus();
    await page.waitForTimeout(4200);
    await terminal.focus();
    await runTerminal(terminal,
      `echo 'print("IREP Python Lab Working")' > main.py; python main.py | tee proof.txt; echo '<h1>IREP live application</h1>' > index.html; python -m http.server 3000`,
    );
    await page.waitForTimeout(1100);
    await expect
      .poll(async () => JSON.stringify((await (await post("snapshot")).json()).files), { timeout: 15000 })
      .toContain('"proof.txt","text":"IREP Python Lab Working');
    if (await trust.isVisible()) await trust.click();
    await shot(page, "code");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(
      page.frameLocator('iframe[title="Application preview"]').getByText("IREP live application"),
    ).toBeVisible();
    await shot(page, "preview");
    const other = await browser.newPage();
    const second = await loginAs(other, "student", { identifier: "learner.harbour@demo.invalid" });
    const otherFiles = await other.request.post(api + "/snapshot", {
      headers: { Authorization: "Bearer " + second.token },
      data: { project },
    });
    expect((await otherFiles.json()).files).toBeNull();
    await other.close();
    await page.getByRole("button", { name: "Stop Workspace" }).click();
    await expect(page.getByText("Stopped · CPU practical")).toBeVisible();
    await page.getByRole("button", { name: "Start workspace" }).click();
    await expect(frame.locator(".monaco-workbench")).toBeVisible({ timeout: 40000 });
    expect(JSON.stringify(await (await post("snapshot")).json())).toContain('"proof.txt","text":"IREP Python Lab Working');
    await page.getByTitle("Switch workspace").click();
    await expect(page.frameLocator('iframe[title="JupyterLab"]').getByText("proof.txt").first()).toBeVisible({
      timeout: 60000,
    });
  } catch (e) {
    await shot(page, "diagnostic");
    throw e;
  } finally {
    await post("stop");
  }
});
test("Notebook execution and trainer feedback", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { token } = await loginAs(page, "student");
  const headers = { Authorization: "Bearer " + token };
  const teacher = await browser.newPage();
  const trainer = await loginAs(teacher, "trainer");
  const staffHeaders = { Authorization: "Bearer " + trainer.token };
  const exchange = api.replace("/workspaces", "/projects");
  const title = "CPU classification " + crypto.randomUUID().slice(0, 8);
  const board = await (await page.request.get(exchange, { headers })).json();
  const publication = await teacher.request.post(exchange, {
    headers: staffHeaders,
    data: {
      batch: board.batch,
      title,
      lab: "ml",
      mode: "Notebook",
      tech: "Python",
      program: "Data science",
      runtime: "CPU Standard",
      due: "2099-12-31",
      difficulty: "Beginner",
      instructions: "Train a CPU classifier.",
      criteria: "Show the predictions.",
      files: [{ path: "sample.csv", text: "x,y\\n0,0\\n1,1" }],
    },
  });
  expect(publication.ok()).toBeTruthy();
  const assignment = (await publication.json()).id;
  await page.goto("/student/labs");
  await page.getByRole("button", { name: /Trainer assigned/ }).click();
  await page.locator("article").filter({ hasText: title }).getByText("Start Lab").click();
  await page.waitForURL("**/labs/projects/*");
  const project = page.url().split("/").at(-1)!;
  const post = (action: string) => page.request.post(api + "/" + action, { headers, data: { project } });
  try {
    const lab = page.frameLocator('iframe[title="JupyterLab"]');
    await expect(lab.locator(".jp-LabShell")).toBeVisible({ timeout: 50000 });
    await expect(lab.getByText("sample.csv").first()).toBeVisible();
    await lab.locator(".jp-LauncherCard[data-category='Notebook']").first().click();
    const cell = lab.locator(".jp-CodeCell .cm-content").first();
    await cell.click();
    await page.keyboard.insertText(
      "import numpy as np\nprint(np.arange(10))\nfrom sklearn.tree import DecisionTreeClassifier\nX = [[0],[1],[2],[3]]\ny = [0,0,1,1]\nmodel = DecisionTreeClassifier().fit(X,y)\nprint('Training accuracy',model.score(X,y))",
    );
    await page.keyboard.press("Shift+Enter");
    await expect(lab.locator(".jp-OutputArea").first()).toContainText("Training accuracy 1.0", { timeout: 35000 });
    await expect(lab.locator(".jp-OutputArea").first()).toContainText("0 1 2 3 4 5 6 7 8 9");
    await page.keyboard.press("Control+s");
    await lab.getByRole("button", { name: "Rename and Save" }).click();
    await expect
      .poll(async () => JSON.stringify((await (await post("snapshot")).json()).files))
      .toContain("Training accuracy 1.0");
    await shot(page, "notebook");
    await page.getByRole("button", { name: "Submit project" }).click();
    await page.getByLabel("Outcomes").fill("Trained the model.");
    await page.getByText("Submit snapshot").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const progress = (await (await teacher.request.get(exchange, { headers: staffHeaders })).json()).progress.find(
      (p: { assignment: string }) => p.assignment === assignment,
    );
    const path = exchange + "/" + assignment + "/" + progress.student + "/" + progress.versions[0].id;
    const submission = await teacher.request.get(path, { headers: staffHeaders });
    expect(await submission.text()).toContain("Training accuracy 1.0");
    const result = await teacher.request.post(path + "/review", {
      headers: staffHeaders,
      data: { status: "Approved", marks: 90, feedback: "CPU results verified." },
    });
    expect(result.ok()).toBeTruthy();
    await page.reload();
    await page.getByRole("button", { name: "Submit project" }).click();
    await expect(page.getByText("CPU results verified.")).toBeVisible();
    await teacher.close();
  } catch (e) {
    await shot(page, "lab-diagnostic");
    throw e;
  } finally {
    await post("stop");
  }
});

test("Integrated portal login, dashboards, student pages and manager recovery", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.name));
  page.on("console", (msg) => {
    if (msg.type() === "error" && msg.text().includes("Failed to fetch")) errors.push("Failed to fetch");
  });
  await page.goto("/login");
  await page.getByTestId("login-identifier").fill("priya.r@demo.edu");
  await page.getByTestId("login-password").fill("password123");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("student-greeting")).toBeVisible({ timeout: 45000 });
  await expect(page.getByTestId("readiness-card")).toBeVisible();
  await page.goto("/student/labs");
  await expect(page.getByTestId("project-home").getByText("Manager online")).toBeVisible({ timeout: 30000 });
  await page.route(api, (route) => route.abort("failed"));
  await page.getByTestId("lab-py").getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Check availability");
  const next = dialog.getByRole("button", { name: "Next" });
  for (let i = 0; i < 3; i++) await next.click();
  await expect(dialog.getByText(/Image availability unknown/)).toBeVisible();
  await expect(dialog.getByText(/Missing .* image/)).toHaveCount(0);
  await expect(next).toBeDisabled();
  await page.unroute(api);
  await dialog.getByRole("button", { name: "Start workspace" }).click();
  await expect(dialog.getByRole("button", { name: /CPU Standard.*Available/ })).toBeEnabled();
  for (const [route, id] of [["courses", "course-cards"], ["live", "live-sessions"], ["coding", "coding-lab"]]) {
    await page.goto("/student/" + route);
    await expect(page.getByTestId(id).first()).toBeVisible({ timeout: 45000 });
  }
  await loginAs(page, "trainer");
  await page.goto("/trainer");
  await expect(page.getByTestId("trainer-kpis")).toBeVisible({ timeout: 30000 });
  await loginAs(page, "admin");
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Colleges", exact: true })).toBeVisible({ timeout: 30000 });
  expect(errors).toEqual([]);
});

test("Web Development OpenVSCode and JavaScript preview", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { token } = await loginAs(page, "student");
  const project = await create(page, "Create Project");
  try {
    const frame = page.frameLocator('iframe[title="OpenVSCode Server"]');
    await expect(frame.locator(".monaco-workbench")).toBeVisible({ timeout: 50000 });
    const trust = frame.getByText("Yes, I trust the authors", { exact: true }).first();
    if (await trust.waitFor({ timeout: 8500 }).then(() => true, () => false)) await trust.click();
    await frame.getByText("index.html", { exact: true }).first().dblclick();
    await frame.locator(".monaco-editor").first().click();
    await page.keyboard.press("Control+Backquote");
    const terminal = frame.locator(".xterm-helper-textarea").first();
    await terminal.waitFor({ state: "attached", timeout: 50000 });
    await page.waitForTimeout(4500);
    await terminal.focus();
    await runTerminal(terminal,
      `echo '<link rel="stylesheet" href="/style.css"><h1>Loading</h1><script type="module" src="/app.js"></script>' > index.html; echo 'h1 {color: teal; font-family: sans-serif;}' > style.css; echo 'document.querySelector("h1").textContent="IREP Web Lab Working"' > app.js; python3 -m http.server 3000`,
    );
    await page.waitForTimeout(4500);
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const heading = page.frameLocator('iframe[title="Application preview"]').getByText("IREP Web Lab Working");
    await expect(heading).toBeVisible({ timeout: 20000 });
    await expect(heading).toHaveCSS("color", "rgb(0, 128, 128)");
    if (await trust.isVisible()) await trust.click();
    await shot(page, "web");
  } catch (e) {
    await shot(page, "web-diagnostic");
    throw e;
  } finally {
    await page.request.post(api + "/stop", { headers: { Authorization: "Bearer " + token }, data: { project } });
  }
});
