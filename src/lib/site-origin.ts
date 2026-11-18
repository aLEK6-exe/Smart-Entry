import "server-only";

// The request-aware half of the app's own address (step 1.15, Part 1).
//
// The rules — what wins, what is refused, what happens when nothing is set — live in `site-url.ts`
// and are unit tested there. This file only collects the two inputs a request has: the environment
// and the headers. Splitting it this way is what lets the rules be tested without a request.
//
// `server-only` on purpose: `headers()` exists only while a request is being handled, so importing
// this from a client component is a build error instead of a mystery at runtime.

import { headers } from "next/headers";
import { resolveSiteOrigin } from "./site-url";

/** The app's origin for the current request: `NEXT_PUBLIC_SITE_URL`, else this request's host. */
export async function siteOrigin(): Promise<string> {
  const requestHeaders = await headers();
  return resolveSiteOrigin({
    configured: process.env.NEXT_PUBLIC_SITE_URL,
    forwardedHost: requestHeaders.get("x-forwarded-host"),
    host: requestHeaders.get("host"),
    forwardedProto: requestHeaders.get("x-forwarded-proto"),
  });
}
