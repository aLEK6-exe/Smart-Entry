// The Open Graph locale tags (step 1.15, Part 2).
//
// `og:locale` is not a language code: it is a language and a TERRITORY — "es_PY", not "es" — because
// the reader of a preview is being told what kind of Spanish to expect (guaraníes, Paraguayan dates).
// The app speaks two languages and both are pinned here, in one map, so the tag can never be
// half-converted somewhere else.
//
// `openGraphLocales` answers the tag of the page's own language plus the tags to announce as
// alternates (every other language), or null for a language this file does not know: the caller then
// writes no `og:locale` at all, which is better than writing a wrong one.
//
// A third language is one line here. `og.test.ts` checks that every locale of `routing` has a tag,
// so forgetting that line fails the suite instead of shipping a page with a missing tag.

const OG_LOCALE: Record<string, string> = {
  es: "es_PY",
  en: "en_US",
};

export type OpenGraphLocales = {
  /** This page's own tag: "es_PY" or "en_US". */
  locale: string;
  /** The other languages of the app, as `og:locale:alternate`. */
  alternates: string[];
};

/** The `og:locale` tags for a language, or null when the language is not one of the app's. */
export function openGraphLocales(locale: unknown): OpenGraphLocales | null {
  if (typeof locale !== "string") return null;
  const own = OG_LOCALE[locale];
  if (own === undefined) return null;
  const alternates = Object.entries(OG_LOCALE)
    .filter(([language]) => language !== locale)
    .map(([, tag]) => tag);
  return { locale: own, alternates };
}
