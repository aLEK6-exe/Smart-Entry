"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { approveOrder, rejectOrder } from "./actions";
import type { ReviewActionState } from "./types";

const IDLE: ReviewActionState = { status: "idle" };

const textarea =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

// The message under a failed press. A STALE press — the order was already reviewed in another tab,
// or its hold elapsed between the read and the click — keeps the row on screen so the message can
// be read, and the row re-reads by hand with a button (router.refresh), never automatically: the
// same shape the team page's ErrorNote uses for an already-removed member.
function ErrorNote({ state }: { state: ReviewActionState }) {
  const t = useTranslations("Orders");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale = state.error === "not_reviewable" || state.error === "order_not_found";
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

// The word under a SUCCESSFUL press (2.7): what the money move did to the buyer's inbox. One line,
// one word — the delivery log on the row carries the detail. It shows once, on the state the press
// itself produced; the row it leaves behind on refresh carries the log instead.
function EmailNote({ state }: { state: ReviewActionState }) {
  const t = useTranslations("Orders");
  if (state.status !== "idle" || state.email === undefined) return null;
  const tone =
    state.email === "sent" ? "text-emerald-300" : state.email === "failed" ? "text-amber-300" : "opacity-70";
  const key = state.email === "sent" ? "emailSent" : state.email === "failed" ? "emailFailed" : "emailSkipped";
  return (
    <p role="status" className={`text-sm ${tone}`}>
      {t(key)}
    </p>
  );
}

type RowProps = {
  orgId: string;
  eventId: string;
  orderId: string;
};

/**
 * Approve with a confirmation step (Part 4's rule: the money decision deserves the same two
 * presses remove-member got). Nothing is sent until the second tap; the confirmation is its own
 * component so cancelling throws away its state, including any error from an earlier try.
 */
export function ApproveControl(props: RowProps) {
  const t = useTranslations("Orders");
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="self-start rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold"
      >
        {t("approveButton")}
      </button>
    );
  }
  return <ConfirmApprove {...props} onCancel={() => setConfirming(false)} />;
}

function ConfirmApprove({ orgId, eventId, orderId, onCancel }: RowProps & { onCancel: () => void }) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(approveOrder, IDLE);

  return (
    <form
      action={action}
      className="flex flex-col gap-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 p-3"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <p className="text-sm">{t("approveConfirm")}</p>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          {pending ? t("approving") : t("confirmApprove")}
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
      <ErrorNote state={state} />
      <EmailNote state={state} />
    </form>
  );
}

/**
 * Reject with the reason as a required textarea in a disclosure (ORD-10: the buyer is told why).
 * The textarea's own `required` stops an empty send in the browser; the action cleans and re-checks
 * anyway, and the database is the referee. No maxLength on purpose: the honest limit is counted in
 * code points (a 500-emoji reason is legal), which the attribute does not count.
 */
export function RejectControl({ orgId, eventId, orderId }: RowProps) {
  const t = useTranslations("Orders");
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold"
      >
        {t("rejectButton")}
      </button>
    );
  }

  return <RejectForm orgId={orgId} eventId={eventId} orderId={orderId} onCancel={() => setOpen(false)} />;
}

function RejectForm({ orgId, eventId, orderId, onCancel }: RowProps & { onCancel: () => void }) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(rejectOrder, IDLE);

  return (
    <form action={action} className="flex flex-col gap-3 rounded-xl border border-white/15 p-3">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("reasonLabel")}</span>
        <textarea
          name="reason"
          rows={4}
          required
          aria-invalid={state.status === "error" && state.error === "reason_invalid"}
          placeholder={t("reasonPlaceholder")}
          className={textarea}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          {pending ? t("rejecting") : t("confirmReject")}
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
      <ErrorNote state={state} />
      <EmailNote state={state} />
    </form>
  );
}

/** Both controls side by side on the rows that wait (the readable set is proof_submitted). */
export function ReviewControls(props: RowProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ApproveControl {...props} />
      <RejectControl {...props} />
    </div>
  );
}
