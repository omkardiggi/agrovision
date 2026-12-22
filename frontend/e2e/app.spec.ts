import { expect, test, type Page } from "@playwright/test";
import { readdirSync } from "node:fs";
import path from "node:path";
import { aadhaarStep, addFarm, API, newEmail, PASSWORD, register, token } from "./helpers";

const PHOTOS = process.env.E2E_PHOTOS ?? path.resolve("e2e/fixtures");
const SHOTS = process.env.E2E_SHOTS;
const shot = async (p: Page, n: string, fullPage = true) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${n}.png`), fullPage }); };

test.describe.configure({ mode: "serial" });
let page: Page;
const email = newEmail();
const problems: string[] = [];
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${page.url()}: ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
});
test.afterAll(async () => { await page.close(); });

test("the landing page works and shows only what the server supports", async () => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Find crop disease from one photo.");
  await expect(page.getByRole("button", { name: /Scanner/ }).first()).toBeVisible();
  await page.getByRole("radiogroup", { name: "Classifier says" }).getByRole("radio", { name: "Early blight" }).click();
  await expect(page.getByText("Both models agree")).toBeVisible();
  const s = await (await fetch(`${API}/supported`)).json();
  await page.locator("#crops").scrollIntoViewIfNeeded();
  if (s.configured) await expect(page.locator("#crops dt")).toHaveCount(s.crops.length);
  else await expect(page.getByText("No trained model is installed on this server yet")).toBeVisible();
});

test("signed-out visitors are sent to sign-in", async () => {
  for (const p of ["/dashboard", "/scan", "/farm", "/finance"]) { await page.goto(p); await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(p)}`)); }
});

