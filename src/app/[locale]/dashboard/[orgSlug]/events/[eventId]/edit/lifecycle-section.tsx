"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import {
  moveNeedsConfirmation,
  type EventStatus,
  type LifecycleMove,
} from "@/lib/event-lifecycle";
import { eventStatusTone } from "@/lib/event-status-tone";
import { moveEvent } from "./lifecycle-actions";
import type { LifecycleState } from "./lifecycle-types";

const IDLE: LifecycleState = { status: "idle" };

// Publishing is the main action of the card, closing sales a quiet one, and cancelling the
// destructive one.
const MOVE_VARIANT: Record<LifecycleMove, ButtonVariant> = {
  publish: "primary",
  close_sales: "secondary",
  cancel: "danger",
};

// An error that says the page on screen is out of date: the status changed in another tab (or by
// someone else). The buttons shown are the old ones, so the message comes with a Refresh button
// instead of refreshing by itself, so it can be read (the same idea as the team page).
const STALE = new Set(["event_locked", "transition_invalid", "not_found"]);

/**
 * The status of the event and the buttons that move it: publish, close sales, cancel (EVT-02). It is
 * a section of its own, with no form: every button saves at once and has nothing to do with the Save
 * buttons of the two forms of the page.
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

  // While a move is being sent its button shows the spinner and every button is disabled.
  const buttonFor = (move: LifecycleMove) => (
    <Button
      key={move}
      variant={MOVE_VARIANT[move]}
      onClick={() => onClick(move)}
      loading={pending && doing === move}
      disabled={pending}
    >
      {t(`lifecycleMoves.${move}`)}
    </Button>
  );

  const stale = state.status === "error" && STALE.has(state.error);

  return (
    <Surface as="section" aria-labelledby="event-status-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2 id="event-status-heading" className="font-display text-lg font-semibold text-fg">
          {t("lifecycleTitle")}
        </h2>
        <p className="font-body text-sm text-fg-muted">
          {t("lifecycleStatusLabel")}{" "}
          <Badge tone={eventStatusTone(status)}>{t(`status.${status}`)}</Badge>
        </p>
        <p className="font-body text-sm text-fg-muted">{t(`lifecycleHint.${status}`)}</p>
      </div>

      {publishBlocked && (
        <p
          role="note"
          className="rounded-ui-md border border-warning bg-warning-soft p-4 font-body text-sm font-medium text-fg"
        >
          {t("lifecyclePublishOver")}
        </p>
      )}

      {confirming ? (
        <div
          role="alertdialog"
          aria-labelledby="lifecycle-confirm-title"
          className="flex flex-col gap-3 rounded-ui-md border border-danger bg-danger-soft p-4 text-fg"
        >
          <div className="flex flex-col gap-1">
            <p id="lifecycle-confirm-title" className="font-body text-base font-semibold">
              {t(`lifecycleConfirm.${confirming}.title`)}
            </p>
            <p className="font-body text-sm">{t(`lifecycleConfirm.${confirming}.body`)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={() => send(confirming)} disabled={pending}>
              {t(`lifecycleConfirm.${confirming}.confirm`)}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(null)} disabled={pending}>
              {t(`lifecycleConfirm.${confirming}.keep`)}
            </Button>
          </div>
        </div>
      ) : (
        moves.length > 0 && <div className="flex flex-wrap gap-2">{moves.map(buttonFor)}</div>
      )}

      {moves.includes("close_sales") && !confirming && (
        <p className="font-body text-sm text-fg-muted">{t("lifecycleCloseNote")}</p>
      )}

      {state.status === "error" && (
        <div role="alert" className="flex flex-col gap-2 font-body text-sm font-medium text-danger">
          <p>{t(`lifecycleErrors.${state.error}`)}</p>
          {stale && (
            <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
              {t("lifecycleRefresh")}
            </Button>
          )}
        </div>
      )}
      {state.status === "done" && (
        <Banner tone="success" role="status">
          {t(`lifecycleDone.${state.move}`)}
        </Banner>
      )}
    </Surface>
  );
}
