import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { isValidSlug } from "@/lib/slug";
import { renderEventCard } from "@/app/[locale]/e/[slug]/event-card";

// The preview card, at a plain address: `/api/og?slug=…&locale=…` (step 1.15, Part 3).
//
// WHY NOT NEXT'S `opengraph-image` FILE CONVENTION, which was the plan and was built first: it
// builds the image's address from the request's own `Host` header and the route's INTERNAL path,
// and both of those are wrong behind a proxy. Served through a tunnel, the page advertised
// `http://localhost:3000/es/e/new-year/opengraph-image` — the visitor's own machine, plus the `/es`
// prefix that `localePrefix: "as-needed"` hides behind a 307. WhatsApp, which is the whole point of
// this step, fetched nothing. `metadataBase` did not help: it is not what the file convention reads.
//
// This route is outside `[locale]` on purpose, so next-intl's proxy never rewrites it (its matcher
// already skips `/api`): one address, no prefix, no redirect, and the absolute URL that the pages
// put in `og:image` is the same one a crawler will fetch. `locale` only decides the language of the
// date, so it is validated here and falls back to the default rather than failing.

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get("slug") ?? "";
  const requested = searchParams.get("locale") ?? routing.defaultLocale;

  if (!isValidSlug(slug)) return new Response("Not found", { status: 404 });
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  const image = await renderEventCard({ slug, locale });
  // The card changes only when the event does, and a preview URL is fetched rarely: a short shared
  // cache keeps a busy link from rendering the same picture for every reader.
  image.headers.set("cache-control", "public, max-age=300, s-maxage=3600");
  return image;
}
