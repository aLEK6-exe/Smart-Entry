// Turnstile, the buyer side of ORD-13 (2.9 Part 5): Cloudflare's challenge on the checkout form,
// verified SERVER-SIDE in placeOrder BEFORE create_order is called. The ENVIRONMENT is the
// switch — .env.example lines 25-26 are the record — and there is no per-event setting on
// purpose (the day an organizer wants it off per event is the day this grows one):
//   NEXT_PUBLIC_TURNSTILE_SITE_KEY (public) — set: the checkout page (a server component) reads
//                                              it and hands it to the form as a prop, and the
//                                              widget renders; unset: no widget at all.
//   TURNSTILE_SECRET_KEY (server)           — set: placeOrder verifies every token against
//                                              Cloudflare's siteverify and refuses with
//                                              captcha_failed when the token is missing or
//                                              failed; unset: no verification (the demo path).
// The two halves are independent ON PURPOSE, and every failure direction FAILS CLOSED: a secret
// without a site key renders no widget and refuses every order (a loud misconfiguration, honest),
// a site key without a secret renders a widget nobody reads (harmless), and "neither set" is the
// demo — no widget, no verification.
//
// This file is the PURE half — the switch decision and the siteverify answer reading — with no
// I/O, so the suite can pin both. The siteverify fetch itself lives in turnstile-server.ts,
// which only the action imports, and this file may never grow any: like order-link.ts beside
// order-link-server.ts, the "use client" checkout form imports nothing from here but the site
// key's reader, and the secret key never crosses to the browser.
//
// Siteverify's contract (the fetch's shape, pinned here so the server half stays dumb):
//   POST https://challenges.cloudflare.com/turnstile/v0/siteverify
//   body { secret, response (the token), remoteip (optional, the same leftmost
//   x-forwarded-for address the order will count) } → { success: boolean, ... }.
//   success:false, a network error and a timeout are all one thing: a refusal. Never waved
//   through.

/** A key read from the environment: trimmed, and null when absent, empty or blank-only. */
export function readTurnstileKey(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  return key === "" ? null : key;
}

/**
 * The server's switch: verification runs only when the secret key is set. A pure function of the
 * given value, so the suite can pin every half of the switch without touching process.env.
 */
export function turnstileEnforced(secretKey: string | null | undefined): boolean {
  return readTurnstileKey(secretKey) !== null;
}

/**
 * siteverify's answer: true only for an answer that plainly says so. Anything else — success
 * false, a shape nobody promised, no answer at all — reads as false, because the door fails
 * closed: an answer the server cannot trust is a refusal, never a pass.
 */
export function siteverifySuccess(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  return (data as { success?: unknown }).success === true;
}
