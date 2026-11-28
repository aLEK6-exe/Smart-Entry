import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PageHeader } from "@/components/ui/page-header";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
import { listTimeZones } from "@/lib/events";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { NewEventForm } from "./new-event-form";

export default async function NewEventPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Events");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug, default_currency")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  // Owners and managers only (manage_events). Everyone else, a removed member included, gets the
  // same 404 as a wrong address, so a reviewer cannot tell this page exists. create_event refuses
  // their saves as well.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) notFound();

  // Built here, on the server, so the select has the same options when the browser hydrates it.
  const timeZones = listTimeZones();

  // The sidebar's Events item is the way back to the list, so the page has no back link.
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title={t("newTitle")} subtitle={org.name} />

      <Surface className="w-full max-w-2xl">
        <NewEventForm
          orgId={org.id}
          timeZones={timeZones}
          defaultCurrency={String(org.default_currency ?? "").trim()}
        />
      </Surface>
    </main>
  );
}
