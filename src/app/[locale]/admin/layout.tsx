import { getTranslations, setRequestLocale } from "next-intl/server";
import { ShellFooter } from "@/components/shell-footer";
import { AppShell } from "@/components/ui/app-shell";
import { APP_NAME } from "@/lib/constants";
import { createClient } from "@/lib/supabase/server";

// The platform admin's shell (UI redesign, rollout step 7): the same frame as an organization's
// dashboard, around the two moderation pages.
//
// PRESENTATION ONLY, like the organization's layout. A layout does not re-render on navigation,
// so it never stands in for a page's own check: both pages still call `requirePlatformAdmin`,
// which sends a signed-out visitor to sign in and answers 404 to everyone else. When this layout
// cannot tell that a platform admin is asking, it draws nothing of its own and lets the page
// speak.
//
// TWO PLACES, not the "Organizations, Moderation" the design named: moderation IS the list of
// organizations (and one organization's page under it), so there is one section, and the second
// place is the way back to the person's own dashboard.

export default async function AdminLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return children;
  const { data: platformAdmin } = await supabase.rpc("is_platform_admin");
  if (platformAdmin !== true) return children;

  const [t, tShell] = await Promise.all([getTranslations("Moderation"), getTranslations("Shell")]);

  // Not a link: the way out of this shell is the second place of the navigation.
  const brand = (
    <div className="flex min-h-11 min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-ui-sm bg-accent font-display text-base font-bold text-white"
      >
        {APP_NAME.charAt(0)}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-display text-base font-bold text-fg">{APP_NAME}</span>
        <span className="block truncate font-body text-xs text-fg-muted">{t("title")}</span>
      </span>
    </div>
  );

  return (
    <AppShell
      navLabel={tShell("nav")}
      menuLabel={tShell("menu")}
      moreLabel={tShell("more")}
      brand={brand}
      items={[
        { href: "/admin", label: t("organizations"), icon: "shield" },
        { href: "/dashboard", label: t("dashboard"), icon: "arrow-left" },
      ]}
      footer={<ShellFooter email={user.email} />}
      // Both pages under this shell are Daylight, so the content opts in here, once. TEMPORARY
      // like the class itself: when the last area of the product is migrated the scope moves to
      // :root.
      contentClassName="theme-app bg-page font-body text-fg"
    >
      {children}
    </AppShell>
  );
}
