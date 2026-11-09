import { expect, test } from "@playwright/test";

test("Spanish is the default at / (the browser's language is ignored)", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(
    page.getByRole("heading", { name: "Smart Entry" }),
  ).toBeVisible();
  await expect(page.getByText("Vendé entradas")).toBeVisible();
});

test("English lives under /en", async ({ page }) => {
  await page.goto("/en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByText("Sell tickets")).toBeVisible();
});

// Proves the harness can simulate airplane mode. The real offline-scanner
// tests (service worker, IndexedDB, restart) arrive with Spike B.
test("harness can simulate offline mode", async ({ page, context }) => {
  await page.goto("/");

  await context.setOffline(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const fetchFailed = await page.evaluate(() =>
    fetch("/").then(
      () => false,
      () => true,
    ),
  );
  expect(fetchFailed).toBe(true);

  await context.setOffline(false);
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
});
