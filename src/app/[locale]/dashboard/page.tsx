import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { loadMyMemberships } from "@/lib/my-memberships";
import { can, type OrgRole } from "@/lib/permissions";
import { isPlatformAdmin } from "@/lib/platform-admin";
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
  const [memberships, admin] = await Promise.all([
    loadMyMemberships(supabase, user.id),
    isPlatformAdmin(supabase),
  ]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("title")}</h1>
          <p className="mt-1 break-all text-sm opacity-70">
            {t("signedInAs", { email: user?.email ?? "" })}
          </p>
        </div>
        <form action={signOut}>
          <button type="submit" className="rounded-lg bg-white/10 px-3 py-2 text-sm">
            {t("signOut")}
          </button>
        </form>
      </header>

      {admin && (
        <Link href="/admin" className="self-start underline underline-offset-4">{t("platformAdmin")}</Link>
      )}

      {memberships.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">{t("yourOrgs")}</h2>
          <ul className="flex flex-col gap-2">
            {memberships.map((membership) => {
              const actor = { role: membership.role as OrgRole };
              const org = membership.organizations;
              const canTeam = org !== null && can(actor, "manage_team");
              // Owners only. The settings page itself answers 404 to everyone else.
              const canSettings = org !== null && can(actor, "manage_organization");
              const slug = (
                <p className="truncate font-mono text-xs opacity-60">{org?.slug}</p>
              );
              return (
                <li
                  key={membership.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/15 p-4"
                >
                  {org ? (
                    <Link href={`/dashboard/${org.slug}`} className="min-w-0">
                      <p className="truncate font-medium underline">{org.name}</p>
                      {slug}
                    </Link>
                  ) : (
                    <div className="min-w-0">{slug}</div>
                  )}
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className="rounded-full bg-white/10 px-3 py-1 text-xs">
                      {t(`roles.${membership.role}`)}
                    </span>
                    {org && (canTeam || canSettings) && (
                      <div className="flex gap-3">
                        {canTeam && (
                          <Link href={`/dashboard/${org.slug}/team`} className="text-sm underline">
                            {t("manageTeam")}
                          </Link>
                        )}
                        {canSettings && (
                          <Link
                            href={`/dashboard/${org.slug}/settings`}
                            className="text-sm underline"
                          >
                            {t("manageSettings")}
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-bold">
            {memberships.length === 0 ? t("noOrgTitle") : t("addOrgTitle")}
          </h2>
          <p className="mt-1 text-sm opacity-70">{t("noOrgBody")}</p>
        </div>
        <CreateOrgForm />
      </section>
    </main>
  );
}
