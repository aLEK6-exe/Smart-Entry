// The scanner is its own root layout: one fixed URL space (/scan), outside /[locale],
// so the installed home-screen app never leaves its manifest scope.
// Staff pick their language inside the app (later); there is no locale in the URL.

import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/constants";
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
  themeColor: "#0a0a0a",
};

export default function ScanLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
