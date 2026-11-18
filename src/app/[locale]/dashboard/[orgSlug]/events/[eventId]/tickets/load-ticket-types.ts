import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ticketTypeOptionsFromRow,
  type TicketTypeOptionsRow,
  type TicketTypeOptionsView,
} from "@/lib/ticket-type-options";
import { ticketTypeFromRow, type TicketTypeRow, type TicketTypeView } from "@/lib/ticket-types";

// One line of the list: a ticket type the page can show, or a row it cannot read (by either
// helper: the four fields of 1.11 or the options and is_active of 1.12). An unreadable row stays in
// the list (in its place) so the page can say so instead of dropping it in silence.
export type TicketTypeListItem =
  | { readable: true; ticketType: TicketTypeView; options: TicketTypeOptionsView }
  | { readable: false };

// The ticket types of ONE event, exactly as row-level security returns them (owners and managers
// read all of them; this page is only opened by those two roles). Ordered by sort_order and then
// created_at, so the order is the same every time the page is opened.
//
// Returns null when the list could not be loaded, so the page can say so. An empty list would look
// like "there are no ticket types" and could be mistaken for the truth.
export async function loadTicketTypes(
  supabase: SupabaseClient,
  eventId: string,
): Promise<TicketTypeListItem[] | null> {
  const { data, error } = await supabase
    .from("ticket_types")
    .select(
      "id, name, description, price_minor, quantity, sale_starts_at, sale_ends_at, min_per_order, max_per_order, visibility, perk_label, is_active",
    )
    .eq("event_id", eventId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !Array.isArray(data)) return null;

  return (data as (TicketTypeRow & TicketTypeOptionsRow)[]).map((row) => {
    const ticketType = ticketTypeFromRow(row);
    const options = ticketTypeOptionsFromRow(row);
    return ticketType && options
      ? { readable: true, ticketType, options }
      : { readable: false };
  });
}
