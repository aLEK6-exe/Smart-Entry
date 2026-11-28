import { useTranslations } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { use } from "react";
import { SiteShell } from "@/components/site-shell";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Link } from "@/i18n/navigation";
import { APP_NAME } from "@/lib/constants";

// The home page (UI redesign, rollout step 6): a landing section and nothing else — the
// product's name, what it does in one line, and the way to the agenda. The bar on top carries
// only the theme toggle here: the name is the page's own heading, and saying it twice on one
// screen would be noise.
export default function Home({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = use(params);
  setRequestLocale(locale);
  const t = useTranslations("Home");

  return (
    <SiteShell centered brand={null}>
      <span
        aria-hidden="true"
        className="mb-3 inline-flex size-16 items-center justify-center rounded-ui-lg bg-accent-soft text-accent-text"
      >
        <Icon name="ticket" className="size-8" />
      </span>
      <h1 className="font-display text-4xl font-extrabold tracking-tight text-balance text-fg sm:text-5xl">
        {APP_NAME}
      </h1>
      <p className="max-w-md font-body text-lg text-balance text-fg-muted">{t("tagline")}</p>
      <Link href="/agenda" className={buttonClasses("primary", "mt-4")}>
        {t("agenda")}
      </Link>
    </SiteShell>
  );
}
