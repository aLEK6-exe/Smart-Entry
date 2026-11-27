// Phone-shaped browsers for the offline scanner. Not part of `npm run e2e`:
// CI only installs Chromium, and WebKit is the iPhone profile.
// These are emulators. They do not close requirements step 6.2.
//
//   npx playwright test e2e/scanner-offline.spec.ts --config=playwright.phones.config.ts
//
// Listens on 3010 so a dev server already on 3000 can stay up.

import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: 0,
  reporter: "list",
  use: { baseURL: "http://localhost:3010", trace: "on-first-retry" },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 14"] }, testMatch: /scanner-offline/ },
    { name: "pixel", use: { ...devices["Pixel 7"] }, testMatch: /scanner-offline/ },
  ],
  webServer: {
    command: "npm run build && npx next start -p 3010",
    url: "http://localhost:3010",
    reuseExistingServer: false,
    timeout: 240000,
  },
});
