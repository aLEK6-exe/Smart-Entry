import createMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "./i18n/routing";
import { refreshSession } from "./lib/supabase/proxy";

// Next.js 16 renamed middleware.ts to proxy.ts.
const handleI18n = createMiddleware(routing);

export default async function proxy(request: NextRequest) {
  // The door scanner lives at one fixed, non-localized URL space (/scan) so its
  // service worker scope and installed-app scope stay stable. Never rewrite it.
  const { pathname } = request.nextUrl;
  if (pathname === "/scan" || pathname.startsWith("/scan/")) {
    return NextResponse.next();
  }
  return refreshSession(request, handleI18n(request));
}

export const config = {
  // Skip API routes, Next internals and anything with a file extension
  // (scan-sw.js, scan.webmanifest, icons...).
  matcher: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
};
