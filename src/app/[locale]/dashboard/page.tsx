import { getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link, redirect } from "@/i18n/navigation";
import { loadMyMemberships } from "@/lib/my-memberships";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { CreateOrgForm } from "./create-org-form";

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Dashboard");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Only MY memberships. Row-level security is not enough here: owners and managers may also read
  // their teammates' rows (the team page needs that), so without the user filter every person
  // added to the team showed up on this list as another copy of the organization.
  const [memberships, { data: platformAdmin }] = await Promise.all([
    loadMyMemberships(supabase, user.id),
    supabase.rpc("is_platform_admin"),
  ]);

  // This page sits above the organization's shell, so it opts in to the Daylight scope itself
  // (the class and the page background on its outermost element), like every migrated area
  // until the scope moves to :root.
  return (
    <main className="theme-app min-h-dvh bg-page font-body text-fg">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6 lg:py-12">
        <PageHeader
          title={t("title")}
          subtitle={t("signedInAs", { email: user?.email ?? "" })}
          actions={
            <form action={signOut}>
              <Button type="submit" variant="secondary">
                {t("signOut")}
              </Button>
            </form>
          }
        />

        {platformAdmin === true && (
          <Link href="/admin" className={textLinkClasses("standalone", "self-start")}>
            {t("moderation")}
          </Link>
        )}

        {memberships.length > 0 && (
          <section aria-labelledby="orgs-heading" className="flex flex-col gap-3">
            <h2 id="orgs-heading" className="font-display text-lg font-semibold text-fg">
              {t("yourOrgs")}
            </h2>
            <ul className="flex flex-col gap-3">
              {memberships.map((membership) => {
                const actor = { role: membership.role as OrgRole };
                const org = membership.organizations;
                const canTeam = org !== null && can(actor, "manage_team");
                // Owners only. The settings page itself answers 404 to everyone else.
                const canSettings = org !== null && can(actor, "manage_organization");
                const slug = <p className="truncate font-mono text-xs text-fg-muted">{org?.slug}</p>;
                return (
                  <Surface
                    as="li"
                    key={membership.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3"
                  >
                    {org ? (
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="inline-flex size-10 shrink-0 items-center justify-center rounded-ui-sm bg-accent font-display text-base font-bold text-white"
                        >
                          {org.name.trim().charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <Link
                            href={`/dashboard/${org.slug}`}
                            className="block truncate rounded-ui-sm font-display text-base font-bold text-fg underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
                          >
                            {org.name}
                          </Link>
                          {slug}
                        </div>
                      </div>
                    ) : (
                      <div className="min-w-0">{slug}</div>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <Badge tone="soft">{t(`roles.${membership.role}`)}</Badge>
                      {org && canTeam && (
                        <Link href={`/dashboard/${org.slug}/team`} className={textLinkClasses()}>
                          {t("manageTeam")}
                        </Link>
                      )}
                      {org && canSettings && (
                        <Link href={`/dashboard/${org.slug}/settings`} className={textLinkClasses()}>
                          {t("manageSettings")}
                        </Link>
                      )}
                    </div>
                  </Surface>
                );
              })}
            </ul>
          </section>
        )}

        <Surface as="section" aria-labelledby="create-org-heading" className="flex flex-col gap-5">
          <div>
            <h2 id="create-org-heading" className="font-display text-lg font-semibold text-fg">
              {memberships.length === 0 ? t("noOrgTitle") : t("addOrgTitle")}
            </h2>
            <p className="mt-1 font-body text-sm text-fg-muted">{t("noOrgBody")}</p>
          </div>
          <CreateOrgForm />
        </Surface>
      </div>
    </main>
  );
}
