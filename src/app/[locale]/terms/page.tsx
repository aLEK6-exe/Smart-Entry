import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { LegalPage } from "@/components/legal-page";
import { LEGAL_EFFECTIVE_DATE } from "@/lib/legal-documents";

// /terms: the terms of use. The words are docs/legal/terms.<language>.md, read at build time
// (src/lib/legal-documents.ts); the page around them is src/components/legal-page.tsx, shared
// with /privacy. Rendered once per language, with no request data, so it is a static page.
type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Legal" });
  // A draft is nobody's search result.
  return { title: t("termsTitle"), robots: LEGAL_EFFECTIVE_DATE === null ? { index: false } : undefined };
}

export default async function TermsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <LegalPage kind="terms" locale={locale} />;
}
