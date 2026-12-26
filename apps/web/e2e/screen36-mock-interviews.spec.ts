import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

test.describe("Screen 36: Mock Interviews (/student/interviews)", () => {
  test("shows the scored round, trend, slots and recording comments; books and cancels a slot", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/student/interviews");
    // The demo HR slot is up to 10 days ahead, so near the end of a month the calendar has to move on to it.
    const showDemoSlot = async () => {
      await expect(page.getByTestId("calendar-month")).toBeVisible();
      if (!(await page.getByTestId("slot-slot_demo_hr").count())) await page.getByRole("button", { name: "Next month" }).click();
    };

    const latest = page.getByTestId("latest-interview");
    await expect(latest).toContainText("Mock Interview #2 – Technical");
    await expect(latest).toContainText("Interviewer: Arun Kumar");
    await expect(page.getByTestId("overall")).toContainText("3.8");
    await expect(latest).toContainText("Hire-ready for service roles");
    await expect(latest).toContainText("Improve for product roles");
    await expect(page.getByTestId("rubric")).toContainText("Thinking aloud");
    await expect(page.getByTestId("rubric")).toContainText("3/5");
    await expect(latest).toContainText("Strong on DSA");

    await expect(page.getByTestId("trend")).toContainText("Target 4.2");

    await expect(page.getByTestId("score-change")).toHaveText("+0.8");
    await expect(page.getByTestId("completed-count")).toHaveText("2");
    await expect(page.getByTestId("upcoming-count")).toHaveText("0");
    await expect(page.getByTestId("trend").locator(".recharts-line-dot")).toHaveCount(2);
    await expect(page.getByTestId("rubric").getByRole("progressbar")).toHaveCount(6);
    await expect(page.getByTestId("slot-calendar")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("overview.png"), fullPage: true });
    await page.getByTestId("history-iv_priya_1").getByRole("button", { name: "View Report" }).click();
    const report = page.getByRole("dialog", { name: "Interview report" });
    await expect(report).toContainText("Good fundamentals");
    await expect(report).not.toContainText("Strong on DSA");
    await report.getByRole("button", { name: "Close" }).click();
    await page.getByTestId("open-booking").click();
    const slots = page.getByTestId("book-slots");
    await expect(slots).toContainText("Technical");
    await expect(slots).toContainText("HR round");
    await expect(slots).toContainText("AI-allowed coding");

    await page.getByLabel("Interview type").selectOption("hr");
    await expect(page.getByTestId("slot-slot_demo_tech")).toHaveCount(0);
    await showDemoSlot();
    await page.getByTestId("book-slot_demo_hr").click();
    await page.getByTestId("confirm-booking").click();
    await expect(page.getByTestId("toast")).toContainText("Slot booked");
    await expect(page.getByTestId("booking-slot_demo_hr")).toContainText("Booked");
    await expect(page.getByTestId("slot-slot_demo_hr")).toHaveCount(0);
    await expect(page.getByTestId("upcoming-count")).toHaveText("1");
    await expect(page.getByRole("button", { name: "Join Interview" })).toBeDisabled();
    await page.getByRole("button", { name: "Interview Details" }).click();
    await expect(page.getByRole("dialog")).toContainText("HR round");
    await page.keyboard.press("Escape");
    await page.getByTestId("cancel-slot_demo_hr").click();
    await page.getByTestId("confirm-cancel").click();
    await expect(page.getByTestId("toast")).toContainText("Booking cancelled");
    await expect(page.getByTestId("interview-history")).toContainText("Cancelled");
    await expect(page.getByTestId("upcoming-count")).toHaveText("0");
    await page.getByTestId("open-booking").click();
    await showDemoSlot();
    await expect(page.getByTestId("slot-slot_demo_hr")).toBeVisible();
    await page.keyboard.press("Escape");

    // clicking a timestamped comment loads the signed recording and seeks to it
    await page.getByTestId("comment-540").click();
    const video = page.getByTestId("recording").locator("video");
    await expect(video).toHaveAttribute("src", /\/media\/recordings\/interviews\/priya_round2\.mp4\?exp=/);
    await expect(video).toHaveAttribute("data-seek", "540");
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/interviews");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("button", { name: "Book Interview" })).toBeVisible();
    await expect(page.getByTestId("rubric")).toContainText("Thinking aloud");
  });

  test("mobile history and booking fit the viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 760 });
    await loginAs(page, "student");
    await page.goto("/student/interviews");
    await expect(page.getByTestId("history-iv_priya_2")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("mobile.png"), fullPage: true });
    expect(await page.getByTestId("app-scroll").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByTestId("open-booking").click();
    const modal = page.getByRole("dialog");
    await expect(modal).toContainText("Interview type");
    expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
    await page.getByTestId("history-iv_priya_2").getByRole("button").click();
    await expect(modal).toContainText("Strong on DSA");
    expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/student/interviews");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
