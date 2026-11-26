import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { toCsv } from "@/lib/csv";
import { isUuid } from "@/lib/encoding";
import { currencyExponent } from "@/lib/ticket-types";

const DISPLAY_PAGE_SIZE = 50;
const RPC_PAGE_SIZE = 500;

export type CommissionRow = {
  orderId: string;
  orderReference: string;
  approvedAt: string;
  entries: number;
  currency: string;
  commissionMinor: string;
  promoterCode: string;
};

async function readCommissionRows(
  supabase: SupabaseClient,
  eventId: string,
  after: string | null,
  limit: number,
): Promise<CommissionRow[] | null> {
  const { data, error } = await supabase.rpc("rrpp_commission_statement", {
    p_event: eventId,
    p_after_order: after,
  }).order("order_id").limit(limit);
  if (error || !Array.isArray(data) || data.length > limit) return null;

  const rows: CommissionRow[] = [];
  let cursor = after;
  for (const item of data) {
    if (item === null || typeof item !== "object") return null;
    const { order_id, order_reference, approved_at, entries, currency, commission_minor, promoter_code } = item;
    if (
      typeof order_id !== "string" || !isUuid(order_id) || (cursor !== null && order_id <= cursor) ||
      typeof order_reference !== "string" || order_reference === "" ||
      typeof approved_at !== "string" || !Number.isFinite(Date.parse(approved_at)) ||
      typeof entries !== "number" || !Number.isSafeInteger(entries) || entries <= 0 ||
      typeof currency !== "string" || currencyExponent(currency) === null ||
      typeof commission_minor !== "string" || !/^\d+$/.test(commission_minor) ||
      typeof promoter_code !== "string" || promoter_code === ""
    ) return null;

    rows.push({
      orderId: order_id,
      orderReference: order_reference,
      approvedAt: approved_at,
      entries,
      currency,
      commissionMinor: commission_minor,
      promoterCode: promoter_code,
    });
    cursor = order_id;
  }
  return rows;
}

export async function loadCommissionPage(
  supabase: SupabaseClient,
  eventId: string,
  after: string | null,
): Promise<{ rows: CommissionRow[]; next: string | null } | null> {
  const result = await readCommissionRows(supabase, eventId, after, DISPLAY_PAGE_SIZE + 1);
  if (result === null) return null;
  const rows = result.slice(0, DISPLAY_PAGE_SIZE);
  return {
    rows,
    next: result.length > DISPLAY_PAGE_SIZE ? (rows.at(-1)?.orderId ?? null) : null,
  };
}

export function commissionTotals(rows: readonly CommissionRow[]): Map<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? BigInt(0)) + BigInt(row.commissionMinor));
  }
  return totals;
}

export function formatCommission(minor: bigint | string, currency: string, locale: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === null) return `${minor} ${currency}`;
  // Intl accepts an exact decimal string, so even totals above Number.MAX_SAFE_INTEGER keep their cents.
  const decimal = `${minor}e-${exponent}` as `${number}`;
  return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code" }).format(decimal);
}

// References and promoter codes are text. A legacy value beginning with a spreadsheet formula
// marker must remain text when opened in a spreadsheet.
function csvText(value: string): string {
  const formula = /^[=+\-@＝＋－＠]/.test(value.trimStart())
    || value.startsWith("\t") || value.startsWith("\r") || value.startsWith("\n");
  return formula ? `'${value}` : value;
}

export async function loadCommissionCsv(supabase: SupabaseClient, eventId: string): Promise<string | null> {
  const csvRows = [[
    "order_id", "order_reference", "approved_at", "entries", "currency", "commission_minor", "promoter_code",
  ]];
  let after: string | null = null;
  for (;;) {
    const page: CommissionRow[] | null = await readCommissionRows(supabase, eventId, after, RPC_PAGE_SIZE);
    if (page === null) return null;
    for (const row of page) {
      csvRows.push([
        row.orderId, csvText(row.orderReference), row.approvedAt, String(row.entries),
        row.currency, row.commissionMinor, csvText(row.promoterCode),
      ]);
    }
    if (page.length < RPC_PAGE_SIZE) return toCsv(csvRows);
    after = page.at(-1)?.orderId ?? null;
  }
}
