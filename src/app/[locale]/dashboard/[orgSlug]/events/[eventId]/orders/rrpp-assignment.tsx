"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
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
  // The select would not survive React's form reset by itself after a refused change.
  const keepChoices = useKeepChoicesOnReset();
  const missing = current !== null && !promoters.some((promoter) => promoter.id === current);

  return (
    <details className="rounded-ui-sm border border-line bg-surface-2 px-3">
      {/* py-2 only shows when a long promoter label wraps to a second line on a phone. */}
      <summary className="min-h-11 cursor-pointer content-center rounded-ui-sm py-2 font-body text-sm font-medium break-words text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text">
        {t("current", { label: currentLabel })}
      </summary>
      <form ref={keepChoices} action={submit} className="mt-1 flex flex-col gap-3 pb-3">
        <input name="orgId" value={orgId} type="hidden" />
        <input name="eventId" value={eventId} type="hidden" />
        <input name="orderId" value={orderId} type="hidden" />
        <Field label={t("change")}>
          {(control) => (
            <Select
              {...control}
              name="rrppMembershipId"
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">{t("none")}</option>
              {missing && <option value={current} disabled>{currentLabel}</option>}
              {promoters.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </Select>
          )}
        </Field>
        <Button
          type="submit"
          variant="secondary"
          loading={pending}
          disabled={selected === (current ?? "")}
          className="self-start"
        >
          {t("save")}
        </Button>
        {state.status === "error" && (
          <p role="alert" className="font-body text-sm font-medium text-danger">
            {t(`errors.${state.error}`)}
          </p>
        )}
        {state.status === "saved" && selected === (current ?? "") && (
          <p role="status" className="font-body text-sm font-medium text-success">
            {t("saved")}
          </p>
        )}
      </form>
    </details>
  );
}
