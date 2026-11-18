// Session refresh for the proxy. Auth tokens are short-lived; this renews them on the way in
// and writes the new cookies to both the request (so the page sees them) and the response.

import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { supabaseEnv } from "./env";

export async function refreshSession(
  request: NextRequest,
  response: NextResponse,
): Promise<NextResponse> {
  // Anonymous visitors (buyers on event pages) carry no auth cookie: skip the network call.
  const hasAuthCookie = request.cookies.getAll().some((cookie) => cookie.name.startsWith("sb-"));
  if (!hasAuthCookie) {
    return response;
  }

  const { url, publishableKey } = supabaseEnv();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // getUser() validates the token with the auth server (unlike getSession()) and refreshes it.
  await supabase.auth.getUser();
  return response;
}
