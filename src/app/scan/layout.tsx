// The scanner is its own root layout: one fixed URL space (/scan), outside /[locale],
// so the installed home-screen app never leaves its manifest scope.
// Staff pick their language inside the app (later); there is no locale in the URL.
//
// It follows the theme like the rest of the product (UI redesign, rollout step 8): the same
// small script as the locale layout applies a stored choice before the first paint, and the
// browser bar takes the page color of whichever theme the device prefers. The script is inline
// and the same for everyone, so the page stays static and the service worker can still cache it.

import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/constants";
import { THEME_SCRIPT } from "@/lib/theme";
import "../globals.css";

export const metadata: Metadata = {
  title: `${APP_NAME} Scanner`,
  manifest: "/scan.webmanifest",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Scanner", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/scan-192.png", apple: "/icons/scan-180.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // The page color of each theme (--color-page in globals.css).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f5" },
    { media: "(prefers-color-scheme: dark)", color: "#121214" },
  ],
};

export default function ScanLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the script below sets data-theme on this element before React
    // hydrates, which React would otherwise report as a mismatch.
    <html lang="es" suppressHydrationWarning>
      <head>
        {/* Applies a stored theme choice before the first paint (UX-01). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
