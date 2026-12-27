import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test.describe("App shell: profile menu, per-user notifications, mobile navigation", () => {
  test("no role switcher; the profile menu shows the user and signs out", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer");
    await expect(page.getByText(/View as/i)).toHaveCount(0);
    await page.getByTestId("profile-button").click();
    const menu = page.getByTestId("profile-menu");
    await expect(menu).toContainText("Arun Kumar");
    await expect(menu).toContainText("arun.k@demo.edu");
    await expect(menu).toContainText("Trainer");
    await page.getByTestId("sign-out").click();
    await page.waitForURL("**/login");
    expect(await page.evaluate(() => localStorage.getItem("irep_token"))).toBeNull();
  });

  test("desktop top bar retains account controls without a search field", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginAs(page, "student");
    await page.goto("/student");
    const topBar = page.getByTestId("top-bar");
    await expect(topBar).toBeVisible();
    await expect(topBar.locator("input")).toHaveCount(0);
    await expect(topBar.getByTestId("notification-bell")).toBeVisible();
    await expect(topBar.getByTestId("profile-button")).toBeVisible();
  });

  test("IREP staff landing page title is in the top bar", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/colleges");
    await expect(page.getByTestId("top-bar").getByRole("heading", { level: 1, name: "Colleges and MoU terms" })).toBeVisible();
  });

  for (const [role, routes] of [
    ["student", ["/student/courses", "/student/coding", "/student/tests"]],
    ["trainer", ["/trainer/batches", "/trainer/live"]],
    ["college", ["/college/structure", "/college/readiness"]],
    ["parent", ["/parent/reports", "/parent/attendance"]],
    ["admin", ["/admin/usage", "/admin/content"]],
  ] as const) {
    test(`${role} modules show one page title in the top bar`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, role);
      for (const route of routes) {
        await page.goto(route);
        // the trainer portal uses the Fernly design (components/trainer): grey canvas, light sidebar
        const [canvas, sidebar] = role === "trainer" ? ["rgb(233, 235, 233)", "rgb(245, 246, 245)"] : ["rgb(232, 244, 255)", "rgb(30, 111, 217)"];
        await expect(page.locator(".irep-app-shell")).toHaveCSS("background-color", canvas);
        await expect(page.getByTestId("desktop-sidebar")).toHaveCSS("background-color", sidebar);
        await expect(page.getByTestId("desktop-sidebar")).toHaveCSS("background-image", "none");
        const bar = page.getByTestId("top-bar");
        const title = bar.getByRole("heading", { level: 1 });
        await expect(title).toBeVisible();
        await expect(title).not.toBeEmpty();
        await expect(page.locator("main h1")).toHaveCount(0);
        await expect(bar.locator("input")).toHaveCount(0);
        await expect(bar.getByTestId("notification-bell")).toBeVisible();
        await expect(bar.getByTestId("profile-button")).toBeVisible();
        await expect(bar.getByTestId("lang-toggle")).toHaveCount(role === "parent" ? 1 : 0);
        if (route === "/college/structure" || route === "/trainer/live") {
          await expect(page.getByTestId("top-bar-page-details")).toBeVisible();
        }
      }
    });
  }

  test("signed-out visitors are sent to the login page", async ({ page }) => {
    await page.goto("/trainer");
    await page.waitForURL("**/login");
    await page.goto("/");
    await page.waitForURL("**/login");
  });

  test("each role's bell lists only that user's notifications", async ({ page, browser }) => {
    await loginAs(page, "student");
    await page.goto("/student");
    await page.getByTestId("notification-bell").click();
    const studentPanel = page.getByTestId("notification-panel");
    await expect(studentPanel).not.toContainText("Lab access request");
    await expect(studentPanel).not.toContainText("New message from");

    const trainer = await browser.newPage();
    await loginAs(trainer, "trainer");
    await trainer.goto("/trainer");
    await trainer.getByTestId("notification-bell").click();
    const trainerPanel = trainer.getByTestId("notification-panel");
    await expect(trainerPanel).toBeVisible();
    await expect(trainerPanel).not.toContainText("Mock interview booked");
    await expect(trainerPanel).not.toContainText("Interview #3 feedback is ready");
    await trainer.close();
  });

  test("an invalid session goes back to login instead of showing another user's data", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("irep_user", JSON.stringify({ id: "usr_arun_01", role: "trainer", name: "Arun Kumar", avatar: "AK", college_id: "col_demo_001" }));
      localStorage.setItem("irep_token", "expired.or.tampered.token");
    });
    await page.goto("/trainer");
    await page.waitForURL("**/login**");
  });

  test("phone width: menu button opens the navigation drawer", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, "parent");
    await page.goto("/parent");
    await page.getByTestId("open-nav").click();
    const nav = page.getByTestId("mobile-nav");
    await expect(nav).toBeVisible();
    await expect(nav).toHaveCSS("background-color", "rgb(30, 111, 217)");
    await nav.getByRole("link", { name: "Message Trainer" }).click();
    await page.waitForURL("**/parent/messages");
    await expect(page.getByTestId("mobile-nav")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test("menu items for later modules show a friendly page, not a bare 404", async ({ page }) => {
    await loginAs(page, "college");
    await page.goto("/college/alumni");                // not a module yet
    await expect(page.getByTestId("coming-soon")).toContainText("Coming soon");
  });

  test("sidebar toggle switches to an icon rail and back, and is remembered", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student");
    const side = page.getByTestId("desktop-sidebar");
    const toggle = page.getByTestId("sidebar-toggle");
    await expect(side).toHaveAttribute("data-collapsed", "false");
    await expect(side.getByText("My Courses")).toBeVisible();

    await toggle.click();
    await expect(side).toHaveAttribute("data-collapsed", "true");
    await expect(side.getByText("My Courses")).toHaveCount(0);           // labels hidden...
    await side.getByRole("link", { name: "My Courses" }).click();         // ...but each icon is still a named link
    await page.waitForURL("**/student/courses");

    await page.reload();                                                  // remembered in this browser
    await expect(page.getByTestId("desktop-sidebar")).toHaveAttribute("data-collapsed", "true");
    await page.getByTestId("sidebar-toggle").click();
    await expect(page.getByTestId("desktop-sidebar")).toHaveAttribute("data-collapsed", "false");
    await expect(page.getByTestId("desktop-sidebar").getByText("My Courses")).toBeVisible();
  });
});
