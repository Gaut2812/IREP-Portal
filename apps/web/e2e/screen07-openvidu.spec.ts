import { test, expect, Browser, Page } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Screen 07 on OpenVidu Meet (LIVE_CLASS_ADAPTER=openvidu). The API answers are switched to an OpenVidu class here,
 *  so no OpenVidu server is needed; the API side (personal links, webhooks, attendance) is tests/test_openvidu.py,
 *  and a real-server run is in docs/deploy/OPENVIDU.md. */
const SESSION = "sess_thu_rag";
const ROOM = `/live/${SESSION}`;
const MEMBER_LINK = "https://meet.irep-test.invalid/meet/room/irep-class-1?secret=guest-1234567890";

async function asRole(browser: Browser, role: "student" | "trainer", lang: "en" | "ta" = "en") {
  const context = await browser.newContext();
  const page = await context.newPage();
  await loginAs(page, role, { lang });
  return { context, page };
}

/** The class state says "OpenVidu, live"; the join returns a personal member link; OpenVidu itself is a stand-in page. */
async function asOpenViduClass(page: Page, join: { status: number; body: unknown }) {
  await page.route(`**/api/v1/live/${SESSION}`, async (route) => {
    const res = await route.fetch();
    const st = await res.json();
    st.provider = "openvidu";
    st.meeting = { ...st.meeting, state: "live" };
    st.can_join = true;
    await route.fulfill({ response: res, json: st });
  });
  await page.route(`**/api/v1/sessions/${SESSION}/join`, (route) => route.fulfill({ status: join.status, json: join.body }));
  await page.route("https://meet.irep-test.invalid/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>OpenVidu Meet</title><p id='ov'>OpenVidu room</p>" }));
}

test.describe("Screen 07 on OpenVidu Meet", () => {
  test("a student lands in the class video through their own member link", async ({ browser }) => {
    const student = await asRole(browser, "student");
    await asOpenViduClass(student.page, { status: 200, body: { success: true, session_id: SESSION, join_url: MEMBER_LINK, provider: "openvidu", meeting_state: "live" } });
    await student.page.goto(ROOM);
    const frame = student.page.getByTestId("openvidu-frame");
    const connect = student.page.getByTestId("ov-connect");
    await expect(frame.or(connect)).toBeVisible();
    if (await connect.isVisible()) {
      await connect.click({ timeout: 1500 }).catch(async () => { await expect(frame).toBeVisible(); });
    }
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute("src", MEMBER_LINK);
    await expect(frame).toHaveAttribute("allow", /camera; microphone/);
    await expect(student.page.frameLocator("[data-testid=openvidu-frame]").locator("#ov")).toHaveText("OpenVidu room");
    await expect(student.page.getByTestId("participants")).toHaveCount(0);       // OpenVidu draws the people
    await student.context.close();
  });

  test("the trainer's connect panel is in English, and a down video room says so in English", async ({ browser }) => {
    const trainer = await asRole(browser, "trainer", "ta");
    await asOpenViduClass(trainer.page, { status: 503, body: { detail: {
      message: "The video room is not available right now. Try again in a minute.",
      message_ta: "வீடியோ அறை இப்போது கிடைக்கவில்லை. ஒரு நிமிடத்தில் மீண்டும் முயலுங்கள்." } } });
    await trainer.page.goto(ROOM);
    await expect(trainer.page.locator("html")).toHaveAttribute("lang", "en");
    const panel = trainer.page.getByTestId("ov-connect-panel");
    await expect(panel).toContainText("Attendance is taken from the video room");
    await trainer.page.getByTestId("ov-connect").click();
    await expect(trainer.page.getByText("The video room is not available right now. Try again in a minute.")).toBeVisible();
    await expect(trainer.page.getByTestId("openvidu-frame")).toHaveCount(0);
    await trainer.context.close();
  });

  test("a parent cannot open the live classroom", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto(ROOM);
    await expect(page.getByTestId("openvidu-frame")).toHaveCount(0);
    await expect(page.getByTestId("ov-connect-panel")).toHaveCount(0);
  });
});
