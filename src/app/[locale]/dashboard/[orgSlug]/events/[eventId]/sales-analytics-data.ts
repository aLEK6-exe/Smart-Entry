import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";
import { isUuid } from "@/lib/encoding";
import { ORDER_STATUSES, type OrderStatus } from "@/lib/order-status";
import { currencyExponent } from "@/lib/ticket-types";

type SalesTotals = {
  entries_sold: number;
  qr_issued: number;
  group_passes: number;
  revenue_minor: string;
};

type SalesGroup = { orders: number; entries_sold: number; revenue_minor: string };
type DailySales = SalesGroup & { day: string };
type PromoterSales = SalesGroup & { id: string | null; code: string | null; email: string | null };
type TicketTypeSales = { id: string; name: string; entries_sold: number; capacity: number; stock_left: number };

type SalesAnalyticsData = {
  currency: string;
  timezone: string;
  orders_by_status: Record<OrderStatus, number>;
  totals: SalesTotals;
  by_type: TicketTypeSales[];
  by_day: DailySales[];
  by_rrpp: PromoterSales[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && isUuid(value);
}

function isMinorAmount(value: unknown): value is string {
  return typeof value === "string" && /^\d+$/.test(value);
}

function isNullableText(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.trim() !== "");
}

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSalesGroup(value: unknown): value is SalesGroup & Record<string, unknown> {
  return isRecord(value) && isCount(value.orders) &&
    isCount(value.entries_sold) && isMinorAmount(value.revenue_minor);
}

function isDailySales(value: unknown): value is DailySales {
  return isSalesGroup(value) && isDay(value.day);
}

function isPromoterSales(value: unknown): value is PromoterSales {
  return isSalesGroup(value) && (value.id === null || isId(value.id)) &&
    isNullableText(value.code) && isNullableText(value.email);
}

function isTicketTypeSales(value: unknown): value is TicketTypeSales {
  return isRecord(value) && isId(value.id) && typeof value.name === "string" && value.name !== "" &&
    isCount(value.entries_sold) && isCount(value.capacity) && isCount(value.stock_left);
}

function isSalesTotals(value: unknown): value is SalesTotals {
  return isRecord(value) && isCount(value.entries_sold) && isCount(value.qr_issued) &&
    isCount(value.group_passes) && isMinorAmount(value.revenue_minor);
}

function isOrderStatusCounts(value: unknown): value is Record<OrderStatus, number> {
  return isRecord(value) && ORDER_STATUSES.every((status) => isCount(value[status]));
}

export function readSalesAnalytics(value: unknown): SalesAnalyticsData | null {
  if (!isRecord(value)) return null;
  const { currency, timezone, orders_by_status, totals, by_type, by_day, by_rrpp } = value;
  if (
    typeof currency !== "string" || currencyExponent(currency) === null ||
    typeof timezone !== "string" || timezone === "" ||
    !isOrderStatusCounts(orders_by_status) || !isSalesTotals(totals) ||
    !Array.isArray(by_type) || !by_type.every(isTicketTypeSales) ||
    !Array.isArray(by_day) || !by_day.every(isDailySales) ||
    !Array.isArray(by_rrpp) || !by_rrpp.every(isPromoterSales)
  ) return null;

  return { currency, timezone, orders_by_status, totals, by_type, by_day, by_rrpp };
}

/**
 * A minor-unit total as money text ("USD 1,250.00"). The amount stays an exact decimal string
 * all the way into Intl, so a total above Number.MAX_SAFE_INTEGER keeps its cents.
 */
export function formatMinorTotal(minor: string, currency: string, locale: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === null) return `${minor} ${currency}`;
  const decimal = `${minor}e-${exponent}` as `${number}`;
  return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code" }).format(decimal);
}

// Wrapped in React's cache: the overview page reads the sales for its cards and its chart, and
// the SalesAnalytics section below it reads them again. Within one request, with the same
// client, that is one call to the database.
export const loadSalesAnalytics = cache(async (supabase: SupabaseClient, eventId: string) => {
  const { data, error } = await supabase.rpc("get_event_sales_analytics", { p_event: eventId });
  return error ? null : readSalesAnalytics(data);
});
