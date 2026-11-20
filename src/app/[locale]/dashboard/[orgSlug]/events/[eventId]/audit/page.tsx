import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { AuditList } from "./audit-list";
import { loadAuditLogPage } from "./load-audit-log";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The audit view (step 2.9 Part 6, FRD-07): `/dashboard/{org}/events/{event}/audit`, one event's
// append-only trail, newest first, 50 rows at a time. Linked from the orders page; the page has
// NO write of any kind — the log's write half is the doors' habit, and this view exists so the
// organizer can READ what those doors wrote.
//
// WHO MAY OPEN IT: owner and manager of the organization (view_audit_log — the audit read
// policy's own set, ORG level, so an org owner reads every event's trail). The payment_reviewer
// who may judge money does not hold the trail of every judgment; everyone else, a removed member
// included, gets the same 404 as a wrong address, so nobody can tell the page exists.
export default async function AuditPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Audit");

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

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "view_audit_log")) notFound();

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, filtered by the organization of the address: an event of
  // another organization is a 404 here even if the person can read it. No event-status gate —
  // an audit trail is history, whatever the event's lifecycle says today.
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();

  // The first page. The rest is the "cargar más" press's business (audit-list.tsx).
  const entries = await loadAuditLogPage(supabase, event.id, null);
  const timezone = typeof event.timezone === "string" ? event.timezone : "";

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        {/* The way back is the queue, the page that links here: the trail is read beside the
            work it records. */}
        <Link
          href={`/dashboard/${org.slug}/events/${event.id}/orders`}
          className="text-sm opacity-70 underline"
        >
          {t("back")}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
      </header>

      {entries === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : entries.length === 0 ? (
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h2 className="font-semibold">{t("emptyTitle")}</h2>
          <p className="text-sm opacity-70">{t("emptyBody")}</p>
        </section>
      ) : (
        <AuditList
          initialEntries={entries}
          orgId={org.id}
          eventId={event.id}
          timeZone={timezone}
          locale={locale}
        />
      )}
    </main>
  );
}
