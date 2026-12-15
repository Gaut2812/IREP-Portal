import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Screen 02 · College settings. Spec: docs/screens/02-college-settings.md */
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 02: College settings (/college/settings)", () => {
  test("add a placement officer who then signs in to the college UI", async ({ page, browser }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/colleges/col_demo_001/settings");
    const email = `placement.${Date.now().toString(36)}@demo.edu`;
    await page.getByTestId("user-name").fill("Meena Placement");
    await page.getByTestId("user-email").fill(email);
    await page.getByTestId("user-role").selectOption("placement_officer");
    await page.getByTestId("user-save").click();
    // Phase 5: a one-time set-password link instead of a temporary password
    const link = await page.getByTestId("invite-link-value").inputValue();
    await expect(page.getByTestId("user-row").filter({ hasText: email })).toContainText("Placement officer");
    const row = page.getByTestId("invitation-row").filter({ hasText: email });
    await expect(row.getByTestId("invitation-status")).toHaveText("Waiting");

    const ctx = await browser.newContext();
    const p2 = await ctx.newPage();
    const u = new URL(link);
    await p2.goto(u.pathname + u.hash);
    await expect(p2.getByTestId("set-password-who")).toContainText("Meena Placement");
    await expect(p2).toHaveURL(/\/auth\/set-password$/);                      // the token left the address bar
    await p2.getByTestId("set-password-new").fill("short1");
    await p2.getByTestId("set-password-again").fill("short1");
    await p2.getByTestId("set-password-submit").click();
    await expect(p2.getByTestId("set-password-error")).toBeVisible();
    await p2.getByTestId("set-password-new").fill("Placement2026-ok");
    await p2.getByTestId("set-password-again").fill("Placement2026-ok");
    await p2.getByTestId("set-password-submit").click();
    await p2.waitForURL("**/college");

    // the same link cannot be used twice
    await p2.goto(u.pathname + u.hash);
    await expect(p2.getByTestId("set-password-invalid")).toBeVisible();
    await ctx.close();

    await page.reload();
    await expect(page.getByTestId("invitation-row").filter({ hasText: email }).getByTestId("invitation-status")).toHaveText("Accepted");
  });

  test("an invitation can be revoked and sent again", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/colleges/col_demo_001/settings");
    const email = `revoke.${Date.now().toString(36)}@demo.edu`;
    await page.getByTestId("user-name").fill("Revoke Test");
    await page.getByTestId("user-email").fill(email);
    await page.getByTestId("user-role").selectOption("placement_officer");
    await page.getByTestId("user-save").click();
    const row = page.getByTestId("invitation-row").filter({ hasText: email });
    await row.getByTestId("invitation-revoke").click();
    await expect(row.getByTestId("revoke-confirm")).toBeVisible();                // asks first
    await row.getByTestId("revoke-confirm-ok").click();
    await expect(row.getByTestId("invitation-status")).toHaveText("Revoked");
    await row.getByTestId("invitation-resend").click();
    await expect(row.getByTestId("invitation-status")).toHaveText("Waiting");
    await expect(page.getByTestId("invite-resent-box").getByTestId("invite-link-value")).toHaveValue(/#token=/);
  });

  test("set-password page stays English and explains a bad link", async ({ page }) => {
    await page.goto("/auth/set-password#token=not-a-real-token-123");
    await expect(page.getByTestId("set-password-invalid")).toContainText("This link is not valid");
    await expect(page.getByTestId("set-password-lang")).toHaveCount(0);
  });

  test("college cannot open the former privacy administration page", async ({ page }) => {
    const { token } = await loginAs(page, "college");
    await page.goto("/college/settings");
    await expect(page).toHaveURL(/\/college\/?$/);
    const denied = await page.request.get(`${API}/college/data-requests`, { headers: { Authorization: `Bearer ${token}` } });
    expect(denied.status()).toBe(403);
  });

  test("college settings remain English", async ({ page }) => {
    await loginAs(page, "admin", { lang: "ta" });
    await page.goto("/admin/colleges/col_demo_001/settings");
    await expect(page.getByTestId("user-save")).toBeVisible();
    await expect(page.getByTestId("lang-toggle")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("blocks the trainer role", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/admin/colleges/col_demo_001/settings");
    await expect(page.getByTestId("users-section")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
