// What a buyer has picked, before there is an order (ORD-01): how many of each ticket type.
//
// The tickets are chosen on the event page, with a − and a + per type, and checkout opens with
// that choice. Both pages step through the SAME quantities, and the choice travels between them
// in the address, so these rules live here, apart from either page:
//
//   * the quantities a type offers: 0, then every number from its minimum to the most one order
//     may take (`maxSelectable`, already the least of the type's maximum, the stock left and the
//     event's cap). A group-only event starts at two when the minimum is one: a pass of one is
//     not a thing (ORD-19) and the sale would only refuse it;
//   * a step: + from 0 lands on the first of those quantities, − from it lands back on 0;
//   * the address: `?q=<type id>.<quantity>_<type id>.<quantity>`.
//
// What arrives in an address is never trusted: only types that are on sale on the page that
// reads it count, and a quantity outside what the type offers NOW is moved to the nearest one it
// does offer (the stock may have moved between the two pages). The order itself is still
// re-checked by the action and by create_order under its locks.

/** What these rules need to know about a type. `PublicTicketTypeView` has all three. */
export type PickableType = { id: string; minPerOrder: number; maxSelectable: number };

export type Picks = Readonly<Record<string, number>>;

/** The name of the address parameter that carries the picks into checkout. */
export const PICKS_PARAM = "q";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The smallest quantity above zero a buyer may take of a type. */
export function firstQuantity(type: PickableType, allowSeparate: boolean): number {
  return allowSeparate ? type.minPerOrder : Math.max(2, type.minPerOrder);
}

/** 0 and every quantity from the type's first one to the most one order may take. */
export function quantityOptions(type: PickableType, allowSeparate: boolean): number[] {
  const options: number[] = [0];
  for (let value = firstQuantity(type, allowSeparate); value <= type.maxSelectable; value += 1) {
    options.push(value);
  }
  return options;
}

/**
 * The quantity one press of − (`-1`) or + (`1`) leads to. It never leaves what the type offers:
 * at either end the same quantity comes back, which is how a caller knows a button has nowhere
 * to go. A current quantity the type does not offer (it never should) is treated as the nearest
 * one below it.
 */
export function stepQuantity(type: PickableType, allowSeparate: boolean, current: number, by: -1 | 1): number {
  const options = quantityOptions(type, allowSeparate);
  let index = 0;
  for (let position = 0; position < options.length; position += 1) {
    if ((options[position] ?? 0) <= current) index = position;
  }
  const next = Math.min(options.length - 1, Math.max(0, index + by));
  return options[next] ?? 0;
}

/** The picks as they travel in an address. Types with nothing picked are left out. */
export function encodePicks(picks: Picks): string {
  return Object.entries(picks)
    .filter(([id, quantity]) => UUID.test(id) && Number.isSafeInteger(quantity) && quantity > 0)
    .map(([id, quantity]) => `${id}.${quantity}`)
    .join("_");
}

/**
 * The picks an address carried, cleaned against the types on sale on this page. Unknown types,
 * repeated types and anything that is not `<id>.<whole number above zero>` are dropped; a
 * quantity the type does not offer now becomes the nearest one it does (never zero: the buyer
 * did pick it, and a type that offers nothing above zero is dropped instead).
 */
export function readPicks(raw: unknown, types: readonly PickableType[], allowSeparate: boolean): Record<string, number> {
  const picks: Record<string, number> = {};
  if (typeof raw !== "string" || raw.length > 2000) return picks;
  const byId = new Map(types.map((type) => [type.id, type]));
  for (const part of raw.split("_")) {
    const match = /^([0-9a-f-]{36})\.([1-9][0-9]{0,3})$/.exec(part.toLowerCase());
    if (match === null) continue;
    const [, id = "", count = ""] = match;
    const type = byId.get(id);
    if (type === undefined || picks[id] !== undefined) continue;
    const options = quantityOptions(type, allowSeparate).filter((option) => option > 0);
    const first = options[0];
    const last = options[options.length - 1];
    if (first === undefined || last === undefined) continue;
    picks[id] = Math.min(last, Math.max(first, Number(count)));
  }
  return picks;
}

/** A path with the picks added to its query; unchanged when nothing is picked. */
export function withPicks(path: string, picks: Picks): string {
  const encoded = encodePicks(picks);
  if (encoded === "") return path;
  return `${path}${path.includes("?") ? "&" : "?"}${PICKS_PARAM}=${encoded}`;
}

/** How many entries the picks hold in all. */
export function pickedEntries(picks: Picks): number {
  return Object.values(picks).reduce((sum, quantity) => sum + (quantity > 0 ? quantity : 0), 0);
}
