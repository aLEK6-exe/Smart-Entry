import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { platformAdminClient } from "./access";
import { PAGE_SIZE, Pagination, pageNumber } from "./pagination";

export default async function PlatformAdminPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ locale }, { page: rawPage }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const supabase = await platformAdminClient(locale);
  const t = await getTranslations("PlatformAdmin");
  const page = pageNumber(rawPage);
  const offset = (page - 1) * PAGE_SIZE;
  const { data: organizations, error } = await supabase
    .from("organizations")
    .select("id, name, slug, suspended_at")
    .order("name")
    .order("id")
    .range(offset, offset + PAGE_SIZE);

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8 sm:px-8">
      <header className="flex flex-col items-start gap-2">
        <Link href="/dashboard" className="text-sm underline underline-offset-4">{t("backDashboard")}</Link>
        <h1 className="font-display text-3xl font-bold">{t("title")}</h1>
      </header>
      <section aria-labelledby="organizations" className="flex flex-col gap-4">
        <h2 id="organizations" className="text-xl font-semibold">{t("organizations")}</h2>
        {error ? <p role="alert">{t("loadError")}</p> : organizations.length === 0 ? (
          <p className="text-fg-muted">{t("noOrganizations")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {organizations.slice(0, PAGE_SIZE).map((org) => (
              <li key={org.id}>
                <Link href={`/admin/${org.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-ui-md border border-line px-4 py-3 hover:border-line-strong">
                  <span className="min-w-0 break-words">
                    <span className="font-semibold underline underline-offset-4">{org.name}</span>
                    <span className="block text-sm text-fg-muted">{org.slug}</span>
                  </span>
                  <span className="text-sm text-fg-muted">{t(org.suspended_at ? "suspended" : "active")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!error && <Pagination path="/admin" page={page} hasNext={organizations.length > PAGE_SIZE} />}
    </main>
  );
}
