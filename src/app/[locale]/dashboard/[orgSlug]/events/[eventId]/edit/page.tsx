import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
import { coverPublicUrl } from "@/lib/event-cover";
import { eventEditFormValues, isEventEditable } from "@/lib/event-edit";
import { eventSettingsFromRow } from "@/lib/event-settings";
import { isEventStatus } from "@/lib/event-lifecycle";
import { eventWhenText } from "@/lib/event-when";
import { listTimeZones } from "@/lib/events";
import { pageUrl } from "@/lib/page-url";
import { can, type OrgRole } from "@/lib/permissions";
import { eventSaleState } from "@/lib/public-event";
import { shareMessage, whatsappShareUrl } from "@/lib/share";
import { isValidSlug } from "@/lib/slug";
import { createClient } from "@/lib/supabase/server";
import { supabaseEnv } from "@/lib/supabase/env";
import { AgendaListingSection } from "./agenda-listing-section";
import { CoverSection } from "./cover-section";
import { loadDoorStaff } from "./door-staff";
import { DoorStaffSection } from "./door-staff-section";
import { EditEventForm } from "./edit-event-form";
import { LifecycleSection } from "./lifecycle-section";
import { lifecycleView } from "./lifecycle-view";
import { PublicLinkSection } from "./public-link-section";
import { EventSettingsSection } from "./settings-section";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EditEventPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Events");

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

  // Owners and managers only (manage_events). Everyone else, a removed member included, gets the
  // same 404 as a wrong address, so a reviewer cannot tell this page exists.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) notFound();

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization of
  // the address: an event of another organization is a 404 here even if the person can read it.
  const { data: event } = await supabase
    .from("events")
    .select(
      "id, org_id, slug, title, description, starts_at, ends_at, timezone, venue_name, address, map_url, category, city, status, listed_publicly, unlisted_by_admin_at, cover_image_path, hold_minutes, proof_required, max_entries_per_order, allow_separate, allow_group, recipient_names, bank_details_override",
    )
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();

  // The event's title (the h1), its status and the tabs are the event layout's. This page is the
  // Settings tab, so it starts with its own title for screen readers only and has no back link and
  // no links to the other pages of the event: the tabs are those links.
  if (!isEventEditable(event.status)) {
    return (
      <main className="flex flex-col gap-6">
        <h2 className="sr-only">{t("editTitle")}</h2>
        <Surface
          as="section"
          aria-labelledby="edit-locked-heading"
          className="flex w-full max-w-2xl flex-col gap-1"
        >
          <h2 id="edit-locked-heading" className="font-display text-lg font-semibold text-fg">
            {t("editLockedTitle")}
          </h2>
          <p className="font-body text-sm text-fg-muted">{t("editLockedBody")}</p>
        </Surface>
      </main>
    );
  }

  // Built here, on the server, so the select has the same options when the browser hydrates it.
  const timeZones = listTimeZones();

  // Only draft, published and sales_closed get this far (isEventEditable above), and all three are
  // statuses the lifecycle knows, so this never fires in practice: it is here so TypeScript knows the
  // status is one of the five, and it fails closed (a 404) if the two lists ever disagree.
  if (!isEventStatus(event.status)) notFound();
  const lifecycle = lifecycleView(event.status, event.ends_at);

  // The public address of the stored cover (null when there is none, or when the stored value is
  // not a cover name). Built on the server because the Supabase address differs between local and
  // hosted; the bucket is public, so the address opens without signing in.
  const coverPath = typeof event.cover_image_path === "string" ? event.cover_image_path : null;
  const coverUrl = coverPublicUrl(supabaseEnv().url, coverPath);

  // The address an organizer hands out (1.15, Part 5; DLV-05). Built on the server with the same
  // helper the public pages use for `og:url`, so the organizer's link, the preview and the buyer's
  // share cannot disagree about the host or the prefix (the bug Part 3 found behind a proxy).
  //
  // IT FOLLOWS THE DASHBOARD'S LANGUAGE, like the message next to it: a message written in English
  // has to open an English page, which is the rule Part 4 already set for the buyer's button. The
  // first version of this block used the unprefixed address always, on the theory that the
  // organizer's dashboard language is a weak signal of what their buyers read; that produced an
  // English sentence opening a Spanish page, and there is no language switch on the public page for
  // the receiver to fix it. A Spanish-speaking organizer — the normal case — still gets the plain
  // `/e/…` address, so the mass-distribution link is unchanged for them.
  //
  // `isValidSlug` guards it: a stored slug that is not a slug would otherwise become a link to a 404
  // handed out by the organizer themselves.
  const publicUrl = isValidSlug(event.slug) ? await pageUrl(`/e/${event.slug}`, locale) : null;

  // A DRAFT HAS NO PUBLIC PAGE (1.14, Part 3, decision (3): the function refuses a draft itself), so
  // the link is offered only when the page really exists. `eventSaleState` is the same reader the
  // public page uses, so "published", "sales closed" and "over" all count as public — the page is
  // there, it just says something different. `null` means "cannot tell" (a published event with no
  // readable end): that fails closed like the rest of the app, because a link that 404s is worse than
  // no link.
  const saleState = eventSaleState(event.status, event.ends_at, new Date());

  // The same message a buyer would send (Part 4), from the same helper and the same sentence, so the
  // organizer's share and the page's share say the same thing about the same event.
  const shareHref =
    publicUrl === null
      ? null
      : whatsappShareUrl(
          shareMessage({
            title: event.title,
            when: await eventWhenText(
              { startsAt: event.starts_at, endsAt: event.ends_at, timezone: event.timezone },
              locale,
            ),
            place: event.venue_name ?? event.address,
            url: publicUrl,
          }),
        );

  // Shown right under the status, because publishing is what creates the link: this is where an
  // organizer lands after clicking Publish. For a draft the block is a note and not a link, since
  // there is nothing to copy yet. When neither branch applies — a stored slug that is not a slug, or
  // a status the sale-state reader cannot make sense of — it draws nothing rather than a link that
  // would 404 or an empty box.
  let publicLink: ReactNode = null;
  if (saleState === "not_published") {
    publicLink = (
      <Surface as="section" aria-labelledby="public-link-heading" className="flex flex-col gap-1">
        <h2 id="public-link-heading" className="font-display text-lg font-semibold text-fg">
          {t("publicLinkTitle")}
        </h2>
        <p className="font-body text-sm text-fg-muted">{t("publicLinkDraft")}</p>
      </Surface>
    );
  } else if (saleState !== null && publicUrl !== null) {
    publicLink = <PublicLinkSection url={publicUrl} shareHref={shareHref} />;
  }

  // The organization's door staff and who of them scans at this event. Null when it could not be
  // read: the card says so instead of showing an empty team.
  const doorStaff = await loadDoorStaff(supabase, org.id, event.id);

  // Two columns on desktop: the two forms in the wide one, the short cards that save at once in
  // the narrow one, to their right. The short cards come FIRST in the markup, so on a phone, where
  // everything stacks, the page still opens with the status and the public link and the cover
  // still sits right above the event details; on desktop the two columns are placed by hand.
  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{t("editTitle")}</h2>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-1">
          {/* The status and its buttons (publish, close sales, cancel): every button saves at once. */}
          <LifecycleSection
            orgId={org.id}
            eventId={event.id}
            status={event.status}
            moves={lifecycle.moves}
            publishBlocked={lifecycle.publishBlocked}
          />

          {/* The public link and the two buttons that spread it (1.15, Part 5; DLV-05), right below
              the status because publishing is what makes it real. */}
          {publicLink}

          <AgendaListingSection
            orgId={org.id}
            eventId={event.id}
            listed={event.listed_publicly}
            moderated={event.unlisted_by_admin_at !== null}
          />

          {/* Who scans at this event: a door staff member sees it in the scanner only once they
              are ticked here. A form of its own, with its own Save button. */}
          <DoorStaffSection
            orgId={org.id}
            orgSlug={org.slug}
            eventId={event.id}
            staff={doorStaff}
          />

          {/* The cover saves at once and has nothing to do with the Save button of the event form. */}
          <CoverSection orgId={org.id} eventId={event.id} coverUrl={coverUrl} />
        </div>

        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-1">
          <EditEventForm
            orgId={org.id}
            eventId={event.id}
            values={eventEditFormValues(event)}
            timeZones={timeZones}
          />

          {/* The sale settings are a form of their own with their own Save button: saving one form
              never saves, or wipes, the other. */}
          <EventSettingsSection
            orgId={org.id}
            eventId={event.id}
            initial={eventSettingsFromRow(event)}
          />
        </div>
      </div>
    </main>
  );
}
