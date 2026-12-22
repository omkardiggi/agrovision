import { expect, type Page } from "@playwright/test";

export const API = "http://localhost:8100/api/v1", PASSWORD = "Harvest2026";
export const newEmail = () => `farmer-${Date.now()}-${Math.floor(Math.random() * 1e4)}@example.com`;

/** Opens sign-up and passes its first step, the Aadhaar check, with a fresh number. */
export async function aadhaarStep(page: Page) {
  const aadhaar = `${2 + Math.floor(Math.random() * 8)}${String(Math.floor(Math.random() * 1e11)).padStart(11, "0")}`;
  await page.goto("/register");
  await page.getByLabel("Aadhaar number").fill(aadhaar);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByText("Aadhaar verified")).toBeVisible({ timeout: 10_000 });
}

export async function register(page: Page, email: string, name = "Asha Gowda") {
  await aadhaarStep(page);
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/dashboard");
}
/** Walks around a field of about 1.2 ha near Mandya with the GPS button. */
export async function addFarm(page: Page, name: string) {
  await page.context().grantPermissions(["geolocation"]);
  await page.goto("/farm?new=1");
  await page.getByLabel("Farm name").fill(name);
  for (const [i, [longitude, latitude]] of [[76.8301, 12.5201], [76.8311, 12.5201], [76.8311, 12.5211], [76.8301, 12.5211]].entries()) {
    await page.context().setGeolocation({ longitude, latitude, accuracy: 4 });
    await page.getByRole("button", { name: "Add corner at my position" }).click();
    if (i < 2) await expect(page.getByText("Set at least three corners.").first()).toBeVisible();
    await page.waitForTimeout(400);
  }
  await expect(page.getByText(/Area: 1\.\d+ ha/)).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Boundary" })).toBeVisible();
}
/** The signed-in browser's own access token, for direct API checks. */
export async function token(page: Page): Promise<string> {
  const c = (await page.context().cookies()).find((x) => x.name === "av_session");
  if (!c) throw new Error("not signed in");
  return decodeURIComponent(c.value);
}
