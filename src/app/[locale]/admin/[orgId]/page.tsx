import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { isEventStatus } from "@/lib/event-list";
import { eventWhenText } from "@/lib/event-when";
import { platformAdminClient, UUID } from "../access";
import { ModerationForm } from "../moderation-form";
import { PAGE_SIZE, Pagination, pageNumber } from "../pagination";

export default async function AdminOrganizationPage({ params, searchParams }: {
  params: Promise<{ locale: string; orgId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ locale, orgId }, { page: rawPage }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const supabase = await platformAdminClient(locale);
  if (!UUID.test(orgId)) notFound();
  const [t, eventText] = await Promise.all([getTranslations("PlatformAdmin"), getTranslations("Events")]);
  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .select("id, name, slug, suspended_at")
    .eq("id", orgId)
    .maybeSingle();
  if (orgError) return <main className="mx-auto max-w-3xl p-6"><p role="alert">{t("loadError")}</p></main>;
  if (!org) notFound();

  const page = pageNumber(rawPage);
  const offset = (page - 1) * PAGE_SIZE;
  const { data: events, error } = await supabase
    .from("events")
    .select("id, title, status, starts_at, ends_at, timezone, listed_publicly, unlisted_by_admin_at")
    .eq("org_id", orgId)
    .order("starts_at", { ascending: false })
    .order("id")
    .range(offset, offset + PAGE_SIZE);

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8 sm:px-8">
      <header className="flex flex-col items-start gap-2">
        <Link href="/admin" className="text-sm underline underline-offset-4">{t("backOrganizations")}</Link>
        <h1 className="break-words font-display text-3xl font-bold">{org.name}</h1>
        <p className="break-words text-sm text-fg-muted">{org.slug} · {t(org.suspended_at ? "suspended" : "active")}</p>
      </header>
      <ModerationForm orgId={org.id} eventId={null} restricted={org.suspended_at !== null} />

      <section aria-labelledby="moderation-events" className="flex flex-col gap-4">
        <h2 id="moderation-events" className="text-xl font-semibold">{t("events")}</h2>
        {error ? <p role="alert">{t("loadError")}</p> : events.length === 0 ? (
          <p className="text-fg-muted">{t("noEvents")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {events.slice(0, PAGE_SIZE).map(async (event) => {
              const when = await eventWhenText({
                startsAt: event.starts_at,
                endsAt: event.ends_at,
                timezone: event.timezone,
              }, locale);
              return (
                <li key={event.id} className="flex flex-col items-start gap-3 rounded-ui-md border border-line p-4">
                  <div>
                    <h3 className="break-words font-semibold">{event.title}</h3>
                    {when && <time dateTime={event.starts_at} className="text-sm text-fg-muted">{when}</time>}
                    <p className="text-sm text-fg-muted">
                      {isEventStatus(event.status) ? eventText(`status.${event.status}`) : event.status}
                      {" · "}
                      {t(event.unlisted_by_admin_at ? "unlisted" : event.listed_publicly ? "optedIn" : "optedOut")}
                    </p>
                  </div>
                  <ModerationForm orgId={org.id} eventId={event.id} restricted={event.unlisted_by_admin_at !== null} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {!error && <Pagination path={`/admin/${org.id}`} page={page} hasNext={events.length > PAGE_SIZE} />}
    </main>
  );
}
