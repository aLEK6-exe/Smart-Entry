// The event pack's pure half (3.2 Part 2): the types and readEventPack(text), the skeptical
// ALL-OR-NOTHING reader of what the database door `public.get_event_pack` returns
// (supabase/migrations/20261201120000_event_pack.sql — the door's header is the spec of the
// wire shape; this file is the spec of the client shape).
//
// WHY SO STRICT: the pack is stored as raw TEXT in IndexedDB (scan-db.ts's packs store) and
// read back later, possibly months later, possibly after a write was cut short by a dying
// battery. 3.3's offline decision will trust what this reader hands it. A pack this reader
// cannot vouch for — a bad id, a clock that is not a clock, one ticket with a fractional
// allowance — reads as NO pack, never half a pack (the readAuditLogRows rule): the Setup tab
// then shows "no pack saved" and asks for a new download, instead of letting the door work
// from a corrupted list.
//
// The pack is FORMAT-VERSIONED (SCN-16 starts here): version is an integer and only
// EVENT_PACK_VERSION is readable. A pack from a newer format reads as no pack, so an old
// scanner can never silently misread a new shape. SCN-16's tamper SIGNATURE over the pack is
// an S and still waits (3.2 Part 1's DECISION 3) — this reader checks shape, not provenance.

/** The one pack format this build reads. Bump when the wire shape changes. */
export const EVENT_PACK_VERSION = 1;

/** The signing_keys ring, ALL rows: a retired key still verifies the tickets it signed. */
export type EventPackKey = {
  kid: number;
  publicKey: string;
  status: "active" | "retired" | "revoked";
};

export type EventPackType = {
  id: string;
  name: string;
  perk: string | null;
};

export type EventPackTicket = {
  id: string;
  order: string;
  /** The order's HUMAN reference (orders.reference) — 3.5's manual lookup handle, the word
   *  staff read off a buyer's e-mail. Null on packs downloaded before 3.5: the door started
   *  shipping it in the 20261203120000 re-creation, and an old pack honestly finds nothing
   * until a re-Prepare. No version bump: the format tolerates one optional string. */
  orderRef: string | null;
  type: string;
  holder: string;
  /** The allowance, fixed at issue and signed into the QR. */
  entries: number;
  /** tickets.entries_used: the maintained truth 3.4's sync keeps (0 in today's packs). */
  used: number;
  /** The revocation list IS tickets.status (2.9's decision): voided tickets ride the list. */
  voided: boolean;
};

/** One admission so far (entries > 0 only; rejected reads never ship). */
export type EventPackScan = {
  /** Null is possible: the door ships entries > 0, and a manual admission may name no ticket. */
  ticket: string | null;
  entries: number;
  at: string;
  gate: string | null;
  /** The staff member's e-mail, joined from auth.users at read time; null when the user is gone. */
  staff: string | null;
  /** The scan's own id. The PACK door's rows carry none, but a pack that has MERGED a 3.4
   *  delta keeps the ids the delta shipped (dedupe by scan id is the merge's own rule), and
   *  this reader preserves them so the next merge dedupes exactly. */
  id?: string;
};

export type EventPackEvent = {
  id: string;
  org: string;
  orgName: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
};

// SCN-14: a reversal references the original admission; its entry count is
// derived from that admission, never trusted as a separate input.
export type EventPackReversal = {
  id: string;
  scanId: string;
  at: string;
};

export type EventPack = {
  version: number;
  /** The pack's clock: server time of the download. */
  createdAt: string;
  event: EventPackEvent;
  keys: EventPackKey[];
  types: EventPackType[];
  tickets: EventPackTicket[];
  scans: EventPackScan[];
  /** SCN-14: required in version 2 packs; absent on legacy version 1 packs. */
  reversals?: EventPackReversal[];
};

// The same shape every skeptical reader in this project uses for ids.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KEY_STATUSES: readonly string[] = ["active", "retired", "revoked"];

function isOneLine(value: string): boolean {
  return !value.includes("\n") && !value.includes("\r");
}

function readWord(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || !isOneLine(value)) return null;
  return value;
}

function readUuid(value: unknown): string | null {
  if (typeof value !== "string" || !UUID.test(value)) return null;
  return value;
}

/** A uuid, or null where the door's own column allows null (scans.ticket). */
function readUuidOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  const uuid = readUuid(value);
  return uuid === null ? undefined : uuid;
}

/** ISO text that really is a clock reading. */
function readInstant(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || Number.isNaN(Date.parse(value))) return null;
  return value;
}

function readInteger(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    return null;
  }
  return value;
}

