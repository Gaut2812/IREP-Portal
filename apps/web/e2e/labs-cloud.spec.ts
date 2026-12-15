/**
 * Cloud Lab practice, end to end on the mock layer (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md step C2):
 * "Ship the fest site" of §2.2 typed in the terminal, the Console tab following each step (the bucket chip red
 * while the site is public, green once public access is blocked again), the wrong policy JSON with the CLI's
 * error, the Cost tab with ₹180/month and the NAT gateway line, masked credentials, HCL in main.tf, Reset cloud.
 *
 *   pnpm exec playwright test -c playwright.labs.config.ts labs-cloud
 */
import { expect, type Page, test } from "@playwright/test";
import { loginAs } from "./helpers/auth";

const terminalText = (page: Page) => page.locator(".xterm-rows").first();

async function typeInTerminal(page: Page, line: string) {
  await page.getByRole("tab", { name: /Terminal 1/ }).click();
  await page.locator(".xterm-helper-textarea").first().focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

const SITE = "techzon-2027-site";
const POLICY = `{"Version": "2012-10-17", "Statement": [{"Effect": "Allow", "Principal": "*", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::${SITE}/*"}]}`;

test("Cloud practice: ship the fest site (§2.2)", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await loginAs(page, "student");
  await page.goto("/student/labs?mock=happy");
  await expect(page.getByText("Loading…")).toHaveCount(0, { timeout: 30_000 });
  await page.getByTestId("launch-cloud").click();
  if (await page.getByTestId("aup-accept").isVisible().catch(() => false)) {
    await page.getByTestId("aup-accept").check();
    await page.getByTestId("aup-submit").click();
  }
  await expect(page).toHaveURL(/\/student\/labs\/sessions\//, { timeout: 15_000 });
  await expect(terminalText(page)).toContainText("priya@irep-cloud", { timeout: 20_000 });
  await expect(page.getByTestId("cloud-summary")).toHaveText("ap-south-1 · 0 resources · ≈ ₹0/month");
  await expect(page.getByTestId("lab-status-bar")).toContainText("Ubuntu 24.04, aws-cli 2, Terraform 1.10");
  for (const t of ["Console", "Credentials", "Cost"]) await expect(page.getByRole("tab", { name: new RegExp(`^${t}`) })).toBeVisible();

  // 1. the bucket and the site's files
  await typeInTerminal(page, `aws s3 mb s3://${SITE}`);
  await expect(terminalText(page)).toContainText(`make_bucket: ${SITE}`);
  await typeInTerminal(page, `aws s3 sync site/ s3://${SITE}`);
  await expect(terminalText(page)).toContainText(`upload: site/index.html to s3://${SITE}/index.html`);
  await typeInTerminal(page, `aws s3 website s3://${SITE} --index-document index.html`);

  await page.getByRole("tab", { name: /^Console/ }).click();
  const bucket = page.getByTestId(`cloud-resource-${SITE}`);
  await expect(bucket).toContainText("Website on");
  await expect(bucket.getByTestId("cloud-public")).toHaveText("Not public");   // new buckets block public access

  // 2. a wrong policy: the CLI's error in the terminal; then the right one makes the site public (red)
  await typeInTerminal(page, `aws s3api delete-public-access-block --bucket ${SITE}`);
  await typeInTerminal(page, `aws s3api put-bucket-policy --bucket ${SITE} --policy '${POLICY.replace('"Principal": "*", ', "")}'`);
  await expect(terminalText(page)).toContainText("An error occurred (MalformedPolicy) when calling the PutBucketPolicy operation");
  await typeInTerminal(page, `aws s3api put-bucket-policy --bucket ${SITE} --policy '${POLICY}'`);
  await typeInTerminal(page, "clear");
  await typeInTerminal(page, `curl http://${SITE}.s3-website.ap-south-1.localhost:4566/`);
  await expect(terminalText(page)).toContainText("Techzon 2027");
  await page.getByRole("tab", { name: /^Console/ }).click();
  await expect(bucket.getByTestId("cloud-public")).toHaveText("Public", { timeout: 3000 });
  await expect(bucket.getByTestId("cloud-public")).toHaveAttribute("data-public", "true");
  await bucket.getByTestId("cloud-whats-wrong").click();
  await expect(bucket.getByTestId("cloud-why")).toContainText("Anyone on the internet can read this bucket");
  await page.screenshot({ path: test.info().outputPath("c2-console-public.png") });

  // 3. the registrations table and the register function behind a URL
  await typeInTerminal(page, "aws dynamodb create-table --table-name registrations --attribute-definitions AttributeName=email,AttributeType=S --key-schema AttributeName=email,KeyType=HASH --billing-mode PAY_PER_REQUEST");
  await typeInTerminal(page, "cd register && zip ../function.zip app.py && cd ..");
  await typeInTerminal(page, "aws lambda create-function --function-name register --runtime python3.12 --handler app.handler --role arn:aws:iam::000000000000:role/lambda-exec --zip-file fileb://function.zip --query State --output text");
  await typeInTerminal(page, "aws lambda create-function-url-config --function-name register --auth-type NONE --query FunctionUrl --output text");
  await expect(terminalText(page)).toContainText(".lambda-url.ap-south-1.localhost:4566/");
  await typeInTerminal(page, "clear");
  await typeInTerminal(page, "curl $(aws lambda get-function-url-config --function-name register --query FunctionUrl --output text)");
  await expect(terminalText(page)).toContainText('{"message": "registered"}');

  await page.getByRole("tab", { name: /^Console/ }).click();
  await expect(page.getByTestId("cloud-resource-registrations")).toContainText("key email");
  await expect(page.getByTestId("cloud-resource-register")).toContainText("python3.12 · Function URL");
  await expect(page.getByTestId("console-count")).toHaveText("3", { timeout: 7000 });

  // 4. cost: the fest site, then the NAT gateway
  await page.getByRole("tab", { name: /^Cost/ }).click();
  await expect(page.getByTestId("cloud-cost-total")).toHaveText("≈ ₹180/month on real AWS");
  await expect(page.getByTestId("cloud-summary")).toHaveText("ap-south-1 · 3 resources · ≈ ₹180/month", { timeout: 20_000 });
  await typeInTerminal(page, "aws ec2 create-nat-gateway --subnet-id subnet-0c1d2e3f4a5b60711 --query NatGateway.State --output text");
  await page.getByRole("tab", { name: /^Cost/ }).click();
  await expect(page.getByTestId("cloud-cost-total")).toHaveText("≈ ₹3,614/month on real AWS", { timeout: 3000 });
  await expect(page.locator('[data-testid="cloud-cost-line"][data-costly="true"]')).toContainText("the line item that surprises people");
  await page.screenshot({ path: test.info().outputPath("c2-cost-nat.png") });

  // 5. the fix: block public access again, the chip turns green
  await typeInTerminal(page, `aws s3api put-public-access-block --bucket ${SITE} --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true`);
  await page.getByRole("tab", { name: /^Console/ }).click();
  await expect(bucket.getByTestId("cloud-public")).toHaveText("Not public", { timeout: 3000 });
  await expect(bucket.getByTestId("cloud-public")).toHaveAttribute("data-public", "false");
  await page.screenshot({ path: test.info().outputPath("c2-console-fixed.png") });

  // 6. credentials stay masked until asked
  await page.getByRole("tab", { name: /^Credentials/ }).click();
  await expect(page.getByTestId("cloud-cred-secret")).toHaveText(/^•+$/);
  await page.screenshot({ path: test.info().outputPath("c2-credentials.png") });
  await page.getByTestId("cloud-cred-show").click();
  await expect(page.getByTestId("cloud-cred-secret")).toContainText("irep-lab-only");

  // 7. main.tf in the editor with HCL highlighting: "resource" is a keyword, not plain text
  await page.getByTestId("file-main.tf").click();
  const editor = page.getByTestId("editor-main.tf");
  await expect(editor.locator(".view-lines")).toContainText("resource", { timeout: 30_000 });
  // plain text would be all `mtk1` (the theme's default colour)
  const keyword = editor.locator(".view-line span span", { hasText: /^resource$/ }).first();
  await expect(keyword).toHaveAttribute("class", /\bmtk\d+\b/);
  await expect(keyword).not.toHaveAttribute("class", /\bmtk1\b/);
  await page.screenshot({ path: test.info().outputPath("c2-main-tf.png") });

  // 8. Reset cloud: everything goes, the files stay
  await page.getByTestId("cloud-reset").click();
  await page.getByTestId("reset-cloud-confirm").click();
  await expect(page.getByText("Your cloud is empty again.")).toBeVisible();
  await page.getByRole("tab", { name: /^Console/ }).click();
  await expect(page.getByTestId("cloud-console-empty")).toBeVisible({ timeout: 7000 });
  await expect(page.getByTestId("cloud-summary")).toContainText("0 resources", { timeout: 20_000 });

  expect(errors).toEqual([]);
});
