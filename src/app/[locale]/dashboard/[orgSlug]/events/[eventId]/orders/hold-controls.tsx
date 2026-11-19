"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState } from "react";
import { extendOrderHold, reopenExpiredOrder } from "./actions";
import type { HoldActionState } from "./types";

const IDLE: HoldActionState = { status: "idle" };

// The message under a failed press, the reviews' ErrorNote shape: a STALE press keeps the row on
// screen so the message can be read, and re-reads by hand with a button — never automatically. The
// stale set is wider than the reviews' on purpose, because the hold doors live inside the minute
// window: not_holding (the order was approved or expired elsewhere), hold_elapsed and not_expired
// (the job has not flipped an elapsed hold yet — a refresh in a minute shows the truth), and the
// reviews' order_not_found. event_not_on_sale and sold_out are NOT stale — the door's answer is the
// final truth there, and a Refresh button would only ask the same question again.
function HoldErrorNote({ state }: { state: HoldActionState }) {
  const t = useTranslations("Orders");
  const router = useRouter();
  if (state.status !== "error") return null;

  const stale =
    state.error === "order_not_found" ||
    state.error === "not_holding" ||
    state.error === "hold_elapsed" ||
    state.error === "not_expired";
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

function HoldOkNote({ state }: { state: HoldActionState }) {
  const t = useTranslations("Orders");
  if (state.status !== "idle" || state.ok === undefined) return null;
  return (
    <p role="status" className="text-sm text-emerald-300">
      {t(state.ok === "extended" ? "extendedOk" : "reopenedOk")}
    </p>
  );
}

// One press, on purpose, for both doors: the approval's two-press confirmation exists because money
// moves on the second tap, and neither door moves money — extend moves a deadline that the expiry
// job will still enforce, and reopen re-reserves stock the organizer can see on the refreshed row
// (and can close again by simply doing nothing). A confirmation here would only slow down the
// organizer who already knows what "extend" and "reopen" mean; the honest guards are the doors'
// own refusals (sold_out, event_not_on_sale), shown under the press.
type DoorProps = {
  orgId: string;
  eventId: string;
  orderId: string;
};

function HoldDoorForm({
  action,
  label,
  pendingLabel,
  ...props
}: DoorProps & {
  action: (previous: HoldActionState, formData: FormData) => Promise<HoldActionState>;
  label: string;
  pendingLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const { orgId, eventId, orderId } = props;

  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <button
        type="submit"
        disabled={pending}
        className="self-start rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold disabled:opacity-60"
      >
        {pending ? pendingLabel : label}
      </button>
      <HoldErrorNote state={state} />
      <HoldOkNote state={state} />
    </form>
  );
}

/** "Extender plazo" on every row that still holds (ORD-06): the buyer gets more time to pay. */
export function ExtendHoldButton(props: DoorProps) {
  const t = useTranslations("Orders");
  return (
    <HoldDoorForm
      {...props}
      action={extendOrderHold}
      label={t("extendButton")}
      pendingLabel={t("extending")}
    />
  );
}

/** "Reabrir pedido" on an expired row (ORD-06): the stock is re-reserved, the buyer gets a new hold. */
export function ReopenExpiredButton(props: DoorProps) {
  const t = useTranslations("Orders");
  return (
    <HoldDoorForm
      {...props}
      action={reopenExpiredOrder}
      label={t("reopenButton")}
      pendingLabel={t("reopening")}
    />
  );
}
