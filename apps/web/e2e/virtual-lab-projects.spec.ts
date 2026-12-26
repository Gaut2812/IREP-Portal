import { test, expect, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

// The browser simulation is off for real students. Build with NEXT_PUBLIC_LAB_SIMULATION=true, then set IREP_LAB_SIMULATION=1.
test.skip(process.env.IREP_LAB_SIMULATION !== "1", "Requires a build with the browser simulation");
async function selectSimulation(page: Page) {
  await page.addInitScript(() => {
    if (window === window.top) sessionStorage.setItem("irep-lab-demo", "yes");
  });
}
test.beforeEach(async ({ page }) => selectSimulation(page));
test.setTimeout(90000);
test.use({ actionTimeout: 12000 });
const screenshot = async (page: Page, name: string) => {
  if (process.env.IREP_LAB_SCREENSHOTS === "1")
    await page.screenshot({ path: "../../docs/verification/virtual-lab/" + name + ".png" });
};
async function wizard(page: Page, gpu = false) {
  const dialog = page.getByRole("dialog");
  for (let i = 0; i < 5; i++) {
    if (i === 3 && gpu) await dialog.getByText("GPU Standard", { exact: true }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
  }
  await dialog.getByText("Create & open").click();
  await expect(page.getByTitle("Back to Virtual Lab")).toBeVisible();
}
test("student edits and resumes a simulated notebook, manages files and projects", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loginAs(page, "student");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/student/labs");
  await expect(page.getByText("Continue working")).toBeVisible();
  await screenshot(page, "dashboard");
  await page.getByText("Create Project", { exact: true }).click();
  await page.getByLabel("Project name").fill("Vision experiment");
  await screenshot(page, "create");
  await wizard(page, true);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText(/Waiting in queue/).first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible({ timeout: 12000 });
  await page.getByText("Run all", { exact: true }).click();
  await expect(page.getByText(/Demo training/).first()).toBeVisible({ timeout: 12000 });
  await page.getByTitle("Resources", { exact: true }).click();
  await expect(page.getByText(/Remaining 01:59/)).toBeVisible();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await screenshot(page, "notebook");
  await page.getByText("+ Markdown", { exact: true }).click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30000 });
  await page.keyboard.insertText("# Notebook milestone");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Notebook milestone" })).toBeVisible();
  await page.getByTitle("Move cell down").nth(1).click();
  await page.getByTitle("Duplicate cell").nth(2).click();
  await page.getByTitle("Delete cell").nth(3).click();
  await page.getByTitle("Explorer", { exact: true }).click();
  page.once("dialog", (d) => d.accept("notes.txt"));
  await page.getByTitle("New file", { exact: true }).click();
  await page
    .locator('input[aria-label="Upload files"]')
    .setInputFiles({ name: "training.csv", buffer: Buffer.from("name,value\nA,3\nB,9"), mimeType: "text/csv" });
  await expect(page.getByText(/Dashboard preview/)).toBeVisible();
  const file = page.waitForEvent("download");
  await page.getByLabel("Actions for training.csv").selectOption("Download");
  expect((await file).suggestedFilename()).toBe("training.csv");
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Notebook milestone" })).toBeVisible();
  await expect(page.getByTitle("training.csv", { exact: true })).toBeVisible();
  await page.getByTitle("Back to Virtual Lab").click();
  const home = page.getByTestId("project-home");
  await expect(home.getByText("Vision experiment").first()).toBeVisible();
  page.once("dialog", (d) => d.accept("Revised model"));
  await page.getByRole("button", { name: /^My projects/ }).click();
  await home.getByLabel("Actions for Vision experiment").selectOption("Rename");
  await home.getByLabel("Actions for Revised model").selectOption("Duplicate");
  page.once("dialog", (d) => d.accept());
  await home.getByLabel("Actions for Revised model (copy)").selectOption("Delete");
  await expect(home.getByText("Revised model (copy)")).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("SQL, responsive IDE, mobile and role guard", async ({ page }) => {
  await loginAs(page, "student");
  await page.goto("/student/labs");
  await page.getByRole("button", { name: /^My projects/ }).click();
  await page.getByRole("link", { name: "Employee SQL Database", exact: true }).click();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible({ timeout: 12000 });
  await page.getByText("▶ Run query").click();
  await expect(page.getByText("Export CSV")).toBeVisible();
  await screenshot(page, "sql");
  await page.getByTitle("Back to Virtual Lab").click();
  await page.getByRole("button", { name: /^My projects/ }).click();
  await page.getByRole("link", { name: "Personal Portfolio Website", exact: true }).click();
  await expect(page.frameLocator("iframe").getByRole("heading")).toContainText("Anya");
  await page.getByTitle("Mobile", { exact: true }).click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
  await screenshot(page, "ide");
  await page.getByTitle("Close preview").click();
  for (const width of [1920, 1366, 820, 390]) {
    await page.setViewportSize({ width, height: 768 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.goto("/admin/labs");
  await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
});
test("trainer publishes, assigned student submits a snapshot and receives feedback", async ({ page, browser }) => {
  // Assignments are saved, so every run needs its own title.
  const title = "Classification practical " + crypto.randomUUID().slice(0, 8);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const student = await browser.newPage();
  await selectSimulation(student);
  await loginAs(student, "student");
  const { token } = await loginAs(page, "trainer");
  const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
  const res = await page.request.get(api + "/trainer/batches", { headers: { Authorization: "Bearer " + token } });
  const batch = (await res.json()).batches.find((b: { id: string }) => b.id === "bat_aids_s5_aids");
  await page.goto("/trainer/labs/assignments");
  await page.getByText("Create assignment").click();
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page
    .getByLabel("Training program")
    .selectOption({ label: batch.program || batch.track || "Independent practice" });
  await page.getByLabel("Assigned batch").selectOption(batch.id);
  await page.getByLabel("Deadline").fill("2099-12-31");
  await page.getByLabel("Instructions").fill("Train a classifier.");
  await page.getByLabel("Evaluation criteria").fill("Explain your work.");
  await screenshot(page, "trainer");
  await page.getByText("Publish assignment").click();
  await expect(page.getByText(/Published to/)).toBeVisible();
  await student.goto("/student/labs");
  await student.getByRole("button", { name: /Trainer assigned/ }).click();
  await student.locator("article").filter({ hasText: title }).getByText("Start Lab").click();
  await wizard(student);
  await student.getByRole("button", { name: "Submit project" }).click();
  await student.getByLabel("Outcomes").fill("Compared classes.");
  await student.getByText("Submit snapshot").click();
  await expect(student.getByRole("dialog")).toHaveCount(0);
  await page.getByText("Refresh", { exact: true }).click();
  const practical = page.locator("article").filter({ hasText: title });
  await practical.getByText("Review v1").first().click();
  await expect(page.getByText("Outcomes · Compared classes.")).toBeVisible();
  await page.getByLabel("Decision").selectOption("Changes requested");
  await page.getByLabel("Marks out of 100").fill("75");
  await page.getByLabel("Feedback").fill("Explain the split.");
  await page.getByText("Save review").click();
  await expect(page.getByText(/Review saved/)).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "Submit project" }).click();
  await expect(student.getByText("Explain the split.")).toBeVisible();
  await student.getByLabel("Outcomes").fill("Explained the validation split.");
  await student.getByText("Resubmit", { exact: true }).click();
  await expect(student.getByRole("dialog")).toHaveCount(0);
  await page.getByText("Refresh", { exact: true }).click();
  await practical.getByText("Review v2").first().click();
  await expect(page.getByText("Outcomes · Explained the validation split.")).toBeVisible();
  await page.getByLabel("Decision").selectOption("Approved");
  await page.getByLabel("Marks out of 100").fill("95");
  await page.getByLabel("Feedback").fill("Clear analysis.");
  await screenshot(page, "review");
  await page.getByText("Save review").click();
  await expect(page.getByText(/Review saved/)).toBeVisible();
  await student.reload();
  await student.getByRole("button", { name: "Submit project" }).click();
  await expect(student.getByText("Clear analysis.")).toBeVisible();
  await expect(student.getByText("Explain the split.")).toBeVisible();
  await student.close();
});
test("opens all 14 lab types with their assigned tools", async ({ page }) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    // The HTML preview must block scripts (its sandbox is checked below), and Chromium reports each block.
    if (msg.type() === "error" && !msg.text().startsWith("Blocked script execution in 'about:srcdoc'"))
      errors.push(msg.text().slice(0, 180));
  });
  await loginAs(page, "student");
  await page.goto("/student/labs");
  const labs = [
    "ai",
    "ml",
    "deep",
    "gen",
    "data",
    "py",
    "java",
    "cpp",
    "full",
    "web",
    "sql",
    "analytics",
    "dsa",
    "ops",
  ];
  for (const lab of labs) {
    await test.step(lab, async () => {
      await page.getByText("Create Project", { exact: true }).click();
      await page.getByLabel("Project name").fill("Practice " + lab);
      await page.getByLabel("Lab type").selectOption(lab);
      await wizard(page);
      if (["ai", "ml", "deep", "gen", "data", "analytics"].includes(lab)) {
        await expect(page.getByText("+ Code", { exact: true })).toBeVisible();
        if (lab === "gen") {
          await page.getByTitle("Prompts").click();
          await expect(page.getByPlaceholder("Prompt")).toBeVisible();
        }
      } else {
        await expect(page.locator(".monaco-editor").first()).toBeVisible({ timeout: 15000 });
        if (lab === "ops") await expect(page.getByLabel("Terminal input")).toBeVisible();
        if (lab === "dsa") await expect(page.getByLabel("Coding language")).toBeVisible();
        if (lab === "sql") await expect(page.getByText("Format query")).toBeVisible();
        if (["full", "web"].includes(lab)) await expect(page.locator("iframe")).toHaveAttribute("sandbox", "");
        if (lab === "py") {
          await page.locator(".monaco-editor").first().click();
          await page.keyboard.press("Control+End");
          await page.keyboard.insertText("\n# saved script");
          await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible();
          await page.reload();
          await expect(page.locator(".view-lines")).toContainText("saved script");
        }
      }
      await page.getByTitle("Back to Virtual Lab").click();
      await expect(page.getByTestId("project-home")).toBeVisible();
      await expect(page.locator(".monaco-editor")).toHaveCount(0);
    });
  }
  expect(errors).toEqual([]);
});

