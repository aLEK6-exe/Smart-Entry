import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LegalPage } from "@/components/legal-page";
import { legalTextsInForce } from "@/lib/legal-status";

// /privacy: the privacy policy. The words are docs/legal/privacy.<language>.md, read at build
// time (src/lib/legal-documents.ts); the page around them is src/components/legal-page.tsx,
// shared with /terms. Rendered once per language, with no request data, so it is a static page.
type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Legal" });
  // A draft is nobody's search result.
  return { title: t("privacyTitle"), robots: legalTextsInForce() ? undefined : { index: false } };
}

export default async function PrivacyPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <LegalPage kind="privacy" locale={locale} />;
}
