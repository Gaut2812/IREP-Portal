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
    await expect(student.getByText(/Fictional Cross-College Cohort.*Arun Kumar/)).toBeVisible();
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
  } finally {
    await Promise.all([trainer.close(), student.close()]);
  }
});
