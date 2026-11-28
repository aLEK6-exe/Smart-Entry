"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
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
    <Surface as="section" aria-labelledby="agenda-listing-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="agenda-listing-heading" className="font-display text-lg font-semibold text-fg">
          {t("title")}
        </h2>
        <p className="mt-1 font-body text-sm text-fg-muted">{t("description")}</p>
      </div>
      {moderated && <Banner tone="warning">{t("moderated")}</Banner>}
      <form action={formAction} className="flex">
        <input type="hidden" name="listed" value={String(!listed)} />
        <Button type="submit" variant="secondary" loading={pending}>
          {listed ? t("disable") : t("enable")}
        </Button>
      </form>
      {state.status === "saved" && (
        <Banner tone="success" role="status">
          {t("saved")}
        </Banner>
      )}
      {state.status === "error" && (
        <Banner tone="danger" role="alert">
          {t(state.error)}
        </Banner>
      )}
    </Surface>
  );
}
