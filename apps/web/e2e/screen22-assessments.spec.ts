import { test, expect } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

/** Screen 22 · Assessments. Spec: docs/screens/22-assessments.md */
const API = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

test.describe("Screen 22: assessments (/trainer/assessments)", () => {
  test("problem filters, pagination, publication and mobile layout", async ({ page, browser }, testInfo) => {
    const title = "Words " + Date.now();
    await loginAs(page, "trainer");
    await page.goto("/trainer/assessments");
    await expect(page.getByTestId("assess-row").first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("desktop.png") });
    await page.getByLabel("Rows per page").selectOption("5");
    await expect(page.getByTestId("assess-row")).toHaveCount(5);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(/Page 2 of/)).toBeVisible();
    await page.getByLabel("Difficulty", { exact: true }).selectOption("Easy");
    await expect(page.getByText(/Page 1 of/)).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await page.screenshot({ path: testInfo.outputPath("overview.png") });
    await page.getByTestId("assess-new").click();
    await page.getByRole("button", { name: "Coding Problem", exact: true }).click();
    await page.getByTestId("p-title").fill(title);
    await page.getByTestId("p-statement").fill("Print the number of words in the input.");
    await page.getByRole("dialog").getByLabel("Topic").fill("Strings");
    const next = page.getByRole("button", { name: "Next", exact: true });
    await next.click();
    await page.getByTestId("p-sample-in").fill("blue sky");
    await page.getByTestId("p-sample-out").fill("2");
    await page.getByText("Add hidden test case").click();
    await page.getByTestId("p-hidden-in").fill("private phrase");
    await page.getByTestId("p-hidden-out").fill("2");
    await next.click();
    await next.click();
    await page.getByTestId("batch-bat_aids_s5_aids").check();
    await page.getByText("Preview", {exact: true}).click();
    await expect(page.getByRole("dialog")).not.toContainText("private phrase");
    await page.getByTestId("assess-publish").click();
    await expect(page.getByTestId("assess-msg")).toContainText("Published");
    const id = new URL(page.url()).searchParams.get("problem");
    const ctx = await browser.newContext();
    const student = await ctx.newPage();
    const { token } = await loginAs(student, "student");
    const detail = await student.request.get(API + "/student/coding/" + id, { headers: bearer(token) });
    expect(detail.ok()).toBeTruthy();
    expect(await detail.text()).not.toContain("private phrase");
    await student.goto("/student/coding/" + id);
    await expect(student.getByTestId("problem-pane")).toContainText(title);
    await ctx.close();
    await page.getByRole("button", {name: "Close", exact: true}).click();
    await page.getByRole("searchbox").fill(title);
    await page.getByLabel("Topic", { exact: true }).selectOption("Strings");
    await page.getByLabel("Learning group", { exact: true }).selectOption("bat_aids_s5_aids");
    await page.getByLabel("Status", { exact: true }).selectOption("published");
    await expect(page.getByTestId("assess-row")).toHaveCount(1);
    await page.setViewportSize({width: 390, height: 844});
    await page.screenshot({ path: testInfo.outputPath("mobile.png") });
    await expect(page.getByTestId("assess-row")).toHaveText(title);
    expect(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await page.getByTestId("row-actions").click();
    await page.screenshot({ path: testInfo.outputPath("menu.png") });
    await page.getByRole("button", {name: "View submissions"}).click();
    await expect(page.getByText("No submissions yet")).toBeVisible();
  });

  test("reuse selected questions in an independent draft", async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer/assessments?tab=bank");
    const rows = page.getByTestId("bank-row").getByRole("checkbox");
    await rows.nth(0).check();
    await rows.nth(1).check();
    await page.getByText("Add to practice test").click();
    await page.getByRole("button", {name: "Continue"}).click();
    await page.getByTestId("t-title").fill("Selected questions");
    await page.getByRole("button", {name: "Next", exact: true}).click();
    await expect(page.getByTestId("t-question")).toHaveCount(2);
    await page.getByTestId("q-text").first().fill("My revised question");
    await page.getByTestId("t-save").click();
    await expect(page.getByTestId("assess-msg")).toContainText("Draft saved");
    await expect(page.getByRole("dialog")).toContainText("My revised question");
    await page.goto("/trainer/assessments?tab=bank");
    await expect(rows.first()).toBeVisible();
    await expect(page.getByTestId("assess-list")).not.toContainText("My revised question");
  });

  test("a test goes down to the batch and the score comes back", { tag: "@L13" }, async ({ page, browser }) => {
    const title = `Quick aptitude ${Date.now().toString(36).slice(-5)}`;
    await loginAs(page, "trainer");
    await page.goto("/trainer/assessments");
    await page.getByTestId("assess-tab-tests").click();
    await page.getByTestId("assess-new").click();
    await page.getByRole("button", { name: "Practice Test", exact: true }).click();
    await page.getByTestId("t-save").click();                                              // empty: inline error, no request
    await expect(page.getByTestId("assess-error")).toContainText("Add a title");
    await page.getByTestId("t-title").fill(title);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const q = page.getByTestId("t-question").first();
    await q.getByTestId("q-text").fill("Next in 2, 4, 8, ?");
    for (const [o, v] of [["a", "10"], ["b", "12"], ["c", "16"], ["d", "14"]]) await q.getByTestId(`q-opt-${o}`).fill(v);
    await q.getByTestId("q-correct").selectOption("C");
    await page.getByTestId("t-save").click();
    await expect(page.getByTestId("assess-heading")).toHaveText(title);
    await expect(page.getByTestId("assess-status")).toHaveText(/draft/i);
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByTestId("batch-bat_aids_s5_aids").check();
    await page.getByTestId("assess-publish").click();
    await expect(page.getByTestId("assess-msg")).toContainText("Published");
    await expect(page.getByTestId("assess-status")).toHaveText(/published/i);

    const ctx = await browser.newContext();
    const student = await ctx.newPage();
    const { token } = await loginAs(student, "student");
    await student.goto("/student/tests");
    const card = student.getByTestId("student-test").filter({ hasText: title });
    await expect(card).toContainText("1 question");
    const href = await card.getAttribute("href");
    const testId = (href || "").split("/").pop() as string;
    const att = await (await student.request.post(`${API}/student/tests/${testId}/attempts`, { headers: bearer(token) })).json();
    await student.request.post(`${API}/student/tests/attempts/${att.attempt_id}/submit`, { headers: bearer(token), data: { answers: { "1": "C" } } });
    await ctx.close();

    await page.getByRole("button", { name: "View student results" }).click();
    await expect(page.getByTestId("result-row").filter({ hasText: "Priya R" })).toContainText("1/1");
    await page.getByRole("button", { name: "Question-wise performance" }).click();
    await expect(page.getByTestId("assess-results")).toContainText("1/1 correct");
    await page.goBack();
    await expect(page.getByTestId("assess-tab-tests")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a bank test imports as a draft", { tag: "@L37" }, async ({ page }) => {
    await loginAs(page, "trainer");
    await page.goto("/trainer/assessments");
    await page.getByTestId("assess-tab-bank").click();
    await page.getByTestId("bank-row").filter({ hasText: "Aptitude core" }).getByTestId("bank-import").click();
    await expect(page.getByTestId("assess-msg")).toContainText("Imported as a draft");
    await expect(page.getByTestId("assess-heading")).toHaveText("Aptitude core: 5 questions");
    await expect(page.getByTestId("assess-status")).toHaveText(/draft/i);
  });

  test("IREP staff see the bank on the content library", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/content");
    await page.getByTestId("content-tab-bank").click();
    await expect(page.getByTestId("bank-item").filter({ hasText: "Pair with a target sum" })).toBeVisible();
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "trainer", { lang: "ta" });
    await page.goto("/trainer/assessments");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1, name: "Assessments" })).toBeVisible();
    await expect(page.getByTestId("assess-tab-bank")).toHaveText("IREP Question Bank");
  });

  test("students cannot open assessments", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/trainer/assessments");
    await expect(page.getByTestId("assess-list")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
