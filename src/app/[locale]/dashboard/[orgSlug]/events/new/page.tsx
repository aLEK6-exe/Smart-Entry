import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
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

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {t("newBack", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("newTitle")}</h1>
        <p className="text-sm opacity-70">{org.name}</p>
      </header>

      <NewEventForm
        orgId={org.id}
        timeZones={timeZones}
        defaultCurrency={String(org.default_currency ?? "").trim()}
      />
    </main>
  );
}
