import { test, expect } from "@playwright/test";
import { loginAs, bearer } from "./helpers/auth";

const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 29: Virtual Labs (/student/labs)", () => {
  test("shows the catalog, blocks unconfigured server labs and launches a browser workspace", async ({ page }) => {
    test.setTimeout(120000);
    const { token } = await loginAs(page, "student");
    await page.goto("/student/labs");

    await expect(page.getByTestId("lab-lab_linux")).toContainText("Sem 2+");
    await expect(page.getByTestId("lab-lab_cloud")).toContainText(/Credits: \d+%/);
    await expect(page.getByTestId("lab-lab_docker_k8s")).toContainText(/Last used: (yesterday|2 days ago)/);
    await expect(page.getByTestId("lab-lab_ai_notebook")).toContainText("AI & DS");
    await expect(page.getByTestId("lock-lab_linux")).toContainText("configured workspace provider");
    await expect(page.getByTestId("lab-lab_cyber_range")).toContainText("Trainer approval needed");

    const catalog = await page.request.get(`${API}/student/labs`, { headers: bearer(token) });
    expect(catalog.ok()).toBeTruthy();
    for (const session of (await catalog.json()).active_sessions) {
      const stopped = await page.request.post(`${API}/student/lab-sessions/${session.id}/stop`, { headers: bearer(token) });
      expect(stopped.ok()).toBeTruthy();
    }
    await page.reload();
    const active = page.getByTestId("active-session");
    await expect(active).toContainText("No lab running");
    await page.getByRole("tab", { name: "Cybersecurity" }).click();
    await expect(page.getByTestId("lab-lab_linux")).toHaveCount(0);
    await page.getByRole("tab", { name: "All labs" }).click();
    const rejected = await page.request.post(`${API}/student/labs/lab_linux/launch`, { headers: bearer(token) });
    expect(rejected.status()).toBe(503);
    expect((await rejected.json()).detail.reason).toBe("provider_unavailable");
    await page.getByTestId("launch-lab_sql_browser").click();
    await expect(active).toContainText("SQL Playground");
    await page.getByTestId("open-session").click();
    await expect(page.getByTestId("lab-workspace")).toBeVisible();
    await expect(page.getByTestId("workspace-status")).toContainText("running");
    await expect(page.getByTestId("engine-status")).toHaveText("Ready", { timeout: 90000 });
    await page.getByTestId("sql-run").click();
    await expect(page.getByTestId("sql-output")).toContainText("Asha");
    await page.getByTestId("workspace-stop").click();
    await expect(page.getByTestId("workspace-status")).toContainText("stopped");
  });

  test("Cyber Range: AUP and trainer approval do not bypass provider requirements", async ({ page, browser }) => {
    const { token } = await loginAs(page, "student");
    await page.goto("/student/labs");
    await page.getByTestId("launch-lab_cyber_range").click();
    const dialog = page.getByTestId("aup-dialog");
    await expect(dialog).toContainText("acceptable-use agreement");
    await expect(page.getByTestId("aup-submit")).toBeDisabled();
    await page.getByTestId("aup-accept").check();
    await page.getByTestId("aup-submit").click();
    await expect(page.getByTestId("toast")).toContainText("Request sent to your trainer");
    await expect(page.getByTestId("pending-lab_cyber_range")).toBeVisible();

    // trainer sees the request on the dashboard and approves it in the UI
    const trainerPage = await browser.newPage();
    await loginAs(trainerPage, "trainer");
    await trainerPage.goto("/trainer");
    const card = trainerPage.getByTestId("lab-approvals");
    const row = card.locator("[data-testid^='approval-']", { hasText: "Priya R" });
    await expect(row).toContainText("Cyber Range");
    await row.getByTestId("approve").click();
    await expect(card).toContainText("Access approved for Priya R");
    await trainerPage.close();

    // student is notified, but approval does not provision a server
    await page.reload();
    await expect(page.getByTestId("lab-lab_cyber_range")).toContainText("Access approved");
    await page.getByTestId("notification-bell").click();
    await expect(page.getByTestId("notification-panel")).toContainText("Access approved: Cyber Range");
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 300);
    await expect(page.getByTestId("lock-lab_cyber_range")).toContainText("configured workspace provider");
    const rejected = await page.request.post(`${API}/student/labs/lab_cyber_range/launch`, { headers: bearer(token) });
    expect(rejected.status()).toBe(503);
    expect((await rejected.json()).detail.reason).toBe("provider_unavailable");
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/labs");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("tab", { name: "All labs" })).toBeVisible();
    await expect(page.getByText("Active session")).toBeVisible();
  });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/student/labs");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
