"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { updateAgendaListing } from "./agenda-listing-action";

export function AgendaListing({ orgId, eventId, listed }: {
  orgId: string;
  eventId: string;
  listed: boolean;
}) {
  const t = useTranslations("Agenda");
  const [result, action, pending] = useActionState(updateAgendaListing.bind(null, orgId, eventId), null);

  return (
    <section aria-labelledby="agenda-listing-heading" className="flex flex-col gap-3 rounded-xl border border-white/15 p-4">
      <h2 id="agenda-listing-heading" className="text-lg font-semibold">{t("listingTitle")}</h2>
      <p className="text-sm opacity-80">{t("listingHint")}</p>
      <p className="text-sm font-semibold">{t(listed ? "optedIn" : "optedOut")}</p>
      <form action={action} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="listed" value={String(!listed)} />
        <Button type="submit" variant="secondary" loading={pending}>{t(listed ? "optOut" : "optIn")}</Button>
        <Link href="/agenda" className="text-sm underline underline-offset-2">{t("viewAgenda")}</Link>
      </form>
      <p role="status" className="text-sm">{result === "saved" ? t("listingSaved") : null}</p>
      {result === "error" && <p role="alert" className="text-sm text-danger">{t("listingError")}</p>}
    </section>
  );
}
