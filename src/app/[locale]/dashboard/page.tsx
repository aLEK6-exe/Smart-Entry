import { getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link, redirect } from "@/i18n/navigation";
import { homeOrgSlug, loadMyMemberships } from "@/lib/my-memberships";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "./actions";
import { CreateOrgForm } from "./create-org-form";

// "/dashboard" is a door, not a place: it sends a person straight to their organization's
// dashboard. An organization is changed from inside that dashboard (the name on top of its
// shell), by the few who belong to more than one.
//
// The page below is only what is left when there is nowhere to send someone:
//   * no organization yet: the form to create it. ONE organization per person, so this is the
//     only time the form is offered;
//   * an organization that cannot be opened right now (suspended): a notice, and no form.

export default async function DashboardPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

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
  // their teammates' rows (the team page needs that), so without the user filter a teammate's
  // row could decide where this person is sent.
  const memberships = await loadMyMemberships(supabase, user.id);
  const home = homeOrgSlug(memberships);
  if (home !== null) {
    redirect({ href: `/dashboard/${home}`, locale });
    return null;
  }

  const [t, tModeration, { data: platformAdmin }] = await Promise.all([
    getTranslations("Dashboard"),
    getTranslations("Moderation"),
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
          subtitle={t("signedInAs", { email: user.email ?? "" })}
          actions={
            <form action={signOut}>
              <Button type="submit" variant="secondary">
                {t("signOut")}
              </Button>
            </form>
          }
        />

        {/* A platform admin with an organization finds this link in the foot of its shell. */}
        {platformAdmin === true && (
          <Link href="/admin" className={textLinkClasses("standalone", "self-start")}>
            {tModeration("title")}
          </Link>
        )}

        {memberships.length > 0 ? (
          <Banner tone="warning">{t("orgUnavailable")}</Banner>
        ) : (
          <Surface as="section" aria-labelledby="create-org-heading" className="flex flex-col gap-5">
            <div>
              <h2 id="create-org-heading" className="font-display text-lg font-semibold text-fg">
                {t("noOrgTitle")}
              </h2>
              <p className="mt-1 font-body text-sm text-fg-muted">{t("noOrgBody")}</p>
            </div>
            <CreateOrgForm />
          </Surface>
        )}
      </div>
    </main>
  );
}
