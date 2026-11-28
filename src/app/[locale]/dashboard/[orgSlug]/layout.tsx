import { getTranslations, setRequestLocale } from "next-intl/server";
import { ShellFooter } from "@/components/shell-footer";
import { AppShell } from "@/components/ui/app-shell";
import { loadMyMemberships } from "@/lib/my-memberships";
import { ORG_ROLES, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadOrgContext } from "./org-context";
import { OrgSwitcher } from "./org-switcher";
import { orgNavItems } from "./shell-nav";

// The dashboard shell (UI redesign): the sidebar on desktop, the header and tab bar on phone,
// around every page of one organization.
//
// PRESENTATION ONLY. A layout does not re-render on navigation, so it never stands in for a
// page's own checks: every page below still redirects a signed-out visitor and answers 404 to
// whoever may not open it. When this layout cannot tell who is asking (signed out, no such
// organization, not an active member) it draws nothing of its own and lets the page speak.

export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);

  const result = await loadOrgContext(orgSlug);
  if (result.status !== "ok") return children;
  const { org, user } = result.context;
  const role = result.context.role;
  if (role === null) return children;

  const supabase = await createClient();
  const [t, tRoles, memberships, { data: platformAdmin }] = await Promise.all([
    getTranslations("Shell"),
    getTranslations("Dashboard.roles"),
    loadMyMemberships(supabase, user.id),
    supabase.rpc("is_platform_admin"),
  ]);

  // "/dashboard" goes straight to an organization, so this is where another one is reached: the
  // name on top opens the person's other organizations. For almost everyone the list is empty
  // and the name is only a name.
  const roleName = (value: string) =>
    (ORG_ROLES as readonly string[]).includes(value) ? tRoles(value as OrgRole) : "";
  const others = memberships.flatMap((membership) =>
    membership.organizations !== null && membership.organizations.slug !== org.slug
      ? [
          {
            slug: membership.organizations.slug,
            name: membership.organizations.name,
            role: roleName(membership.role),
          },
        ]
      : [],
  );
  const brand = (
    <OrgSwitcher
      label={t("switchOrganization")}
      current={{ name: org.name, role: tRoles(role) }}
      others={others}
    />
  );

  return (
    <AppShell
      navLabel={t("nav")}
      menuLabel={t("menu")}
      moreLabel={t("more")}
      brand={brand}
      items={orgNavItems(org.slug, role, {
        overview: t("overview"),
        events: t("events"),
        orders: t("orders"),
        tickets: t("tickets"),
        analytics: t("analytics"),
        team: t("team"),
        settings: t("settings"),
      })}
      footer={<ShellFooter email={user.email} moderation={platformAdmin === true} />}
      // Every page under the shell is Daylight (rollout step 4), so the content opts in here,
      // once, with the page background and the body font. On the shell's own content element,
      // so the room it leaves above the phone's tab bar is the page's color too. TEMPORARY like
      // the class itself: when the last area of the product is migrated the scope moves to :root.
      contentClassName="theme-app bg-page font-body text-fg"
    >
      {children}
    </AppShell>
  );
}
