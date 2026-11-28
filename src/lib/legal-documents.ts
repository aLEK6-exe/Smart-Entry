// The two legal texts the site publishes: the terms of use (/terms) and the privacy policy
// (/privacy). Their words live in docs/legal/*.md, the files the owner edits; this module reads
// them, fills the two things those files leave open, and hands the page a parsed document.
//
// SERVER ONLY in practice: it reads files (node:fs), so a client component that imported it
// would not build. The pages that use it are rendered once, at build time, for each language.
//
// THE TWO OPEN THINGS, decided here and nowhere else:
//   * LEGAL_EFFECTIVE_DATE: the day the texts take force. While it is null the pages say they
//     are a draft and ask search engines not to list them. Set it (YYYY-MM-DD) to publish.
//   * HOSTING_PROVIDER: the company the application is hosted with. While it is null the policy
//     says "our hosting provider" instead of a name.
// A test (legal-documents.test.ts) fails if a file gains a placeholder this module cannot fill.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMarkdown, splitDocument, type LegalDocument } from "./legal-markdown";

export const LEGAL_EFFECTIVE_DATE: string | null = null;
export const HOSTING_PROVIDER: string | null = null;

export type LegalKind = "terms" | "privacy";
export type LegalLocale = "es" | "en";

// Written out one by one, with no variable in the path, so a build that copies only the files
// it can see being read still takes these four.
const FILES: Record<LegalKind, Record<LegalLocale, () => string>> = {
  terms: {
    es: () => readFileSync(join(process.cwd(), "docs/legal/terms.es.md"), "utf8"),
    en: () => readFileSync(join(process.cwd(), "docs/legal/terms.en.md"), "utf8"),
  },
  privacy: {
    es: () => readFileSync(join(process.cwd(), "docs/legal/privacy.es.md"), "utf8"),
    en: () => readFileSync(join(process.cwd(), "docs/legal/privacy.en.md"), "utf8"),
  },
};

/** What a file's placeholder becomes on the page, per language. */
export function legalPlaceholders(
  locale: LegalLocale,
  hostingProvider: string | null = HOSTING_PROVIDER,
): Record<string, string> {
  const generic = locale === "es" ? "Nuestro proveedor de alojamiento" : "Our hosting provider";
  return {
    "[PROVEEDOR DE ALOJAMIENTO]": hostingProvider ?? generic,
    "[HOSTING PROVIDER]": hostingProvider ?? generic,
  };
}

/** A placeholder is capital letters in square brackets, as the drafts write them. */
export const PLACEHOLDER = /\[[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ' ]{2,}\]/g;

export function fillPlaceholders(source: string, values: Record<string, string>): string {
  return source.replace(PLACEHOLDER, (found) => values[found] ?? found);
}

/** The language a legal text exists in for a site language: Spanish for anything but English. */
export function legalLocale(locale: string): LegalLocale {
  return locale === "en" ? "en" : "es";
}

/** Reads one text, ready for the page. Null when the file has no title (it would be broken). */
export function loadLegalDocument(kind: LegalKind, locale: LegalLocale): LegalDocument | null {
  const source = fillPlaceholders(FILES[kind][locale](), legalPlaceholders(locale));
  return splitDocument(parseMarkdown(source));
}
