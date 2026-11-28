import { getTranslations } from "next-intl/server";
import { SiteShell } from "@/components/site-shell";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Link } from "@/i18n/navigation";

// What a person sees when the address leads nowhere: one short message in the middle of the
// screen, in their language, with the theme toggle on top and two ways back. "Home" is for a
// visitor; "my dashboard" is for a member (/dashboard sends a signed-in person to their
// organization, and anyone else to sign in).
//
// One view for the two 404 files Next asks for (see node_modules/next/dist/docs, not-found.md):
// `[locale]/not-found.tsx`, drawn inside the locale layout when a page calls notFound(), and
// `global-not-found.tsx`, a whole document for an address that matches no route. Both read the
// language of the request, so neither passes it in.
export async function NotFoundView() {
  const t = await getTranslations("NotFound");
  return (
    <SiteShell centered>
      <span
        aria-hidden="true"
        className="mb-3 inline-flex size-16 items-center justify-center rounded-ui-lg bg-accent-soft text-accent-text"
      >
        <Icon name="ticket" className="size-8" />
      </span>
      <p className="font-body text-sm font-semibold tracking-wide text-accent-text uppercase">
        {t("code")}
      </p>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-balance text-fg sm:text-4xl">
        {t("title")}
      </h1>
      <p className="max-w-md font-body text-base text-balance text-fg-muted">{t("body")}</p>
      <div className="mt-4 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
        <Link href="/" className={buttonClasses("primary")}>
          {t("home")}
        </Link>
        <Link href="/dashboard" className={buttonClasses("secondary")}>
          {t("dashboard")}
        </Link>
      </div>
    </SiteShell>
  );
}
