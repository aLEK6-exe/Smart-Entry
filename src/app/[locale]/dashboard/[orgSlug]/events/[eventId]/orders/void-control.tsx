"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { voidOrder } from "./actions";
import type { VoidActionState } from "./types";

const IDLE: VoidActionState = { status: "idle" };

const textarea =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

// The message under a failed press, the reviews' ErrorNote shape: a STALE press keeps the row on
// screen so the message can be read, and re-reads by hand with a button — never automatically.
//
// The void's stale set is the widest of the queue's three, on purpose:
//   * order_not_voidable — the row was voided in another tab (the door answers the same word to a
//     double press, honestly) or the row moved on to any other closed status;
//   * order_not_found — the row vanished (kept for honesty; orders are never deleted);
//   * void_not_allowed — the control renders only on a page that already proved the organizer is
//     an owner or manager, so a refusal here means the membership was deleted or its role edited
//     while the page sat open: the page is stale, and Refresh re-reads the truth (which may be
//     the honest 404 — the same answer every other control would give a stale page).
// reason_too_long is not stale (the door's answer is about what was typed, not the page) and
// generic never is.
function VoidErrorNote({ state }: { state: VoidActionState }) {
  const t = useTranslations("Orders");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale =
    state.error === "order_not_voidable" ||
    state.error === "order_not_found" ||
    state.error === "void_not_allowed";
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

/**
 * The void press on an approved row (2.9 Part 4, ORD-12): a disclosure with an OPTIONAL reason
 * (ORD-12 asks for none, so the textarea has no `required` — the opposite of the reject's, and
 * the one rule that differs between the two disclosures), one press to confirm. The press is one
 * press, not the approval's two: no money moves (the door reverses tickets, and the stock
 * releases itself), and the disclosure's own opening is the deliberate step. The form unmounts
 * on cancel, the ConfirmRemove trick, so a half-written reason or an old error never survives a
 * cancel; no maxLength on the textarea on purpose — the honest limit counts code points, which
 * the attribute does not (the reject's own rule).
 */
export function VoidControl({
  orgId,
  eventId,
  orderId,
}: {
  orgId: string;
  eventId: string;
  orderId: string;
}) {
  const t = useTranslations("Orders");
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold"
      >
        {t("voidButton")}
      </button>
    );
  }

  return <VoidForm orgId={orgId} eventId={eventId} orderId={orderId} onCancel={() => setOpen(false)} />;
}

function VoidForm({
  orgId,
  eventId,
  orderId,
  onCancel,
}: {
  orgId: string;
  eventId: string;
  orderId: string;
  onCancel: () => void;
}) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(voidOrder, IDLE);

  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-white/15 p-3">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <p className="text-sm">{t("voidConfirmBody")}</p>
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("voidReasonLabel")}</span>
        <textarea
          name="reason"
          rows={3}
          aria-invalid={state.status === "error" && state.error === "reason_too_long"}
          placeholder={t("voidReasonPlaceholder")}
          className={textarea}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          {pending ? t("voiding") : t("confirmVoid")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          className="rounded-xl bg-white/10 px-4 py-2 text-sm disabled:opacity-60"
        >
          {t("cancel")}
        </button>
      </div>
      <VoidErrorNote state={state} />
      {state.status === "idle" && state.ok !== undefined && (
        <p role="status" className="text-sm text-emerald-300">
          {t("voidedOk")}
        </p>
      )}
    </form>
  );
}