/** A one-line string, or null where the door's own column allows null (perk, gate, staff). */
function readWordOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  const word = readWord(value);
  return word === null ? undefined : word;
}

function readKey(row: unknown): EventPackKey | null {
  if (typeof row !== "object" || row === null) return null;
  const record = row as Record<string, unknown>;
  // tickets.kid is a smallint 1..255; the ring shares that range.
  const kid = readIntegerKid(record.kid);
  const publicKey = readWord(record.public_key);
  const status = readWord(record.status);
  if (kid === null || publicKey === null || status === null || !KEY_STATUSES.includes(status)) {
    return null;
  }
  return { kid, publicKey, status: status as EventPackKey["status"] };
}

function readIntegerKid(value: unknown): number | null {
  return readInteger(value, 1, 255);
}

function readType(row: unknown): EventPackType | null {
  if (typeof row !== "object" || row === null) return null;
  const record = row as Record<string, unknown>;
  const id = readUuid(record.id);
  const name = readWord(record.name);
  const perk = readWordOrNull(record.perk);
  if (id === null || name === null || perk === undefined) return null;
  return { id, name, perk };
}

/** The ticket row reader, shared with 3.4's delta answer (its tickets ship the pack's own
 *  shape): one reader, one scepticism. */
export function readTicket(row: unknown): EventPackTicket | null {
  if (typeof row !== "object" || row === null) return null;
  const record = row as Record<string, unknown>;
  const id = readUuid(record.id);
  const order = readUuid(record.order);
  // 3.5's optional handle: ABSENT reads null too (a pack downloaded before 3.5 never carried
  // the field — the honest nothing, not a failed read); PRESENT, it must be null or a
  // one-line word — anything else is not this door's shape.
  let orderRef: string | null;
  if (record.order_ref === undefined) {
    orderRef = null;
  } else {
    const ref = readWordOrNull(record.order_ref);
    if (ref === undefined) return null;
    orderRef = ref;
  }
  const type = readUuid(record.type);
  const holder = readWord(record.holder);
  // The checks of the tickets table, mirrored: entries 1..10000, entries_used >= 0.
  const entries = readInteger(record.entries, 1, 10000);
  const used = readInteger(record.used, 0, Number.MAX_SAFE_INTEGER);
  if (
    id === null ||
    order === null ||
    type === null ||
    holder === null ||
    entries === null ||
    used === null ||
    typeof record.voided !== "boolean"
  ) {
    return null;
  }
  return { id, order, orderRef, type, holder, entries, used, voided: record.voided };
}

export function readScan(row: unknown): EventPackScan | null {
  if (typeof row !== "object" || row === null) return null;
  const record = row as Record<string, unknown>;
  const ticket = readUuidOrNull(record.ticket);
  // The door ships only entries > 0; a 0 here means the answer is not from this door.
  const entries = readInteger(record.entries, 1, 10000);
  const at = readInstant(record.at);
  const gate = readWordOrNull(record.gate);
  const staff = readWordOrNull(record.staff);
  // The optional scan id: absent on the pack door's own rows, a uuid on a merged delta row.
  // Anything else means the row is not this door's shape — the whole read fails.
  let id: string | undefined;
  if (record.id !== undefined) {
    const readId = readUuid(record.id);
    if (readId === null) return null;
    id = readId;
  }
  if (ticket === undefined || entries === null || at === null || gate === undefined || staff === undefined) {
    return null;
  }
  return id === undefined ? { ticket, entries, at, gate, staff } : { ticket, entries, at, gate, staff, id };
}

/** SCN-14: reads one reversal in the server's wire format. */
export function readReversal(row: unknown): EventPackReversal | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  const id = readUuid(record.id);
  const scanId = readUuid(record.scan_id);
  const at = readInstant(record.at);
  if (id === null || scanId === null || at === null) return null;
  if (id !== id.toLowerCase() || scanId !== scanId.toLowerCase() || id === scanId) return null;
  return { id, scanId, at };
}

/** Version 2 requires unique admission ids and exactly one reversal per admission. */
export function validReversalLedger(scans: readonly EventPackScan[], reversals: readonly EventPackReversal[]): boolean {
  const admissions = new Map<string, EventPackScan>();
  for (const scan of scans) {
    if (scan.id === undefined || readUuid(scan.id) === null || scan.id !== scan.id.toLowerCase() || admissions.has(scan.id)) return false;
    admissions.set(scan.id, scan);
  }
  const reversalIds = new Set<string>();
  const reversedAdmissions = new Set<string>();
  for (const reversal of reversals) {
    const admission = admissions.get(reversal.scanId);
    if (admission === undefined || admission.ticket === null) return false;
    if (admissions.has(reversal.id) || reversalIds.has(reversal.id) || reversedAdmissions.has(reversal.scanId)) return false;
    reversalIds.add(reversal.id);
    reversedAdmissions.add(reversal.scanId);
  }
  return true;
}

