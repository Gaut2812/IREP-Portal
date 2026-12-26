import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test.describe("Trainer-led scheduling", () => {
  test("trainer schedules a class without college approval", { tag: "@L11" }, async ({ page, browser }) => {
    const title = `Trainer class ${Date.now().toString(36)}`;
    await loginAs(page, "trainer");
    await page.goto("/trainer/schedule");
    await expect(page.getByTestId("trainer-calendar")).toBeVisible();
    await page.getByTestId("proposal-kind").selectOption("new");
    await page.getByTestId("proposal-batch").selectOption("bat_aids_s5_aids");
    await page.getByTestId("proposal-title").fill(title);
    await page.getByTestId("proposal-time").fill("06:30");
    await page.getByTestId("proposal-room").fill("Seminar Hall");
    await page.getByTestId("proposal-reason").fill("Extra practice for assigned students");
    await page.getByTestId("proposal-send").click();
    await expect(page.getByTestId("proposal-sent")).toBeVisible();
    await expect(page.getByTestId("my-request").filter({ hasText: title })).toContainText("Approved");
    await page.reload();
    await expect(page.getByTestId("my-request").filter({ hasText: title })).toContainText("Approved");
    const ctx = await browser.newContext();
    try {
      const cp = await ctx.newPage();
      await loginAs(cp, "college");
      await cp.goto("/college/timetable");
      await expect(cp).toHaveURL(/\/college\/?$/);
    } finally { await ctx.close(); }
  });

  test("trainer schedule remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "trainer", { lang: "ta" });
    await page.goto("/trainer/schedule");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("proposal-send")).toHaveText("Save schedule change");
  });

  test("blocks students from trainer schedule", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/schedule");
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
