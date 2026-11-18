"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  moveNeedsConfirmation,
  type EventStatus,
  type LifecycleMove,
} from "@/lib/event-lifecycle";
import { moveEvent } from "./lifecycle-actions";
import type { LifecycleState } from "./lifecycle-types";

const IDLE: LifecycleState = { status: "idle" };

// Same look as the other buttons of the dashboard forms.
const primaryButton =
  "rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60";
const secondaryButton =
  "rounded-xl border border-white/20 px-4 py-3 text-base font-semibold disabled:opacity-60";
const dangerButton =
  "rounded-xl border border-red-400/50 px-4 py-3 text-base font-semibold text-red-200 disabled:opacity-60";

// An error that says the page on screen is out of date: the status changed in another tab (or by
// someone else). The buttons shown are the old ones, so the message comes with a Refresh button
// instead of refreshing by itself, so it can be read (the same idea as the team page).
const STALE = new Set(["event_locked", "transition_invalid", "not_found"]);

/**
 * The status of the event and the buttons that move it: publish, close sales, cancel (EVT-02). It is
 * a section of its own, with no form: every button saves at once and has nothing to do with the Save
 * buttons of the forms below.
 *
 * Which buttons to show is decided on the SERVER (page.tsx, from the status with availableMoves, and
 * from the end date with canPublishEvent) and passed in as `moves`, so this component never decides
 * on a clock of its own. `publishBlocked` is true when the status allows publishing but the event is
 * already over: the button is replaced by a short note, because publish_event would refuse it. The
 * database is still the authority: if the page is out of date the function says so (event_locked,
 * transition_invalid) and the person is offered a Refresh.
 *
 * Cancelling asks first (moveNeedsConfirmation): the first click opens a short question with a
 * confirm button and a "keep it" button, and nothing is sent until the confirm. Publishing and
 * closing sales are one click; closing sales has a note saying it cannot be undone, because there is
 * no reopen in this step.
 */
export function LifecycleSection({
  orgId,
  eventId,
  status,
  moves,
  publishBlocked,
}: {
  orgId: string;
  eventId: string;
  status: EventStatus;
  moves: LifecycleMove[];
  publishBlocked: boolean;
}) {
  const t = useTranslations("Events");
  const router = useRouter();
  const [state, setState] = useState<LifecycleState>(IDLE);
  const [pending, startTransition] = useTransition();
  const [doing, setDoing] = useState<LifecycleMove | null>(null);
  const [confirming, setConfirming] = useState<LifecycleMove | null>(null);

  const send = (move: LifecycleMove) => {
    const formData = new FormData();
    formData.set("orgId", orgId);
    formData.set("eventId", eventId);
    formData.set("move", move);

    setDoing(move);
    setConfirming(null);
    setState(IDLE);
    startTransition(async () => {
      let result: LifecycleState;
      try {
        result = await moveEvent(formData);
      } catch {
        // The request never got an answer (the connection dropped). Nothing this page can know
        // about was changed: the person can try again or refresh.
        result = { status: "error", error: "generic" };
      }
      setState(result);
    });
  };

  // The first click on a move that needs a confirmation only opens the question.
  const onClick = (move: LifecycleMove) => {
    if (moveNeedsConfirmation(move)) {
      setState(IDLE);
      setConfirming(move);
    } else {
      send(move);
    }
  };

  const buttonFor = (move: LifecycleMove) => (
    <button
      key={move}
      type="button"
      onClick={() => onClick(move)}
      disabled={pending}
      className={move === "publish" ? primaryButton : move === "cancel" ? dangerButton : secondaryButton}
    >
      {pending && doing === move ? t(`lifecycleMoving.${move}`) : t(`lifecycleMoves.${move}`)}
    </button>
  );

  const stale = state.status === "error" && STALE.has(state.error);

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-white/15 p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("lifecycleTitle")}</h2>
        <p className="text-sm">
          <span className="opacity-70">{t("lifecycleStatusLabel")} </span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold">
            {t(`status.${status}`)}
          </span>
        </p>
        <p className="text-sm opacity-70">{t(`lifecycleHint.${status}`)}</p>
      </header>

      {publishBlocked && (
        <p role="note" className="rounded-xl border border-white/15 p-3 text-sm opacity-80">
          {t("lifecyclePublishOver")}
        </p>
      )}

      {confirming ? (
        <div role="alertdialog" aria-labelledby="lifecycle-confirm-title" className="flex flex-col gap-3 rounded-xl border border-red-400/40 p-4">
          <p id="lifecycle-confirm-title" className="font-semibold">
            {t(`lifecycleConfirm.${confirming}.title`)}
          </p>
          <p className="text-sm opacity-80">{t(`lifecycleConfirm.${confirming}.body`)}</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => send(confirming)} disabled={pending} className={dangerButton}>
              {t(`lifecycleConfirm.${confirming}.confirm`)}
            </button>
            <button type="button" onClick={() => setConfirming(null)} disabled={pending} className={secondaryButton}>
              {t(`lifecycleConfirm.${confirming}.keep`)}
            </button>
          </div>
        </div>
      ) : (
        moves.length > 0 && <div className="flex flex-wrap gap-3">{moves.map(buttonFor)}</div>
      )}

      {moves.includes("close_sales") && !confirming && (
        <p className="text-xs opacity-60">{t("lifecycleCloseNote")}</p>
      )}

      {state.status === "error" && (
        <div role="alert" className="flex flex-col gap-2 text-sm text-amber-300">
          <p>{t(`lifecycleErrors.${state.error}`)}</p>
          {stale && (
            <button
              type="button"
              onClick={() => router.refresh()}
              className="self-start rounded-lg bg-white/10 px-3 py-2 text-white"
            >
              {t("lifecycleRefresh")}
            </button>
          )}
        </div>
      )}
      {state.status === "done" && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t(`lifecycleDone.${state.move}`)}
        </p>
      )}
    </section>
  );
}
