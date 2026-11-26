import "server-only";

import type { PostgrestResponse, SupabaseClient } from "@supabase/supabase-js";
import { isOrderStatus, ORDER_STATUSES, type OrderStatus } from "@/lib/order-status";

const PAGE_SIZE = 500;

type ItemRow = { id: string; ticket_type: string; quantity: number };
type OrderRow = {
  id: string;
  reference: string;
  buyer_name: string;
  status: string;
  created_at: string;
  rrpp_order_items: ItemRow[];
};

type SaleItem = { id: string; ticketType: string; quantity: number };
type SaleOrder = {
  id: string;
  reference: string;
  buyerName: string;
  status: OrderStatus;
  items: SaleItem[];
};

type RrppSales = { orders: SaleOrder[]; entriesByStatus: Record<OrderStatus, number> };

export async function loadRrppSales(
  supabase: SupabaseClient,
  eventId: string,
): Promise<RrppSales | null> {
  const rows: OrderRow[] = [];
  let after: string | null = null;

  for (;;) {
    // Embedding the item view gives each order and its lines the same database snapshot.
    // Both projections enforce active RRPP ownership for this signed-in client.
    const query = supabase.from("rrpp_orders")
      .select("id, reference, buyer_name, status, created_at, rrpp_order_items(id, ticket_type, quantity)")
      .eq("event_id", eventId)
      .order("id")
      .order("id", { referencedTable: "rrpp_order_items" })
      .limit(PAGE_SIZE);
    const page: PostgrestResponse<OrderRow> = await (after === null ? query : query.gt("id", after))
      .overrideTypes<OrderRow[], { merge: false }>();
    if (page.error) return null;
    const data: OrderRow[] = page.data;

    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    const next: string | undefined = data.at(-1)?.id;
    if (!next || next === after) return null;
    after = next;
  }

  const entriesByStatus = Object.fromEntries(
    ORDER_STATUSES.map((status) => [status, 0]),
  ) as Record<OrderStatus, number>;
  const orders: SaleOrder[] = [];

  rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
  for (const row of rows) {
    const status = row.status;
    if (!isOrderStatus(status) || !Array.isArray(row.rrpp_order_items)) return null;
    const items = row.rrpp_order_items.map((item) => ({
      id: item.id,
      ticketType: item.ticket_type,
      quantity: item.quantity,
    }));
    entriesByStatus[status] += items.reduce((total, item) => total + item.quantity, 0);
    orders.push({ id: row.id, reference: row.reference, buyerName: row.buyer_name, status, items });
  }

  return { orders, entriesByStatus };
}
