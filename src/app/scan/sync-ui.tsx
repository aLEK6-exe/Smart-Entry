// The sync surfaces (3.4 Part 2, DECISIONS 7/8): the pending badge (SCN-20), the last-sync
// line and the amber conflict banner (SCN-06's amber "conflict" — sync detects it, offline
// cannot, 3.3's own note ends here). Pure markup and one formatting word each, so the unit
// test renders to a string the way ui.test.ts does; the scanner's own component makes it
// client-side where it is imported.
//
// No counters (SCN-10) — those are 3.5's own strip (counters.tsx + scan-counters.ts); this
// file carries only what sync itself learned.

import type { ConflictTicket } from "@/lib/scan-sync";

/** SCN-20's persistent indicator: the amber chip both tab buttons carry while anything
 *  waits. Renders only a POSITIVE count — the shell decides visibility, the badge never
 *  shows a lying zero. */
export function PendingBadge({ pending }: { pending: number }) {
  return (
    <span
      className="ml-2 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-black"
      aria-label={`${pending} scans pending sync`}
      title={`${pending} scans pending sync`}
    >
      {pending}
    </span>
  );
}

/** The last-sync time (DECISION 7): the door's own clock of the last successful cycle, or
 *  the honest "never" before the first one. */
export function LastSyncLine({ lastSync }: { lastSync: string | null }) {
  return (
    <p className="text-xs opacity-60">
      {lastSync === null ? "Never synced" : `Last sync: ${new Date(lastSync).toLocaleString()}`}
    </p>
  );
}

/** DECISION 8: the ticket's name for the banner — the pack's holder when it knows the
 *  ticket, the short id when it does not. The banner names the ticket either way. */
export function conflictName(ticket: ConflictTicket): string {
  return ticket.holder ?? `${ticket.ticketId.slice(0, 8)}…`;
}

/** The amber banner on the Scan tab: a sync returned over_limit rows belonging to THIS
 *  phone (SCN-06's amber "conflict"). It names each ticket and says the organizers were
 *  alerted (the door's over_admission_alerts row, open until a human resolves it — 3.6's
 *  doors). Nothing was discarded (§6.4: every row stored, none discarded) and this phone's
 *  admissions are still recorded — the two honest lines staff need at a busy door. */
export function ConflictBanner({ conflicts }: { conflicts: readonly ConflictTicket[] }) {
  return (
    <section
      className="flex flex-col gap-1 rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm"
      aria-live="polite"
    >
      <p className="font-semibold">Conflicts detected on sync</p>
      {conflicts.map((ticket) => (
        <p key={ticket.ticketId}>
          {conflictName(ticket)}: this ticket&apos;s entries were exceeded — the organizers were alerted.
        </p>
      ))}
      <p className="opacity-80">This phone&apos;s admissions are still recorded. Nothing was deleted.</p>
    </section>
  );
}
