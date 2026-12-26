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

    await expect(page.getByText("Learning Group Readiness Score")).toBeVisible();
    await expect(page.getByTestId("batch-readiness-chart")).toContainText(expected.batch_readiness[0].batch);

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

  test("learning group links open the assigned roster and keep the selected group on reload", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer");
    await expect(page.getByTestId("trainer-dsa-widget")).toHaveCount(0);
    const group = page.getByTestId("batch-readiness-chart").getByRole("link").first();
    const href = await group.getAttribute("href");
    await group.click();
    await expect(page).toHaveURL(new RegExp(`${href?.replace("?", "\\?")}$`));
    const selected = page.getByTestId("batch-cards").locator("[aria-pressed=true]");
    await expect(selected).toHaveCount(1);
    const groupName = await selected.textContent();
    await expect(page.getByTestId("roster-table")).toBeVisible();
    await page.reload();
    await expect(selected).toHaveText(groupName || "");
    await page.goto("/trainer");
    await page.getByTestId("active-batches-link").click();
    await expect(page.getByRole("heading", { name: "My Learning Groups" })).toBeVisible();
  });

  test("trainer dashboard scrolls internally without scrolling the document", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await loginAs(page, "trainer");
    await page.goto("/trainer");
    await expect(page.getByTestId("trainer-kpis")).toBeVisible();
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
