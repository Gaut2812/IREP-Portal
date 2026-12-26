import { expect } from "@playwright/test";
import { test } from "./helpers/records";
import { loginAs } from "./helpers/auth";

/** Phase 4: College › Certifications names (D1), thread messages edit / delete for everyone, college explainers. */

test.describe("College certifications: who holds which certificate", () => {
  test("lists holders with names and filters by search", async ({ records, page }) => {
    await records();
    await loginAs(page, "admin");
    await page.goto("/admin/colleges/col_demo_001/certifications");
    const rows = page.getByTestId("holder-row");
    await expect(rows.first()).toBeVisible();
    const name = (await rows.first().locator("td").first().innerText()).trim();
    await expect(page.getByTestId("holders-total")).toContainText("certificates");
    await page.getByTestId("holders-search").fill(name.split(" ")[0]);
    await expect(rows.first()).toContainText(name.split(" ")[0]);
    await page.getByTestId("holders-search").fill("zzzz-nobody");
    await expect(page.getByTestId("cert-holders")).toContainText("No earned certificates match.");
  });

  test("college certifications remain English", async ({ records, page }) => {
    await records();
    await loginAs(page, "admin", { lang: "ta" });
    await page.goto("/admin/colleges/col_demo_001/certifications");
    await expect(page.getByTestId("cert-holders")).toBeVisible();
    await expect(page.getByTestId("lang-toggle")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });

  test("parents cannot open it", async ({ page }) => {
    await loginAs(page, "parent");
    await page.goto("/admin/colleges/col_demo_001/certifications");
    await expect(page.getByTestId("cert-holders")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});

test.describe("Thread messages: edit and delete for everyone", () => {
  test("a parent edits a message, then deletes it after confirming", async ({ page }) => {
    const text = `Will send the form ${Date.now().toString(36).slice(-5)}`;
    await loginAs(page, "parent");
    await page.goto("/parent/messages");
    await page.getByTestId("parent-input").fill(text);
    await page.getByTestId("parent-send").click();
    const bubble = page.getByTestId("messages").locator("div.rounded-card").filter({ hasText: text });
    await expect(bubble).toBeVisible();
    await expect(bubble.getByTestId("dm-sent").or(bubble.getByTestId("dm-seen"))).toBeVisible();

    await bubble.getByTestId("dm-edit").click();
    await bubble.getByTestId("dm-edit-input").fill(`${text} tomorrow`);
    await bubble.getByTestId("dm-edit-save").click();
    const edited = page.getByTestId("messages").locator("div.rounded-card").filter({ hasText: `${text} tomorrow` });
    await expect(edited.getByTestId("dm-edited")).toHaveText("edited");

    await edited.getByTestId("dm-delete").click();
    await expect(page.getByTestId("confirm-delete")).toBeVisible();                  // asks first
    await page.getByTestId("confirm-delete-ok").click();
    await expect(page.getByTestId("messages")).not.toContainText(`${text} tomorrow`);
    await expect(page.getByTestId("dm-deleted").last()).toContainText("This message was deleted.");
  });
});

test.describe("Workflow explainers", () => {
  for (const [path, title] of [
    ["structure", "How branches and learning groups work"],
    ["readiness", "How placement readiness works"],
    ["drives", "How mock drives work"],
  ] as const) {
    test(`${path} explains itself`, async ({ page, records }) => {
      const monitor = path === "readiness";
      if (path === "drives") await records();
      await loginAs(page, monitor ? "college" : "admin");
      await page.goto(monitor ? "/college/readiness" : `/admin/colleges/col_demo_001/${path}`);
      await expect(page.getByText(title)).toBeVisible();
    });
  }

  test("the college timetable redirects without schedule controls", async ({ page }) => {
    await loginAs(page, "college");
    await page.goto("/college/timetable");
    await expect(page).toHaveURL(/\/college$/);
    await expect(page.getByText("Who changes the timetable")).toHaveCount(0);
  });
});
