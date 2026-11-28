import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { eventStatusTone } from "@/lib/event-status-tone";
import { requirePlatformAdmin } from "../access";
import { ModerationControl } from "../moderation-control";
import { MODERATION_PAGE_SIZE, ModerationPagination, moderationPage } from "../pagination";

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
