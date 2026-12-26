import { test, expect, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

// Needs the local lab services with virtual machines: scripts/start-irep.ps1, then IREP_LOCAL_CHECK=1.
test.skip(process.env.IREP_LOCAL_CHECK !== "1", "Requires the local lab services");
test.use({ trace: "off", actionTimeout: 20000, viewport: { width: 1440, height: 900 } });
test.setTimeout(240000);
const api = (process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1") + "/dev/labs";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: "../../docs/verification/virtual-lab/machine-" + name + ".png" });

async function terminal(page: Page) {
  const input = page.getByTestId("terminal").first().locator(".xterm-helper-textarea");
  await input.waitFor({ state: "attached", timeout: 90000 });
  await expect(page.getByTestId("terminal").first().locator(".xterm-rows")).toContainText("$", { timeout: 30000 });
  return async (command: string) => {
    await input.focus();
    await page.keyboard.insertText(command);
    await page.keyboard.press("Enter");
  };
}

test("Trainer assigns a Linux lab with checks, student solves it as root, trainer sees real results", async ({ page, browser }) => {
  const title = "Linux users " + crypto.randomUUID().slice(0, 8);
  const teacher = await browser.newPage();
  await loginAs(teacher, "trainer");
  const { token } = await loginAs(page, "student");
  const headers = { Authorization: "Bearer " + token };
  const { batch } = await (await page.request.get(api + "/projects", { headers })).json();
  await teacher.goto("/trainer/labs/assignments");
  await teacher.getByRole("button", { name: "Create assignment" }).click();
  await teacher.getByLabel("Title", { exact: true }).fill(title);
  const program = teacher.getByLabel("Training program");
  for (const option of await program.locator("option").allTextContents()) {
    await program.selectOption(option);
    if (await teacher.getByLabel("Assigned batch").locator(`option[value="${batch}"]`).count()) break;
  }
  await teacher.getByLabel("Assigned batch").selectOption(batch);
  await teacher.getByLabel("Lab type").selectOption("linux");
  await teacher.getByLabel("Deadline").fill("2099-12-31");
  await teacher.getByLabel("Instructions").fill("Create the user asha, then write the kernel release to kernel.txt.");
  await teacher.getByLabel("Evaluation criteria").fill("Both checks pass.");
  await teacher.locator('input[name="files"]').setInputFiles({ name: "README.md", mimeType: "text/markdown", buffer: Buffer.from("# Task") });
  for (const [i, check] of [["User exists", "id asha", "asha"], ["Kernel saved", "grep -x $(uname -r) kernel.txt", "generic"]].entries()) {
    await teacher.getByRole("button", { name: "Add check" }).click();
    await teacher.getByLabel("Check name " + (i + 1)).fill(check[0]);
    await teacher.getByLabel("Command " + (i + 1)).fill(check[1]);
    await teacher.getByLabel("Expected text " + (i + 1)).fill(check[2]);
  }
  await shot(teacher, "trainer-assign");
  await teacher.getByRole("button", { name: "Publish assignment" }).click();
  await expect(teacher.getByText(/Published to/)).toBeVisible();

  await page.goto("/student/labs");
  await page.getByRole("button", { name: /Trainer assigned/ }).click();
  await page.locator("article").filter({ hasText: title }).getByText("Start Lab").click();
  await page.waitForURL("**/labs/projects/*");
  const project = page.url().split("/").at(-1)!;
  try {
    const type = await terminal(page);
    await page.getByRole("button", { name: "Run checks" }).click();
    await expect(page.getByText(/0 of 2 checks passed/)).toBeVisible({ timeout: 30000 });
    await type("sudo useradd -m asha; id asha; uname -r | tee kernel.txt");
    await expect
      .poll(async () => (await (await page.request.post(api + "/workspaces/snapshot", { headers, data: { project } })).text()), { timeout: 20000 })
      .toContain("generic");
    await page.getByRole("button", { name: "Run checks" }).click();
    await expect(page.getByRole("status").filter({ hasText: "checks passed" })).toContainText("2 of 2", { timeout: 30000 });
    await shot(page, "student-linux");
    await page.getByRole("button", { name: "Submit project" }).click();
    await page.getByLabel("Outcomes").fill("Created the user.");
    await page.getByText("Submit snapshot").click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 30000 });
    await teacher.getByRole("button", { name: "Refresh", exact: true }).click();
    await teacher.locator("article").filter({ hasText: title }).getByText("Review v1").click();
    await teacher.getByText(/User exists · exit code 0/).click();
    await expect(teacher.getByText(/uid=\d+\(asha\)/)).toBeVisible();
    await shot(teacher, "trainer-review");
    await teacher.getByLabel("Decision").selectOption("Approved");
    await teacher.getByLabel("Marks out of 100").fill("95");
    await teacher.getByLabel("Feedback").fill("Well done.");
    await teacher.getByText("Save review").click();
    await expect(teacher.getByText(/Review saved/)).toBeVisible();
  } catch (e) {
    await page.screenshot({ path: "test-results/linux-lab-failed.png" });
    throw e;
  } finally {
    await page.request.post(api + "/workspaces/delete", { headers, data: { project } });
    await teacher.close();
  }
});

