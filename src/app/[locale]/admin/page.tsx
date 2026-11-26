import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { requirePlatformAdmin } from "./access";
import { MODERATION_PAGE_SIZE, ModerationPagination, moderationPage } from "./pagination";

export default async function AdminPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const supabase = await requirePlatformAdmin(locale);
  const t = await getTranslations("Moderation");
  const page = moderationPage((await searchParams).page);
  const offset = (page - 1) * MODERATION_PAGE_SIZE;
  const { data, error } = await supabase
    .from("organizations")
    .select("id, slug, name, suspended_at")
    .order("name")
    .order("id")
    .range(offset, offset + MODERATION_PAGE_SIZE);
  const organizations = data ?? [];

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-2">
        <Link href="/dashboard" className="w-fit text-sm underline">{t("dashboard")}</Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
      </header>
      <section className="flex flex-col gap-3" aria-labelledby="organizations-title">
        <h2 id="organizations-title" className="text-lg font-semibold">{t("organizations")}</h2>
        {error ? (
          <p role="alert">{t("loadFailed")}</p>
        ) : organizations.length === 0 ? (
          <p>{t("noOrganizations")}</p>
        ) : (
          <ul className="grid gap-2">
            {organizations.slice(0, MODERATION_PAGE_SIZE).map((org) => (
              <li key={org.id}>
                <Link
                  href={`/admin/${org.slug}`}
                  className="flex min-h-12 flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 px-4 py-3"
                >
                  <span className="break-all font-medium underline">{org.name}</span>
                  <span className="text-sm">{t(org.suspended_at ? "suspended" : "active")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {!error && (
          <ModerationPagination path="/admin" page={page} hasNext={organizations.length > MODERATION_PAGE_SIZE} />
        )}
      </section>
    </main>
  );
}
