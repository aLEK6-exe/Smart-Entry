"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { updateAgendaListing, type AgendaListingState } from "./agenda-actions";

const initialState: AgendaListingState = { status: "idle" };

export function AgendaListingSection({
  orgId,
  eventId,
  listed,
  moderated,
}: {
  orgId: string;
  eventId: string;
  listed: boolean;
  moderated: boolean;
}) {
  const t = useTranslations("Events.agenda");
  const [state, formAction, pending] = useActionState(
    updateAgendaListing.bind(null, orgId, eventId),
    initialState,
  );

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-white/15 p-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <p className="text-sm opacity-80">{t("description")}</p>
      {moderated && <p className="text-sm text-amber-300">{t("moderated")}</p>}
      <form action={formAction}>
        <input type="hidden" name="listed" value={String(!listed)} />
        <button
          type="submit"
          disabled={pending}
          className="min-h-11 rounded-xl border border-white/20 px-4 py-2 font-semibold disabled:opacity-60"
        >
          {pending ? t("saving") : listed ? t("disable") : t("enable")}
        </button>
      </form>
      {state.status === "saved" && <p role="status" className="text-sm">{t("saved")}</p>}
      {state.status === "error" && <p role="alert" className="text-sm text-red-200">{t(state.error)}</p>}
    </section>
  );
}
