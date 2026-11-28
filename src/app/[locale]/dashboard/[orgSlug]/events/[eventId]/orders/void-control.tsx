"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { voidOrder } from "./actions";
import type { VoidActionState } from "./types";

const IDLE: VoidActionState = { status: "idle" };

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
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t("voidButton")}
      </Button>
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
  // A reason that is too long is said under the textarea it is about (Field marks the control
  // invalid); every other refusal goes under the buttons.
  const reasonTooLong = state.status === "error" && state.error === "reason_too_long";

  return (
    <form
      action={action}
      className="flex w-full flex-col gap-3 rounded-ui-md border border-danger bg-danger-soft p-4 text-fg"
    >
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <p className="font-body text-sm font-medium">{t("voidConfirmBody")}</p>
      <Field
        label={t("voidReasonLabel")}
        error={reasonTooLong ? t("errors.reason_too_long") : undefined}
      >
        {(control) => (
          <Textarea {...control} name="reason" rows={3} placeholder={t("voidReasonPlaceholder")} />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" loading={pending}>
          {t("confirmVoid")}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
      {!reasonTooLong && <VoidErrorNote state={state} />}
      {state.status === "idle" && state.ok !== undefined && (
        <p role="status" className="font-body text-sm font-medium text-success">
          {t("voidedOk")}
        </p>
      )}
    </form>
  );
}
