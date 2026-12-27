import { test, expect, type Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Trainer portal: profile menu, settings page (profile, time zone, appearance), the tray and the calendar. */

const canvas = (page: Page) =>
  page.evaluate(() => { const el = document.querySelector(".irep-trainer"); return el ? getComputedStyle(el).backgroundColor : null; });

async function openSettings(page: Page, tab: "profile" | "appearance" = "profile") {
  await page.goto("/trainer/settings");
  await expect(page.getByTestId("trainer-settings")).toBeVisible();
  if (tab === "appearance") await page.getByTestId("settings-tab-appearance").click();
}

test.describe("Trainer settings, tray and calendar", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "trainer");
  });

  test("profile menu has settings, report a problem and sign out; one profile block only", async ({ page }) => {
    await page.goto("/trainer");
    await expect(page.getByTestId("sidebar-user")).toHaveCount(0);
    await page.getByTestId("profile-button").click();
    const menu = page.getByTestId("profile-menu");
    await expect(menu).toContainText("Arun Kumar");
    await expect(menu.getByTestId("appearance-menu")).toHaveCount(0);
    await expect(menu.getByTestId("profile-settings")).toBeVisible();
    await expect(menu.getByTestId("report-problem")).toBeVisible();
    await expect(menu.getByTestId("sign-out")).toBeVisible();
  });

  test("dark theme re-tints the portal and survives a reload; no system option", async ({ page }) => {
    await openSettings(page, "appearance");
    await expect(page.getByTestId("theme-system")).toHaveCount(0);
    await expect.poll(() => canvas(page)).toBe("rgb(233, 235, 233)");
    await page.getByTestId("theme-dark").click();
    await expect(page.locator("html")).toHaveAttribute("data-tr-dark", "");
    await expect.poll(() => canvas(page)).toBe("rgb(10, 14, 11)");
    await page.goto("/trainer");
    await expect(page.locator("html")).toHaveAttribute("data-tr-dark", "");
    await expect.poll(() => canvas(page)).toBe("rgb(10, 14, 11)");
    // the lab requests card follows the theme (it was white in dark mode)
    const lab = page.getByTestId("lab-approvals");
    await expect(lab).toBeVisible();
    await expect.poll(() => lab.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgb(255, 255, 255)");
  });

  test("accent colour is saved and applied", async ({ page }) => {
    await openSettings(page, "appearance");
    await page.getByTestId("accent-ocean").click();
    await expect(page.getByTestId("accent-ocean")).toHaveAttribute("aria-checked", "true");
    await page.reload();
    const accent = await page.evaluate(() => document.documentElement.style.getPropertyValue("--tr-accent").trim());
    expect(accent.toLowerCase()).toBe("#1f4fa8");
  });

  test("settings page shows the profile and a time zone that moves class times", async ({ page }) => {
    await page.goto("/trainer");
    await page.getByTestId("profile-button").click();
    await page.getByTestId("profile-settings").click();
    await page.waitForURL("**/trainer/settings");
    await expect(page.getByTestId("top-bar").getByRole("heading", { level: 1, name: "Profile & settings" })).toBeVisible();
    await expect(page.getByTestId("settings-name")).toHaveText("Arun Kumar");
    await expect(page.getByTestId("settings-email")).toHaveText("arun.k@demo.edu");
    await expect(page.getByTestId("settings-tz")).toHaveValue("Asia/Kolkata");
    await page.getByTestId("settings-tz").selectOption("Asia/Dubai");
    await expect(page.getByTestId("settings-tz-now")).toBeVisible();

    await page.goto("/trainer/schedule");
    await expect(page.getByTestId("schedule-tz")).toContainText("GMT+4");
    await page.getByTestId("proposal-kind").selectOption("new");
    await page.getByTestId("proposal-time").fill("14:30");
    await expect(page.getByTestId("proposal-tz")).toContainText("4:00 PM college time");
  });

  test("calendar shows the month and moves between months", async ({ page }) => {
    await page.goto("/trainer/schedule");
    await expect(page.getByTestId("trainer-calendar")).toBeVisible();
    const month = page.getByTestId("calendar-month");
    await expect(month).not.toHaveText("Loading");
    const first = (await month.textContent()) ?? "";
    await page.getByTestId("calendar-next").click();
    await expect(month).not.toHaveText(first);
    await page.getByTestId("calendar-today").click();
    await expect(month).toHaveText(first);
    await expect(page.getByTestId("calendar-agenda")).toBeVisible();
  });

  test("notification tray opens from the bell", async ({ page }) => {
    await page.goto("/trainer");
    await page.getByTestId("notification-bell").click();
    const tray = page.getByTestId("notification-panel");
    await expect(tray).toBeVisible();
    await expect(tray.getByTestId("notifications-see-all")).toBeVisible();
  });

  test("students cannot open the trainer settings page", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/settings");
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
