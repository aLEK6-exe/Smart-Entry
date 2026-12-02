import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import QRCode from "qrcode";
import { signTicketToken } from "../src/lib/ticket-token";

const EVENT = "10000000-0000-4000-8000-000000000001";
const ORG = "10000000-0000-4000-8000-000000000002";
const TYPE = "10000000-0000-4000-8000-000000000003";
const TICKET = "10000000-0000-4000-8000-000000000004";
const ORDER = "10000000-0000-4000-8000-000000000005";
const EMAIL = "scanner@example.test";
const TITLE = "Offline Test Event";
const GATE = "Test Gate A";

const SIBLING = "10000000-0000-4000-8000-000000000006";
const VOIDED = "10000000-0000-4000-8000-000000000007";

function fixture(options: { supervisor?: boolean; order?: boolean } = {}) {
  const key = randomBytes(32);
  const now = Date.now();
  const startsAt = new Date(now - 3600000).toISOString();
  const endsAt = new Date(now + 3600000).toISOString();
  const code = signTicketToken({ eventId: EVENT, ticketId: TICKET, entries: 1 }, { kid: 1, secretKey: key });
  const pack = {
    version: options.supervisor || options.order ? 2 : 1,
    ...(options.supervisor || options.order ? { reversals: [] } : {}),
    created_at: new Date(now).toISOString(),
    event: { id: EVENT, org: ORG, org_name: "Test Organizer", title: TITLE, starts_at: startsAt, ends_at: endsAt, timezone: "America/Asuncion" },
    keys: [{ kid: 1, public_key: Buffer.from(ed25519.getPublicKey(key)).toString("base64url"), status: "active" }],
    types: [{ id: TYPE, name: "General Admission", perk: null }],
    tickets: [{ id: TICKET, order: ORDER, order_ref: "TEST-001", type: TYPE, holder: "Test Attendee", entries: 1, used: 0, voided: false }],
    scans: [],
  };
  if (options.order) {
    pack.tickets.push({ ...pack.tickets[0]!, id: SIBLING, holder: "Second Attendee" }, { ...pack.tickets[0]!, id: VOIDED, holder: "Voided Attendee", voided: true });
  }
  return { code, pack, startsAt, supervisor: options.supervisor === true };
}

async function mockScannerApi(context: BrowserContext, data: ReturnType<typeof fixture>) {
  let offline = false;
  await context.route("**/api/scan/**", async (route) => {
    if (offline) return route.abort("internetdisconnected");
    const url = new URL(route.request().url());
    if (url.pathname === "/api/scan/events") {
      return route.fulfill({ json: { account: { email: EMAIL }, events: [{ id: EVENT, title: TITLE, startsAt: data.startsAt, timezone: "America/Asuncion", orgName: "Test Organizer", gate: GATE, canUndo: data.supervisor }] } });
    }
    if (url.pathname === "/api/scan/pack" && url.searchParams.get("event") === EVENT) {
      return route.fulfill({ json: data.pack });
    }
    // Never upload test admissions to a real backend.
    return route.fulfill({ status: 503, json: { error: "Sync intentionally unavailable in offline test" } });
  });
  return async () => {
    offline = true;
    await context.setOffline(true);
  };
}

async function installCamera(context: BrowserContext, code: string) {
  const image = await QRCode.toDataURL(code, { width: 400, margin: 4, errorCorrectionLevel: "M" });
  await context.addInitScript(({ image }) => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Test camera canvas unavailable");
        const qr = new Image();
        qr.src = image;
        await qr.decode();
        const draw = () => {
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, 640, 480);
          ctx.drawImage(qr, 120, 40, 400, 400);
        };
        draw();
        const stream = canvas.captureStream(15);
        const timer = window.setInterval(() => {
          if (!stream.getVideoTracks().some((track) => track.readyState === "live")) {
            window.clearInterval(timer);
            return;
          }
          draw();
        }, 66);
        return stream;
      },
    });
  }, { image });
}

