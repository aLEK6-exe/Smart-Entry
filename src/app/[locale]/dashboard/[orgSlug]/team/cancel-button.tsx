"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { cancelInvitation } from "./actions";
import type { CancelState } from "./types";

const IDLE: CancelState = { status: "idle" };

export function CancelButton({ invitationId }: { invitationId: string }) {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(cancelInvitation, IDLE);

  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="invitationId" value={invitationId} />
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-white/10 px-3 py-2 text-sm disabled:opacity-60"
      >
        {pending ? t("cancelling") : t("cancel")}
      </button>
      {state.status === "error" && (
        <p role="alert" className="text-xs text-amber-300">
          {t(`cancelErrors.${state.error}`)}
        </p>
      )}
    </form>
  );
}
