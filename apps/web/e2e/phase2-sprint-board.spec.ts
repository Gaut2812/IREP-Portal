import { test, expect } from "@playwright/test";
import { loginAs, bearer } from "./helpers/auth";

/** Phase 2 · Sprint Board: project details, students add/edit/delete cards, trainers create and run projects. */
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
const stamp = () => Math.random().toString(36).slice(2, 7);

test.describe("Sprint Board: project details and cards", () => {
  test("the board shows what the team builds, its goals, members and repo", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student/projects/board");
    const details = page.getByTestId("project-details");
    await expect(details).toContainText("Project details");
    await expect(page.getByTestId("project-description")).toContainText("clinic");
    await expect(page.getByTestId("project-goals").locator("li")).toHaveCount(4);
    await expect(details).toContainText("Priya R");
    await expect(details.getByRole("link", { name: /irep-demo\/clinic-appointment-system/ })).toBeVisible();
  });

  test("student lead has no task planning controls", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student/projects/board");
    await expect(page.getByTestId("board-header")).toBeVisible();
    await expect(page.getByTestId("add-task")).toHaveCount(0);
    await expect(page.locator('[data-testid^="edit-task_"]')).toHaveCount(0);
    await expect(page.getByTestId("standup-button")).toBeVisible();
  });

  test("student board remains English", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/projects/board");
    await expect(page.getByTestId("add-task")).toHaveCount(0);
    await expect(page.getByTestId("project-details")).toContainText("Project details");
  });
});

