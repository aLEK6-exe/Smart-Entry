import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isEventEditable } from "@/lib/event-edit";
import { isEventStatus } from "@/lib/event-lifecycle";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import {
  PER_ORDER_MIN,
  formatSaleInstant,
  saleWindowState,
  ticketTypeOptionsFormValues,
  type TicketTypeOptionsView,
} from "@/lib/ticket-type-options";
import {
  TICKET_TYPES_MAX_PER_EVENT,
  canAddTicketType,
  canChangeTicketTypes,
  currencyExponent,
  emptyTicketTypeFormValues,
  formatPriceMinor,
  isFreePrice,
} from "@/lib/ticket-types";
import { createTicketType } from "./actions";
import { loadTicketTypes } from "./load-ticket-types";
import { TicketTypeForm } from "./ticket-type-form";
import { TicketTypeItem, type TicketTypeFacts } from "./ticket-type-item";
import { TicketTypeRow } from "./ticket-type-row";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Step 1.11, Part 3: the ticket types of one event. Part 4.1 adds the form that adds one; Part 4.2
// gives each row Edit and Delete (ticket-type-row.tsx) while the event can still change. A locked
// event keeps the read-only rows.
export default async function TicketTypesPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Tickets");
  const tEvents = await getTranslations("Events");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  // Owners and managers only (manage_events). Everyone else, a removed member included, gets the
  // same 404 as a wrong address, so a reviewer cannot tell this page exists.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) notFound();

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization of
  // the address: an event of another organization is a 404 here even if the person can read it.
  // The currency and the timezone are the event's: a ticket type has neither of its own.
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, status, currency, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();

  const items = await loadTicketTypes(supabase, event.id);

  // The page's language for the amounts: Spanish uses the Paraguayan format (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const currencyKnown = currencyExponent(event.currency) !== null;
  const currency = typeof event.currency === "string" ? event.currency : "";
  // The zone NAME the options form shows beside the window inputs; the action reads its own copy.
  const timezone = typeof event.timezone === "string" ? event.timezone : "";

  // The add form needs an event that can still change AND a known count with room left: a list
  // that failed to load (null) shows no form, because the count is unknown. At the limit a note
  // takes its place. A locked event shows neither: it has its own notice above.
  const canChange = canChangeTicketTypes(event.status);
  const showAddForm = canChange && canAddTicketType(items?.length);
  const atLimit = canChange && items !== null && !canAddTicketType(items.length);

  // A free ticket is said in words; a price that cannot be formatted is never replaced by a guess.
  const priceText = (priceMinor: number): string =>
    isFreePrice(priceMinor)
      ? t("free")
      : (formatPriceMinor(priceMinor, event.currency, formatLocale) ?? t("priceUnavailable"));

  // The facts of step 1.12 as texts. The window is shown in the EVENT'S timezone (read from the event
  // row above, never from anywhere else) and judged against one `now` for the whole list. A side
  // that cannot be shown is never guessed: the whole window says it is unavailable.
  const now = new Date();
  const factsFor = (options: TicketTypeOptionsView): TicketTypeFacts => {
    const { saleStartsAt, saleEndsAt, minPerOrder, maxPerOrder } = options;

    let windowText: string | null = null;
    let windowStateText: string | null = null;
    if (saleStartsAt !== null || saleEndsAt !== null) {
      const from =
        saleStartsAt === null ? null : formatSaleInstant(saleStartsAt, event.timezone, formatLocale);
      const until =
        saleEndsAt === null ? null : formatSaleInstant(saleEndsAt, event.timezone, formatLocale);
      if (from !== null && until !== null) windowText = t("windowFromUntil", { start: from, end: until });
      else if (from !== null && saleEndsAt === null) windowText = t("windowFrom", { start: from });
      else if (until !== null && saleStartsAt === null) windowText = t("windowUntil", { end: until });
      else windowText = t("windowUnavailable");
      const state = saleWindowState(saleStartsAt, saleEndsAt, now);
      windowStateText = state === null ? null : t(`windowState.${state}`);
    }

    // Shown only when not the defaults (min 1, no max).
    let perOrderText: string | null = null;
    if (maxPerOrder !== null) {
      perOrderText =
        minPerOrder === maxPerOrder
          ? t("perOrderExact", { count: maxPerOrder })
          : minPerOrder === PER_ORDER_MIN
            ? t("perOrderMax", { max: maxPerOrder })
            : t("perOrderRange", { min: minPerOrder, max: maxPerOrder });
    } else if (minPerOrder !== PER_ORDER_MIN) {
      perOrderText = t("perOrderMin", { min: minPerOrder });
    }

    return {
      visibilityLabel: t("visibilityFact"),
      visibilityText: t(`visibilityWord.${options.visibility}`),
      hiddenText: options.isActive ? null : t("hiddenMark"),
      perkLabel: options.perkLabel,
      windowText,
      windowStateText,
      perOrderText,
    };
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {tEvents("newBack", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
        <p className="text-sm">
          <span className="opacity-70">{t("statusLabel")} </span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold">
            {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : String(event.status)}
          </span>
        </p>
        {isEventEditable(event.status) && (
          <Link
            href={`/dashboard/${org.slug}/events/${event.id}/edit`}
            className="self-start text-sm underline"
          >
            {t("editEventLink")}
          </Link>
        )}
      </header>

      {/* Fails closed: a status this page does not know is locked too (canChangeTicketTypes). */}
      {!canChange && (
        <section role="note" className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h2 className="font-semibold">{t("lockedTitle")}</h2>
          <p className="text-sm opacity-70">{t("lockedBody")}</p>
        </section>
      )}

      {items === null ? (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : items.length === 0 ? (
        <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
          <h2 className="font-semibold">{t("emptyTitle")}</h2>
          <p className="text-sm opacity-70">{t("emptyBody")}</p>
          {showAddForm && <p className="text-sm opacity-70">{t("emptyPointer")}</p>}
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1 text-sm opacity-70">
            <p>{t("perPersonNote")}</p>
            {currencyKnown && <p>{t("currencyNote", { currency: String(event.currency) })}</p>}
          </div>
          <ul className="flex flex-col gap-2">
            {items.map((item, index) =>
              item.readable ? (
                // The page keeps the money and locale rules and hands the texts over. An event
                // that can still change gets the row with Edit and Delete; a locked one keeps the
                // read-only row (the same markup, no script).
                canChange ? (
                  <TicketTypeRow
                    key={item.ticketType.id}
                    orgId={org.id}
                    eventId={event.id}
                    currency={currency}
                    ticketType={item.ticketType}
                    priceText={priceText(item.ticketType.priceMinor)}
                    quantityText={t("quantityLine", { count: item.ticketType.quantity })}
                    facts={factsFor(item.options)}
                    // null (an event timezone that cannot show a stored window): the row shows the
                    // unreadable notice instead of an empty form (step 1.12, Part 4.1).
                    optionsInitial={ticketTypeOptionsFormValues(item.options, event.timezone)}
                    timezone={timezone}
                    // Hide or Show and Up or Down (step 1.12, Part 4.2). isActive is the row's own
                    // column, not the facts' text. position is the index in the WHOLE list and count
                    // its length: unreadable rows and hidden rows are real types and real
                    // neighbours, so they count as places.
                    isActive={item.options.isActive}
                    position={index}
                    count={items.length}
                  />
                ) : (
                  <TicketTypeItem
                    key={item.ticketType.id}
                    name={item.ticketType.name}
                    description={item.ticketType.description}
                    priceText={priceText(item.ticketType.priceMinor)}
                    quantityText={t("quantityLine", { count: item.ticketType.quantity })}
                    facts={factsFor(item.options)}
                  />
                )
              ) : (
                // A row that could not be read stays in the list, in its place, with a notice.
                <li
                  key={`unreadable-${index}`}
                  role="note"
                  className="rounded-xl border border-amber-400/40 p-4 text-sm text-amber-200"
                >
                  {t("unreadable")}
                </li>
              ),
            )}
          </ul>
        </section>
      )}

      {showAddForm && (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t("addTitle")}</h2>
          <TicketTypeForm
            orgId={org.id}
            eventId={event.id}
            currency={currency}
            initial={emptyTicketTypeFormValues()}
            action={createTicketType}
            submitText={t("addButton")}
            pendingText={t("adding")}
            savedText={t("added")}
          />
        </section>
      )}

      {atLimit && (
        <section role="note" className="rounded-xl border border-white/15 p-4">
          <p className="text-sm opacity-70">
            {t("limitNote", { max: TICKET_TYPES_MAX_PER_EVENT })}
          </p>
        </section>
      )}
    </main>
  );
}
