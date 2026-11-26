import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import { APP_NAME } from "@/lib/constants";
import { THEME_SCRIPT } from "@/lib/theme";
import "../globals.css";

// Fonts of the new look (UX-02, NFR-14), step 1.13 Part 1. next/font/google downloads the files
// at build time and serves them from our own origin, so nothing is fetched from Google by the
// visitor. Both are variable fonts, latin subset only (it holds the Spanish accents, "ñ", "¿"
// and "¡"). They are loaded here and nowhere else, so /scan loads neither. Only elements that
// ask for font-display (Bricolage Grotesque) or font-body (Inter) use them; the page body keeps
// its system font until the pages migrate to the new look (1.14 onward).
const displayFont = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
});
const bodyFont = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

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
      className={`${displayFont.variable} ${bodyFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Applies a stored theme choice before the first paint (UX-01). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