function readEvent(row: unknown): EventPackEvent | null {
  if (typeof row !== "object" || row === null) return null;
  const record = row as Record<string, unknown>;
  const id = readUuid(record.id);
  const org = readUuid(record.org);
  const orgName = readWord(record.org_name);
  const title = readWord(record.title);
  const startsAt = readInstant(record.starts_at);
  const endsAt = readInstant(record.ends_at);
  const timezone = readWord(record.timezone);
  if (
    id === null ||
    org === null ||
    orgName === null ||
    title === null ||
    startsAt === null ||
    endsAt === null ||
    timezone === null
  ) {
    return null;
  }
  return { id, org, orgName, title, startsAt, endsAt, timezone };
}

function readList<Row>(rows: unknown, readRow: (row: unknown) => Row | null): Row[] | null {
  if (!Array.isArray(rows)) return null;
  const list: Row[] = [];
  for (const row of rows) {
    const read = readRow(row);
    if (read === null) return null;
    list.push(read);
  }
  return list;
}

/**
 * Reads a pack from its stored TEXT, ALL-OR-NOTHING: null when the text is not JSON, the shape
 * is not the door's, the format version is not this build's, or ANY row of any list cannot be
 * vouched for — a corrupted pack reads as "no pack", never half a pack.
 */
export function readEventPack(text: string): EventPack | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;

  if (record.version !== EVENT_PACK_VERSION && record.version !== 2) return null;
  const version = record.version;
  if (version === 1 && record.reversals !== undefined) return null;
  const createdAt = readInstant(record.created_at);
  const event = readEvent(record.event);
  const keys = readList(record.keys, readKey);
  const types = readList(record.types, readType);
  const tickets = readList(record.tickets, readTicket);
  const scans = readList(record.scans, readScan);
  if (
    createdAt === null ||
    event === null ||
    keys === null ||
    types === null ||
    tickets === null ||
    scans === null
  ) {
    return null;
  }
  if (version === 1) {
    return { version, createdAt, event, keys, types, tickets, scans };
  }

  const reversals = readList(record.reversals, readReversal);
  if (reversals === null || !validReversalLedger(scans, reversals)) {
    return null;
  }

  return { version, createdAt, event, keys, types, tickets, scans, reversals };
}

/**
 * Writes a pack back into the door's WIRE shape, the exact inverse of readEventPack. The
 * stored pack must stay the door's own text format (3.2's rule: raw text, the skeptical
 * reader is the only interpreter), so 3.4's merge — which works on the parsed pack and
 * hands the result to savePack — goes back through this writer: one format, one reader,
 * one writer. Scan ids ride when present (a merged pack keeps them for the next dedupe), and
 * order_ref rides as null when a pre-3.5 pack never had it (an old pack's honest nothing is
 * preserved through the merge, never invented).
 */
export function writeEventPack(pack: EventPack): string {
  return JSON.stringify({
    version: pack.version,
    ...(pack.version === 2 ? {
      reversals: pack.reversals?.map((reversal) => ({
        id: reversal.id,
        scan_id: reversal.scanId,
        at: reversal.at,
      })),
    } : {}),
    created_at: pack.createdAt,
    event: {
      id: pack.event.id,
      org: pack.event.org,
      org_name: pack.event.orgName,
      title: pack.event.title,
      starts_at: pack.event.startsAt,
      ends_at: pack.event.endsAt,
      timezone: pack.event.timezone,
    },
    keys: pack.keys.map((key) => ({ kid: key.kid, public_key: key.publicKey, status: key.status })),
    types: pack.types.map((type) => ({ id: type.id, name: type.name, perk: type.perk })),
    tickets: pack.tickets.map((ticket) => ({
      id: ticket.id,
      order: ticket.order,
      order_ref: ticket.orderRef,
      type: ticket.type,
      holder: ticket.holder,
      entries: ticket.entries,
      used: ticket.used,
      voided: ticket.voided,
    })),
    scans: pack.scans.map((scan) =>
      scan.id === undefined
        ? { ticket: scan.ticket, entries: scan.entries, at: scan.at, gate: scan.gate, staff: scan.staff }
        : { id: scan.id, ticket: scan.ticket, entries: scan.entries, at: scan.at, gate: scan.gate, staff: scan.staff },
    ),
  });
}
