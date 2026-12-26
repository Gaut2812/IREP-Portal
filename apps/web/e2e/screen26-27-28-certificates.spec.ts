import { test, expect } from "@playwright/test";
import { loginAs } from "./helpers/auth";

/** Screens 26, 27, 28 and the 43 proof decision. Spec: docs/screens/26-27-28-certificates.md */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");

test.describe("Screens 26, 27 and 28: certificates", () => {
  test("a proof goes to the trainer and the approved certificate reaches the parent", { tag: ["@L10", "@L32"] }, async ({ page, browser }) => {
    const title = `Oracle Java Foundations ${Date.now().toString(36).slice(-5)}`;
    await loginAs(page, "student");
    await page.goto("/student/certificates");
    await expect(page.getByTestId("cert-form")).toHaveCount(0);
    await page.getByRole("button", {name: "Add Certificate"}).click();
    await page.getByTestId("cert-submit").click();
    await expect(page.getByTestId("certs-error")).toContainText("choose the proof file");
    await page.getByTestId("cert-title").fill(title);
    await page.getByTestId("cert-issuer").fill("Oracle");
    await page.getByTestId("cert-date").fill("2026-11-01");
    await page.getByTestId("cert-file").setInputFiles({ name: "proof.png", mimeType: "image/png", buffer: PNG });
    await page.getByTestId("cert-submit").click();
    await expect(page.getByTestId("certs-msg")).toContainText("Sent to your trainer");
    await expect(page.getByTestId("cert-row").filter({ hasText: title }).getByTestId("cert-status")).toHaveText("Pending verification");

    const t = await browser.newContext();
    const trainer = await t.newPage();
    await loginAs(trainer, "trainer");
    await trainer.goto("/trainer/approvals");
    const item = trainer.getByTestId("approval-certificate").filter({ hasText: title });
    await expect(item).toContainText("Priya R");
    await item.getByTestId("review").click();
    await trainer.getByTestId("view-proof").click();
    await expect(trainer.getByRole("dialog").getByRole("img")).toBeVisible();
    await trainer.getByRole("button", {name:"Close", exact:true}).click();
    await trainer.getByTestId("deny-note").fill("Include the full seal");
    await trainer.getByTestId("deny").click();
    await trainer.getByTestId("deny-confirm").click();
    await expect(item).toHaveCount(0);
    await page.reload();
    const card = page.getByTestId("cert-row").filter({hasText:title});
    await expect(card.getByTestId("cert-note")).toContainText("Include the full seal");
    await card.getByText("Resubmit").click();
    await page.getByTestId("cert-proof-input").setInputFiles({ name:"new.png", mimeType:"image/png", buffer:PNG });
    await page.getByTestId("cert-submit").click();
    await expect(card.getByTestId("cert-status")).toHaveText("Pending verification");
    await trainer.reload();
    await item.getByTestId("review").click();
    await expect(trainer.getByRole("dialog")).toContainText("Include the full seal");
    await trainer.getByTestId("view-proof").click();
    await expect(trainer.getByRole("dialog").getByRole("img")).toBeVisible();
    await trainer.keyboard.press("Escape");
    await trainer.getByTestId("approve").click();
    await trainer.getByTestId("approve-confirm").click();
    await expect(trainer.getByTestId("approval-certificate").filter({ hasText: title })).toHaveCount(0);
    await t.close();

    const p = await browser.newContext();
    const parent = await p.newPage();
    await loginAs(parent, "parent");
    await parent.goto("/parent/certificates");
    await expect(parent.getByTestId("parent-cert").filter({ hasText: title })).toContainText("Earned");
    await p.close();

    await page.reload();
    await expect(page.getByTestId("cert-row").filter({ hasText: title }).getByTestId("cert-status")).toHaveText("Trainer reviewed");
    await card.getByText("Verify").click();
    await expect(page.getByRole("dialog")).toContainText("Include the full seal");
    await expect(page.getByRole("dialog")).toContainText("Approved");
    await page.getByRole("dialog").getByRole("button", {name:"Close"}).click();
    await page.goto("/student/portfolio");
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await page.getByRole("link", { name: "View certificates" }).click();
    await expect(page.getByTestId("cert-row").filter({ hasText: title })).toBeVisible();
  });

  test("internal preview and status, mobile filters, past exam result", async ({page},testInfo) => {
    await loginAs(page, "student");
    await page.goto("/student/certificates");
    const course = page.getByTestId("cert-row").filter({hasText:"IREP issued"}).first();
    await expect(course).toBeVisible();
    await page.screenshot({path:testInfo.outputPath("credentials.png"),fullPage:true});
    await page.getByRole("button",{name:"Earned certificates"}).click();
    await expect(page.getByTestId("exam-row")).toHaveCount(0);
    await course.getByText("Preview").click();
    await expect(page.locator('iframe[title="Certificate PDF"]')).toHaveAttribute("src",/^blob:/);
    await page.keyboard.press("Escape");
    await course.getByText("Verify").click();
    await expect(page.getByTestId("verification-status")).toContainText("IREP issued");
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:390,height:844});
    await page.getByRole("button",{name:"External certificates"}).click();
    await expect(course).toHaveCount(0);
    await page.getByRole("button",{name:"Certification exams",exact:true}).click();
    const exam=page.getByTestId("exam-row").filter({hasText:"AWS Cloud Practitioner"}).first();
    await expect(exam).toContainText("result unconfirmed");
    await expect(exam).toContainText("Voucher");
    await expect(page.getByTestId("count-upcoming")).toHaveText("0");
    await page.screenshot({path:testInfo.outputPath("exams-mobile.png"),fullPage:true});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await exam.getByText("Upload result").click();
    await page.getByTestId("cert-proof-input").setInputFiles({name:"score.png",mimeType:"image/png",buffer:PNG});
    await page.getByTestId("cert-submit").click();
    await expect(exam).toContainText("Pending verification");
    await exam.getByText("Preview").click();
    await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
  });

  test("certificate sharing follows active Portfolio consent", async ({page}) => {
    test.skip(!process.env.PLAYWRIGHT_ISOLATED_SERVERS && !process.env.CI, "Disposable database only");
    const {token} = await loginAs(page, "student");
    const headers = {Authorization: "Bearer " + token};
    const api = process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1";
    const consent = async (status:string) => {
      const response = await page.request.post(api + "/consent", {headers, data:{purpose:"public_portfolio",status}});
      expect(response.ok()).toBeTruthy();
    };
    await consent("granted");
    const share = await page.request.post(api + "/student/portfolio/share", {headers, data:{projects:[]}});
    expect(share.ok()).toBeTruthy();
    const key = (await share.json()).token;
    await page.goto("/student/certificates");
    const buttons = page.getByTestId("cert-row").getByRole("button",{name:"Share", exact:true});
    await buttons.first().click();
    await expect(page.getByLabel("Portfolio link", {exact:true})).toHaveValue(new RegExp(key+"#certificates$"));
    const url = api + "/public/portfolios/" + key;
    const visible = (await (await page.request.get(url)).json()).certifications;
    expect(visible.length).toBeGreaterThan(0);
    for (const cert of visible) {
      expect(Object.keys(cert).sort()).toEqual(["expired","expires_on","issued_on","issuer","title","verification"]);
    }
    await consent("withdrawn");
    await page.reload();
    await expect(page.getByTestId("cert-row").first()).toBeVisible();
    await expect(buttons).toHaveCount(0);
    expect((await page.request.get(url)).status()).toBe(404);
  });

  test("staff without a support session see counts only", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/colleges/col_demo_001/certifications");
    await expect(page.getByTestId("tile-earned")).not.toHaveText("0");
    await expect(page.getByTestId("cert-batches")).toBeVisible();
    await expect(page.getByText("Priya R")).toHaveCount(0);
  });

  test("parent certificates support the Tamil toggle", async ({ page }) => {
    await loginAs(page, "parent", { lang: "ta" });
    await page.goto("/parent/certificates");
    await expect(page.getByRole("heading", { level: 1, name: "சான்றிதழ்கள்" })).toBeVisible();
  });

  test("students cannot open the college certifications", async ({ page }) => {
    await loginAs(page, "student");
    await page.goto("/admin/colleges/col_demo_001/certifications");
    await expect(page.getByTestId("cert-tiles")).toHaveCount(0);
    await expect(page.getByText(/Access restricted/i)).toBeVisible();
  });
});
