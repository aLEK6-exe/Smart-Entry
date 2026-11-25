"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { reassignOrderRrpp } from "./actions";

export function RrppAssignment({
  orgId, eventId, orderId, current, currentLabel, promoters,
}: {
  orgId: string;
  eventId: string;
  orderId: string;
  current: string | null;
  currentLabel: string;
  promoters: readonly { id: string; label: string }[];
}) {
  const t = useTranslations("Orders.rrpp");
  const [state, submit, pending] = useActionState(reassignOrderRrpp, { status: "idle" });
  const [selected, setSelected] = useState(current ?? "");
  const missing = current !== null && !promoters.some((promoter) => promoter.id === current);

  return (
    <details className="rounded-ui-md border border-line p-3">
      <summary className="min-h-11 cursor-pointer content-center break-words text-sm focus-visible:outline-2 focus-visible:outline-neon-cyan">
        {t("current", { label: currentLabel })}
      </summary>
      <form action={submit} className="mt-2 flex flex-col gap-2">
        <input name="orgId" value={orgId} type="hidden" />
        <input name="eventId" value={eventId} type="hidden" />
        <input name="orderId" value={orderId} type="hidden" />
        <label className="flex flex-col gap-2 text-sm">
          {t("change")}
          <Select name="rrppMembershipId" value={selected} onChange={(event) => setSelected(event.target.value)}>
            <option value="">{t("none")}</option>
            {missing && <option value={current} disabled>{currentLabel}</option>}
            {promoters.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </Select>
        </label>
        <Button type="submit" variant="secondary" loading={pending} disabled={selected === (current ?? "")} className="self-start">
          {t("save")}
        </Button>
        {state.status === "error" && <p role="alert" className="text-sm text-danger">{t(`errors.${state.error}`)}</p>}
        {state.status === "saved" && selected === (current ?? "") && (
          <p role="status" className="text-sm text-fg-muted">{t("saved")}</p>
        )}
      </form>
    </details>
  );
}