test("Trainer limits a batch to some environments, and the server enforces it", async ({ page, browser }) => {
  const { token } = await loginAs(page, "student");
  const headers = { Authorization: "Bearer " + token };
  const { batch } = await (await page.request.get(api + "/projects", { headers })).json();
  const teacher = await browser.newPage();
  const staff = await loginAs(teacher, "trainer");
  const rule = api + "/environments/batches/" + batch;
  const reset = () => teacher.request.put(rule, { headers: { Authorization: "Bearer " + staff.token }, data: { environments: null } });
  await reset();
  try {
    await teacher.goto("/trainer/labs/assignments");
    await teacher.getByRole("button", { name: "Batch environments" }).click();
    const rows = teacher.getByTestId("lab-environments").locator("fieldset");
    const { batches } = await (await teacher.request.get(api + "/environments", { headers: { Authorization: "Bearer " + staff.token } })).json();
    const row = rows.nth(batches.findIndex((b: { id: string }) => b.id === batch));
    await row.getByLabel("DevOps").uncheck();
    await expect(row.getByText("Limited")).toBeVisible();
    await shot(teacher, "trainer-environments");
    await page.goto("/student/labs");
    await page.getByRole("button", { name: /Available labs/ }).click();
    await expect(page.locator("article h3", { hasText: "Linux Administration" })).toBeVisible();
    await expect(page.locator("article h3", { hasText: "DevOps" })).toHaveCount(0);
    const meta = { name: "x", lab: "ops", mode: "Terminal Workspace", tech: "Bash", runtime: "Virtual Machine" };
    const refused = await page.request.post(api + "/workspaces/start", {
      headers,
      data: { project: "refused", profile: "devops", machine: "Virtual Machine", meta },
    });
    expect(refused.status()).toBe(403);
  } finally {
    await reset();
    await teacher.close();
  }
});

test("Cloud lab states which accounts are missing", async ({ page }) => {
  await loginAs(page, "student");
  await page.goto("/student/labs");
  await page.getByRole("button", { name: /Available labs/ }).click();
  const panel = page.getByTestId("cloud-access");
  await expect(panel.getByText("No account configured")).toBeVisible({ timeout: 20000 });
  await expect(panel.getByText("Not available")).toHaveCount(3);
  await expect(panel.getByRole("button", { name: "Request access" })).toHaveCount(0);
  await panel.scrollIntoViewIfNeeded();
  await shot(page, "cloud-access");
});

test("Administrator sees real figures, changes a limit and stops a workspace", async ({ page, browser }) => {
  const student = await browser.newPage();
  const { token } = await loginAs(student, "student");
  const headers = { Authorization: "Bearer " + token };
  const project = "admin-check-" + crypto.randomUUID().slice(0, 8);
  const started = await student.request.post(api + "/workspaces/start", {
    headers,
    data: { project, profile: "python", files: [{ path: "main.py", text: "print(1)" }] },
    timeout: 60000,
  });
  expect(started.ok(), await started.text()).toBeTruthy();
  const admin = { Authorization: "Bearer " + (await loginAs(page, "admin")).token };
  const { idle: saved } = await (await student.request.get(api + "/workspaces", { headers })).json();
  try {
    await page.goto("/admin/labs");
    await expect(page.getByText("Containers", { exact: true }).locator("..")).toContainText("1", { timeout: 20000 });
    await expect(page.getByText("Virtual machines", { exact: true })).toBeVisible();
    await expect(page.getByText(/Simulation|Fictional (data|operations|figures|students)/)).toHaveCount(0);
    await page.getByText("Limits", { exact: true }).click();
    const idle = page.getByLabel("Stop when idle after (min)");
    const before = await idle.inputValue();
    await idle.fill("20");
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect(page.getByText(/Limits saved/)).toBeVisible({ timeout: 20000 });
    expect((await (await student.request.get(api + "/workspaces", { headers })).json()).idle).toBe(1200);
    await shot(page, "admin");
    await page.getByLabel("Stop when idle after (min)").fill(before);
    await page.getByRole("button", { name: "Save limits" }).click();
    await expect.poll(async () => (await (await student.request.get(api + "/workspaces", { headers })).json()).idle).toBe(Number(before) * 60);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Stop live session" }).click();
    await expect(page.getByText("No running workspaces.")).toBeVisible({ timeout: 30000 });
  } finally {
    // The limit is lab-wide, so it goes back even when the test fails.
    await page.request.put(api + "/workspaces/admin/limits", { headers: admin, data: { idle: saved } });
    await student.request.post(api + "/workspaces/delete", { headers, data: { project } });
    await student.close();
  }
});
