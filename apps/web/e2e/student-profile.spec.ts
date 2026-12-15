import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Student settings · My profile (L44): photo upload, a change request IREP staff decides, Tamil, role guard.
 *  Uses a college-name request (approval changes no data) and removes the photo at the end, so other specs keep Priya as seeded. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test.describe.serial("Student profile", () => {
  test("upload, then remove, a profile photo", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student/profile");
    await expect(page.getByRole("heading", { level: 1, name: "My profile" })).toBeVisible();
    await page.getByTestId("photo-input").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByTestId("profile-note")).toHaveText("Photo updated.");
    await expect(page.getByTestId("profile-photo")).toBeVisible();
    await expect(page.getByTestId("profile-button").getByTestId("avatar-photo")).toBeVisible();   // the top bar shows it too
    await page.getByTestId("photo-remove").click();
    await expect(page.getByTestId("profile-initials")).toBeVisible();
  });

  test("the profile menu opens Profile settings", { tag: "@L44" }, async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student");
    await page.getByTestId("profile-button").click();
    await page.getByTestId("profile-settings").click();
    await expect(page).toHaveURL(/\/student\/profile$/);
  });

  test("a change request waits for IREP staff, who approves it", { tag: "@L44" }, async ({ page, browser }) => {
    await loginAs(page, "student");
    await page.goto("/student/profile");
    const row = page.getByTestId("row-college_name");
    if (await row.getByTestId("cancel-college_name").count()) await row.getByTestId("cancel-college_name").click();   // re-run
    await row.getByTestId("edit-college_name").click();
    await page.getByTestId("change-value").fill("Demo Engineering College (Autonomous)");
    await page.getByTestId("change-submit").click();
    await expect(page.getByTestId("profile-note")).toContainText("Request sent");
    await expect(row).toContainText("Waiting for approval");

    const ctx = await browser.newContext();
    try {
      const staff = await ctx.newPage();
      await loginAs(staff, "admin");
      await staff.goto("/admin/colleges/col_demo_001");
      const req = staff.getByTestId("profile-request-row").filter({ hasText: "Demo Engineering College (Autonomous)" }).filter({ hasText: "Pending" }).first();
      await expect(req).toContainText("Priya R");
      await req.getByTestId("profile-request-approve").click();
      await expect(staff.getByTestId("profile-request-info")).toBeVisible();
      await expect(req).toHaveCount(0);
    } finally { await ctx.close(); }
    await page.reload();
    await expect(page.getByTestId("profile-request").first()).toContainText("Approved");
  });

  test("stays English even when Tamil was chosen (Tamil is for the parent workspace only)", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/profile");
    await expect(page.getByRole("heading", { level: 1, name: "My profile" })).toBeVisible();
    await expect(page.getByTestId("details-card")).toContainText("College name");
  });

  test("role guard: a trainer cannot open the student profile page", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/student/profile");
    await expect(page.getByTestId("photo-card")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
