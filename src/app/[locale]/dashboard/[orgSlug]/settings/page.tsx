import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link, redirect } from "@/i18n/navigation";
import { readBankDetails } from "@/lib/org-settings";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { SettingsForm } from "./settings-form";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Settings");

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
    .select("id, name, slug, default_currency, bank_details")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  // Owners only (manage_organization). Everyone else gets the same 404 as a wrong address, so
  // a manager cannot tell this page exists. The database refuses their saves as well.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_organization")) notFound();

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {t("back", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm opacity-70">{org.name}</p>
      </header>

      <SettingsForm
        orgId={org.id}
        slug={org.slug}
        initial={{
          name: org.name,
          // char(3) in the database; trimmed in case a driver ever hands it back padded.
          defaultCurrency: String(org.default_currency ?? "").trim(),
          bankDetails: readBankDetails(org.bank_details),
        }}
      />
    </main>
  );
}
