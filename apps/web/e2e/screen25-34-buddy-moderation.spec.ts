import { test, expect } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

/** Screen 25 AI Study Buddy and screen 34 moderation words (S10). Specs: docs/screens/25-study-buddy.md */
test.describe("Screen 25: AI Study Buddy (/student/buddy)", () => {
  test("unconfigured Study Buddy cannot send or charge for an answer", async ({ page }) => {
    const { token } = await loginAs(page, "student", { identifier: "sneha.n@demo.edu" });
    await page.goto("/student/buddy");
    await expect(page.getByText(/unavailable until an AI provider/i)).toBeVisible();
    await expect(page.getByTestId("buddy-send")).toBeDisabled();
    const headers = bearer(token);
    const usage = async () => (await (await page.request.get(`${API}/student/buddy`, { headers })).json()).usage.left_today;
    const before = await usage();
    const refused = await page.request.post(`${API}/student/buddy/ask`, { headers, data: { question: "What is a list?" } });
    expect(refused.status()).toBe(503);
    expect(await usage()).toBe(before);
  });

  test("a mock hint decrements the daily question allowance", async ({ page }) => {
    await loginAs(page, "student", { identifier: "sneha.n@demo.edu" });
    await page.setExtraHTTPHeaders({ "X-Playwright-Providers": "contract" });
    await page.goto("/student/buddy");
    await expect(page.getByTestId("buddy-locked")).toHaveCount(0);
    const usage = page.getByTestId("buddy-usage");
    await expect(usage).toContainText("questions left today");
    const before = Number((await usage.innerText()).split("/")[0]);
    await page.getByTestId("buddy-topic").fill("Arrays");
    await page.getByTestId("buddy-input").fill("How do I find a pair that adds up to a target?");
    await page.getByTestId("buddy-send").click();
    await expect(page.getByTestId("buddy-answer").last()).toContainText("Good question about Arrays");
    await expect(usage).toContainText(`${before - 1}/`);
    await page.getByTestId("buddy-clear").click();
    await page.getByTestId("confirm-delete-ok").click();                       // deleting all chats asks first
    await expect(page.getByTestId("buddy-answer")).toHaveCount(0);
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/buddy");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1, name: "AI Study Buddy" })).toBeVisible();
  });

  test("trainers cannot open Study Buddy", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/student/buddy");
    await expect(page.getByTestId("buddy-chat")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});

test.describe("Screen 34: moderation words (/college/moderation)", () => {
  test("IREP staff adds and removes a word", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/colleges/col_demo_001/moderation");
    await page.getByTestId("mod-add").click();
    await expect(page.getByTestId("mod-error")).toContainText("Enter a word");
    await page.getByTestId("mod-term").fill("proxy attendance");
    await page.getByTestId("mod-action").selectOption("flag");
    await page.getByTestId("mod-add").click();
    const row = page.getByTestId("mod-row").filter({ hasText: "proxy attendance" });
    await expect(row).toContainText("Flag for review");
    await row.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByTestId("mod-row")).toHaveCount(0);
  });

  test("students cannot open moderation words", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/admin/colleges/col_demo_001/moderation");
    await expect(page.getByTestId("mod-form")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
