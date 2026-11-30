import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link } from "@/i18n/navigation";
import { eventSummaryLine } from "@/lib/event-when";
import { eventSaleState } from "@/lib/public-event";
import { readRrppCode, withRrppCode } from "@/lib/rrpp";
import { PICKS_PARAM, readPicks } from "@/lib/ticket-picks";
import { readTurnstileKey } from "@/lib/turnstile";
import { loadPublicEvent } from "../load-event";
import { SaleNotice } from "../sale-notice";
import { CheckoutForm } from "./checkout-form";

// The checkout page (step 2.2, ORD-01..03): `/e/{slug}/checkout`, and `/e/{slug}/checkout?t={id}`
// when the buyer arrived through a link-only type's own link (that type is then the one on sale
// here, exactly as its page showed it).
//
// THE CHOICE ARRIVES WITH THE BUYER. The tickets are picked on the event page, and its Buy
// button writes them into this address (`?q=…`, ticket-picks.ts). They are read here, cleaned
// against the types on sale NOW, and handed to the form as where its quantities start. An
// address with no picks, or with picks that no longer fit, still opens a working checkout: the
// same − and + are on this page too.
//
// It is a SERVER page that reads through the same anonymous door as the event page
// (`loadPublicEvent`). The page uses the buyer's referral when present.
// The form it renders is the step's only client component; everything the buyer submits is
// re-read and re-checked by the action, and then by `create_order` under its locks.
//
// WHAT IT SHOWS: the event's title and one summary line (so the buyer knows what they are
// buying, one glance up from the form), the pickers for every type on sale NOW, the buyer
// fields and the live total. A closed, cancelled or ended event gets the same banner the event
// page shows, and no form; a checkout with nothing on sale says so instead of showing a form
// that cannot succeed. No index: a checkout is a door, not a page to list in a search engine.

type PageProps = {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  // The checkout title is based on the public event.
  const result = await loadPublicEvent(slug, null, null);
  if (result.status !== "ok") return {};
  // `generateMetadata` runs before the page sets the request locale.
  const t = await getTranslations({ locale, namespace: "Checkout" });
  return {
    title: `${result.page.event.title} · ${t("heading")}`,
    robots: { index: false },
  };
}

export default async function CheckoutPage({ params, searchParams }: PageProps) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Checkout");
  const tPublic = await getTranslations("PublicEvent");

  // A type id that is not a uuid is not an id: the checkout then behaves like the plain one.
  const { t: rawType, r, [PICKS_PARAM]: rawPicks } = await searchParams;
  const ticketTypeId = typeof rawType === "string" && UUID.test(rawType) ? rawType.toLowerCase() : null;
  const rrppCode = readRrppCode(r);

  const result = await loadPublicEvent(slug, ticketTypeId, rrppCode);

  if (result.status === "error") {
    return (
      <SiteShell centered>
        <h1 className="font-display text-2xl font-bold text-balance">{tPublic("loadFailedTitle")}</h1>
        <p className="max-w-sm font-body text-sm text-fg-muted">{tPublic("loadFailed")}</p>
      </SiteShell>
    );
  }
  if (result.status === "not_found") notFound();

  const { event, ticketTypes } = result.page;
  const saleState = eventSaleState(event.status, event.endsAt, result.now);
  const onSaleTypes = ticketTypes.types.filter((type) => type.state === "on_sale");

  // The same banners the event page shows, for the same reasons. A null sale state cannot
  // happen (Part 1 of 1.14 refuses such an event), but it must not fall through as "on sale":
  // the closed banner is the safe answer.
  let banner: { title: string; body: string; danger: boolean } | null = null;
  if (saleState === "cancelled") {
    banner = { title: tPublic("bannerCancelledTitle"), body: tPublic("bannerCancelledBody"), danger: true };
  } else if (saleState === "ended") {
    banner = { title: tPublic("bannerEndedTitle"), body: tPublic("bannerEndedBody"), danger: false };
  } else if (saleState === "sales_closed" || saleState === null) {
    banner = { title: tPublic("bannerClosedTitle"), body: tPublic("bannerClosedBody"), danger: false };
  }

  const summary = await eventSummaryLine(event, locale);

  // Turnstile's site key (2.9 Part 5, ORD-13): this page is a server component, so the key is
  // read here and handed to the form as a prop — the browser learns nothing but the public key,
  // and an unset key renders no widget at all (the demo path; the action verifies nothing
  // either, because no secret key means no check). The SECRET key never crosses this line.
  const turnstileSiteKey = readTurnstileKey(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  // The form's heading is the page's one h1. When there is no form to show (the sale is gone),
  // the event's title takes that place, so the page still has one.
  const showsForm = banner === null && onSaleTypes.length > 0;
  const Title = showsForm ? "p" : "h1";

  return (
    <SiteShell gap={8} snug>
      {/* The event, one glance up from the form, and the back link: the way out of a sale gone. */}
      <header className="flex flex-col gap-1">
        <Link href={withRrppCode(`/e/${event.slug}`, rrppCode)} className={textLinkClasses("standalone", "self-start")}>
          ← {t("back")}
        </Link>
        <Title className="font-display text-xl font-bold text-balance">{event.title}</Title>
        <p className="font-body text-sm text-fg-muted">{summary}</p>
      </header>

      {banner !== null && <SaleNotice title={banner.title} body={banner.body} danger={banner.danger} />}

      {banner === null && onSaleTypes.length === 0 && (
        // A checkout opened on one link-only type says the link's own thing when the type is
        // gone (the buyer was SENT here, and "no tickets on sale" would confuse them); the
        // plain one says there is nothing to buy. The back link above is the way out.
        <SaleNotice
          title={ticketTypeId !== null ? tPublic("linkUnavailableTitle") : tPublic("nothingOnSale")}
          body={ticketTypeId !== null ? tPublic("linkUnavailableBody") : null}
        />
      )}

      {banner === null && onSaleTypes.length > 0 && (
        <>
          {ticketTypes.unreadable > 0 && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {tPublic("someUnreadable")}
            </p>
          )}
          <CheckoutForm
            event={{
              slug: event.slug,
              currency: event.currency,
              timeZone: event.timezone,
              maxEntriesPerOrder: event.maxEntriesPerOrder,
              allowSeparate: event.allowSeparate,
              allowGroup: event.allowGroup,
              recipientNames: event.recipientNames,
            }}
            types={onSaleTypes}
            initialQuantities={readPicks(rawPicks, onSaleTypes, event.allowSeparate)}
            ticketType={ticketTypeId}
            rrppCode={rrppCode}
            locale={locale}
            turnstileSiteKey={turnstileSiteKey}
          />
        </>
      )}
    </SiteShell>
  );
}
