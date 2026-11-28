import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { LegalDocumentBody } from "@/components/legal-document";
import { SiteShell } from "@/components/site-shell";
import { Banner } from "@/components/ui/banner";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link } from "@/i18n/navigation";
import { legalLocale, loadLegalDocument, type LegalKind } from "@/lib/legal-documents";
import { LEGAL_EFFECTIVE_DATE, legalTextsInForce } from "@/lib/legal-status";

// The page of one legal text: /terms or /privacy. Both are the same page around a different
// file, so the two routes only say which.
//
// What it adds around the file's own words:
//   * While the texts have no effective date (legal-status.ts) a banner says this is a draft
//     that is not in force. With a date, a line says since when.
//   * In English, a line says this is a translation and links the Spanish text, which binds.
//   * A link to the other text at the foot.

/** YYYY-MM-DD as a long date in the page's language, with no timezone shifting the day. */
function formatDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

export async function LegalPage({ kind, locale }: { kind: LegalKind; locale: string }) {
  const t = await getTranslations("Legal");
  const document = loadLegalDocument(kind, legalLocale(locale));
  if (document === null) notFound();

  const other: LegalKind = kind === "terms" ? "privacy" : "terms";

  return (
    <SiteShell gap={6}>
      <header className="flex flex-col gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-balance text-fg sm:text-4xl">
          {document.title}
        </h1>
        {LEGAL_EFFECTIVE_DATE === null || !legalTextsInForce() ? (
          <Banner tone="warning">{t("draft")}</Banner>
        ) : (
          <p className="font-body text-sm text-fg-muted">
            {t("effective", { date: formatDate(LEGAL_EFFECTIVE_DATE, locale) })}
          </p>
        )}
        {legalLocale(locale) !== "es" && (
          <p className="font-body text-sm text-fg-muted">
            {t("translation")}{" "}
            <Link href={`/${kind}`} locale="es" className={textLinkClasses("inline")}>
              {t("spanishVersion")}
            </Link>
          </p>
        )}
      </header>

      <LegalDocumentBody blocks={document.body} />

      <p className="border-t border-line pt-4">
        <Link href={`/${other}`} className={textLinkClasses()}>
          {t(`${other}Link`)}
        </Link>
      </p>
    </SiteShell>
  );
}
