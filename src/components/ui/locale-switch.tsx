"use client";

// LocaleSwitch is a client component because it reads the current pathname, to link to the same
// page in the other language.
//
// The product has two languages, so the switch is one link that names the other one. A
// language's name is written in that language and is not translated.

import { useLocale } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { Icon } from "./icon";

const NAMES: Record<string, string> = { es: "Español", en: "English" };

export function LocaleSwitch({ label }: { label: string }) {
  const locale = useLocale();
  const pathname = usePathname();
  const other = routing.locales.find((candidate) => candidate !== locale) ?? routing.defaultLocale;
  const name = NAMES[other] ?? other;
  return (
    <Link
      href={pathname}
      locale={other}
      aria-label={`${label}: ${name}`}
      className="inline-flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <Icon name="globe" />
      <span>{name}</span>
    </Link>
  );
}
