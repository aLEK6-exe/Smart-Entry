import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/ui/app-shell";
import { Icon } from "@/components/ui/icon";
import { LocaleSwitch } from "@/components/ui/locale-switch";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Link } from "@/i18n/navigation";
import { signOut } from "../actions";
import { loadOrgContext } from "./org-context";
import { orgNavItems } from "./shell-nav";

// The dashboard shell (UI redesign): the sidebar on desktop, the header and tab bar on phone,
// around every page of one organization.
//
// PRESENTATION ONLY. A layout does not re-render on navigation, so it never stands in for a
// page's own checks: every page below still redirects a signed-out visitor and answers 404 to
// whoever may not open it. When this layout cannot tell who is asking (signed out, no such
// organization, not an active member) it draws nothing of its own and lets the page speak.

const FOOTER_ITEM =
  "inline-flex min-h-11 w-full items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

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

  const [t, tRoles] = await Promise.all([getTranslations("Shell"), getTranslations("Dashboard.roles")]);

  const brand = (
    <Link
      href="/dashboard"
      aria-label={`${org.name}. ${t("allOrganizations")}`}
      className="flex min-h-11 min-w-0 items-center gap-3 rounded-ui-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-ui-sm bg-accent font-display text-base font-bold text-white">
        {org.name.trim().charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-display text-base font-bold text-fg">{org.name}</span>
        <span className="block truncate font-body text-xs text-fg-muted">{tRoles(role)}</span>
      </span>
    </Link>
  );

  const footer = (
    <>
      <p className="truncate px-3 font-body text-xs text-fg-muted">{user.email}</p>
      <ThemeToggle
        label={t("theme.label")}
        names={{ system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
      />
      <LocaleSwitch label={t("switchLanguage")} />
      <form action={signOut}>
        <button type="submit" className={FOOTER_ITEM}>
          <Icon name="logout" />
          <span>{t("signOut")}</span>
        </button>
      </form>
    </>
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
      footer={footer}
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
