import { createHmac } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";

async function createInvitation(trainer: Page, minutes: number) {
  await trainer.goto("/trainer/interviews");
  const local = new Date(Date.now() + minutes * 60000);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  await trainer.getByTestId("slot-start").fill(local.toISOString().slice(0, 16));
  await trainer.getByTestId("slot-batch").selectOption("bat_aids_s5_aids");
  await trainer.getByLabel("Eligible student").selectOption("std_priya_01");
  const created = trainer.waitForResponse(r => r.url().endsWith("/trainer/interview-slots") && r.request().method() === "POST");
  await trainer.getByTestId("slot-add").click();
  const res = await created;
  expect(res.status()).toBe(200);
  return (await res.json()).slot_id as string;
}

async function acceptInvitation(student: Page, id: string) {
  await student.goto("/student/interviews");
  await student.getByTestId(`review-${id}`).click();
  await student.getByTestId("confirm-booking").click();
  await expect(student.getByTestId(`booking-${id}`)).toContainText("Booked");
}

test("student receives an invitation, time change and cancellation", async ({ browser, page }) => {
  const trainer = await browser.newPage();
  try {
    const { token } = await loginAs(page, "student");
    const trainerAuth = await loginAs(trainer, "trainer");
    const id = await createInvitation(trainer, 180);
    const notifications = async () => (await (await page.request.get(api + "/notifications", { headers: bearer(token) })).json()).items;
    expect(await notifications()).toContainEqual(expect.objectContaining({ title: "Mock interview invitation" }));
    await acceptInvitation(page, id);
    const row = page.getByTestId(`booking-${id}`);
    const before = await row.innerText();
    await expect(row.getByRole("button", { name: "Join Interview" })).toBeDisabled();
    const schedule = api + "/trainer/interview-slots/" + id;
    const local = new Date(Date.now() + 360 * 60000);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    const updated = await trainer.request.patch(schedule, {
      headers: bearer(trainerAuth.token), data: { starts_at: local.toISOString().slice(0, 16) },
    });
    expect(updated.ok()).toBeTruthy();
    await page.reload();
    await expect(row).toBeVisible();
    expect(await row.innerText()).not.toEqual(before);
    expect(await notifications()).toContainEqual(expect.objectContaining({ title: "Mock interview rescheduled" }));
    expect((await trainer.request.delete(schedule, { headers: bearer(trainerAuth.token) })).ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByTestId("interview-history")).toContainText("Cancelled");
    await expect(row).toHaveCount(0);
    expect(await notifications()).toContainEqual(expect.objectContaining({ title: "Mock interview cancelled" }));
  } finally { await trainer.close(); }
});

test("OpenVidu links, attendance, completion and published evaluation", async ({ browser, page }) => {
  const fixture = process.env.IREP_PLAYWRIGHT_INTERVIEW_ADAPTER === "fixture";
  test.skip(!fixture && process.env.IREP_PLAYWRIGHT_LOCAL_MEET !== "1", "Needs a local Meet server or the isolated Meet fixture");
  const trainer = await browser.newPage();
  try {
    const { token } = await loginAs(page, "student");
    if (fixture) {
      for (const participant of [trainer, page]) {
        await participant.route("http://meet.invalid/**", route => route.fulfill({ contentType: "text/html", body: "<p>Meet fixture</p>" }));
      }
    }
    await loginAs(trainer, "trainer");
    const id = await createInvitation(trainer, 5);
    await acceptInvitation(page, id);
    const row = page.getByTestId(`booking-${id}`);
    await expect(row.getByRole("button", { name: "Join Interview" })).toBeDisabled();
    await expect(row.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await trainer.reload();
    const join = (p: Page) => p.waitForResponse(r => r.url().includes("/sessions/") && r.url().includes("/join") && r.request().method() === "POST", { timeout: 18000 });
    const [started] = await Promise.all([join(trainer), trainer.getByRole("button", { name: "Start Interview", exact: true }).click()]);
    expect(started.status()).toBe(200);
    const first = await started.json();
    expect(first.provider).toBe("openvidu");
    await expect(row.getByRole("button", { name: "Join Interview" })).toBeEnabled({ timeout: 16000 });
    await page.screenshot({ path: test.info().outputPath("upcoming.png") });
    const [joined] = await Promise.all([join(page), row.getByRole("button", { name: "Join Interview" }).click()]);
    expect(joined.status()).toBe(200);
    const second = await joined.json();
    expect(second.provider).toBe("openvidu");
    expect(Boolean(first.join_url && second.join_url && first.join_url !== second.join_url)).toBe(true);
    expect(new URL(page.url()).pathname).toEqual(new URL(trainer.url()).pathname);
    await expect(page.locator("iframe").first()).toBeVisible();
    if (fixture) {
      for (const url of [first.join_url, second.join_url]) {
        const link = new URL(url);
        expect(link.hostname).toBe("meet.invalid");
        const stamp = String(Date.now());
        const body = JSON.stringify({ event: "participantJoined", data: {
          roomId: link.pathname.split("/").pop(), participant: { participantIdentity: link.searchParams.get("secret") },
        } });
        const signature = createHmac("sha256", "interview-browser-fixture").update(stamp + "." + body).digest("hex");
        const event = await page.request.post(api + "/webhooks/openvidu", {
          headers: { "content-type": "application/json", "x-timestamp": stamp, "x-signature": signature }, data: body,
        });
        expect(event.status()).toBe(200);
      }
    }
    trainer.once("dialog", d => void d.accept());
    await trainer.getByRole("button", { name: "End Interview" }).click();
    await expect(trainer).toHaveURL(/trainer\/interviews/);
    await page.goto("/student/interviews");
    const history = page.getByTestId("interview-history");
    if (!fixture) {
      await expect(history).toContainText(/Missed|Evaluation Pending/);
      return;
    }
    await expect(history).toContainText("Evaluation Pending");
    await expect(page.getByTestId("completed-count")).toHaveText("3");
    await expect(page.getByTestId("overall")).toContainText("3.8");
    await trainer.getByTestId("to-score").getByRole("listitem").filter({ hasText: "Priya R" }).getByTestId("iv-score").click();
    for (const field of await trainer.locator("select[data-testid^='score-']").all()) await field.selectOption("4");
    const feedback = "Clear reasoning throughout. Please explain space complexity too.";
    await trainer.getByTestId("feedback-en").fill(feedback);
    await trainer.getByTestId("score-submit").click();
    await expect(trainer.getByTestId("ti-msg")).toContainText("Scores submitted");
    await expect(page.getByTestId("latest-interview")).toContainText(feedback, { timeout: 15000 });
    await expect(page.getByTestId("overall")).toContainText("4.0");
    await expect(page.getByTestId("score-change")).toHaveText("+0.2");
    await expect(page.getByTestId("trend").locator(".recharts-line-dot")).toHaveCount(3);
    await history.getByRole("row").filter({ hasText: "Mock Interview #3" }).getByRole("button").click();
    await expect(page.getByRole("dialog")).toContainText(feedback);
    const notices = await page.request.get(api + "/notifications", { headers: bearer(token) });
    expect((await notices.json()).items).toContainEqual(expect.objectContaining({ title: "Interview #3 feedback is ready" }));
  } finally { await trainer.close(); }
});
