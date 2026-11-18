// Browser-safe Supabase settings. The secret key is NOT here: it is server-only and is read
// where it is used (Phase 2: orders, tickets, sync).

export function supabaseEnv(): { url: string; publishableKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. " +
        "Run `npx supabase status` and copy the API URL and the publishable key into .env.local, " +
        "then restart `npm run dev` (Next.js only reads .env.local at startup).",
    );
  }
  if (!/^https?:\/\/[^\s"'<>,]+$/.test(url)) {
    // The URL is not a secret, so showing it makes typos easy to spot.
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_URL is not a plain http(s) address. Got: ${JSON.stringify(url)}. ` +
        "It should look like http://127.0.0.1:54321 (no quotes, no <>, nothing else on the line).",
    );
  }
  return { url, publishableKey };
}
