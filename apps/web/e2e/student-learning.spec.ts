import { expect, test, type Page } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

async function checkWidths(page: Page) {
  for (const width of [1440, 820, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if (process.env.IREP_LEARNING_SHOTS) {
      await page.screenshot({path: `${process.env.IREP_LEARNING_SHOTS}/${page.url().split("/").pop()}-${width}.png`});
    }
  }
}

test("student filters group recordings and opens an assigned lesson", async ({ page }) => {
  await loginAs(page, "student");
  await page.goto("/student/courses");
  const search = page.getByRole("searchbox", { name: "Search recordings" });
  await expect(search).toBeVisible();
  await checkWidths(page);
  await search.fill("no such class 404");
  await expect(page.getByText(/No recordings match/)).toBeVisible();
  await page.getByRole("button", {name: "Clear filters"}).click();
  const watch = page.getByRole("button", {name: "Watch Recording"});
  const before = await watch.count();
  await page.getByRole("button", { name: "Show more recordings" }).click();
  expect(await watch.count()).toBeGreaterThan(before);
  await search.fill("Union-Find");
  await expect(page.getByRole("heading", {name: /Union-Find/}).first()).toBeVisible();
  await page.getByLabel("Watch status").selectOption("unwatched");
  await expect(watch.first()).toBeVisible();
  const course = page.getByTestId("course-card").first();
  await course.getByText("Lesson outline").click();
  await expect(course.locator("details a").first()).toBeHidden();
  await course.getByText("Lesson outline").click();
  await course.locator("details a").first().click();
  await expect(page.getByTestId("lesson-body")).toBeVisible();
});

test("published assessment, scoring, feedback, chart, tabs and attempt limit", async ({ page, browser }) => {
  const trainer = await browser.newPage();
  try {
    const headers = bearer((await loginAs(trainer, "trainer")).token);
    const title = `Time conversion practice ${Date.now()}`;
    const question = { question_text: "How many minutes in an hour?", option_a: "1", option_b: "60",
      option_c: "80", option_d: "90", correct_option: "B", topic: "Time conversion" };
    const created = await trainer.request.post(api + "/trainer/assessments/tests", { headers,
      data: {title, duration_min: 10, category: "Quantitative", questions: [question]} });
    expect(created.ok()).toBeTruthy();
    const { id } = await created.json();
    const published = await trainer.request.post(`${api}/trainer/assessments/test/${id}/publish`,
      { headers, data: { batch_ids: ["bat_aids_s5_aids"] } });
    expect(published.ok()).toBeTruthy();
    const student = await loginAs(page, "student");
    await page.goto("/student/tests");
    const card = page.getByTestId("student-test").filter({ hasText: title });
    await expect(card).toContainText("Start Test");
    await card.click();
    await expect(page.getByText(/Question 1 of 1/)).toBeVisible();
    await page.getByRole("button", {name: /^A\b/}).first().click();
    await page.getByRole("button", {name: "Submit Test"}).first().click();
    await page.getByRole("button", {name: "Confirm Submit"}).click();
    await expect(page.getByText("Test Submitted Successfully!")).toBeVisible();
    await trainer.goto(`/trainer/assessments?test=${id}`);
    await trainer.getByText(/Feedback for Priya/).first().click();
    await trainer.getByLabel(/Feedback for Priya/).first().fill("Revisit the time conversion table.");
    await trainer.getByRole("button", { name: "Save feedback" }).click();
    await expect(trainer.getByText("Feedback saved")).toBeVisible();
    const results = await page.request.get(api + "/student/tests", {headers: bearer(student.token)});
    const overview = await results.json();
    const attempt = overview.attempts.find((a: { test_id: string }) => a.test_id === id);
    expect(attempt.percentage).toBe(0);
    await page.goto("/student/tests");
    expect(attempt.feedback).toBe("Revisit the time conversion table.");
    await expect(page.getByText(attempt.feedback)).toBeVisible();
    await expect(page.getByText("Time conversion", {exact: true}).first()).toBeVisible();
    await expect(page.getByTestId("performance-chart").locator(".recharts-line-dot").first()).toBeVisible();
    await expect(card).toHaveCount(0);
    await page.getByRole("tab", {name: "Completed Tests"}).click();
    await expect(card).toContainText("0% (0/1)");
    await expect(card).toContainText("Attempt limit reached");
    await checkWidths(page);
    await page.getByRole("tab", { name: "Attempt History" }).click();
    await expect(page.getByRole("tabpanel")).toContainText(title);
    await page.getByRole("tab", { name: "Available Tests" }).click();
    await expect(card).toHaveCount(0);
  } finally { await trainer.close(); }
});

test("a repeatable test shows both submissions, best score and a working retake", async ({page}) => {
  const headers = bearer((await loginAs(page, "student")).token);
  const path = api + "/student/tests";
  const testId = "test_service_aptitude";
  const attempt = await page.request.post(path + "/" + testId + "/attempts", { headers });
  expect(attempt.ok()).toBeTruthy();
  const {attempt_id} = await attempt.json();
  const submit = await page.request.post(path + "/attempts/" + attempt_id + "/submit", { headers, data: {} });
  expect(submit.ok()).toBeTruthy();
  await page.goto("/student/tests");
  const card = page.getByTestId("student-test").filter({ hasText: "Service Company Pattern" });
  await expect(card).toContainText("Retake Test");
  await card.click();
  await expect(page.getByText(/Question 1 of 30/)).toBeVisible();
  await page.getByRole("button", { name: /^B\b/ }).first().click();
  await page.getByRole("button", { name: "Submit Test" }).first().click();
  await page.getByRole("button", { name: "Confirm Submit" }).click();
  await expect(page.getByText("Test Submitted Successfully!")).toBeVisible();
  const data = await (await page.request.get(path, { headers })).json();
  const row = data.tests.find((t: {id: string}) => t.id === testId);
  const scores = data.attempts.filter((a: {percentage: number | null}) => a.percentage != null);
  const best = Math.max(...scores.filter((a: {test_id: string}) => a.test_id === testId)
    .map((a: {percentage: number}) => a.percentage));
  expect(row.best_pct).toBe(best);
  await page.goto("/student/tests");
  await expect(card).toContainText(best + "%");
  const points = page.getByTestId("performance-chart").locator(".recharts-line-dot");
  await expect(points).toHaveCount(Math.min(10, scores.length));
  await points.last().hover();
  await expect(page.locator(".recharts-tooltip-wrapper")).toContainText("Service Company Pattern");
  await page.getByRole("tab", { name: "Attempt History" }).click();
  expect(await page.getByRole("tabpanel").getByText(/Service Company Pattern/).count()).toBeGreaterThanOrEqual(2);
});

test("pausing a replay saves progress and finishing it changes the watched filter", async ({ page }) => {
  await loginAs(page, "student");
  // Supply a short seekable media stream at the external media boundary only.
  const clip = Buffer.alloc(44 + 8000 * 15, 128);
  clip.write("RIFF");
  clip.writeUInt32LE(clip.length - 8, 4);
  clip.write("WAVEfmt ", 8);
  clip.writeUInt32LE(16, 16);
  clip.writeUInt16LE(1, 20);
  clip.writeUInt16LE(1, 22);
  clip.writeUInt32LE(8000, 24);
  clip.writeUInt32LE(8000, 28);
  clip.writeUInt16LE(1, 32);
  clip.writeUInt16LE(8, 34);
  clip.write("data", 36);
  clip.writeUInt32LE(clip.length - 44, 40);
  await page.route("**/media/recordings/**", route => route.fulfill({
    status: 206, contentType: "audio/wav", body: clip,
    headers: { "Accept-Ranges": "bytes", "Content-Range": "bytes 0-" + (clip.length - 1) + "/" + clip.length },
  }));
  await page.goto("/student/courses");
  const play = page.getByRole("button", {name: "Watch Recording"}).first();
  const name = await play.locator("xpath=ancestor::li").getByRole("heading").innerText();
  await play.click();
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration)).toBe(15);
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 6; v.pause(); });
  await page.getByLabel("Close recording").click();
  await expect(page.getByRole("button", {name: /Continue watching/}).first()).toBeVisible();
  await page.reload();
  await page.getByLabel("Watch status").selectOption("started");
  await page.getByRole("searchbox").fill(name);
  await page.getByRole("button", {name: /Continue watching/}).first().click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThanOrEqual(6);
  const saved = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/progress") &&
    r.request().postDataJSON().ended);
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 14.8; return v.play(); });
  expect((await (await saved).json()).completed).toBeTruthy();
  await page.getByLabel("Close recording").click();
  await page.reload();
  await page.getByLabel("Watch status").selectOption("watched");
  await page.getByRole("searchbox").fill(name);
  await page.getByRole("button", {name: "Watch again"}).first().click();
  await expect(video).toBeVisible();
});
