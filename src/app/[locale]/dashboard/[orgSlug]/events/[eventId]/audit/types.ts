import type { AuditLogEntry } from "@/lib/audit-log";

/**
 * The "cargar más" action's answer (2.9 Part 6). The action never re-sends what the page
 * already holds — the client list accumulates — so this is one page at a time: the entries of
 * the batch just fetched, whether a FULL batch came back (there may be more), or a failure the
 * list shows without losing anything it already drew.
 */
export type AuditMoreState =
  | { status: "idle" }
  | { status: "more"; entries: readonly AuditLogEntry[]; hasMore: boolean }
  | { status: "error" };
