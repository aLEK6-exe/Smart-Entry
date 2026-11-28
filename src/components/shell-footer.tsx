// The foot of a dashboard shell (UI redesign): who is signed in, the theme, the language and
// the way out. The same four things in the organization's shell and in the platform admin's, so
// they are written once. `AppShell` draws it twice: under the sidebar, and inside the phone
// header's menu.

import { getTranslations } from "next-intl/server";
import { signOut } from "@/app/[locale]/dashboard/actions";
import { Icon } from "@/components/ui/icon";
import { LocaleSwitch } from "@/components/ui/locale-switch";
import { ThemeToggle } from "@/components/ui/theme-toggle";

const ITEM =
  "inline-flex min-h-11 w-full items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export async function ShellFooter({ email }: { email: string | null | undefined }) {
  const t = await getTranslations("Shell");
  return (
    <>
      <p className="truncate px-3 font-body text-xs text-fg-muted">{email}</p>
      <ThemeToggle
        label={t("theme.label")}
        names={{ system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
      />
      <LocaleSwitch label={t("switchLanguage")} />
      <form action={signOut}>
        <button type="submit" className={ITEM}>
          <Icon name="logout" />
          <span>{t("signOut")}</span>
        </button>
      </form>
    </>
  );
}
