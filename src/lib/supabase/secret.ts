import "server-only";

// Supabase client for the secret (service_role) key (step 2.1). It bypasses row-level security, so it is
// the SERVER's own hands, never the browser's: it is what checkout, the buyer order pages, ticket
// issuance, proof storage and scan sync are written against (requirements §8, docs/rls-strategy.md).
//
// HOW IT DIFFERS from ./server: that client acts as the signed-in organizer (cookies, RLS applies to
// everything it does). This one holds no session at all: `persistSession: false` and friends, because a
// server action calling create_order or reading a proof is not "somebody signed in", it is the app itself.
//
// The secret key is read HERE and nowhere else: src/lib/supabase/env.ts stays browser-safe (its header
// already said so) and no file that a page can import may mention this name. It is never given a
// NEXT_PUBLIC_ prefix; anything with that prefix is bundled into the browser for every visitor. The key
// is also never shown in an error: a missing or malformed value says which VARIABLE is wrong, not what
// the right one happened to be.
//
// When this client is the only door, the database keeps the narrow one: every buyer-facing function of
// Phase 2 (create_order is the first) is revoked from anon and authenticated and granted to service_role
// alone, so even a leaked publishable key cannot place an order, and the checks live in the function.

import { createClient } from "@supabase/supabase-js";

function secretEnv(): { url: string; secretKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secretKey) {
    throw new Error(
      "Missing SUPABASE_SECRET_KEY (or NEXT_PUBLIC_SUPABASE_URL). " +
        "Run `npx supabase status` and copy the secret key into .env.local as SUPABASE_SECRET_KEY, " +
        "then restart `npm run dev` (Next.js only reads .env.local at startup). " +
        "It is the server-only key: never give it a NEXT_PUBLIC_ prefix.",
    );
  }
  if (!/^https?:\/\/[^\s"'<>,]+$/.test(url)) {
    // The URL is not a secret, so showing it makes typos easy to spot.
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_URL is not a plain http(s) address. Got: ${JSON.stringify(url)}. ` +
        "It should look like http://127.0.0.1:54321 (no quotes, no <>, nothing else on the line).",
    );
  }
  if (secretKey.length < 20 || /[\s"'<>,]/.test(secretKey)) {
    // Wrong-looking values are usually a placeholder or a pasted URL, not a key.
    throw new Error(
      "SUPABASE_SECRET_KEY does not look like a Supabase secret key (it is short or contains spaces or quotes). " +
        "Copy the whole key from `npx supabase status` onto one line.",
    );
  }
  return { url, secretKey };
}

// No cookies, no session, no browser: a plain server-to-PostgREST client. One instance per call is fine —
// the cost is the fetch wrapper, not a connection pool.
export function createSecretClient() {
  const { url, secretKey } = secretEnv();

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
