import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import { APP_NAME } from "@/lib/constants";
import { EMBED_THEME_SCRIPT, THEME_SCRIPT } from "@/lib/theme";
import { bodyFont, displayFont, goldenFont } from "../fonts";
import "../globals.css";

type LayoutProps = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: Pick<LayoutProps, "params">): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Metadata" });
  return { title: APP_NAME, description: t("description") };
}

export default async function LocaleLayout({ children, params }: LayoutProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);
  const messages = await getMessages();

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
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
