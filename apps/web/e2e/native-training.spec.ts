import { expect, test } from "@playwright/test";
import { loginAs, type DemoRole } from "./helpers/auth";

const dashboards: [DemoRole, string][] = [
  ["admin", "/admin"], ["trainer", "/trainer"], ["student", "/student"],
  ["college", "/college"], ["parent", "/parent"], ["employer", "/employer"],
];

for (const [role, home] of dashboards) {
  test(`${role} signs in and opens the native dashboard`, async ({ page }) => {
    await loginAs(page, role, { lang: role === "parent" ? "ta" : "en" });
    await page.goto(home);
    await expect(page.getByTestId("desktop-sidebar")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", role === "parent" ? "ta" : "en");
  });
}

test("a cross-college learner can see the program, published course and group messages", async ({ browser }) => {
  const trainer = await browser.newPage();
  const student = await browser.newPage();
  try {
    await loginAs(trainer, "trainer");
    await loginAs(student, "student", { identifier: "learner.harbour@demo.invalid" });
    await student.goto("/student");
    await expect(student.getByText(/IREP Learning Group 06.*Arun Kumar/)).toBeVisible();
    await student.goto("/student/courses");
    await expect(student.getByText("Engineering problem solving", { exact: true }).first()).toBeVisible();
    await expect(student.getByText("Planning a prototype", { exact: true })).toHaveCount(0);
    await trainer.goto("/trainer/messages");
    await trainer.getByRole("button", { name: /Fictional cohort discussion/ }).click();
    await student.goto("/student/discussions");
    const message = `Workshop materials are ready ${Date.now()}`;
    const trainerInput = trainer.getByTestId("reply-input");
    await trainerInput.fill(message);
    await trainerInput.press("Enter");
    await expect(student.getByText(message, { exact: true })).toBeVisible();
    await student.reload();
    await expect(student.getByText(message, { exact: true })).toBeVisible();
    const reply = `Thanks, I found the materials ${Date.now()}`;
    await student.getByTestId("message-input").fill(reply);
    await student.getByTestId("send").click();
    await expect(trainer.getByText(reply, { exact: true })).toBeVisible();

    // A new browser context must recover both messages from the server.
    const returning = await browser.newPage();
    try {
      await loginAs(returning, "student", { identifier: "learner.harbour@demo.invalid" });
      await returning.goto("/student/discussions");
      await expect(returning.getByText(message, { exact: true })).toBeVisible();
      await expect(returning.getByText(reply, { exact: true })).toBeVisible();
    } finally {
      await returning.close();
    }
  } finally {
    await Promise.all([trainer.close(), student.close()]);
  }
});

test("IREP staff creates a program and assigns a trainer in the native workspace", async ({ page }) => {
  await loginAs(page, "admin");
  await page.goto("/admin/training");
  const id = Date.now().toString().slice(-8);
  await page.getByLabel("Program name").fill(`Fictional browser program ${id}`);
  await page.getByLabel("Training track").fill("Software Engineering");
  await page.getByRole("button", { name: "Create program" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Program created." })).toBeVisible();
  await expect(page.getByLabel(/^Learning group name/)).toHaveValue("IREP Learning Group");
  await expect(page.getByLabel("Short name")).toHaveValue("IREP Learning Group");
  await page.getByLabel("Semester").fill("5");
  await page.getByLabel("Academic year").fill("2026-27");
  await page.getByLabel("Capacity", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Create learning group" }).click();
  await expect(page.getByText("0 of 3 seats allocated", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^IREP Learning Group \d+$/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Trainer", exact: true }).selectOption({ label: "Arun Kumar" });
  await page.getByRole("button", { name: "Assign trainer" }).click();
  await expect(page.getByText("Assigned trainers: Arun Kumar")).toBeVisible();
});

test("an assigned student submits project work and sees the trainer's feedback", async ({ browser }) => {
  const trainer = await browser.newPage();
  const student = await browser.newPage();
  const board = "/student/projects/team_phoenix/board";
  try {
    await loginAs(trainer, "trainer");
    await loginAs(student, "student");
    await trainer.goto(board);
    const title = `Prototype review ${Date.now()}`;
    await trainer.getByTestId("add-task").click();
    await trainer.getByTestId("task-title").fill(title);
    await trainer.getByTestId("task-assignee").selectOption("std_priya_01");
    await trainer.getByLabel("Due date").fill("2027-01-02");
    await trainer.getByTestId("task-save").click();
    await student.goto(board);
    const studentTask = student.getByTestId(/^card-task_/).filter({ hasText: title });
    await expect(studentTask.getByText("Due 2027-01-02")).toBeVisible();
    await studentTask.getByRole("button", { name: "Start task" }).click();
    await studentTask.getByLabel("Submission note or link").fill("Implemented the prototype and checked the examples.");
    await studentTask.getByRole("button", { name: "Submit for review" }).click();
    const trainerTask = trainer.getByTestId(/^card-task_/).filter({ hasText: title });
    await trainerTask.getByLabel("Review feedback").fill("The prototype meets the requirements.");
    await trainerTask.getByRole("button", { name: "Approve task" }).click();
    await student.reload();
    await studentTask.getByText("Submitted work", { exact: true }).click();
    await expect(studentTask.getByText(/The prototype meets the requirements/)).toBeVisible();
  } finally {
    await Promise.all([trainer.close(), student.close()]);
  }
});
