"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { AUDIT_PAGE_SIZE, type AuditLogEntry } from "@/lib/audit-log";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { loadMoreAudit } from "./actions";
import type { AuditMoreState } from "./types";

const IDLE: AuditMoreState = { status: "idle" };

// The audit trail's list (2.9 Part 6, FRD-07): the page's first 50 rows, then "cargar más" —
// one page per press, fetched by the action and APPENDED here, because the trail is what the
// organizer is reading and a press that replaced it with the next page would lose their place.
// The press carries the last row's id as the cursor; a full batch came back means there may be
// more (the door's own LIMIT is the rule, pinned both ways by audit-log-sql.test.ts).
//
// WHAT A ROW SAYS: the dotted action word, the log's own vocabulary (order.approved,
// member.removed…) — never translated, because the trail is what HAPPENED, in the one spelling
// the doors wrote; the time, in the event's timezone like every organizer screen; the actor's
// e-mail, or "el sistema" for the jobs; and the metadata's KEYS — the changed field names,
// never their values. The door itself refuses to hand values over, so this render cannot leak
// one by mistake.
export function AuditList({
  initialEntries,
  orgId,
  eventId,
  timeZone,
  locale,
}: {
  /** The page's first read; the list owns it from here. */
  initialEntries: readonly AuditLogEntry[];
  orgId: string;
  eventId: string;
  timeZone: string;
  locale: string;
}) {
  const t = useTranslations("Audit");
  const [entries, setEntries] = useState<readonly AuditLogEntry[]>(initialEntries);
  const [state, formAction, pending] = useActionState(
    async (previous: AuditMoreState, formData: FormData): Promise<AuditMoreState> => {
      const result = await loadMoreAudit(previous, formData);
      // The accumulation lives here, not in the action: the action answers one page, and what
      // the organizer already read stays on screen whatever the next page says.
      if (result.status === "more") setEntries((current) => [...current, ...result.entries]);
      return result;
    },
    IDLE,
  );

  // Whether another press is worth drawing: a full batch came back (the first page's, or the
  // last press's). A FAILED press keeps the button — a failure is not the trail's end, and the
  // organizer may retry.
  const hasMore =
    state.status === "more"
      ? state.hasMore
      : state.status === "idle"
        ? initialEntries.length === AUDIT_PAGE_SIZE
        : true;

  return (
    <section className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => {
          // A time that cannot be shown draws no line rather than a wrong one — the same rule
          // as the queue's rows.
          const at = formatSaleInstant(entry.createdAt, timeZone, locale);
          return (
            <li key={entry.id} className="flex flex-col gap-0.5 rounded-xl border border-white/15 p-4">
              <p className="break-all font-mono text-sm">{entry.action}</p>
              {at !== null && <p className="text-sm opacity-70">{at}</p>}
              <p className="break-all text-sm">{entry.actorEmail ?? t("systemActor")}</p>
              {entry.metadataKeys.length > 0 && (
                <p className="break-all text-sm opacity-70">{entry.metadataKeys.join(" · ")}</p>
              )}
            </li>
          );
        })}
      </ul>

      {state.status === "error" && (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      )}

      {hasMore && (
        <form action={formAction}>
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="eventId" value={eventId} />
          {/* The cursor: the last row already shown. A hidden input, the same reset-proof rule
              as every dashboard form. */}
          <input
            type="hidden"
            name="before"
            value={String(entries[entries.length - 1]?.id ?? "")}
          />
          <button
            type="submit"
            disabled={pending}
            className="self-start rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-50"
          >
            {t("loadMore")}
          </button>
        </form>
      )}
    </section>
  );
}