test("registration checks the password and signs in at once", async () => {
  await aadhaarStep(page);
  await page.getByLabel("Full name").fill("A");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("short1");
  await page.getByLabel("Repeat password").fill("short1");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Use at least 8 characters")).toBeVisible();
  await register(page, email);
  await expect(page.getByRole("heading", { name: "Hello, Asha Gowda" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Set up your first farm" })).toBeVisible();
  await shot(page, "dashboard-empty");
});

test("a farm is mapped by walking around it", async () => {
  await addFarm(page, "Canal field");
  await page.getByRole("button", { name: "Add crop" }).click();
  await page.getByLabel("Crop", { exact: true }).selectOption("tomato");
  await page.getByLabel("Planting date").fill("2026-11-01");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#main").getByText("Growing", { exact: true })).toBeVisible();
  await expect(page.getByText(/planting date 1 Nov 2026/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
  expect((await page.locator(".maplibregl-map").boundingBox())!.height).toBeGreaterThan(300);
  await page.waitForTimeout(4000);
  await shot(page, "farm");
});

test("disease weather comes from the rules and the forecast", async () => {
  await page.goto("/risk");
  await expect(page.getByRole("button", { name: /Late blight/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /Late blight/ }).click();
  await expect(page.getByText("Rule used")).toBeVisible();
  await expect(page.getByText("A spatial estimate needs at least 8 scans")).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, "risk");
});

test("a photo is scanned, explained and reported", async () => {
  const m = await (await fetch(`${API}/models`)).json();
  test.skip(m.detection.state === "not_configured" && m.classification.state === "not_configured", "no models installed");
  test.setTimeout(200_000);
  await page.goto("/scan");
  // a small photo: the smoke-test detector works in 160 px tiles, so a large one would become hundreds of tiles
  const photo = readdirSync(PHOTOS).find((f) => f.startsWith("tomato-leaf")) ?? readdirSync(PHOTOS)[0];
  await page.getByTestId("files").setInputFiles(path.join(PHOTOS, photo));
  await page.getByRole("button", { name: "Analyse" }).click();
  await page.waitForURL("**/scan?id=*");
  await expect(page.getByRole("button", { name: "Download PDF report" })).toBeVisible({ timeout: 150_000 });
  await expect(page.getByText("Spray planner")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Uncertain", { exact: true })).toHaveCount(0);
  await page.waitForTimeout(1500);
  await shot(page, "scan");
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PDF report" }).click()]);
  expect(d.suggestedFilename()).toMatch(/^agrovision-scan-.*\.pdf$/);
  if (SHOTS) await d.saveAs(path.join(SHOTS, "report.pdf"));
});

test("without models the scan page says so and refuses uploads", async () => {
  await page.route("**/api/v1/models", (r) => r.fulfill({ json: Object.fromEntries(["classification", "detection", "segmentation", "fusion"].map((k) => [k, { state: "not_configured" }])) }));
  await page.goto("/scan");
  await expect(page.getByText("No trained model is installed")).toBeVisible();
  await expect(page.getByRole("button", { name: "Analyse" })).toBeDisabled();
  await page.unroute("**/api/v1/models");
});

test("the profit calculator uses the entered numbers", async () => {
  await page.goto("/finance");
  await page.getByLabel("Area (ha)").fill("2");
  await page.getByLabel("Expected yield (kg per ha)").fill("1000");
  await page.getByLabel("Selling price (₹ per kg)").fill("10");
  await page.getByLabel("Seed", { exact: true }).fill("5000");
  await page.getByLabel("Treatment", { exact: true }).fill("1000");
  await page.getByLabel("Yield lost without treatment (%)").fill("50");
  await page.getByLabel("Share of that loss a treatment prevents (%)").fill("80");
  await expect(page.getByText("₹14,000").first()).toBeVisible();          // 20,000 - 6,000: planned treatment is a production cost
  await expect(page.getByText("₹7,000").first()).toBeVisible();           // 800 kg saved x 10 - 1,000
  await page.getByRole("button", { name: "Save plan" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.getByRole("button", { name: "Add expense" }).click();
  await page.getByLabel("Amount (₹)").fill("1234");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("-₹1,234").first()).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "finance");
});

test("another farmer cannot reach these records", async ({ browser }) => {
  const mine = { Authorization: `Bearer ${await token(page)}` };
  const farm = (await (await fetch(`${API}/farms`, { headers: mine })).json())[0].id;
  const scans = await (await fetch(`${API}/scans`, { headers: mine })).json();
  const other = await browser.newPage();
  await register(other, newEmail(), "Ravi Patil");
  await expect(other.getByRole("heading", { name: "Set up your first farm" })).toBeVisible();
  const theirs = { Authorization: `Bearer ${await token(other)}` };
  for (const u of [`farms/${farm}`, `farms/${farm}/finance`, `farms/${farm}/risk`, ...(scans[0] ? [`scans/${scans[0].id}`, `scans/${scans[0].id}/report.pdf`] : [])]) {
    expect((await fetch(`${API}/${u}`, { headers: mine })).status, u).toBe(200);
    expect((await fetch(`${API}/${u}`, { headers: theirs })).status, u).toBe(404);
  }
  expect((await fetch(`${API}/farms`)).status).toBe(401);
  await other.close();
});

test("the language can be changed and is remembered", async () => {
  await page.goto("/dashboard");
  for (const [name, title] of [["ಕನ್ನಡ", "ನಿಮ್ಮ ಹೊಲಗಳು"], ["हिन्दी", "आपके खेत"], ["English", "Your farms"]]) {
    await page.locator("header").getByRole("button").nth(1).click();
    await page.getByRole("menuitemradio", { name }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await page.waitForTimeout(1200);
    await shot(page, `dashboard-${title === "Your farms" ? "en" : name === "ಕನ್ನಡ" ? "kn" : "hi"}`);
  }
});

test("changing the password, signing out and signing in again", async ({ browser }) => {
  const elsewhere = await browser.newContext();  // a second device, signed in before the change
  await elsewhere.addCookies([{ name: "av_session", value: encodeURIComponent(await token(page)), url: "http://localhost:3100" }]);
  const old = { Authorization: `Bearer ${await token(page)}` };
  await page.goto("/account");
  await page.getByLabel("Current password").fill("wrong-password-1");
  await page.getByLabel("New password").fill(`${PASSWORD}x`);
  await page.getByLabel("Repeat password").fill(`${PASSWORD}x`);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("The current password is not correct.")).toBeVisible();
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Your password has been changed.")).toBeVisible();
  expect((await fetch(`${API}/me`, { headers: old })).status).toBe(401);
  const other = await elsewhere.newPage();
  await other.goto("/dashboard");
  await other.waitForURL("**/login**");  // the other device is signed out
  await elsewhere.close();
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Your farms" })).toBeVisible();  // this one stays signed in
  await page.getByRole("button", { name: /Asha Gowda|Account/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("The email or password is not correct.")).toBeVisible();
  await page.getByLabel("Password").fill(`${PASSWORD}x`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
  await aadhaarStep(page);
  await page.getByLabel("Full name").fill("Someone else");
  await page.getByLabel("Email").fill(email.toUpperCase());
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("An account with this email already exists.")).toBeVisible();
});

test("no page scrolls sideways at phone width", async () => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const u of ["/", "/dashboard", "/scan", "/risk", "/finance", "/sell", "/farm", "/account"]) {
    await page.goto(u);
    await page.waitForTimeout(1200);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(wide, u).toBeLessThanOrEqual(376);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("no page reported an error in the browser", () => {
  expect(problems.filter((p) => !/status of 40[0-9]|Failed to load resource|tiles\./.test(p))).toEqual([]);
});
