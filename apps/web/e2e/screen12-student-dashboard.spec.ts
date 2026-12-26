import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test.describe("Screen 12: Student Dashboard (/student)", () => {
  test("renders readiness, skills, week plan, project, upcoming and badges from the API", async ({ page }) => {
    const { token } = await loginAs(page, "student");
    await page.goto("/student");

    const topBar = page.getByTestId("top-bar");
    await expect(topBar.getByRole("heading", { level: 1, name: "Student Dashboard" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Student Dashboard" })).toHaveCount(1);
    const greeting = page.getByTestId("student-greeting");
    await expect(greeting.getByText(/Good (morning|afternoon|evening), Priya/)).toBeVisible();
    await expect(greeting.getByText(/Semester 5/)).toBeVisible();
    await expect(page.getByTestId("student-dashboard").locator(":scope > div").first()).toHaveAttribute("data-testid", "student-greeting");

    // Row 1 KPI cards
    const readiness = page.getByTestId("readiness-card");
    await expect(readiness).toContainText("74");
    await expect(readiness).toContainText("Nearly Ready");
    await expect(readiness).toContainText("+6 this month");
    await expect(page.getByText("Problems solved")).toBeVisible();
    const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
    const { student } = await (await page.request.get(api + "/student/dashboard", {
      headers: { Authorization: "Bearer " + token },
    })).json();
    const attendance = Number((100 * student.sessions_attended / student.sessions_total).toFixed(2));
    await expect(page.getByTestId("attendance-tile")).toContainText(attendance + "%");
    await expect(page.getByText("Practice streak")).toBeVisible();

    // Row 2 skills + week plan
    const skills = page.getByTestId("skill-progress");
    await expect(skills).toContainText("DSA patterns");
    await expect(skills).toContainText("78%");
    await expect(skills).toContainText("Communication");
    await expect(page.getByTestId("this-week")).toContainText("Sat");

    // Row 3
    await expect(page.getByText("Current project")).toBeVisible();
    await expect(page.getByTestId("upcoming-events")).toContainText("Mid-term DSA test");
    await expect(page.getByText("Cloud Deployer")).toBeVisible();

    // "Why this score" drawer
    await readiness.click();
    const drawer = page.getByTestId("why-score-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("How your score is calculated");
    await expect(drawer).toContainText("DSA patterns");
    await expect(drawer).toContainText("Attendance");
    await page.getByRole("button", { name: "Close" }).last().click();
    await expect(drawer).not.toBeVisible();
  });

  test("dashboard remains English despite an old Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student");
    await expect(page.getByTestId("top-bar")).toBeVisible();
    await expect(page.getByTestId("lang-toggle")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/student");
    await expect(page.getByText(/Access Restricted|This section is accessible/i).first()).toBeVisible();
  });
});
