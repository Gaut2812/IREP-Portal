import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Screen 09 · Attendance (trainer) and student check-in. Spec: docs/screens/09-trainer-attendance.md */
test.describe("Screen 09: Attendance (/trainer/attendance)", () => {
  test("the trainer shows the check-in code and a student checks in with it", async ({ page, browser }) => {
    await loginAs(page, "trainer");
    const title = "Playwright check-in workshop";
    const sessions = page.waitForResponse((r) => r.url().includes("/trainer/attendance/sessions"));
    await page.goto("/trainer/attendance");
    const response = await sessions;
    expect(response.ok()).toBeTruthy();
    expect((await response.json()).sessions).toContainEqual(expect.objectContaining({ title, checkin_open: true }));
    await page.getByTestId("att-session").filter({ hasText: title }).click();
    await expect(page.getByTestId("att-title")).toHaveText(title);
    await page.getByTestId("checkin-show").click();
    const code = (await page.getByTestId("checkin-code").innerText()).trim();
    expect(code).toHaveLength(6);

    const studentCtx = await browser.newContext();
    const sp = await studentCtx.newPage();
    await loginAs(sp, "student");
    await sp.goto("/student/checkin");
    await sp.getByTestId("checkin-input").fill(code);
    await sp.getByTestId("checkin-submit").click();
    await expect(sp.getByTestId("checkin-result")).toContainText(title);
    await studentCtx.close();

    await page.reload();
    await page.getByTestId("att-session").filter({ hasText: title }).click();
    const priya = page.getByTestId("att-row").filter({ hasText: "Priya R" });
    await expect(priya.getByTestId("att-status")).toHaveText("Present");
    await expect(priya).toContainText("Check-in code");
  });

  test("the trainer overrides a past session's attendance with a reason", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer/attendance");
    const past = page.getByTestId("att-session").filter({ hasText: "DSA: Union-Find drill" }).first();
    await past.click();
    const row = page.getByTestId("att-row").filter({ hasText: "Sneha N" });
    await row.getByTestId("att-override").click();
    await page.getByTestId("override-status").selectOption("Present");
    await page.getByTestId("override-reason").fill("Was in the lab; network dropped");
    await page.getByTestId("override-save").click();
    await expect(page.getByTestId("att-row").filter({ hasText: "Sneha N" })).toContainText("Was in the lab; network dropped");
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/checkin");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("checkin-submit")).toHaveText("Check in");
  });

  test("blocks the student role from the trainer page", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/attendance");
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
