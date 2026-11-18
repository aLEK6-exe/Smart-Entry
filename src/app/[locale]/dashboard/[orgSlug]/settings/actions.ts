"use server";

import { revalidatePath } from "next/cache";
import {
  cleanOrgSettingsForm,
  mapOrgSettingsError,
  toStoredBankDetails,
} from "@/lib/org-settings";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { SettingsState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// update_organization() is the only way to change the name, currency and bank details (the
// browser has no direct UPDATE on those columns). It checks that the caller is an owner of the
// organization, checks the shape of every value again, and writes the audit log (field names,
// never values). We still check first so the form fails fast with a clear message and so nothing
// that could not be saved is ever sent.
//
// The raw form values go straight to cleanOrgSettingsForm: it trims, collapses stray whitespace,
// upper-cases the currency and REFUSES (never cuts short) anything too long.
export async function updateOrganizationSettings(
  _previous: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  const orgIdValue = formData.get("orgId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  if (!UUID.test(orgId)) return { status: "error", error: "generic" };

  const cleaned = cleanOrgSettingsForm({
    name: formData.get("name"),
    defaultCurrency: formData.get("defaultCurrency"),
    bankDetails: {
      bank: formData.get("bank"),
      holder: formData.get("holder"),
      account: formData.get("account"),
      notes: formData.get("notes"),
    },
  });
  if (!cleaned.ok) return { status: "error", error: cleaned.error };
  const { settings } = cleaned;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_organization")) return { status: "error", error: "not_allowed" };

  const { error } = await supabase.rpc("update_organization", {
    p_org: orgId,
    p_name: settings.name,
    p_default_currency: settings.defaultCurrency,
    p_bank_details: toStoredBankDetails(settings.bankDetails),
  });
  if (error) return { status: "error", error: mapOrgSettingsError(error) };

  // The name shows on the dashboard, the team page and this page.
  revalidatePath("/[locale]/dashboard/[orgSlug]/settings", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/team", "page");
  revalidatePath("/[locale]/dashboard", "page");

  return { status: "saved", settings };
}