test.describe("Trainer · Projects", () => {
  test("the trainer creates a project, a cross-college member sees it, and the trainer deletes it", async ({
    page,
    browser,
  }) => {
    const { token } = await loginAs(page, "trainer");
    const before = await (await page.request.get(`${API}/trainer/projects`, { headers: bearer(token) })).json();
    const memberId = "std_fictional_harbour";
    const available = before.students.filter((s: { team_id: string | null }) => !s.team_id);
    expect(available.map((s: { student_id: string }) => s.student_id)).toContain(memberId);
    const free = available.filter(
      (s: { batch_id: string }) =>
        s.batch_id === available.find((a: { student_id: string }) => a.student_id === memberId).batch_id,
    );
    const title = `Library seats ${stamp()}`;

    await page.goto("/trainer/projects");
    await page.getByTestId("project-new").click();
    const dialog = page.getByRole("dialog");
    const next = () => page.getByTestId("project-continue").click();
    await page.getByTestId("project-title").fill(title);
    await dialog.getByLabel("Domain").fill("Education");
    await dialog.getByLabel("Start date").fill("2026-12-10");
    await dialog.getByLabel("Deadline").fill("2027-01-10");
    await page.getByTestId("project-description-input").fill("Book a reading-room seat from the phone.");
    await page.getByTestId("project-goals-input").fill("Book a seat and view availability");
    await next();
    await page
      .getByTestId("project-group")
      .selectOption(before.students.find((s: { student_id: string }) => s.student_id === "std_priya_01").batch_id);
    await expect(page.getByTestId("project-students").locator('option[value="std_priya_01"]')).toBeDisabled();
    await expect(page.getByTestId("project-students")).toContainText("Assigned to Team Phoenix");
    await page.getByTestId("project-group").selectOption(free[0].batch_id);
    await page.getByTestId("project-name").fill(`Team ${stamp()}`);
    for (const s of free) await page.getByTestId("project-students").selectOption(s.student_id);
    await page.getByTestId("project-lead").selectOption(free[0].student_id);
    await next();
    await dialog.getByLabel("End date").fill("2026-12-20");
    await dialog.getByRole("button", { name: "Add sprint" }).click();
    await next();
    await page.getByTestId("project-save").click();
    await expect(page.getByTestId("project-msg")).toContainText("Project created");

    const card = page.getByTestId("project-card").filter({ hasText: title });
    await expect(card).toContainText("Sprint 1 of 2");
    await card.getByTestId("project-open-board").click();
    await expect(page.getByTestId("project-description")).toContainText("reading-room seat");
    await expect(page.getByTestId("add-task")).toBeVisible();
    const learner = await browser.newPage();
    try {
      await loginAs(learner, "student", { identifier: "learner.harbour@demo.invalid" });
      await learner.goto("/student/projects/board");
      await expect(learner.getByTestId("project-description")).toContainText("reading-room seat");
      await expect(learner.getByTestId("add-task")).toHaveCount(0);
    } finally {
      await learner.close();
    }
    await page.goBack();

    await card.getByLabel("Project actions").click();
    await card.getByTestId("project-delete").click();
    await page.getByTestId("confirm-delete-ok").click();
    await expect(page.getByTestId("project-card").filter({ hasText: title })).toHaveCount(0);
  });

  test("students cannot open the trainer projects page", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/projects");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});

test("trainer plan, student evidence, revision and individual approval stay synchronized", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(!process.env.PLAYWRIGHT_ISOLATED_SERVERS && !process.env.CI, "Use isolated demo accounts");
  test.setTimeout(120000);
  const owner = bearer((await loginAs(page, "trainer")).token);
  const learner = await browser.newPage();
  const sid = "std_fictional_coast";
  await loginAs(learner, "student", { identifier: "learner.coast@demo.invalid" });
  const title = "Coastal weather " + stamp();
  const listing = await (await page.request.get(API + "/trainer/projects", { headers: owner })).json();
  const group = listing.students.find((s: { student_id: string }) => s.student_id === sid).batch_id;
  await page.goto("/trainer/projects");
  await expect(page.getByTestId("project-card").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("projects.png"), fullPage: true });
  await page.getByTestId("project-new").click();
  const dialog = page.getByRole("dialog");
  const next = () => page.getByTestId("project-continue").click();
  await dialog.getByLabel("Project title").fill(title);
  await dialog.getByLabel("Domain").fill("Data engineering");
  await dialog.getByLabel("Start date").fill("2026-12-10");
  await dialog.getByLabel("Deadline").fill("2027-01-10");
  await next();
  await page.getByTestId("project-group").selectOption(group);
  await page.getByTestId("project-name").fill("Coastal research");
  await page.getByTestId("project-students").selectOption(sid);
  await dialog.getByLabel(/Role for/).fill("Analyst");
  await next();
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByLabel("Task title").fill("Validate forecast data");
  await dialog.getByLabel("Assigned student").selectOption(sid);
  await dialog.getByLabel("Priority").selectOption("high");
  await next();
  await dialog.getByRole("button", { name: "Save as draft" }).click();
  await page.getByRole("button", { name: "Resume draft" }).click();
  await next();
  await next();
  await next();
  await page.getByTestId("project-save").click();
  const card = page.getByTestId("project-card").filter({ hasText: title });
  await expect(card).toContainText("Sprint 1 of 1");
  await page.getByRole("button", { name: "List view" }).click();
  await page.getByRole("searchbox", { name: "Search projects or teams" }).fill("Coastal research");
  await expect(page.getByTestId("project-card")).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("phone.png"), fullPage: true });
  await page.setViewportSize({ width: 1400, height: 940 });
  await card.getByTestId("project-open-board").click();
  await expect(page.getByTestId("board-header")).toContainText(title);
  await learner.goto("/student/projects/board");
  await expect(learner.getByTestId("board-header")).toContainText(title);
  await learner.getByRole("button", { name: "Start task" }).click();
  for (const revision of [false, true]) {
    if (revision) await learner.reload();
    await learner
      .getByLabel("Submission note or link")
      .fill(revision ? "Corrected validation report" : "Initial validation report");
    await learner.getByRole("button", { name: "Submit for review" }).click();
    await expect(learner.getByText("Awaiting trainer review")).toBeVisible();
    await page.reload();
    await page.getByLabel("Review feedback").fill(revision ? "Results confirmed" : "Please verify units");
    await page.getByRole("button", { name: revision ? "Approve task" : "Request changes" }).click();
    await expect(page.getByTestId(revision ? "count-done" : "count-in_progress")).toHaveText("1");
  }
  await learner.getByRole("link", { name: "Portfolio evidence" }).click();
  await learner.getByLabel("Evidence for your trainer").fill("Validation methodology and unit checks.");
  await learner.getByRole("button", { name: "Submit for Verification" }).click();
  await expect(learner.getByText("Awaiting review").first()).toBeVisible();
  await page.getByRole("link", { name: "Evaluation", exact: true }).click();
  await page.getByRole("button", { name: "Review evidence" }).click();
  await expect(dialog).toContainText("Corrected validation report");
  await dialog.getByLabel("Project score (%)").fill("89");
  await dialog.getByLabel("Trainer feedback").fill("Thorough analysis of the data");
  await dialog.getByRole("button", { name: "Approve project" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Approve completed project" }).click();
  await expect(page.getByText("Project completed.")).toBeVisible();
  await page.getByRole("link", { name: "Submissions", exact: true }).click();
  await page.locator("summary").filter({ hasText: "Trainer verified" }).click();
  await expect(page.getByText("Thorough analysis of the data").first()).toBeVisible();
  await learner.goto("/student/portfolio");
  const result = learner.getByRole("article").filter({ hasText: title });
  await expect(result).toHaveCount(1);
  await expect(result).toContainText("Score 89%");
  await learner.close();
});
