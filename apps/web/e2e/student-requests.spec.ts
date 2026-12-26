import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test("student requests leave, trainer rejects, both see decision and live counts", async ({
  page,
  browser,
}, info) => {
  await loginAs(page, "student");
  await page.goto("/student/requests");
  await page.getByLabel("Request type").selectOption("leave");
  await page.getByRole("combobox", { name: "Session", exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Reason", { exact: true }).fill("Travel to a family gathering");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByText("Request sent to your trainer.")).toBeVisible();
  const context = await browser.newContext();
  const trainer = await context.newPage();
  await loginAs(trainer, "trainer");
  await trainer.goto("/trainer/approvals");
  const badge = trainer.getByTestId("pending-badge").first();
  await expect(badge).toHaveText(/^[1-9]/);
  const before = Number(await badge.textContent());
  await expect(trainer.getByTestId("count-pending")).toHaveText(String(before));
  await trainer.getByLabel("Student name or request ID").fill("nobodyhere");
  await expect(trainer.getByText("No matching requests")).toBeVisible();
  await trainer.getByLabel("Student name or request ID").fill("Priya");
  await trainer.getByLabel("Request type").selectOption("leave");
  const item = trainer.getByTestId("approval-leave").filter({ hasText: "Priya R" }).first();
  await expect(item).toBeVisible();
  await trainer.screenshot({ path: info.outputPath("requests.png") });
  const id = await item.locator("td").first().innerText();
  await item.getByTestId("review").click();
  await expect(trainer.getByRole("dialog")).toContainText("Travel to a family gathering");
  await trainer.screenshot({ path: info.outputPath("drawer.png") });
  await trainer.getByTestId("deny").click();
  await expect(trainer.getByText("Enter a rejection reason.")).toBeVisible();
  await trainer.getByTestId("deny-note").fill("Please provide supporting details");
  await trainer.getByTestId("deny").click();
  await trainer.getByTestId("deny-confirm").click();
  await expect(badge).toHaveText(String(before - 1));
  await expect(trainer.getByTestId("count-pending")).toHaveText(String(before - 1));
  await trainer.getByTestId("tab-denied").click();
  await trainer.getByLabel("Student name or request ID").fill(id);
  await trainer.setViewportSize({ width: 390, height: 844 });
  await expect(item).toContainText("Rejected");
  await expect
    .poll(() => trainer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await item.getByTestId("review").click();
  await expect(trainer.getByRole("dialog")).toContainText("Please provide supporting details");
  await context.close();
  await page.reload();
  await page.locator("details").filter({ hasText: id }).locator("summary").click();
  await expect(page.getByText("Please provide supporting details")).toBeVisible();
});

test("project, assessment, interview and lab requests reach the same approval queue", async ({
  page,
  browser,
}, info) => {
  test.skip(process.env.PLAYWRIGHT_ISOLATED_SERVERS !== "1", "Requires disposable demo assignments");
  test.setTimeout(90000);
  const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
  const student = await loginAs(page, "student");
  const context = await browser.newContext();
  const trainer = await context.newPage();
  const reviewer = await loginAs(trainer, "trainer");
  async function post(path: string, data: object, account = reviewer) {
    const response = await page.request.post(api + path, {
      headers: { Authorization: "Bearer " + account.token },
      data,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const day = (n: number) => new Date(Date.now() + 86400000 * n).toISOString().slice(0, 10);
  const task = await post("/teams/team_phoenix/tasks", {
    title: "Implement booking cancellation",
    assignee_student_id: "std_priya_01",
    due_on: day(8),
  });
  const assessment = await post("/trainer/assessments/tests", {
    title: "Aptitude practice",
    questions: [
      {
        question_text: "What is 4 + 5?",
        option_a: "7",
        option_b: "8",
        option_c: "9",
        option_d: "10",
        correct_option: "C",
      },
    ],
  });
  await post("/trainer/assessments/test/" + assessment.id + "/publish", {
    batch_ids: ["bat_aids_s5_aids"],
    due_at: day(8) + "T15:00:00",
  });
  const slot = await post("/trainer/interview-slots", {
    student_id: "std_priya_01",
    starts_at: day(10) + "T12:00:00",
    round_type: "hr",
  });
  await post("/student/interview-slots/" + slot.slot_id + "/book", {}, student);
  await post(
    "/student/labs/lab_cyber_range/request-access",
    { accept_aup: true, note: "Practice for the intercollege CTF" },
    student,
  );
  await page.goto("/student/requests");
  for (const [kind, id, date] of [
    ["project_extension", task.task_id, day(10)],
    ["assessment_extension", assessment.id, day(10) + "T17:00"],
    ["interview_reschedule", slot.slot_id, day(11) + "T16:00"],
  ]) {
    await page.getByRole("combobox", { name: "Request type" }).selectOption(kind);
    await page.getByRole("combobox", { name: "Assignment" }).selectOption(id);
    await page.locator('input[type="date"], input[type="datetime-local"]').fill(date);
    await page.getByLabel("Reason", { exact: true }).fill("University examinations this week");
    await page.getByRole("button", { name: "Submit request" }).click();
    await expect(page.getByText("Request sent to your trainer.")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Request type" })).toHaveValue("");
  }
  await trainer.goto("/trainer/approvals");
  await expect(trainer.getByTestId("approval-project_extension")).toBeVisible();
  const initial = Number(await trainer.getByTestId("count-pending").textContent());
  await trainer.screenshot({ path: info.outputPath("queue-requests.png") });
  for (const kind of ["lab_access", "assessment_extension", "project_extension", "interview_reschedule"]) {
    const row = trainer.getByTestId("approval-" + kind);
    await row.getByTestId("review").click();
    await trainer.getByTestId("approve").click();
    await trainer.getByTestId("approve-confirm").click();
    await expect(row).toHaveCount(0);
  }
  await expect(trainer.getByTestId("count-pending")).toHaveText(String(initial - 4));
  if (initial === 4) {
    await expect(trainer.getByText("You're all caught up!")).toBeVisible();
    await trainer.getByRole("button", { name: "View Request History" }).click();
  } else {
    // A different spec can leave a certificate waiting for review.
    await trainer.getByTestId("tab-approved").click();
  }
  await expect(trainer.getByTestId("approval-project_extension")).toContainText("Approved");
  await page.reload();
  for (const name of [
    "Project task extension",
    "Assessment extension",
    "Mock interview rescheduling",
    "Virtual lab access",
  ]) {
    await expect(page.locator("summary").filter({ hasText: name }).first()).toContainText("Approved");
  }
  await context.close();
});
