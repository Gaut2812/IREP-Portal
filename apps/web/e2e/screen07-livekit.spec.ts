import { test, expect, Browser } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/**
 * Screen 07 on a real LiveKit server (open-source audio and video).
 * Opt-in: needs `docker compose -f infra/livekit/docker-compose.yml up -d` and an API started with
 * LIVE_CLASS_ADAPTER=livekit, then LIVEKIT_E2E=1. The default suite stays on the fake adapter.
 * The isolated server provides a fresh session without a meeting. For a separately
 * hosted test API, select a new class using LIVEKIT_E2E_SESSION.
 * LiveKit Cloud with an API on this computer: Cloud cannot reach the API's webhook, so presence comes from the
 * presence sync (ListParticipants every LIVEKIT_PRESENCE_SYNC_SECONDS, 20 s by default); the waits below allow it.
 */
const isolated = !!process.env.CI || process.env.PLAYWRIGHT_ISOLATED_SERVERS === "1";
const SESSION = process.env.LIVEKIT_E2E_SESSION || (isolated ? "pw_attendance" : "sess_thu_rag");
const ROOM = `/live/${SESSION}`;

test.skip(!process.env.LIVEKIT_E2E, "set LIVEKIT_E2E=1 with a LiveKit server and an API on LIVE_CLASS_ADAPTER=livekit");
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] } });

async function asRole(browser: Browser, role: "student" | "trainer", lang: "en" | "ta" = "en") {
  const context = await browser.newContext({ permissions: ["camera", "microphone"] });
  const page = await context.newPage();
  await loginAs(page, role, { lang });
  return { context, page };
}

test.describe("Screen 07 on LiveKit", () => {
  test("trainer goes live on camera, student joins in English despite a legacy Tamil preference, moderation and attendance work, end disconnects everyone",
    { tag: ["@L04", "@L06"] }, async ({ browser }) => {
      test.setTimeout(120_000);
      const trainer = await asRole(browser, "trainer");
      const student = await asRole(browser, "student", "ta");

      // trainer starts: connected, own camera on the main view
      await trainer.page.goto(ROOM);
      await trainer.page.getByTestId("start-class").click();
      await expect(trainer.page.getByTestId("lk-stage")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
      await expect(trainer.page.getByTestId("lk-main-video")).toBeVisible({ timeout: 15_000 });

      // student lands in the room (auto-join), camera and mic off, sees the trainer's video
      await student.page.goto(ROOM);
      await expect(student.page.getByTestId("lk-stage")).toHaveAttribute("data-state", "connected", { timeout: 20_000 });
      await expect(student.page.getByTestId("lk-main-video")).toBeVisible({ timeout: 15_000 });
      await expect(student.page.getByTestId("lk-cam")).toHaveAttribute("aria-pressed", "false");
      await expect(student.page.getByTestId("lk-mic")).toHaveAttribute("aria-pressed", "false");
      await expect(student.page.locator("html")).toHaveAttribute("lang", "en");
      await expect(student.page.getByTestId("lk-audio-only")).toHaveAttribute("aria-label", "Audio only (saves data)");
      await expect(student.page.getByTestId("lk-screen")).toBeDisabled();             // not granted yet

      // LiveKit's participant_joined webhook (or the presence sync) marks her in the room (attendance source)
      await expect(student.page.getByTestId("auto-attendance")).toContainText("Joined", { timeout: 45_000 });

      // trainer sees her tile; raise hand reaches the trainer
      const tile = trainer.page.locator('[data-testid="lk-tile"][data-identity="usr_priya_01"]');
      await expect(tile).toBeVisible({ timeout: 15_000 });
      // one raise-hand (the /hand API); the tile shows it from the class state
      await expect(student.page.getByTestId("lk-hand")).toHaveCount(0);
      await expect(student.page.getByTestId("hand-toggle")).toHaveCount(1);
      await student.page.getByTestId("hand-toggle").click();
      await expect(tile.getByTestId("lk-tile-hand")).toBeVisible({ timeout: 10_000 });
      await expect(trainer.page.getByTestId("hands-queue").locator("[data-testid^='lower-']")).toHaveCount(1);

      // spotlight puts her on the main view for everyone (the trainer's "In class" list comes from LiveKit presence)
      await trainer.page.getByTestId(`spotlight-usr_priya_01`).click({ timeout: 45_000 });
      await expect(student.page.getByTestId("lk-main")).toHaveAttribute("data-identity", "usr_priya_01", { timeout: 10_000 });
      await trainer.page.getByTestId(`spotlight-usr_priya_01`).click();               // clear it again
      await expect(student.page.getByTestId("lk-main")).toHaveAttribute("data-identity", "usr_arun_01", { timeout: 10_000 });

      // trainer allows screen share: the student's button turns on
      await tile.getByTestId("lk-share-grant").click();
      await expect(student.page.getByTestId("lk-screen")).toBeEnabled({ timeout: 15_000 });

      // student unmutes, trainer mutes her through the outbox → LiveKit
      await student.page.getByTestId("lk-mic").click();
      await expect(student.page.getByTestId("lk-mic")).toHaveAttribute("aria-pressed", "true");
      await expect(tile.getByTestId("lk-mute")).toBeVisible({ timeout: 10_000 });
      await tile.getByTestId("lk-mute").click();
      await expect(student.page.getByTestId("lk-mic")).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });

      // trainer ends: attendance summary, and LiveKit closes the room for the student
      await trainer.page.getByTestId("end-class").click();
      await trainer.page.getByTestId("end-confirm-ok").click();          // "End for everyone" asks first
      await expect(trainer.page.getByTestId("toast")).toBeVisible();
      await expect(student.page.getByTestId("live-lobby")).toContainText("This class has ended", { timeout: 20_000 });

      await trainer.context.close();
      await student.context.close();
    });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto(ROOM);
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
