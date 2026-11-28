import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Banner } from "@/components/ui/banner";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link, redirect } from "@/i18n/navigation";
import { eventSaleState } from "@/lib/public-event";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadPublicEvent } from "@/app/[locale]/e/[slug]/load-event";
import { loadTeamMembers } from "../../../../team/team-members";
import { CompForm } from "./comp-form";

// The comp/cash form page (step 2.9, Part 4, ORD-11): `/dashboard/{org}/events/{event}/orders/new`,
// linked from the queue for exactly the two roles the database's door admits (owner/manager —
// create_comp_orders; a payment_reviewer gets the same 404 as a wrong address, because a page
// whose every press the door would refuse must not exist for them).
//
// WHAT IT SHOWS (under the event's title and tabs, which are the layout's): the source radios
// (the one organizer-only field), the quantity pickers for every type on sale NOW (the door
// composes create_order, so a closed window or an off-sale event refuses the comp with the
// buyer's own words — the page shows the same banners instead of a form that cannot succeed),
// the buyer fields and the live total. The
// sale facts come through the same public door the checkout uses (`loadPublicEvent`): the
// security-definer function reads no auth.uid(), so the organizer's session changes nothing, and
// the answer is exactly what the buyer's browser sees — live remaining included, which no
// organizer-side table read can compute (private.ticket_type_committed is the server's own).
//
// No index: the form is a door, not a page to list in a search engine.

type PageProps = {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "CompOrder" });
  return {
    title: t("title"),
    robots: { index: false },
  };
}

export default async function NewOrderPage({ params }: PageProps) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("CompOrder");
  const tRrpp = await getTranslations("Orders.rrpp");
  const tPublic = await getTranslations("PublicEvent");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  // The door's own set, mirrored here: owner/manager only (the matrix's row — a reviewer may
  // approve a payment but may not comp one).
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "create_comp_orders")) notFound();

  if (!UUID_PATTERN.test(eventId)) notFound();

  // The event of THIS organization only (the queue's own rule), with the slug the fresh public
  // read below resolves.
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, slug")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event || typeof event.slug !== "string") notFound();

  // The way back: the Orders tab this page sits under.
  const queueHref = `/dashboard/${org.slug}/events/${event.id}/orders`;
  const frame = { title: t("title"), backHref: queueHref, backLabel: t("backToQueue") };

  const result = await loadPublicEvent(event.slug);
  if (result.status === "error") {
    return (
      <Shell {...frame}>
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      </Shell>
    );
  }

  // A not-found public answer (a draft, a suspended organization, a wrong slug) is the buyer's
  // own banner word for it: the comp door would refuse the same sale with event_not_on_sale,
  // and the page says so instead of drawing a form that cannot succeed.
  if (result.status === "not_found") {
    return (
      <Shell {...frame}>
        <Notice title={tPublic("bannerClosedTitle")} lines={[t("notOnSaleBody")]} />
      </Shell>
    );
  }

  const { event: publicEvent, ticketTypes } = result.page;
  const saleState = eventSaleState(publicEvent.status, publicEvent.endsAt, result.now);
  const onSaleTypes = ticketTypes.types.filter((type) => type.state === "on_sale");
  const team = saleState === "on_sale" && onSaleTypes.length > 0
    ? await loadTeamMembers(supabase, org.id)
    : [];
  const promoters = team?.filter(({ role }) => role === "rrpp")
    .map(({ id, email }) => ({ id, label: email ?? tRrpp("reference", { suffix: id.slice(-8) }) })) ?? null;

  // The same banners the checkout shows, for the same reasons: the door runs create_order's
  // rules verbatim, so the banner is the honest answer before the form.
  let banner: { title: string; body: string; danger: boolean } | null = null;
  if (saleState === "cancelled") {
    banner = { title: tPublic("bannerCancelledTitle"), body: tPublic("bannerCancelledBody"), danger: true };
  } else if (saleState === "ended") {
    banner = { title: tPublic("bannerEndedTitle"), body: tPublic("bannerEndedBody"), danger: false };
  } else if (saleState === "sales_closed" || saleState === null) {
    banner = { title: tPublic("bannerClosedTitle"), body: tPublic("bannerClosedBody"), danger: false };
  }

  return (
    <Shell {...frame} intro={t("intro")}>
      {banner !== null ? (
        <Notice title={banner.title} lines={[banner.body, t("notOnSaleBody")]} />
      ) : onSaleTypes.length === 0 ? (
        <Notice title={tPublic("nothingOnSale")} lines={[]} />
      ) : (
        <>
          {ticketTypes.unreadable > 0 && (
            <Banner tone="warning" role="alert">
              {tPublic("someUnreadable")}
            </Banner>
          )}
          <CompForm
            orgId={org.id}
            eventId={event.id}
            queueHref={queueHref}
            event={{
              currency: publicEvent.currency,
              maxEntriesPerOrder: publicEvent.maxEntriesPerOrder,
              allowSeparate: publicEvent.allowSeparate,
              allowGroup: publicEvent.allowGroup,
              recipientNames: publicEvent.recipientNames,
            }}
            types={onSaleTypes}
            promoters={promoters}
            locale={locale}
          />
        </>
      )}
    </Shell>
  );
}

// The page's frame (UI redesign). The event's title and the tabs are the layout's; this page is
// not a tab (it sits under Orders), so it names itself with a visible h2 and links back to the
// queue. One reading column wide: the form's own width.
function Shell({
  title,
  intro,
  backHref,
  backLabel,
  children,
}: {
  title: string;
  intro?: string;
  backHref: string;
  backLabel: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-col gap-6">
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <h2 className="font-display text-xl font-semibold text-fg">{title}</h2>
            <Link href={backHref} className={textLinkClasses()}>
              {backLabel}
            </Link>
          </div>
          {intro !== undefined && <p className="font-body text-sm text-fg-muted">{intro}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}

// What the page says instead of the form when the sale's own rules would refuse the order.
function Notice({ title, lines }: { title: string; lines: readonly string[] }) {
  return (
    <Surface as="section" className="flex flex-col gap-1">
      <h3 className="font-display text-base font-semibold text-fg">{title}</h3>
      {lines.map((line) => (
        <p key={line} className="font-body text-sm text-fg-muted">
          {line}
        </p>
      ))}
    </Surface>
  );
}