test("notebook import, draft isolation and project backup", async ({ page }) => {
  await loginAs(page, "student");
  await page.goto("/student/labs");
  await page.getByText("Import Project", { exact: true }).click();
  const notebook = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [{ id: "m1", cell_type: "markdown", source: ["# Imported notebook"], metadata: {} }],
  };
  await page
    .getByRole("dialog")
    .locator("input[type=file]")
    .setInputFiles({
      name: "Field study.ipynb",
      buffer: Buffer.from(JSON.stringify(notebook)),
      mimeType: "application/json",
    });
  await expect(page.getByLabel("Project name")).toHaveValue("Field study");
  await wizard(page);
  await expect(page.getByRole("heading", { name: "Imported notebook" })).toBeVisible();
  await page.getByRole("button", { name: "File", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByText("Download project", { exact: true }).click();
  expect((await download).suggestedFilename()).toBe("Field study.irep");
  const second = await page.context().newPage();
  await loginAs(second, "student", { identifier: "learner.harbour@demo.invalid" });
  await second.goto(page.url());
  await expect(second.getByText("Project unavailable in this account or browser.")).toBeVisible();
  await second.close();
});

test("admin page shows live data only", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/admin/labs");
  await expect(page.getByRole("heading", { name: "Lab workspaces" })).toBeVisible();
  await expect(page.getByTestId("cloud-access").getByText("Amazon Web Services")).toBeVisible();
  await expect(page.getByTestId("lab-environments")).toBeVisible();
  await expect(page.getByText(/Simulation only|Fictional (data|operations|figures|students)/)).toHaveCount(0);
  await screenshot(page, "admin");
});
