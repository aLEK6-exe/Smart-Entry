import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Button, buttonClasses } from "@/components/ui/button";
import { getPathname, Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { AGENDA_PAGE_SIZE, agendaFilters, agendaHref } from "@/lib/agenda";
import { agendaBrand } from "@/lib/agenda-brand";
import { coverPublicUrl } from "@/lib/event-cover";
import { EVENT_CATEGORY_MAX, EVENT_CITY_MAX } from "@/lib/event-edit";
import { eventWhenText } from "@/lib/event-when";
import { openGraphLocales } from "@/lib/og";
import { pageUrl } from "@/lib/page-url";
import { siteOrigin } from "@/lib/site-origin";
import { supabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

type AgendaProps = {
  params: Promise<{ locale: (typeof routing.locales)[number] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

type AgendaEvent = {
  slug: string;
  title: string;
  cover_image_path: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  venue_name: string | null;
  city: string | null;
  category: string | null;
};

export async function generateMetadata({ params }: AgendaProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Agenda" });
  const brand = agendaBrand();
  const origin = await siteOrigin();
  const url = await pageUrl("/agenda", locale, origin);
  const [es, en] = await Promise.all(routing.locales.map((language) => pageUrl("/agenda", language, origin)));
  const title = t("metaTitle", { brand: brand.name });
  const description = t("description");
  const locales = openGraphLocales(locale);

  return {
    title,
    description,
    alternates: { canonical: url, languages: { es, en, "x-default": es } },
    openGraph: {
      type: "website",
      title,
      description,
      url,
      siteName: brand.name,
      locale: locales?.locale,
      alternateLocale: locales?.alternates,
      images: [{ url: `${origin}/api/agenda-og`, width: 1200, height: 630, alt: brand.name }],
    },
  };
}

const inputClass = "min-h-11 w-full min-w-0 rounded-ui-md border border-line-strong bg-surface-1 px-3 text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon-cyan";

export default async function AgendaPage({ params, searchParams }: AgendaProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const t = await getTranslations("Agenda");
  const brand = agendaBrand();
  const filters = agendaFilters(query);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_public_agenda", {
    p_date: filters.date || null,
    p_city: filters.city || null,
    p_category: filters.category || null,
    p_offset: (filters.page - 1) * AGENDA_PAGE_SIZE,
  });
  const events: AgendaEvent[] = data ?? [];
  const hasFilters = Boolean(filters.date || filters.city || filters.category);
  const style = { "--accent": brand.primary, "--accent-2": brand.secondary } as CSSProperties;
  const supabaseUrl = supabaseEnv().url;

  return (
    <main style={style} className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-7 px-4 py-8 sm:px-8 sm:py-12">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-accent pb-6">
        <div className="flex min-w-0 flex-col gap-2">
          {brand.logo && (
            // eslint-disable-next-line @next/next/no-img-element -- deployments provide a logo in public/
            <img src={brand.logo} alt="" className="h-12 w-fit max-w-48 object-contain" />
          )}
          <h1 className="break-words font-display text-4xl font-extrabold tracking-tight sm:text-5xl">{brand.name}</h1>
          <p className="text-fg-muted">{t("description")}</p>
        </div>
        <Link href={agendaHref(filters)} locale={locale === "es" ? "en" : "es"} className={buttonClasses("ghost")}>
          {t("changeLanguage")}
        </Link>
      </header>

      <form key={agendaHref(filters)} method="get" action={getPathname({ href: "/agenda", locale })} className="grid gap-3 rounded-ui-lg border border-line bg-surface-2 p-4 sm:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
        <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">
          {t("date")}
          <input type="date" name="date" defaultValue={filters.date} className={inputClass} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">
          {t("city")}
          <input name="city" defaultValue={filters.city} maxLength={EVENT_CITY_MAX} className={inputClass} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">
          {t("category")}
          <input name="category" defaultValue={filters.category} maxLength={EVENT_CATEGORY_MAX} className={inputClass} />
        </label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-3 lg:col-span-1">
          <Button variant="secondary" type="submit">{t("apply")}</Button>
          {hasFilters && <Link href="/agenda" className={buttonClasses("ghost")}>{t("reset")}</Link>}
        </div>
      </form>

      {error ? (
        <p role="alert" className="rounded-ui-lg border border-line p-5">{t("unavailable")}</p>
      ) : events.length === 0 ? (
        <p className="rounded-ui-lg border border-line p-5">{t(hasFilters ? "noMatches" : "empty")}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {events.slice(0, AGENDA_PAGE_SIZE).map((event) => (
            <li key={event.slug}>
              <AgendaCard event={event} locale={locale} supabaseUrl={supabaseUrl} />
            </li>
          ))}
        </ul>
      )}

      {!error && (filters.page > 1 || events.length > AGENDA_PAGE_SIZE) && (
        <nav aria-label={t("pagination")} className="flex flex-wrap gap-2">
          {filters.page > 1 && (
            <Link href={agendaHref(filters, filters.page - 1)} className={buttonClasses("secondary")}>{t("previous")}</Link>
          )}
          {events.length > AGENDA_PAGE_SIZE && (
            <Link href={agendaHref(filters, filters.page + 1)} className={buttonClasses("secondary")}>{t("next")}</Link>
          )}
        </nav>
      )}
    </main>
  );
}

async function AgendaCard({ event, locale, supabaseUrl }: {
  event: AgendaEvent;
  locale: string;
  supabaseUrl: string;
}) {
  const cover = coverPublicUrl(supabaseUrl, event.cover_image_path);
  const when = await eventWhenText({
    startsAt: event.starts_at,
    endsAt: event.ends_at,
    timezone: event.timezone,
  }, locale);
  const place = [event.venue_name, event.city].filter(Boolean).join(" · ");

  return (
    <Link href={`/e/${event.slug}`} className="block h-full overflow-hidden rounded-ui-lg border border-line bg-surface-2 hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon-cyan">
      {cover ? (
        // eslint-disable-next-line @next/next/no-img-element -- the public Supabase host varies by deployment
        <img src={cover} alt="" loading="lazy" className="aspect-16/9 w-full object-cover" />
      ) : (
        <div className="gradient-accent aspect-16/9 w-full" aria-hidden="true" />
      )}
      <div className="flex flex-col gap-1 p-4">
        {event.category && <span className="text-sm font-semibold text-fg-muted">{event.category}</span>}
        <h2 className="break-words font-display text-xl font-bold">{event.title}</h2>
        {when && <time dateTime={event.starts_at}>{when}</time>}
        {place && <p className="break-words text-fg-muted">{place}</p>}
      </div>
    </Link>
  );
}
