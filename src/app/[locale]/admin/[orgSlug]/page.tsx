import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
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

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-2">
        <Link href="/admin" className="w-fit text-sm underline">{t("organizations")}</Link>
        <h1 className="break-words text-2xl font-bold">{org?.name ?? t("title")}</h1>
      </header>
      {org ? (
        <>
          <section className="flex flex-col gap-2 rounded-xl border border-white/15 p-4">
            <h2 className="text-lg font-semibold">{t("organizationStatus")}</h2>
            <p>{t(org.suspended_at ? "suspended" : "active")}</p>
            <ModerationControl orgId={org.id} restricted={Boolean(org.suspended_at)} />
          </section>
          <section className="flex flex-col gap-3" aria-labelledby="events-title">
            <h2 id="events-title" className="text-lg font-semibold">{t("events")}</h2>
            {eventResult?.error ? (
              <p role="alert">{t("loadFailed")}</p>
            ) : events.length === 0 ? (
              <p>{t("noEvents")}</p>
            ) : (
              <ul className="grid gap-2">
                {events.slice(0, MODERATION_PAGE_SIZE).map((event) => (
                  <li key={event.id} className="flex flex-col gap-2 rounded-xl border border-white/15 p-4">
                    <h3 className="break-words font-semibold">{event.title}</h3>
                    <p className="flex flex-wrap gap-x-3 text-sm">
                      <span>{eventText(`status.${event.status}`)}</span>
                      <span>{t(event.listed_publicly ? "optedIn" : "optedOut")}</span>
                      {event.unlisted_by_admin_at && <span>{t("unlisted")}</span>}
                    </p>
                    <ModerationControl orgId={org.id} eventId={event.id} restricted={Boolean(event.unlisted_by_admin_at)} />
                  </li>
                ))}
              </ul>
            )}
            {!eventResult?.error && (
              <ModerationPagination path={`/admin/${org.slug}`} page={page} hasNext={events.length > MODERATION_PAGE_SIZE} />
            )}
          </section>
        </>
      ) : (
        <p role="alert">{t("loadFailed")}</p>
      )}
    </main>
  );
}
