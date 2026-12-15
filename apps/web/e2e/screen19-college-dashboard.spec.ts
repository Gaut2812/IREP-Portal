import { test, expect } from "@playwright/test";
import { loginAs, bearer } from "./helpers/auth";

const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 19: College Dashboard (/college)", () => {
  test("renders the monitoring-only dashboard and readiness totals", async ({ page }) => {
    const { token } = await loginAs(page, "college");
    const expected = await (await page.request.get(`${API}/college/overview`, { headers: bearer(token) })).json();
    await page.goto("/college");
    const kpis = page.getByTestId("college-kpis");
    await expect(kpis).toContainText(String(expected.kpis.students_enrolled.value));
    for (const band of expected.readiness_distribution) {
      await expect(kpis).toContainText(band.label);
      await expect(page.getByTestId("readiness-donut")).toContainText(`${band.label} ${band.percentage}%`);
    }
    const table = page.getByTestId("branch-table");
    await expect(table).toContainText("CSE");
    await expect(table).toContainText("Cybersecurity");
    await expect(table).toContainText(String(expected.branch_readiness[0].students));
    for (const id of ["cert-chart", "college-events", "mou-reports"]) await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "View readiness" })).toHaveAttribute("href", "/college/readiness");
    await expect(page.getByRole("link", { name: "View recruitment requests" })).toHaveAttribute("href", "/college/recruitment");
    await page.getByTestId("semester-filter").selectOption("6");
    const filtered = await (await page.request.get(`${API}/college/overview?semester=6`, { headers: bearer(token) })).json();
    await expect(kpis).toContainText(String(filtered.kpis.students_enrolled.value));
  });

  test("dashboard remains English despite an old Tamil preference", async ({ page }) => {
    await loginAs(page, "college", { lang: "ta" });
    await page.goto("/college");
    await expect(page.getByTestId("top-bar")).toBeVisible();
    await expect(page.getByTestId("lang-toggle")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("blocks trainers and parents", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/college");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
