"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Surface } from "@/components/ui/surface";
import { AUDIT_PAGE_SIZE, type AuditLogEntry } from "@/lib/audit-log";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { loadMoreAudit } from "./actions";
import type { AuditMoreState } from "./types";

const IDLE: AuditMoreState = { status: "idle" };

// A formatted instant ends with its zone ("… 6:39 PM GMT-3"). Where the line is too narrow for
// all of it (a phone), it breaks before the zone, never inside it.
function Instant({ text }: { text: string }) {
  const cut = text.lastIndexOf(" ");
  if (cut === -1) return <span className="whitespace-nowrap">{text}</span>;
  return (
    <>
      <span className="whitespace-nowrap">{text.slice(0, cut)}</span>{" "}
      <span className="whitespace-nowrap">{text.slice(cut + 1)}</span>
    </>
  );
}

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

  // A table on desktop, labeled rows on phone (DataTable). The changed keys sit under the action
  // word they belong to, so the table stays three columns wide and fits beside the sidebar.
  return (
    <div className="flex flex-col gap-4">
      <Surface as="section" padded={false} className="overflow-hidden">
        <DataTable
          caption={t("title")}
          columns={[
            { key: "when", header: t("when") },
            { key: "action", header: t("action") },
            { key: "actor", header: t("actor") },
          ]}
          rows={entries.map((entry) => {
            // A time that cannot be shown draws no line rather than a wrong one — the same rule
            // as the queue's rows.
            const at = formatSaleInstant(entry.createdAt, timeZone, locale);
            return {
              key: String(entry.id),
              cells: {
                when: at === null ? null : <Instant text={at} />,
                action: (
                  <>
                    <span className="block font-mono">{entry.action}</span>
                    {entry.metadataKeys.length > 0 && (
                      <span className="block text-fg-muted">{entry.metadataKeys.join(" · ")}</span>
                    )}
                  </>
                ),
                actor: entry.actorEmail ?? t("systemActor"),
              },
            };
          })}
        />
      </Surface>

      {state.status === "error" && (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      )}

      {hasMore && (
        <form action={formAction} className="flex flex-col">
          <input type="hidden" name="orgId" value={orgId} />
          <input type="hidden" name="eventId" value={eventId} />
          {/* The cursor: the last row already shown. A hidden input, the same reset-proof rule
              as every dashboard form. */}
          <input
            type="hidden"
            name="before"
            value={String(entries[entries.length - 1]?.id ?? "")}
          />
          <Button type="submit" variant="secondary" loading={pending} className="w-full sm:w-auto sm:self-start">
            {t("loadMore")}
          </Button>
        </form>
      )}
    </div>
  );
}