async function scans(page: Page): Promise<Array<{ id: string; ticketId: string | null; outcome: string; entries: number; syncedAt?: number | null; uploadAttempted?: boolean; localUndo?: { id: string; at: number; staff: string } }>> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("smartentry-scanner", 3);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("scans", "readonly");
      const read = tx.objectStore("scans").getAll();
      tx.oncomplete = () => { db.close(); resolve(read.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  }));
}

async function openScan(page: Page) {
  const scanTab = page.getByRole("tablist").getByRole("tab", { name: /^Scan/ });
  await expect(scanTab).toBeVisible({ timeout: 10000 });
  await scanTab.click({ timeout: 10000 });
}

async function startCamera(page: Page) {
  if (!(await page.getByLabel("Decoder", { exact: true }).isVisible())) {
    await page.getByText("Scanner diagnostics", { exact: true }).click();
  }
  await page.getByLabel("Decoder", { exact: true }).selectOption("jsqr");
  await page.getByRole("button", { name: "Start scanning", exact: true }).click();
}

test("offline scanner cannot admit tickets without a saved event pack", async ({ page, context }) => {
  const data = fixture();
  const disconnect = await mockScannerApi(context, data);
  await page.goto("/scan");
  await expect(page.getByRole("heading", { name: "Escáner" })).toBeVisible();
  await expect(page.getByText("Conexión segura (HTTPS)", { exact: true })).toBeHidden();
  await disconnect();
  await expect(page.getByText("Sin conexión", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Escanear" }).click();
  await expect(page.getByText("Elegí un evento en Preparación y descargalo para empezar a escanear.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Iniciar escaneo" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Buscar entrada" })).toHaveCount(0);
});

test("signed QR admission survives offline reload and cannot be admitted twice", async ({ page, context }) => {
  test.setTimeout(90000);
  const data = fixture();
  const disconnect = await mockScannerApi(context, data);
  await installCamera(context, data.code);
  await page.goto("/scan");
  await expect(page.getByRole("heading", { name: "Escáner" })).toBeVisible();
  await page.getByLabel("Idioma / Language").selectOption("en");
  await expect(page.getByText(`Signed in as ${EMAIL}`, { exact: true })).toBeVisible();
  const eventSelect = page.locator("label").filter({ has: page.getByText("Event", { exact: true }) }).locator("select");
  await expect(eventSelect).toBeVisible({ timeout: 10000 });
  await eventSelect.selectOption(EVENT, { timeout: 10000 });
  await expect(page.getByLabel("Gate name")).toHaveValue(GATE);
  await page.getByRole("button", { name: "Prepare for offline", exact: true }).click();
  await expect(page.getByText("Ready to work offline", { exact: true })).toBeVisible({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await disconnect();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await openScan(page);
  await startCamera(page);
  await expect.poll(async () => (await scans(page)).filter((row) => row.ticketId === TICKET && row.outcome === "admitted").length, { timeout: 20000 }).toBe(1);
  await expect(page.locator('button[aria-live="assertive"]')).toBeVisible();
  expect((await scans(page)).find((row) => row.outcome === "admitted")?.syncedAt == null).toBe(true);
  const device = await page.evaluate(() => localStorage.getItem("scan.device"));
  expect(device).toBeTruthy();
  await page.reload();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await expect(page.getByText("Ready to work offline", { exact: true })).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => localStorage.getItem("scan.device"))).toBe(device);
  await openScan(page);
  await expect(page.getByText(`Event: ${TITLE} · Gate: ${GATE}`, { exact: true })).toBeVisible();
  await expect.poll(async () => (await scans(page)).filter((row) => row.outcome === "admitted").length).toBe(1);
  await startCamera(page);
  await expect.poll(async () => (await scans(page)).some((row) => row.ticketId === TICKET && row.outcome === "all_used"), { timeout: 20000 }).toBe(true);
  const rows = await scans(page);
  expect(rows.filter((row) => row.ticketId === TICKET).reduce((total, row) => total + row.entries, 0)).toBe(1);
  expect(rows.filter((row) => row.outcome === "admitted")).toHaveLength(1);
  expect(rows.find((row) => row.outcome === "all_used")?.entries).toBe(0);
  expect(rows.every((row) => row.syncedAt == null)).toBe(true);
});

async function prepareScanner(page: Page) {
  await page.goto("/scan");
  await expect(page.getByRole("heading", { name: "Escáner" })).toBeVisible();
  await page.getByLabel("Idioma / Language").selectOption("en");
  await expect(page.getByText(`Signed in as ${EMAIL}`, { exact: true })).toBeVisible();
  await page.locator("label").filter({ has: page.getByText("Event", { exact: true }) }).locator("select").selectOption(EVENT);
  await page.getByRole("button", { name: "Prepare for offline", exact: true }).click();
  await expect(page.getByText("Ready to work offline", { exact: true })).toBeVisible({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test("SCN-26: admit separate tickets in the same order offline", async ({ page, context }) => {
  test.setTimeout(90000);
  const data = fixture({ order: true });
  const disconnect = await mockScannerApi(context, data);
  await installCamera(context, data.code);
  await prepareScanner(page);
  await disconnect();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await openScan(page);
  await startCamera(page);
  const dialog = page.getByRole("dialog", { name: "Order admission result" });
  const admit = dialog.getByRole("button", { name: "Admit 1 other ticket in this order", exact: true });
  await expect(admit).toBeVisible({ timeout: 20000 });
  expect((await scans(page)).filter(row => row.entries > 0)).toHaveLength(1);
  await admit.click();
  await expect(dialog.getByText("1 additional ticket admitted.", { exact: true })).toBeVisible();
  const admitted = (await scans(page)).filter(row => row.entries > 0);
  expect(admitted.map(row => row.ticketId).sort()).toEqual([TICKET, SIBLING].sort());
  expect(new Set(admitted.map(row => row.id)).size).toBe(2);
  expect(admitted.every(row => row.entries === 1 && row.syncedAt == null)).toBe(true);
  await page.reload();
  await openScan(page);
  expect((await scans(page)).filter(row => row.entries > 0)).toHaveLength(2);
});

test("SCN-14: supervisor undo persists offline and restores ticket availability", async ({ page, context }) => {
  test.setTimeout(90000);
  const data = fixture({ supervisor: true });
  const disconnect = await mockScannerApi(context, data);
  await installCamera(context, data.code);
  await prepareScanner(page);
  await disconnect();
  await expect(page.getByText("Offline", { exact: true })).toBeVisible();
  await openScan(page);
  await startCamera(page);
  await expect.poll(async () => (await scans(page)).filter(row => row.entries > 0).length, { timeout: 20000 }).toBe(1);
  const result = page.locator('button[aria-live="assertive"]');
  if (await result.isVisible()) await result.click();
  const undo = page.getByRole("button", { name: "Undo last admission offline", exact: true });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.getByText(/Admission undone offline\. 1 entry restored locally/)).toBeVisible();
  const admitted = (await scans(page)).filter(row => row.entries > 0);
  expect(admitted).toHaveLength(1);
  expect(admitted[0]?.localUndo?.staff).toBe(EMAIL);
  expect(admitted[0]?.localUndo?.id).toBeTruthy();
  await expect(undo).toHaveCount(0);
  await startCamera(page);
  await expect.poll(async () => (await scans(page)).filter(row => row.entries > 0 && !row.localUndo).length, { timeout: 20000 }).toBe(1);
  await page.reload();
  await openScan(page);
  expect((await scans(page)).filter(row => row.localUndo)).toHaveLength(1);
  await expect(undo).toHaveCount(0);
});
