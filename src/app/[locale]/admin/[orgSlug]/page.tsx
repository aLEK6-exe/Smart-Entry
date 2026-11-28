import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { DEFAULT_TIMEZONE } from "@/lib/constants";
import { eventStatusTone } from "@/lib/event-status-tone";
import { requirePlatformAdmin } from "../access";
import { ModerationControl } from "../moderation-control";
import { MODERATION_PAGE_SIZE, ModerationPagination, moderationPage } from "../pagination";
import { OwnerInviteForm } from "./owner-invite-form";

export default async function AdminOrganizationPage({ params, searchParams }: {
  params: Promise<{ locale: string; orgSlug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);
  const supabase = await requirePlatformAdmin(locale);
  const t = await getTranslations("Moderation");
  const eventText = await getTranslations("Events");
  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("id, slug, name, suspended_at")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org && !orgError) notFound();

  const page = moderationPage((await searchParams).page);
  const offset = (page - 1) * MODERATION_PAGE_SIZE;
  const eventResult = org
    ? await supabase
        .from("events")
        .select("id, title, status, listed_publicly, unlisted_by_admin_at")
        .eq("org_id", org.id)
        .order("starts_at", { ascending: false })
        .order("id")
        .range(offset, offset + MODERATION_PAGE_SIZE)
    : null;
  const events = eventResult?.data ?? [];

  // An organization starts with no owner: the platform admin names one by email and sends them a
  // link (AUTH-02). Until that link is accepted this page shows who it is waiting for, and can
  // make a new one. `owners` stays null when the count could not be read, and then the page says
  // nothing about owners rather than guess.
  const [ownerCount, pendingOwner] = org
    ? await Promise.all([
        supabase
          .from("memberships")
          .select("id", { count: "exact", head: true })
          .eq("org_id", org.id)
          .eq("role", "owner")
          .eq("active", true),
        supabase
          .from("invitations")
          .select("email, expires_at")
          .eq("org_id", org.id)
          .eq("role", "owner")
          .is("accepted_at", null)
          .is("cancelled_at", null)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ])
    : [null, null];
  const owners = ownerCount === null || ownerCount.error ? null : ownerCount.count;
  const waiting = pendingOwner?.data ?? null;
  const format = await getFormatter();
  const formatDate = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeZone: DEFAULT_TIMEZONE });
  const waitingExpired = waiting !== null && new Date(waiting.expires_at) <= new Date();

  // The way back to the list is the shell's "Organizations", which stays lit on this page.
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title={org?.name ?? t("title")} />
      {org ? (
        <>
          <Surface as="section" aria-labelledby="status-title" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 id="status-title" className="font-display text-lg font-semibold text-fg">
                {t("organizationStatus")}
              </h2>
              <Badge tone={org.suspended_at ? "danger" : "success"}>
                {t(org.suspended_at ? "suspended" : "active")}
              </Badge>
            </div>
            <ModerationControl orgId={org.id} restricted={Boolean(org.suspended_at)} />
          </Surface>
          {owners === 0 && (
            <Surface as="section" aria-labelledby="owner-title" className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h2 id="owner-title" className="font-display text-lg font-semibold text-fg">
                  {t("owner.title")}
                </h2>
                <Badge tone="warning">{t("owner.none")}</Badge>
              </div>
              <p className="font-body text-sm break-words text-fg-muted">
                {waiting === null || waiting.email === null
                  ? t("owner.noInvitation")
                  : waitingExpired
                    ? t("owner.expired", { email: waiting.email, date: formatDate(waiting.expires_at) })
                    : t("owner.waiting", { email: waiting.email, date: formatDate(waiting.expires_at) })}
              </p>
              <OwnerInviteForm orgId={org.id} defaultEmail={waiting?.email ?? ""} />
            </Surface>
          )}
          <section className="flex flex-col gap-3" aria-labelledby="events-title">
            <h2 id="events-title" className="font-display text-lg font-semibold text-fg">
              {t("events")}
            </h2>
            {eventResult?.error ? (
              <Banner tone="warning" role="alert">
                {t("loadFailed")}
              </Banner>
            ) : events.length === 0 ? (
              <EmptyState title={t("noEvents")} headingLevel={3} />
            ) : (
              <ul className="flex flex-col gap-3">
                {events.slice(0, MODERATION_PAGE_SIZE).map((event) => (
                  <Surface as="li" key={event.id} className="flex flex-col gap-3">
                    <h3 className="font-display text-base font-semibold break-words text-fg">{event.title}</h3>
                    <p className="flex flex-wrap gap-2">
                      <Badge tone={eventStatusTone(event.status)}>{eventText(`status.${event.status}`)}</Badge>
                      <Badge>{t(event.listed_publicly ? "optedIn" : "optedOut")}</Badge>
                      {event.unlisted_by_admin_at && <Badge tone="danger">{t("unlisted")}</Badge>}
                    </p>
                    <ModerationControl orgId={org.id} eventId={event.id} restricted={Boolean(event.unlisted_by_admin_at)} />
                  </Surface>
                ))}
              </ul>
            )}
            {!eventResult?.error && (
              <ModerationPagination path={`/admin/${org.slug}`} page={page} hasNext={events.length > MODERATION_PAGE_SIZE} />
            )}
          </section>
        </>
      ) : (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      )}
    </main>
  );
}
