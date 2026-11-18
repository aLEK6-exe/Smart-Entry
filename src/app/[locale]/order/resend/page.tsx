import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AmbientGlow } from "@/components/ui/ambient-glow";
import { Surface } from "@/components/ui/surface";
import { ResendForm } from "./resend-form";

// The public "resend my tickets" page (step 2.7, DLV-03's buyer half): the buyer who lost the
// e-mail (or never got one — a send can fail) types the address they bought with, and the server
// sends ONE e-mail with the order links (the link is the login, D7 — the ticket pages live behind
// it, so the links ARE the tickets). No account exists to log into and no order id is asked for:
// the address is the only fact the buyer is asked to prove, and it proves nothing to the form —
// the answer is the same sentence whether the address has orders or not (the enumeration guard,
// actions.ts's header).
//
// The cooldown (ten minutes per order, read from the append-only delivery log) is the abuse guard:
// an attacker who types a victim's address cannot make the victim's inbox a drum. No index: a page
// that takes an e-mail address is nobody's search result.
type PageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Resend" });
  return { title: t("title"), robots: { index: false } };
}

export default async function ResendPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Resend");

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-10">
      <AmbientGlow />
      <Surface level={1} radius="lg" className="flex flex-col gap-3">
        <h1 className="font-display text-2xl font-bold text-balance">{t("heading")}</h1>
        <p className="font-body text-sm text-fg-muted">{t("intro")}</p>
        <ResendForm />
      </Surface>
    </main>
  );
}
