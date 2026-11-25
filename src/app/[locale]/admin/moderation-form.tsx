"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { moderate } from "./actions";

export function ModerationForm({ orgId, eventId, restricted }: {
  orgId: string;
  eventId: string | null;
  restricted: boolean;
}) {
  const t = useTranslations("PlatformAdmin");
  const [confirming, setConfirming] = useState(false);
  const [result, action, pending] = useActionState(async () => {
    const status = await moderate(orgId, eventId, !restricted);
    if (status === "saved") setConfirming(false);
    return status;
  }, null);
  const operation = eventId === null
    ? (restricted ? "reinstate" : "suspend")
    : (restricted ? "relist" : "unlist");

  return (
    <div className="flex flex-col items-start gap-2">
      {confirming ? (
        <form action={action} className="flex flex-col items-start gap-2">
          <p className="text-sm text-fg-muted">{t(`explain.${operation}`)}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant={restricted ? "secondary" : "danger"} loading={pending}>
              {t(`confirm.${operation}`)}
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="secondary" onClick={() => setConfirming(true)}>{t(`action.${operation}`)}</Button>
      )}
      {result === "saved" && !confirming && <p role="status" className="text-sm">{t("saved")}</p>}
      {result === "error" && confirming && <p role="alert" className="text-sm text-danger">{t("saveError")}</p>}
    </div>
  );
}
