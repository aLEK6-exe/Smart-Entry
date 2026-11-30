import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { NotFoundView } from "@/components/not-found-view";
import { APP_NAME } from "@/lib/constants";
import { EMBED_THEME_SCRIPT, THEME_SCRIPT } from "@/lib/theme";
import { bodyFont, displayFont, goldenFont } from "./fonts";
import "./globals.css";

// The 404 of an address that matches no route (/en/no-such-page). Experimental in this Next:
// `experimental.globalNotFound` in next.config.ts turns it on. This app is the case the docs
// name for it (node_modules/next/dist/docs, not-found.md): the root layout sits under a
// top-level dynamic segment, `app/[locale]`, so there is no root layout a plain not-found.tsx
// could be drawn in.
//
// Next skips every layout for this page, so it is a whole document and brings what the locale
// layout would have brought: the stylesheet, the fonts and the no-flash theme script.
//
// It has no `params`, so no locale is handed to it. The language is the request's: the proxy
// (src/proxy.ts) reads it from the first segment of the path ("/en/…" is English, anything else
// is Spanish) and next-intl carries it here. An address the proxy does not see (under /api or
// /scan, or with a file extension) has none and gets Spanish, the default (src/i18n/request.ts).

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("NotFound");
  return { title: `${t("title")} · ${APP_NAME}` };
}

export default async function GlobalNotFound() {
  const locale = await getLocale();
  return (
    // suppressHydrationWarning: the script below sets data-theme on this element before React
    // hydrates, which React would otherwise report as a mismatch.
    <html
      lang={locale}
      className={`${displayFont.variable} ${bodyFont.variable} ${goldenFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Theme choice, then the Golden Era embed theme, both before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + EMBED_THEME_SCRIPT }} />
      </head>
      <body>
        {/* The links need the locale on the client; the words are already rendered, so no messages. */}
        <NextIntlClientProvider locale={locale} messages={null}>
          <NotFoundView />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
