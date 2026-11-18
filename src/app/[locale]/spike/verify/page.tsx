// Spike A2: the verify page. Server side it only checks the SPIKE_PAGES flag and then
// serves a client component that has no network dependency.

import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { VerifyForm } from "./verify-form";
export const dynamic = "force-dynamic";
export default async function SpikeVerifyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (process.env.SPIKE_PAGES !== "1") {
    notFound();
  }
  return <VerifyForm />;
}
