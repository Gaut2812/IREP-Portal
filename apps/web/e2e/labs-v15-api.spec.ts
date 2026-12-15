import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

/**
 * Lab board (screen 50) and the student workspace on the real API, with the v1.5 screens on and mocks off.
 * Run with playwright.labs-api.config.ts. Lab screens are English only (CLAUDE.md rule 9), so there is no Tamil case.
 * Spec: docs/screens/29-50-virtual-labs-and-lab-board.md, links L40–L43 in docs/INTERCONNECT.md.
 */
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
const LABS = `${API}/labs`;
const PRIYA = "std_priya_01";

/** Starts a practice Linux lab for the student (stopping any other) and waits until it runs. */
async function startPractice(request: APIRequestContext, token: string, kind = "linux"): Promise<string> {
  const r = await request.post(`${LABS}/lab-sessions`, {
    data: { kind, stopActive: true },
    headers: { ...bearer(token), "Idempotency-Key": `e2e-${Date.now()}` },
  });
  expect(r.status(), await r.text()).toBeLessThan(300);
  const sid: string = (await r.json()).sessionId;
  await expect.poll(async () => (await (await request.get(`${LABS}/lab-sessions/${sid}`, { headers: bearer(token) })).json()).state,
    { timeout: 20_000 }).toBe("running");
  return sid;
}

async function openBoard(page: Page) {
  await page.goto("/trainer/labs");
  await expect(page.getByTestId("lab-board-v15")).toBeVisible();
}

