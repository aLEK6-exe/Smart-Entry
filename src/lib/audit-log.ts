// The audit view's pure half (step 2.9 Part 6, FRD-07): reading what the database door
// `public.list_audit_log` (supabase/migrations/20261130120000_list_audit_log.sql — the spec)
// returns, into the rows the per-event page shows. Pure rules, no I/O, testable without a
// server — the same division as review-queue.ts beside the queue's read.
//
// WHAT THE DOOR OWNS (the migration header is its spec; audit-log-sql.test.ts pins that this
// file and it agree): the gate (the audit read policy's own set — platform admin or ORG-level
// owner/manager), the page (50 rows, newest first, the id cursor `p_before`), the actor's
// e-mail (joined from auth.users at read time, never stored — the log is append-only), and the
// metadata's shape: THE KEYS ONLY, sorted, never the values ("the log's rule since 1.7" — what
// changed is the organizer's business; the values it changed between live in the tables and in
// the doors' words, and the door itself refuses to hand them over, so no render can leak one).
//
// The page's own rule, mirrored here: ALL-OR-NOTHING. A trail the organizer may act on must
// never be a trail that quietly dropped a row — a row this reader cannot vouch for reads as a
// failed load, the same silence the queue gives a row it cannot name.

/** One page of the trail, in rows. The door's own LIMIT; the page's "cargar más" shows while a
 * full page came back, and audit-log-sql.test.ts pins this against the migration's `limit 50`. */
export const AUDIT_PAGE_SIZE = 50;

/** One row of the event's audit trail, as the page shows it. */
export type AuditLogEntry = {
  /** audit_log.id — the cursor: the next page's p_before carries the last row's id. */
  id: number;
  /** ISO text; the page formats it in the event's timezone. */
  createdAt: string;
  /** The actor's e-mail, joined at read time; null is the system (the jobs, the platform). */
  actorEmail: string | null;
  /** The log's own vocabulary, dotted: order.approved, member.removed, event.published… */
  action: string;
  /** The entity the action names — redundant with the action's own first word, kept whole. */
  entity: string;
  /** The row the action touched, when it touched one. */
  entityId: string | null;
  /** The metadata's KEYS, sorted by the door: the changed field names, never their values. */
  metadataKeys: readonly string[];
};

// The same shape every skeptical reader in this project uses for ids.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isOneLine(value: string): boolean {
  return !value.includes("\n") && !value.includes("\r");
}

function readWord(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || !isOneLine(value)) return null;
  return value;
}

/**
 * Reads list_audit_log's rows, ALL-OR-NOTHING: null when the answer is not an array or ANY row
 * cannot be vouched for (a bad id, a clock that is not a clock, an action that is not one line)
 * — the page then says it could not load, because a trail with a hole in it is a lie. The
 * metadata keys arrive sorted from the door; they are only checked, never re-summarized.
 */
export function readAuditLogRows(rows: unknown): AuditLogEntry[] | null {
  if (!Array.isArray(rows)) return null;
  const entries: AuditLogEntry[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const record = row as Record<string, unknown>;

    const id = record.audit_id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) return null;

    const createdAt = record.audit_created_at;
    if (typeof createdAt !== "string" || createdAt === "" || Number.isNaN(Date.parse(createdAt))) {
      return null;
    }

    const actorEmail = record.audit_actor_email;
    if (typeof actorEmail !== "string" && actorEmail !== null) return null;
    if (typeof actorEmail === "string" && (actorEmail === "" || !isOneLine(actorEmail))) return null;

    const action = readWord(record.audit_action);
    if (action === null) return null;
    const entity = readWord(record.audit_entity);
    if (entity === null) return null;

    const entityId = record.audit_entity_id;
    if (typeof entityId !== "string" && entityId !== null) return null;
    if (typeof entityId === "string" && !UUID.test(entityId)) return null;

    const rawKeys = record.audit_metadata_keys;
    if (!Array.isArray(rawKeys)) return null;
    const metadataKeys: string[] = [];
    for (const key of rawKeys) {
      const word = readWord(key);
      if (word === null) return null;
      metadataKeys.push(word);
    }

    entries.push({ id, createdAt, actorEmail, action, entity, entityId, metadataKeys });
  }
  return entries;
}
