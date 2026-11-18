import type { Metadata } from "next";
import { APP_NAME } from "@/lib/constants";
import { openGraphLocales } from "@/lib/og";
import { CARD_SIZE } from "@/lib/og-card";
import { siteOrigin } from "@/lib/site-origin";

// What a shared link looks like before it is opened (step 1.15, Parts 2 and 3): the Open Graph and
// Twitter tags of the public pages, built in one place so the event page and the link-only type page
// cannot describe themselves differently.
//
// THE TAGS, and why each one is there (EVT-04 asks for cover, title and date in the preview):
//   * `og:title` — the event's title (or "Solo enlace · Noche Neón" on the type page).
//   * `og:description` — the when-and-where line the page already prints. NOT the event's long
//     description: WhatsApp shows about two lines and cuts the rest, and the line a buyer needs is
//     when and where.
//   * `og:image` — the generated card, at `/api/og?slug=…&locale=…`, ABSOLUTE and written here.
//   * `og:url` — the page's own address, which is also the canonical one: each language is
//     canonical for itself, since the two are the same event in two languages and neither is a
//     duplicate of the other.
//   * `og:site_name` — the product's name, so the preview says where the link comes from.
//   * `og:locale` (+ alternates) — see `og.ts`.
//   * `twitter:card` — "summary_large_image", with the same title, description and image.
//     Instagram's in-app browser and most of the rest of the world read the Open Graph tags, but
//     the card size comes from here.
//
// WHY THE IMAGE URL IS WRITTEN BY HAND AND NOT LEFT TO NEXT'S `opengraph-image` FILE CONVENTION,
// which was the plan and was built first: the file convention composes the image's address from the
// request's `Host` header and the route's INTERNAL path, and behind a proxy both are wrong. Served
// through a tunnel, the page advertised `http://localhost:3000/es/e/new-year/opengraph-image` — the
// reader's own machine, with the `/es` prefix that `localePrefix: "as-needed"` only answers with a
// 307. WhatsApp fetched nothing, while a browser on the server showed the picture perfectly.
// `metadataBase` does not help: it is not what the file convention reads. So the card lives at a
// plain route (`/api/og`, outside `[locale]`, which the i18n proxy skips) and the URL here is built
// from `siteOrigin()`, the same origin `og:url` uses — one source, one address, no redirect.
//
// `metadataBase` is still set, as the ORIGIN and not the page: nothing in these tags needs it any
// more (they are all absolute), but it is what keeps any future relative URL in this subtree from
// resolving against a proxy's internal host. It is set here and not in `[locale]/layout.tsx` (where
// the plan put it) because `siteOrigin()` reads the request headers, and doing that in the layout
// would make every route under `[locale]` dynamic — including `/`, which is the one page that
// renders with no session, no cookies and no database.
//
// A page that cannot be loaded writes NO tags at all: a 404 must not be shareable, and a preview of
// an event that does not exist is worse than no preview.

export type PreviewInput = {
  /** The title of the preview: the event's, or the type's and the event's. */
  title: string;
  /** The when-and-where line, or null when neither could be read. */
  description: string | null;
  /** The page's own absolute address. */
  url: string;
  /** The absolute address of the card. */
  imageUrl: string;
  /** The page's language, for `og:locale`. */
  locale: string;
};

/**
 * The absolute address of the card of an event: `/api/og?slug=…&locale=…`. No locale prefix and no
 * rewrite, so a crawler gets the picture on the first request.
 */
export async function cardUrl(slug: string, locale: string): Promise<string> {
  const origin = await siteOrigin();
  const query = new URLSearchParams({ slug, locale });
  return `${origin}/api/og?${query.toString()}`;
}

/** The metadata of one public page, per the list at the top of this file. */
export function previewMetadata({ title, description, url, imageUrl, locale }: PreviewInput): Metadata {
  const locales = openGraphLocales(locale);
  return {
    metadataBase: new URL(url).origin,
    title,
    description: description ?? undefined,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      title,
      description: description ?? undefined,
      url,
      siteName: APP_NAME,
      images: [{ url: imageUrl, width: CARD_SIZE.width, height: CARD_SIZE.height, alt: APP_NAME }],
      // Absent rather than wrong when the language is not one this app speaks.
      ...(locales === null ? {} : { locale: locales.locale, alternateLocale: locales.alternates }),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: description ?? undefined,
      images: [imageUrl],
    },
  };
}
