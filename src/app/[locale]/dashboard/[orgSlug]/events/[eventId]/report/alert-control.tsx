"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { acknowledgeAlert, resolveAlert } from "./actions";
import type { AlertActionState } from "./types";

const IDLE: AlertActionState = { status: "idle" };

const textarea =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

// The alert lifecycle's presses (3.6 Part 2, RPT-09): Acknowledge (open → acknowledged) and
// Resolve (open OR acknowledged → resolved — sibling presses, so a one-entry excess at a small
// door never forces a fake acknowledge first), each with the MANDATORY note in a disclosure,
// the rejection reason's own shape. The textarea's own `required` stops an empty send in the
// browser; the action cleans and re-checks anyway, and the database is the referee. No
// maxLength on purpose: the honest limit is counted in code points, which the attribute does
// not count.
//
// Stale presses (alert_not_open, alert_not_found) keep the row on screen so the message can be
// read, and the row re-reads by hand with a button (router.refresh), never automatically — the
// review controls' own shape for an already-reviewed order.

/** The message under a failed press. */
function ErrorNote({ state }: { state: AlertActionState }) {
  const t = useTranslations("ScanReport");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale = state.error === "alert_not_open" || state.error === "alert_not_found";
  return (
    <div role="alert" className="flex flex-col gap-2 text-sm text-amber-300">
      <p>{t(`errors.${state.error}`)}</p>
      {stale && (
        <button
          type="button"
          onClick={() => router.refresh()}
          className="self-start rounded-lg bg-white/10 px-3 py-2 text-white"
        >
          {t("refresh")}
        </button>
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
    <p role="status" className="text-sm text-emerald-300">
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
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold"
      >
        {label}
      </button>
    );
  }

  const confirm = mode === "acknowledge" ? t("confirmAcknowledge") : t("confirmResolve");
  const busy = mode === "acknowledge" ? t("acknowledging") : t("resolving");

  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-white/15 bg-black/20 p-3">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="alertId" value={alertId} />
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("noteLabelField")}</span>
        <textarea
          name="note"
          rows={4}
          required
          aria-invalid={state.status === "error" && state.error === "note_invalid"}
          placeholder={t("notePlaceholder")}
          className={textarea}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className={`rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-60 ${
            mode === "resolve" ? "bg-red-600" : "bg-amber-600"
          }`}
        >
          {pending ? busy : confirm}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          className="rounded-xl bg-white/10 px-4 py-2 text-sm disabled:opacity-60"
        >
          {t("cancel")}
        </button>
      </div>
      <ErrorNote state={state} />
      <OkNote state={state} />
    </form>
  );
}
