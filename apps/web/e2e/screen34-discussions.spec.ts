import { test, expect } from "@playwright/test";
import { bearer, loginAs } from "./helpers/auth";

test.describe("Screen 34: Discussion Groups (/student/discussions)", () => {
  test("shows groups with unread badges, the moderated thread and group info; posts, reacts and reports", async ({ page }) => {
    const { token } = await loginAs(page, "student");
    // Reading messages updates last_seen_at. Establish presence before the UI
    // concurrently loads the messages and the rolling ten-minute online count.
    const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
    const opened = await page.request.get(`${api}/groups/grp_doubts/messages`, { headers: bearer(token) });
    expect(opened.status()).toBe(200);
    const groupsResponse = page.waitForResponse(r => r.url().endsWith("/student/discussions/groups"));
    const infoResponse = page.waitForResponse(r => r.url().endsWith("/groups/grp_doubts/info"));
    await page.goto("/student/discussions");
    await page.getByTestId("open-info").click();
    const [groups, details] = await Promise.all([groupsResponse, infoResponse]);
    expect(groups.status()).toBe(200);
    expect(details.status()).toBe(200);
    const info = await details.json();
    const catalog = await groups.json();
    expect(info.online).toBeGreaterThanOrEqual(1);
    expect(info.online).toBeLessThanOrEqual(info.students + info.moderators);

    await expect(page.getByText("One-to-one messaging between students is turned off")).toBeVisible();
    for (const id of ["grp_batch", "grp_team"]) {
      const { unread } = catalog.groups.find((group: { id: string }) => group.id === id);
      expect(unread).toBeGreaterThan(0);
      await expect(page.getByTestId(`unread-${id}`)).toHaveText(String(unread));
    }

    const convo = page.getByTestId("conversation");
    await expect(convo).toContainText("Track Doubts · ML");
    await expect(convo).toContainText("Moderated by Arun K. & Meena S.");
    await expect(convo).not.toContainText(" online");
    await expect(convo).toContainText("Post code as snippets");
    await expect(convo).toContainText("Marked as answer");
    await expect(convo).toContainText("X_scaled = scaler.fit_transform(X)");

    await expect(page.getByTestId("group-info")).toContainText(`${info.students} students`);
    await expect(page.getByTestId("group-info")).toContainText(`${info.doubts_answered} doubts answered`);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("group-info")).not.toBeVisible();

    // post a doubt with a code snippet
    await page.getByTestId("message-input").fill("Why does my XGBoost model overfit?");
    await page.getByTestId("toggle-code").click();
    await page.getByTestId("code-input").fill("model = XGBClassifier(max_depth=12)");
    await page.getByTestId("send").click();
    await expect(page.getByTestId("messages")).toContainText("Why does my XGBoost model overfit?");
    await expect(page.getByTestId("messages")).toContainText("XGBClassifier(max_depth=12)");

    // rule filter
    await page.getByTestId("message-input").fill("sharing the test answers here");
    await page.getByTestId("send").click();
    await expect(page.getByTestId("toast")).toContainText("breaks the group rules");

    // react + report Vikram's reply
    const vikram = page.getByTestId("messages").locator("[data-testid^='msg-']", { hasText: "classic data leakage" });
    await vikram.locator("[data-testid^='react-']").click();
    await expect(vikram.locator("[data-testid^='react-']")).toHaveAttribute("aria-pressed", "true");
    await vikram.locator("[data-testid^='report-']").click();
    await page.getByTestId("report-reason").fill("Shares a full solution");
    await page.getByTestId("report-send").click();
    await expect(page.getByTestId("toast")).toContainText("Reported to the moderators");

    // announcement-only group is read-only for students
    await page.getByTestId("group-grp_placement").click();
    await expect(page.getByTestId("locked-input")).toContainText("Only trainers can post here");
    await expect(page.getByTestId("unread-grp_placement")).toHaveCount(0);
  });

  test("remains English with a legacy Tamil preference", async ({ page }) => {
    await loginAs(page, "student", { lang: "ta" });
    await page.goto("/student/discussions");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByText("My groups")).toBeVisible();
    await expect(page.getByText("Top helpers")).toHaveCount(0);
  });

  test("blocks the parent role", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/student/discussions");
    await expect(page.getByText(/Access Restricted/i).first()).toBeVisible();
  });
});
