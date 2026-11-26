"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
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
    <div className="flex flex-col gap-2">
      <details key={operation}>
        <summary className="w-fit cursor-pointer rounded-lg px-2 py-2 text-sm font-semibold underline">
          {t(`operations.${operation}.label`)}
        </summary>
        <form action={action} className="flex flex-col items-start gap-2 rounded-lg bg-white/5 p-3 text-sm">
          <p>{t(`operations.${operation}.effect`)}</p>
          <button
            type="submit"
            disabled={pending}
            className="min-h-11 rounded-lg border border-white/20 px-3 py-2 font-semibold disabled:opacity-60"
          >
            {pending ? t("saving") : t(`operations.${operation}.confirm`)}
          </button>
        </form>
      </details>
      {state.status !== "idle" && (
        <p role={state.status === "saved" ? "status" : "alert"} className="text-sm">
          {t(state.status)}
        </p>
      )}
    </div>
  );
}