test.describe("Lab board (screen 50) on the real API", () => {
  test("live board: the trainer views a practice lab with the student's yes, messages and stops it",
    { tag: "@L42" }, async ({ page, browser }) => {
      const { token } = await loginAs(page, "student");
      const sid = await startPractice(page.request, token);
      await page.goto(`/student/labs/sessions/${sid}`);
      await expect(page.getByTestId("lab-status-bar")).toBeVisible();

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const trainer = await ctx.newPage();
      await loginAs(trainer, "trainer");
      await openBoard(trainer);
      const row = trainer.getByTestId(`live-row-${PRIYA}`);
      await expect(row).toBeVisible();

      // practice is private: the trainer asks, the student allows, then the trainer sees her terminal read-only
      await row.getByTestId("live-view").click();
      await expect(trainer.getByTestId("live-panel")).toBeVisible();
      await page.getByTestId("view-allow").click();
      await expect(trainer.getByTestId("spectate-terminal")).toBeVisible();

      // a note reaches her lab over the session events socket
      await trainer.getByTestId("live-message").fill("Check the permissions on ~/projects");
      await trainer.getByTestId("live-send").click();
      await expect(page.getByTestId("trainer-message")).toContainText("Check the permissions on ~/projects");

      // stopping ends her lab
      await trainer.getByTestId("live-stop").click();
      await trainer.getByTestId("live-stop-confirm").click();
      await expect(page.getByTestId("lab-ended")).toBeVisible();
      await expect(row).toHaveCount(0);
      await ctx.close();
    });

  test("builder: the trainer writes a check, tests it on a machine and publishes; the student sees it",
    { tag: "@L40" }, async ({ page, browser }) => {
      await loginAs(page, "trainer");
      await openBoard(page);
      await page.getByTestId("board-tab-assessments").click();
      await page.getByTestId("new-assessment").click();
      const title = `E2E users ${Date.now()}`;
      await page.getByTestId("f-title").fill(title);
      await page.getByTestId("add-task").click();
      await page.getByTestId("task-text").fill("Create the user ravi with a home folder");
      await page.getByTestId("task-check").selectOption("user_exists");
      await page.getByTestId("param-user").fill("ravi");
      await page.getByTestId("task-fail").fill("ravi does not exist yet");

      // a test run on a fresh machine: fails until the trainer does the task, then passes
      await page.getByTestId("test-it").click();
      const sheet = page.getByTestId("test-sheet");
      const term = sheet.locator("[data-testid^=terminal-]");
      await expect(term.locator(".xterm-rows")).toContainText("$");
      await sheet.getByTestId("run-checks").click();
      await expect(sheet.getByTestId("test-failed")).toBeVisible();
      await term.click();
      await page.keyboard.type("sudo useradd -m ravi\n");
      await expect(term.locator(".xterm-rows")).toContainText("useradd -m ravi");
      await sheet.getByTestId("run-checks").click();
      await expect(sheet.getByTestId("test-passed")).toBeVisible();
      await sheet.getByRole("button", { name: /close/i }).click();

      await page.getByTestId("publish").click();
      await expect(page.getByTestId("publish-untested")).toHaveCount(0);       // the passing test run counts
      await page.getByTestId("publish-confirm").click();
      const listed = page.getByTestId("assessments-table").getByRole("row", { name: new RegExp(title) });
      await expect(listed).toBeVisible();

      const ctx = await browser.newContext();
      const student = await ctx.newPage();
      await loginAs(student, "student");
      await student.goto("/student/labs");
      await expect(student.getByTestId("assigned-section")).toContainText(title);
      await ctx.close();
    });

  test("results: the trainer changes a graded score with a reason", { tag: "@L41" }, async ({ page }) => {
    await loginAs(page, "trainer");
    await openBoard(page);
    await page.getByTestId("board-tab-assessments").click();
    await page.getByTestId("assessment-row-la_demo_shell").getByTestId("open-results").click();
    const row = page.getByTestId(`result-row-${PRIYA}`);
    await expect(row).toContainText("42 / 50");
    await row.getByTestId("feedback").click();
    await page.getByTestId("feedback-score").fill("45");
    await page.getByTestId("save-feedback").click();
    await expect(page.getByTestId("feedback-error")).toBeVisible();                // a changed score needs a reason
    await page.getByTestId("feedback-reason").fill("Task 5 passes once ~/backups is created");
    await page.getByTestId("save-feedback").click();
    await expect(row).toContainText("45 / 50");
  });

  test("requests and usage: the trainer approves extra practice time and sees the batch's hours",
    { tag: ["@L43"] }, async ({ page, browser }) => {
      const ctx = await browser.newContext();
      const student = await ctx.newPage();
      const { token } = await loginAs(student, "student");
      const made = await student.request.post(`${LABS}/me/lab-requests`, {
        data: { type: "extra_time", reason: "E2E: finishing the cron exercise", extraMin: 60 }, headers: bearer(token),
      });
      expect([201, 409], await made.text()).toContain(made.status());     // 409: one from an earlier run still waits
      const mineBefore = await (await student.request.get(`${LABS}/me/lab-requests`, { headers: bearer(token) })).json();
      const listBefore: { requestId: string; type: string; status: string }[] = Array.isArray(mineBefore) ? mineBefore : mineBefore.items;
      const requestId = made.status() === 201 ? (await made.json()).requestId as string
        : listBefore.find((r) => r.type === "extra_time" && r.status === "pending")!.requestId;

      await loginAs(page, "trainer");
      await openBoard(page);
      await page.getByTestId("board-tab-requests").click();
      const card = page.getByTestId(`request-${requestId}`);
      await expect(card).toBeVisible();
      await card.getByTestId("approve").click();
      await expect(card).toHaveCount(0);
      const mine = await (await student.request.get(`${LABS}/me/lab-requests`, { headers: bearer(token) })).json();
      const items = Array.isArray(mine) ? mine : mine.items;
      expect(items.find((r: { requestId: string }) => r.requestId === requestId)?.status).toBe("approved");
      await ctx.close();

      await page.getByTestId("board-tab-usage").click();
      await expect(page.getByTestId("usage-tab")).toBeVisible();
      await expect(page.getByTestId("usage-chart")).toBeVisible();
      await expect(page.getByTestId(`usage-row-${PRIYA}`)).toBeVisible();
    });

  test("YAML tab: Kubernetes completion offers the object kinds and the fields of a Deployment", async ({ page }) => {
    const { token } = await loginAs(page, "student");
    const sid = await startPractice(page.request, token, "docker_k8s");
    const put = await page.request.put(`${LABS}/lab-sessions/${sid}/files?path=e2e-web.yaml`, {
      data: "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  \n",
      headers: { ...bearer(token), "Content-Type": "text/plain" },
    });
    expect(put.status(), await put.text()).toBe(204);
    await page.goto(`/student/labs/sessions/${sid}`);
    await page.getByTestId("tab-tool:yaml").click();
    await page.locator("#yaml-file").selectOption("e2e-web.yaml");
    const editor = page.getByTestId("yaml-tab").locator(".monaco-editor");
    await expect(editor).toBeVisible();
    const suggest = page.locator(".monaco-editor .suggest-widget");

    // under spec: of a Deployment, the schema offers replicas, selector and template
    await editor.locator(".view-line").nth(5).click();
    await page.keyboard.press("End");
    await expect(async () => {
      await page.keyboard.press("Control+Space");
      await expect(suggest).toContainText("replicas", { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });                                        // the YAML worker starts on first use
    await expect(suggest).toContainText("template");
    await page.keyboard.press("Escape");

    // kind: offers the lab's object kinds
    await editor.locator(".view-line").nth(1).click();
    await page.keyboard.press("End");
    for (let i = 0; i < "Deployment".length; i++) await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+Space");
    await expect(suggest).toContainText("Service");
    await expect(suggest).toContainText("ConfigMap");
    await page.keyboard.press("Escape");
    await page.request.delete(`${LABS}/lab-sessions/${sid}`, { headers: bearer(token) });
  });

  test("students and college admins cannot open the Lab board", async ({ page, browser }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/labs");
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
    await expect(page.getByTestId("lab-board-v15")).toHaveCount(0);
    const { token } = await loginAs(page, "student");
    expect((await page.request.get(`${LABS}/trainer/lab-board/live`, { headers: bearer(token) })).status()).toBe(403);

    const ctx = await browser.newContext();
    const college = await ctx.newPage();
    const admin = await loginAs(college, "college");
    expect((await college.request.get(`${LABS}/trainer/assessments`, { headers: bearer(admin.token) })).status()).toBe(403);
    await ctx.close();
  });
});
