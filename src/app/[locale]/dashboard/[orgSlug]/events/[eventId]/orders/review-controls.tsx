"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Field, Textarea } from "@/components/ui/field";
import { approveOrder, rejectOrder } from "./actions";
import type { ReviewActionState } from "./types";

const IDLE: ReviewActionState = { status: "idle" };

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

// The word under a SUCCESSFUL press (2.7): what the money move did to the buyer's inbox. One line,
// one word — the delivery log on the row carries the detail. It shows once, on the state the press
// itself produced; the row it leaves behind on refresh carries the log instead.
function EmailNote({ state }: { state: ReviewActionState }) {
  const t = useTranslations("Orders");
  if (state.status !== "idle" || state.email === undefined) return null;
  const tone =
    state.email === "sent"
      ? "font-medium text-success"
      : state.email === "failed"
        ? "font-medium text-danger"
        : "text-fg-muted";
  const key = state.email === "sent" ? "emailSent" : state.email === "failed" ? "emailFailed" : "emailSkipped";
  return (
    <p role="status" className={cx("font-body text-sm", tone)}>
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
    return <Button onClick={() => setConfirming(true)}>{t("approveButton")}</Button>;
  }
  return <ConfirmApprove {...props} onCancel={() => setConfirming(false)} />;
}

// The confirm box is the caution box, not the destructive one: approving issues tickets, it
// removes nothing. w-full, so in the row of controls it takes a line of its own.
function ConfirmApprove({ orgId, eventId, orderId, onCancel }: RowProps & { onCancel: () => void }) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(approveOrder, IDLE);

  return (
    <form
      action={action}
      className="flex w-full flex-col gap-3 rounded-ui-md border border-warning bg-warning-soft p-4 text-fg"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <p className="font-body text-sm font-medium">{t("approveConfirm")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {t("confirmApprove")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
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
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t("rejectButton")}
      </Button>
    );
  }

  return <RejectForm orgId={orgId} eventId={eventId} orderId={orderId} onCancel={() => setOpen(false)} />;
}

function RejectForm({ orgId, eventId, orderId, onCancel }: RowProps & { onCancel: () => void }) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(rejectOrder, IDLE);
  // A refused reason is said under the textarea it is about (Field marks the control invalid);
  // every other refusal goes under the buttons, like the approval's.
  const reasonInvalid = state.status === "error" && state.error === "reason_invalid";

  return (
    <form
      action={action}
      className="flex w-full flex-col gap-3 rounded-ui-md border border-danger bg-danger-soft p-4 text-fg"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <Field
        label={t("reasonLabel")}
        required
        error={reasonInvalid ? t("errors.reason_invalid") : undefined}
      >
        {(control) => (
          <Textarea {...control} name="reason" rows={4} placeholder={t("reasonPlaceholder")} />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" loading={pending}>
          {t("confirmReject")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
      {!reasonInvalid && <ErrorNote state={state} />}
      <EmailNote state={state} />
    </form>
  );
}

/**
 * Both controls side by side on the rows that wait (the readable set is proof_submitted). The
 * wrapper draws no box of its own (`contents`): the two sit in the row of controls the page lays
 * out, beside the hold button, and an opened confirm box takes that row's whole width.
 */
export function ReviewControls(props: RowProps) {
  return (
    <div className="contents">
      <ApproveControl {...props} />
      <RejectControl {...props} />
    </div>
  );
}
