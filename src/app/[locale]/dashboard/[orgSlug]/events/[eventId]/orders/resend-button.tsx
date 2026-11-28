"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { resendTicketsEmail } from "./actions";
import type { ReviewActionState } from "./types";

const IDLE: ReviewActionState = { status: "idle" };

// The "Resend tickets" button on an approved row (step 2.7, DLV-03's organizer half): one press —
// unlike the approval this is not a money decision, it is the same e-mail again, and a confirmation
// step would only slow down the organizer who already knows what a resend is. The outcome is the
// one word the approval's press shows (ReviewActionState.email — the EmailNote keys), and the
// delivery log on the row below it is the trail. A stale press (the row was voided elsewhere)
// answers 'skipped' from the sender's own approved check — the ErrorNote words are the reviewer
// controls'; this button shows the outcome word only.
export function ResendTicketsButton({
  orgId,
  eventId,
  orderId,
}: {
  orgId: string;
  eventId: string;
  orderId: string;
}) {
  const t = useTranslations("Orders");
  const [state, action, pending] = useActionState(resendTicketsEmail, IDLE);

  return (
    <form action={action} className="flex max-w-full min-w-0 flex-col gap-2">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="orderId" value={orderId} />
      <Button type="submit" variant="secondary" loading={pending} className="self-start">
        {t("resendButton")}
      </Button>
      {state.status === "idle" && state.email !== undefined && (
        <p
          role="status"
          className={cx(
            "font-body text-sm",
            state.email === "sent"
              ? "font-medium text-success"
              : state.email === "failed"
                ? "font-medium text-danger"
                : "text-fg-muted",
          )}
        >
          {t(state.email === "sent" ? "emailSent" : state.email === "failed" ? "emailFailed" : "emailSkipped")}
        </p>
      )}
    </form>
  );
}
