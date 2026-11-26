import type { Metadata } from "next";
import Image from "next/image";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { CSSProperties } from "react";
import { AmbientGlow } from "@/components/ui/ambient-glow";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link } from "@/i18n/navigation";
import { APP_NAME } from "@/lib/constants";
import { coverPublicUrl } from "@/lib/event-cover";
import { EVENT_CATEGORY_MAX, EVENT_CITY_MAX } from "@/lib/event-edit";
import { eventWhenText } from "@/lib/event-when";
import { pageUrl } from "@/lib/page-url";
import { siteOrigin } from "@/lib/site-origin";
import { supabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { readAgendaBrand } from "./brand";
import { AGENDA_PAGE_SIZE, agendaHref, readAgendaFilters } from "./filters";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type AgendaEvent = {
  slug: string;
  title: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  venue_name: string | null;
  city: string | null;
  category: string | null;
  cover_image_path: string | null;
};

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Agenda" });
  const filters = readAgendaFilters(await searchParams);
  const filtered = Boolean(filters.date || filters.city || filters.category);
  const path = filtered ? "/agenda" : agendaHref(filters, filters.page);
  const brand = readAgendaBrand(process.env);
  const origin = await siteOrigin();
  const url = await pageUrl(path, locale, origin);
  const title = `${t("title")} · ${brand.name}`;
  const description = t("description", { brand: brand.name });

  return {
    title,
    description,
    alternates: {
      canonical: url,
      languages: { es: await pageUrl(path, "es", origin), en: await pageUrl(path, "en", origin) },
    },
    robots: filtered ? { index: false, follow: true } : undefined,
    openGraph: {
      title,
      description,
      url,
      siteName: brand.name,
      images: brand.logo ? [{ url: new URL(brand.logo, origin).href, alt: brand.name }] : undefined,
      type: "website",
      locale: locale === "es" ? "es_PY" : "en_US",
    },
  };
}

export default async function AgendaPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Agenda");
  const brand = readAgendaBrand(process.env);
  const filters = readAgendaFilters(await searchParams);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_public_agenda", {
    p_date: filters.date || null,
    p_city: filters.city || null,
    p_category: filters.category || null,
    p_offset: (filters.page - 1) * AGENDA_PAGE_SIZE,
    p_limit: AGENDA_PAGE_SIZE + 1,
  });
  const events = (data ?? []) as AgendaEvent[];
  const cards = await Promise.all(events.slice(0, AGENDA_PAGE_SIZE).map(async (event) => ({
    ...event,
    when: await eventWhenText({
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      timezone: event.timezone,
    }, locale),
    cover: coverPublicUrl(supabaseEnv().url, event.cover_image_path),
  })));

  return (
    <main
      className="atmosphere relative min-h-dvh font-body text-fg"
      style={{ "--accent": brand.primary ?? undefined, "--accent-2": brand.secondary ?? undefined } as CSSProperties}
    >
      <AmbientGlow />
      <div className="relative mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <header className="flex flex-col gap-3">
          {(brand.logo || brand.name !== APP_NAME) && (
            <div className="flex items-center gap-3">
              {brand.logo && (
                <Image src={brand.logo} alt="" width={48} height={48} unoptimized className="size-12 object-contain" />
              )}
              <p className="break-words text-sm font-semibold">{brand.name}</p>
            </div>
          )}
          <h1 className="font-display text-4xl font-bold tracking-tight">{t("title")}</h1>
        </header>

        <Surface level={2}>
          <form action={getPathname({ href: "/agenda", locale })} method="get"
            className="grid items-end gap-4 sm:grid-cols-3">
            <Field label={t("date")}>
              {(control) => <Input {...control} type="date" name="date" defaultValue={filters.date} />}
            </Field>
            <Field label={t("city")}>
              {(control) => <Input {...control} name="city" maxLength={EVENT_CITY_MAX} defaultValue={filters.city} />}
            </Field>
            <Field label={t("category")}>
              {(control) => <Input {...control} name="category" maxLength={EVENT_CATEGORY_MAX} defaultValue={filters.category} />}
            </Field>
            <div className="flex flex-wrap gap-2 sm:col-span-3">
              <Button type="submit">{t("apply")}</Button>
              {(filters.date || filters.city || filters.category) && (
                <Link href="/agenda" className={buttonClasses("ghost")}>{t("clear")}</Link>
              )}
            </div>
          </form>
        </Surface>

        {error ? (
          <p role="alert" className="text-fg-muted">{t("error")}</p>
        ) : cards.length > 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((event) => (
              <li key={event.slug}>
                <Link
                  href={`/e/${event.slug}`}
                  className="block h-full overflow-hidden rounded-ui-md border border-line bg-surface-2 hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon-cyan"
                >
                  {event.cover && (
                    // Covers use the project's configurable Supabase Storage host.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={event.cover} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                  )}
                  <div className="flex flex-col gap-2 p-4">
                    <h2 className="font-display text-xl font-bold">{event.title}</h2>
                    {event.when && <p className="text-sm text-fg-muted">{event.when}</p>}
                    <p className="text-sm text-fg-muted">
                      {[event.venue_name, event.city, event.category].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-muted">{t("empty")}</p>
        )}

        {!error && (filters.page > 1 || events.length > AGENDA_PAGE_SIZE) && (
          <nav aria-label={t("pagination")} className="flex flex-wrap gap-2">
            {filters.page > 1 && (
              <Link href={agendaHref(filters, filters.page - 1)} className={buttonClasses("secondary")}>
                {t("previous")}
              </Link>
            )}
            {events.length > AGENDA_PAGE_SIZE && (
              <Link href={agendaHref(filters, filters.page + 1)} className={buttonClasses("secondary")}>
                {t("next")}
              </Link>
            )}
          </nav>
        )}
      </div>
    </main>
  );
}
