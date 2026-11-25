import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/encoding";
import { isOrderStatus } from "@/lib/order-status";
import { readTicketExportRows, type TicketExportRow } from "@/lib/scan-report";

const PAGE_SIZE = 500;

export function spreadsheetText(value: string): string {
  return /^[=+\-@＝＋－＠]/.test(value.trimStart()) || /^[\t\n\r]/.test(value)
    ? `'${value}`
    : value;
}

export async function loadTicketRows(supabase: SupabaseClient, eventId: string): Promise<TicketExportRow[] | null> {
  const rows: TicketExportRow[] = [];
  let after: string | null = null;
  for (;;) {
    const query = supabase.from("tickets")
      .select("id, holder_name, entries, entries_used, over_limit, status, orders ( reference ), ticket_types ( name )")
      .eq("event_id", eventId).order("id").limit(PAGE_SIZE);
    const result: { data: unknown; error: unknown } = await (after === null ? query : query.gt("id", after));
    const read = result.error ? null : readTicketExportRows(result.data);
    if (read === null) return null;
    rows.push(...read);
    if (read.length < PAGE_SIZE) return rows;
    const next: string | undefined = read.at(-1)?.id;
    if (next === undefined || next === after) return null;
    after = next;
  }
}

export async function loadOrderRows(supabase: SupabaseClient, eventId: string): Promise<string[][] | null> {
  const rows = [["reference", "buyer", "status", "source", "entries", "total_minor", "currency",
    "rrpp_membership_id", "created_at", "reviewed_at"]];
  let after: string | null = null;
  for (;;) {
    const query = supabase.from("orders")
      .select("id, reference, buyer_name, status, source, total_minor, currency, rrpp_membership_id, created_at, reviewed_at, order_items(quantity)")
      .eq("event_id", eventId).order("id").limit(PAGE_SIZE);
    const result: { data: unknown; error: unknown } = await (after === null ? query : query.gt("id", after));
    if (result.error || !Array.isArray(result.data)) return null;
    const data: unknown[] = result.data;
    for (const value of data) {
      if (typeof value !== "object" || value === null) return null;
      const row = value as Record<string, unknown>;
      if (typeof row.id !== "string" || !isUuid(row.id) || (after !== null && row.id <= after)
        || typeof row.reference !== "string" || typeof row.buyer_name !== "string"
        || !isOrderStatus(row.status) || (row.source !== "buyer" && row.source !== "comp" && row.source !== "cash")
        || typeof row.total_minor !== "number" || !Number.isSafeInteger(row.total_minor) || row.total_minor < 0
        || typeof row.currency !== "string" || !/^[A-Z]{3}$/.test(row.currency)
        || (row.rrpp_membership_id !== null && (typeof row.rrpp_membership_id !== "string" || !isUuid(row.rrpp_membership_id)))
        || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))
        || (row.reviewed_at !== null && (typeof row.reviewed_at !== "string" || !Number.isFinite(Date.parse(row.reviewed_at))))
        || !Array.isArray(row.order_items)) return null;
      let entries = 0;
      for (const item of row.order_items) {
        if (typeof item?.quantity !== "number" || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) return null;
        entries += item.quantity;
      }
      rows.push([
        spreadsheetText(row.reference), spreadsheetText(row.buyer_name), row.status, row.source, String(entries),
        String(row.total_minor), row.currency, row.rrpp_membership_id ?? "", row.created_at, row.reviewed_at ?? "",
      ]);
      after = row.id;
    }
    if (data.length < PAGE_SIZE) return rows;
  }
}
