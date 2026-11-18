import { getTranslations } from "next-intl/server";
import { formatEventWhen } from "@/lib/public-event";

// The event's "when", in a language (step 1.15, Part 2; moved out of the public route in Part 5).
//
// It exists because the same sentence is needed in four places — the hero (1.14), the Open Graph
// description of the event page, the one of the link-only type page, and the share message the
// organizer sends from the dashboard (Part 5) — and a preview that words the date differently from
// the page it advertises is a small lie. The pieces stay in `formatEventWhen` (1.14): it returns
// PARTS, and this file only picks the ES/EN template, exactly as the hero did inline before.
//
// IT ASKS FOR THREE FIELDS, NOT THE WHOLE `PublicEventView`. The dashboard's edit page has a
// database row, not a public view: it has no `currency`, no `maxEntriesPerOrder` and no organizer
// block, and inventing those to satisfy a type would be a lie told to the compiler. The public
// views satisfy this shape as they are, so nothing changed for them. The file moved from
// `app/[locale]/e/[slug]/` to `src/lib/` for the same reason: a dashboard file importing out of a
// public route folder is a dependency pointing the wrong way.

/** The three fields a "when" needs: the two instants and the zone they are read in. */
export type EventWhenFields = {
  startsAt: string;
  endsAt: string;
  timezone: string;
};

/** A "when" plus a place: what a one-line summary is built from. */
export type EventPlaceFields = EventWhenFields & {
  venueName: string | null;
  address: string | null;
};

/** "jue, 15 jul 2027 · 20:00" or "jue, 15 jul 2027 · 20:00 a vie, 16 jul 2027 · 02:00"; null when unreadable. */
export async function eventWhenText(event: EventWhenFields, locale: string): Promise<string | null> {
  const when = formatEventWhen(event.startsAt, event.endsAt, event.timezone, locale);
  if (when === null) return null;
  const t = await getTranslations({ locale, namespace: "PublicEvent" });
  return when.sameDay
    ? t("whenSameDay", { day: when.startDay, startTime: when.startTime, endTime: when.endTime })
    : t("whenRange", {
        startDay: when.startDay,
        startTime: when.startTime,
        endDay: when.endDay,
        endTime: when.endTime,
      });
}

/**
 * One line for a preview: the when, then the place, joined with " · " — "jue, 15 jul · 20:00 · Club
 * Paraguay". A part that cannot be read is left out rather than printed as a gap; null only when
 * there is neither.
 *
 * The VENUE wins over the address: a preview is two lines long, and "Club Paraguay" tells a reader
 * more than "Av. España 1234". The address is still on the page itself.
 */
export async function eventSummaryLine(event: EventPlaceFields, locale: string): Promise<string | null> {
  const when = await eventWhenText(event, locale);
  const place = event.venueName ?? event.address;
  if (place === null) return when;
  return when === null ? place : `${when} · ${place}`;
}
