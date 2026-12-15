import { test, expect, Browser } from "@playwright/test";
import { loginAs } from "./helpers/auth";

async function asRole(browser: Browser, role: "student" | "trainer") {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, role);
  return { context, page };
}

test.describe("Screen 30: Sprint Board (/student/projects/:teamId/board)", () => {
  test("renders authoritative sprint totals, restricts approval and shares a stand-up", async ({ page }) => {
    await loginAs(page, "student");
    const board = page.waitForResponse((r) => r.url().endsWith("/teams/team_phoenix/board"));
    await page.goto("/student/projects/board");
    const response = await board;
    expect(response.status()).toBe(200);
    const { columns, metrics } = await response.json();
    type Column = { key: string; tasks: { story_points: number }[] };
    const points = (cols: Column[]) => cols.flatMap(c => c.tasks).reduce((sum, task) => sum + task.story_points, 0);
    const done = points(columns.filter((c: Column) => c.key === "done"));
    const total = points(columns);
    expect(metrics.points_done).toBe(done);
    expect(metrics.points_total).toBe(total);
    expect(metrics.progress_pct).toBeCloseTo(100 * done / total, 0);
    await expect(page).toHaveURL(/\/student\/projects\/team_phoenix\/board/);

    const header = page.getByTestId("board-header");
    await expect(header).toContainText("Sprint 2 of 3");
    await expect(header).toContainText("Clinic Appointment System");
    await expect(header).toContainText("Ends Week 8");
    await expect(page.getByTestId("change-request")).toContainText("SMS reminders");
    for (const col of columns) await expect(page.getByTestId(`count-${col.key}`)).toHaveText(String(col.tasks.length));
    await expect(page.getByTestId("board-metrics")).toContainText(`${metrics.progress_pct}%`);
    await expect(page.getByTestId("board-metrics")).toContainText(`${done} / ${total}`);
    await expect(page.getByTestId("board-metrics")).toContainText(`Velocity last sprint: ${metrics.velocity_last}`);
    await expect(page.getByTestId("build-status")).toContainText("Passing");

    await expect(page.getByTestId("add-task")).toHaveCount(0);
    await expect(page.getByTestId("start-task_03")).toHaveCount(0);
    await expect(page.getByTestId("submit-task_04")).toBeVisible();
    await expect(page.getByTestId("approve-task_08")).toHaveCount(0);

    // stand-up
    await page.getByTestId("standup-button").click();
    await page.getByTestId("standup-yesterday").fill("AI triage prompt chaining");
    await page.getByTestId("standup-today").fill("Booking service tests");
    await page.getByTestId("standup-submit").click();
    await expect(page.getByTestId("toast")).toContainText("Stand-up shared");
    await expect(page.getByTestId("standup-button")).toContainText("Stand-up shared today");
  });

  test("a teammate's move and a trainer approval show up live", async ({ browser }) => {
    const student = await asRole(browser, "student");
    const trainer = await asRole(browser, "trainer");
    await student.page.goto("/student/projects/team_phoenix/board");
    await trainer.page.goto("/student/projects/team_phoenix/board");
    const counter = trainer.page.getByTestId("count-done");
    const initial = Number(await counter.innerText());
    await student.page.getByTestId("card-task_04").getByLabel("Submission note or link").fill("Completed booking tests");

    await student.page.getByTestId("submit-task_04").click();
    await expect(trainer.page.getByTestId("approve-task_04")).toBeVisible({ timeout: 16000 });
    await trainer.page.getByTestId("card-task_04").getByLabel("Review feedback").fill("All booking checks passed");
    await trainer.page.getByTestId("approve-task_04").click();
    await expect(counter).toHaveText(String(initial + 1));
    await expect(student.page.getByTestId("col-done").getByTestId("card-task_04")).toBeVisible({ timeout: 16000 });
    const finished = student.page.getByTestId("col-done").getByTestId("card-task_04");
    await finished.locator("summary").click();
    await expect(finished).toContainText("All booking checks passed");
    await expect(trainer.page.getByTestId("standup-button")).toHaveCount(0);
    await expect(trainer.page.getByTestId("view-standups")).toBeVisible();

    await student.context.close();
    await trainer.context.close();
  });

  test("student board remains English", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/projects/team_phoenix/board");
    await expect(page.getByTestId("col-todo")).toContainText("To Do");
    await expect(page.getByTestId("board-metrics")).toContainText("Sprint progress");
  });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/student/projects/team_phoenix/board");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
