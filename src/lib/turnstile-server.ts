import "server-only";

import { readTurnstileKey, siteverifySuccess } from "./turnstile";

// The server half of Turnstile (2.9 Part 5, ORD-13) — see turnstile.ts's header for the switch
// and the fail-closed rule. Everything in this file is server-only, so the secret key never
// crosses to the browser; placeOrder (the checkout action) is the one caller.

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** The round trip's ceiling: a siteverify that hangs must refuse, not hold the buyer forever. */
const SITEVERIFY_TIMEOUT_MS = 10_000;

/** The secret key, or null when the switch is off (the demo path: no key, no verification). */
function turnstileSecret(): string | null {
  return readTurnstileKey(process.env.TURNSTILE_SECRET_KEY);
}

/** Whether placeOrder must verify a token before create_order: the env is the switch. */
export function captchaEnforced(): boolean {
  return turnstileSecret() !== null;
}

/**
 * Verifies the widget's token server-side, FAIL-CLOSED: a missing token, a refused one, a
 * siteverify that answers anything but success, a network error and a timeout all read as
 * false — nothing is waved through on the way to an error, and the action gives every one of
 * them the same honest captcha_failed. `remoteIp` is the same leftmost x-forwarded-for address
 * the order will count (a help to Cloudflare's scoring; optional in the protocol, and null —
 * the local stack's "not given" — sends nothing).
 */
export async function verifyCaptcha(token: string, remoteIp: string | null): Promise<boolean> {
  const secret = turnstileSecret();
  // The switch is off: no verification. placeOrder asks captchaEnforced() first, so this branch
  // is only the belt to its braces — but the answer either way is true, because an off switch
  // waves nobody's token anywhere.
  if (secret === null) return true;
  // An empty token is a missing token (a blocked script never mints one): no round trip can
  // save it, and the refusal is the same word a failed one gets.
  if (token === "") return false;
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret, response: token, remoteip: remoteIp ?? undefined }),
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    if (!response.ok) return false;
    return siteverifySuccess(await response.json());
  } catch {
    // The network error, the timeout, the unparseable body: one honest refusal, never a pass.
    return false;
  }
}
