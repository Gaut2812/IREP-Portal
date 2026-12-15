import { test, expect } from "@playwright/test";
import { loginAs, bearer } from "./helpers/auth";

const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 13: Trainer Dashboard (/trainer)", () => {
  test("renders KPIs, readiness chart, schedule, support table and quick actions from the API", async ({ page }) => {
    const { token } = await loginAs(page, "trainer");
    const api = await page.request.get(`${API}/trainer/dashboard`, { headers: bearer(token) });
    const expected = await api.json();

    await page.goto("/trainer");

    await expect(page.getByTestId("top-bar").getByRole("heading", { level: 1, name: "Trainer Dashboard" })).toBeVisible();
    const kpis = page.getByTestId("trainer-kpis");
    await expect(kpis).toContainText(String(expected.kpis.active_batches.value));
    await expect(kpis).toContainText(`${expected.kpis.active_batches.students} students`);
    await expect(kpis).toContainText(String(expected.kpis.pending_code_reviews.value));
    await expect(kpis).toContainText(`Parents notified: ${expected.kpis.at_risk_students.parents_notified}`);

    await expect(page.getByText("Batch readiness score")).toBeVisible();
    await expect(page.getByTestId("batch-readiness-chart")).toContainText("CSE-A");

    const schedule = page.getByTestId("today-schedule");
    await expect(schedule).toContainText("System design basics");
    await expect(schedule).toContainText("OWASP lab: XSS");

    const table = page.getByTestId("support-table");
    await expect(table).toContainText(expected.students_needing_support[0].name);
    await expect(table).toContainText(String(expected.students_needing_support[0].score));

    // an action chip records a flag action and shows a toast
    await page.getByTestId("support-action").first().click();
    await expect(page.getByTestId("toast")).toContainText("recorded for");

    const quick = page.getByTestId("quick-actions");
    await expect(quick.getByRole("link", { name: "Review PRs" })).toHaveAttribute("href", "/trainer/reviews");
    await expect(quick.getByRole("link", { name: "Monthly report" })).toBeVisible();
  });

  test("every quick action opens its own screen", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer");
    const quick = page.getByTestId("quick-actions");
    await expect(quick.getByRole("link").first()).toBeVisible();
    const targets: [string, RegExp][] = [
      ["Mark attendance", /\/trainer\/attendance$/],
      ["Create test", /\/trainer\/assessments\?tab=tests&new=1$/],
      ["Review PRs", /\/trainer\/reviews$/],
      ["Send parent update", /\/trainer\/messages$/],
      ["Schedule mock", /\/trainer\/interviews$/],
      ["Monthly report", /\/trainer\/reports$/],
    ];
    for (const [name, href] of targets) {
      await expect(quick.getByRole("link", { name: new RegExp(name, "i") })).toHaveAttribute("href", href);
    }
    // "Create test" lands on the tests tab with the create form open
    await quick.getByRole("link", { name: /Create test/i }).click();
    await expect(page.getByTestId("assess-tab-tests")).toHaveAttribute("aria-selected", "true");
  });

  test("Active Batches opens the authorized batch list and its roster", async ({ page }) => {
    const { token } = await loginAs(page, "trainer");
    const response = await page.request.get(`${API}/trainer/batches`, { headers: bearer(token) });
    expect(response.ok()).toBeTruthy();
    const { batches } = await response.json() as { batches: { id: string; short_name: string; students: number }[] };
    expect(batches.length).toBeGreaterThan(0);
    const codingRequests: string[] = [];
    page.on("request", request => {
      if (request.url().includes("/trainer/coding-problems")) codingRequests.push(request.url());
    });
    await page.goto("/trainer");
    const active = page.getByTestId("active-batches-link");
    await expect(active).toHaveAttribute("href", "/trainer/batches");
    await expect(active).toContainText(String(batches.length));
    await expect(page.getByTestId("trainer-dsa-widget")).toHaveCount(0);
    await expect(page.getByText("Weekly DSA Curriculum", { exact: false })).toHaveCount(0);
    expect(codingRequests).toEqual([]);
    await active.click();
    await expect(page).toHaveURL(/\/trainer\/batches\/?$/);
    const cards = page.getByTestId("batch-cards").getByRole("button");
    await expect(cards).toHaveCount(batches.length);
    const first = page.getByTestId(`batch-card-${batches[0].short_name}`).first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("roster-table")).toBeVisible();
    await expect(page.getByTestId("roster-row")).toHaveCount(batches[0].students);
  });

  test("trainer dashboard scrolls internally without scrolling the document", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    await loginAs(page, "trainer");
    await page.goto("/trainer");
    await expect(page.getByTestId("quick-actions")).toBeVisible();
    const content = page.getByTestId("app-scroll");
    await expect.poll(() => content.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const bar = page.getByTestId("top-bar");
    const initialTop = (await bar.boundingBox())!.y;
    await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(() => content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => {
      const root = document.scrollingElement!;
      return root.scrollHeight - root.clientHeight;
    })).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect.poll(async () => Math.abs((await bar.boundingBox())!.y - initialTop)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("desktop-sidebar")).toBeInViewport();
  });

  test("dashboard remains English despite an old Tamil preference", async ({ page }) => {
    await loginAs(page, "trainer", { lang: "ta" });
    await page.goto("/trainer");
    await expect(page.getByTestId("top-bar")).toBeVisible();
    await expect(page.getByTestId("lang-toggle")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("blocks the student role", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
