import { hasLocale } from "next-intl";
import { getPathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { siteOrigin } from "@/lib/site-origin";

// The absolute address of a page of this app, in a language (step 1.15, Part 2; moved out of the
// public route in Part 5).
//
// `https://smartentry.lat/e/x` for Spanish and `https://smartentry.lat/en/e/x` for English, because
// the site's own links work that way (next-intl's `localePrefix: "as-needed"`). `path` is the
// Spanish path, without the prefix.
//
// WHY IT IS HERE AND NOT IN `e/[slug]/preview.ts`, where it was written: Part 5 needs the same
// address from the organizer's dashboard, and a dashboard file importing out of a public route
// folder is a dependency pointing the wrong way. It is also the only way the whole product builds an
// absolute page address, so `og:url`, the buyer's share message and the organizer's link cannot
// disagree about the host or the prefix.
//
// THE LANGUAGE IS ALWAYS PASSED IN, never taken from a cookie: the caller knows which language it is
// writing in (a page's locale, a message's locale), and a helper that guessed would be right only by
// accident.

/** `https://smartentry.lat/e/x`, or `https://smartentry.lat/en/e/x` for English. */
export async function pageUrl(path: string, locale: string, trustedOrigin?: string): Promise<string> {
  const origin = trustedOrigin ?? await siteOrigin();
  const localized = hasLocale(routing.locales, locale) ? getPathname({ href: path, locale }) : path;
  return `${origin}${localized.startsWith("/") ? localized : `/${localized}`}`;
}
