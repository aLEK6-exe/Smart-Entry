"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { acknowledgeAlert, resolveAlert } from "./actions";
import type { AlertActionState } from "./types";

const IDLE: AlertActionState = { status: "idle" };

// The alert lifecycle's presses (3.6 Part 2, RPT-09): Acknowledge (open → acknowledged) and
// Resolve (open OR acknowledged → resolved — sibling presses, so a one-entry excess at a small
// door never forces a fake acknowledge first), each with the MANDATORY note in a disclosure,
// the rejection reason's own shape. The textarea's own `required` stops an empty send in the
// browser; the action cleans and re-checks anyway, and the database is the referee. No
// maxLength on purpose: the honest limit is counted in code points, which the attribute does
// not count.
//
// Neither press is destructive (both are a human closing a loop), so neither wears the danger
// button: the opener is a secondary button and the send is the form's one primary.
//
// Stale presses (alert_not_open, alert_not_found) keep the row on screen so the message can be
// read, and the row re-reads by hand with a button (router.refresh), never automatically — the
// review controls' own shape for an already-reviewed order.

/** The message under a failed press. A refused note is the field's own error, shown under the
 *  textarea, so it is not repeated here. */
function ErrorNote({ state }: { state: AlertActionState }) {
  const t = useTranslations("ScanReport");
  const router = useRouter();
  if (state.status !== "error" || state.error === "note_invalid") return null;

  const stale = state.error === "alert_not_open" || state.error === "alert_not_found";
  return (
    <div role="alert" className="flex flex-col gap-2 font-body text-sm font-medium text-danger">
      <p>{t(`errors.${state.error}`)}</p>
      {stale && (
        <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
          {t("refresh")}
        </Button>
      )}
    </div>
  );
}

/** The word under a SUCCESSFUL press: what the lifecycle did, once, on the state the press
 *  itself produced — the row it leaves behind on refresh carries the status, the note and the
 *  audit trail instead. */
function OkNote({ state }: { state: AlertActionState }) {
  const t = useTranslations("ScanReport");
  if (state.status !== "idle" || state.ok === undefined) return null;
  return (
    <p role="status" className="font-body text-sm font-medium text-success">
      {state.ok === "acknowledged" ? t("acknowledgedNote") : t("resolvedNote")}
    </p>
  );
}

/**
 * One press: which half of the lifecycle it moves, on the row the page handed it. The page
 * renders a press only for the states the door accepts (Acknowledge on open, Resolve on open or
 * acknowledged — never on resolved, which has no door back) and only for resolve_alerts
 * holders, so a control that appears is a control that can act.
 */
export function AlertPress({
  orgId,
  eventId,
  alertId,
  mode,
}: {
  orgId: string;
  eventId: string;
  alertId: string;
  mode: "acknowledge" | "resolve";
}) {
  const t = useTranslations("ScanReport");
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(
    mode === "acknowledge" ? acknowledgeAlert : resolveAlert,
    IDLE,
  );

  const label = mode === "acknowledge" ? t("acknowledgeButton") : t("resolveButton");
  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)} className="self-start">
        {label}
      </Button>
    );
  }

  const confirm = mode === "acknowledge" ? t("confirmAcknowledge") : t("confirmResolve");
  const noteError =
    state.status === "error" && state.error === "note_invalid" ? t("errors.note_invalid") : undefined;

  return (
    // The opened press takes the whole line of the row it sits in, so the note has room.
    <form
      action={action}
      className="flex w-full flex-col gap-3 rounded-ui-md border border-line bg-surface-1 p-4 text-fg"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="alertId" value={alertId} />
      <Field label={t("noteLabelField")} error={noteError} required>
        {(control) => (
          <Textarea {...control} name="note" rows={4} placeholder={t("notePlaceholder")} />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {confirm}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
      <ErrorNote state={state} />
      <OkNote state={state} />
    </form>
  );
}
