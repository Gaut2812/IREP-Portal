import { test, expect, Browser } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/**
 * Screen 07 on a phone (LiveKit build plan PR 4, B8 and B10). Chat, poll, Q&A and attendance live in a bottom
 * sheet below the lg width; there is one raise-hand button. Provider-independent, so it runs on the fake adapter.
 * CI and isolated runs use a fresh class (tests/playwright_app.py); a local run uses the seeded class: re-seed first.
 */
const isolated = !!process.env.CI || process.env.PLAYWRIGHT_ISOLATED_SERVERS === "1";
const ROOM = `/live/${isolated ? "pw_live_mobile" : "sess_thu_rag"}`;

async function open(browser: Browser, role: "student" | "trainer", phone: boolean) {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const page = await context.newPage();
  await loginAs(page, role, { lang: "en" });
  return { context, page };
}

test.describe("Screen 07 on a phone", () => {
  test("a student on a 390 x 844 screen chats, votes and sees attendance; one hand button, seen once by the trainer",
    { tag: ["@L04"] }, async ({ browser }) => {
      const trainer = await open(browser, "trainer", false);
      const student = await open(browser, "student", true);

      await trainer.page.goto(ROOM);
      await trainer.page.getByTestId("start-class").click();
      await trainer.page.getByTestId("new-poll").click();
      await trainer.page.getByTestId("poll-question").fill("Which index suits 10k notes?");
      await trainer.page.getByTestId("poll-options").fill("Flat\nHNSW");
      await trainer.page.getByTestId("launch-poll").click();

      await student.page.goto(ROOM);
      await expect(student.page.getByTestId("live-timer")).toBeVisible();
      await expect(student.page.getByTestId("live-side-column")).toHaveCount(0);    // no desktop column on a phone

      // chat in the sheet
      await student.page.getByTestId("sheet-tab-chat").click();
      const sheet = student.page.getByTestId("panel-sheet");
      await expect(sheet).toBeVisible();
      await sheet.getByTestId("chat-input").fill("Hello from my phone");
      await sheet.getByTestId("chat-send").click();
      await expect(sheet.getByTestId("live-chat")).toContainText("Hello from my phone");
      await sheet.getByTestId("panel-sheet-close").click();
      await expect(sheet).toHaveCount(0);

      // a new message while the sheet is closed shows the unread dot
      await trainer.page.getByTestId("chat-input").fill("Welcome, everyone");
      await trainer.page.getByTestId("chat-send").click();
      await expect(student.page.getByTestId("sheet-tab-chat").getByTestId("unread-dot")).toBeVisible({ timeout: 10_000 });

      // poll
      await student.page.getByTestId("sheet-tab-poll").click();
      await expect(sheet.getByTestId("live-poll")).toContainText("Which index suits 10k notes?", { timeout: 10_000 });
      await sheet.getByTestId("poll-option-b").click();
      await expect(sheet.getByTestId("live-poll")).toContainText("You voted");

      // attendance
      await student.page.getByTestId("sheet-tab-attendance").click();
      await expect(sheet.getByTestId("auto-attendance")).toBeVisible();
      await sheet.getByTestId("panel-sheet-close").click();

      // one raise-hand button; the trainer sees the hand once
      await expect(student.page.getByTestId("hand-toggle")).toHaveCount(1);
      await expect(student.page.getByTestId("lk-hand")).toHaveCount(0);
      await student.page.getByTestId("hand-toggle").click();
      await expect(trainer.page.getByTestId("hands-queue")).toContainText("Priya R", { timeout: 10_000 });
      await expect(trainer.page.getByTestId("hands-queue").locator("[data-testid^='lower-']")).toHaveCount(1);

      await trainer.context.close();
      await student.context.close();
    });
});
