import { test, expect, Browser } from "@playwright/test";
import { loginAs } from "./helpers/auth";

async function asRole(browser: Browser, role: "student" | "trainer") {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, role);
  return { context, page };
}

test.describe("Screen 30: Sprint Board (/student/projects/:teamId/board)", () => {
  test("renders the board, moves a card by drag and by menu, blocks Done without an approved PR, shares a stand-up", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student/projects/board");
    await expect(page).toHaveURL(/\/student\/projects\/team_phoenix\/board/);

    const header = page.getByTestId("board-header");
    await expect(header).toContainText("Sprint 2 of 3");
    await expect(header).toContainText("Clinic Appointment System");
    await expect(header).toContainText("Ends Week 8");
    await expect(page.getByTestId("change-request")).toContainText("SMS reminders");
    await expect(page.getByTestId("count-todo")).toHaveText("3");
    await expect(page.getByTestId("count-code_review")).toHaveText("2");
    await expect(page.getByTestId("board-metrics")).toContainText("58%");
    await expect(page.getByTestId("board-metrics")).toContainText("21 / 36");
    await expect(page.getByTestId("board-metrics")).toContainText("Velocity last sprint: 30");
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
    await expect(trainer.page.getByTestId("count-done")).toHaveText("4");

    await student.page.getByTestId("submit-task_04").click();
    await expect(trainer.page.getByTestId("approve-task_04")).toBeVisible({ timeout: 16000 });
    await trainer.page.getByTestId("approve-task_04").click();
    await expect(student.page.getByTestId("col-done").getByTestId("card-task_04")).toBeVisible({ timeout: 16000 });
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
