import { defineConfig, devices } from "@playwright/test";

/** Start `python scripts/e2e_stack.py --models <folder>` first. It provides the database and the API. */
const env = { NEXT_PUBLIC_API_URL: "http://localhost:8100" };
export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3100", channel: process.env.E2E_CHANNEL, screenshot: "only-on-failure", locale: "en-IN", launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], channel: process.env.E2E_CHANNEL, locale: "en-IN" } }],
  webServer: { command: "npm run build && npx next start -p 3100", url: "http://localhost:3100", env, reuseExistingServer: true, timeout: 400_000 },
});
