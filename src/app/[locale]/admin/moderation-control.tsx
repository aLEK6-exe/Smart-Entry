"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { moderate, type ModerationState } from "./actions";

const initialState: ModerationState = { status: "idle" };

export function ModerationControl({
  orgId,
  eventId = null,
  restricted,
}: {
  orgId: string;
  eventId?: string | null;
  restricted: boolean;
}) {
  const t = useTranslations("Moderation");
  const operation = eventId === null
    ? restricted ? "reinstate" : "suspend"
    : restricted ? "restore" : "unlist";
  const [state, action, pending] = useActionState(
    moderate.bind(null, orgId, eventId, !restricted),
    initialState,
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Two steps, and no script for the first: the summary opens the confirmation, the button
          inside it sends. Keyed by the operation, so it closes once the change is made. */}
      <details key={operation}>
        <summary className="inline-flex min-h-11 w-fit cursor-pointer list-none items-center rounded-ui-md border border-line-strong bg-surface-1 px-4 font-body text-sm font-semibold text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text [&::-webkit-details-marker]:hidden">
          {t(`operations.${operation}.label`)}
        </summary>
        {/* Taking something offline is the destructive direction; giving it back is not. */}
        <form
          action={action}
          className={cx(
            "mt-3 flex flex-col items-start gap-3 rounded-ui-md border p-4 font-body text-sm text-fg",
            restricted ? "border-line bg-surface-2" : "border-danger bg-danger-soft",
          )}
        >
          <p className="font-medium">{t(`operations.${operation}.effect`)}</p>
          <Button type="submit" variant={restricted ? "primary" : "danger"} loading={pending}>
            {t(`operations.${operation}.confirm`)}
          </Button>
        </form>
      </details>
      {state.status !== "idle" && (
        <Banner
          tone={state.status === "saved" ? "success" : "danger"}
          role={state.status === "saved" ? "status" : "alert"}
        >
          {t(state.status)}
        </Banner>
      )}
    </div>
  );
}
