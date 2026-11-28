"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cancelInvitation } from "./actions";
import type { CancelState } from "./types";

const IDLE: CancelState = { status: "idle" };

export function CancelButton({ invitationId }: { invitationId: string }) {
  const t = useTranslations("Team");
  const [state, action, pending] = useActionState(cancelInvitation, IDLE);

  return (
    <form action={action} className="flex shrink-0 flex-col items-end gap-1">
      <input type="hidden" name="invitationId" value={invitationId} />
      <Button type="submit" variant="secondary" loading={pending}>
        {t("cancel")}
      </Button>
      {state.status === "error" && (
        <p role="alert" className="font-body text-sm font-medium text-danger">
          {t(`cancelErrors.${state.error}`)}
        </p>
      )}
    </form>
  );
}
