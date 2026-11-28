import { getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { Link } from "@/i18n/navigation";
import { requirePlatformAdmin } from "./access";
import { NewOrganizationForm } from "./new-organization-form";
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
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={t("title")}
        actions={
          // Down the same page: the form is the last section (see new-organization-form.tsx).
          <a href="#new-organization" className={buttonClasses("primary")}>
            <Icon name="plus" />
            {t("newOrganization")}
          </a>
        }
      />
      <section className="flex flex-col gap-3" aria-labelledby="organizations-title">
        <h2 id="organizations-title" className="font-display text-lg font-semibold text-fg">
          {t("organizations")}
        </h2>
        {error ? (
          <Banner tone="warning" role="alert">
            {t("loadFailed")}
          </Banner>
        ) : organizations.length === 0 ? (
          <EmptyState title={t("noOrganizations")} headingLevel={3} />
        ) : (
          <Surface padded={false} className="overflow-hidden">
            <ul className="divide-y divide-line">
              {organizations.slice(0, MODERATION_PAGE_SIZE).map((org) => (
                <li key={org.id}>
                  {/* The whole row is the link. The ring sits inside it, so the card's rounded
                      corners do not clip it. */}
                  <Link
                    href={`/admin/${org.slug}`}
                    className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-text sm:px-6"
                  >
                    <span className="min-w-0 font-body text-sm font-semibold break-words text-fg">{org.name}</span>
                    <Badge tone={org.suspended_at ? "danger" : "success"}>
                      {t(org.suspended_at ? "suspended" : "active")}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          </Surface>
        )}
        {!error && (
          <ModerationPagination path="/admin" page={page} hasNext={organizations.length > MODERATION_PAGE_SIZE} />
        )}
      </section>

      {/* Organizations are created here and nowhere else (AUTH-02). scroll-mt keeps the heading
          clear of the top edge when the header's button jumps to it. */}
      <Surface
        as="section"
        id="new-organization"
        aria-labelledby="new-organization-title"
        className="flex scroll-mt-6 flex-col gap-5"
      >
        <div>
          <h2 id="new-organization-title" className="font-display text-lg font-semibold text-fg">
            {t("newOrganization")}
          </h2>
          <p className="mt-1 font-body text-sm text-fg-muted">{t("newOrg.intro")}</p>
        </div>
        <NewOrganizationForm />
      </Surface>
    </main>
  );
}
