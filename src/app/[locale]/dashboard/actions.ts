"use server";

import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { isValidSlug } from "@/lib/slug";
import { createClient } from "@/lib/supabase/server";
import type { CreateOrgState } from "./types";

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

// create_organization() is a database function: it inserts the organization and makes the
// caller its owner in one step (there is no direct insert policy on those tables).
export async function createOrganization(
  _previous: CreateOrgState,
  formData: FormData,
): Promise<CreateOrgState> {
  const name = text(formData.get("name"));
  const slug = text(formData.get("slug")).toLowerCase();
  if (name.length < 2 || name.length > 100) {
    return { status: "error", error: "name_invalid" };
  }
  if (!isValidSlug(slug)) {
    return { status: "error", error: "slug_invalid" };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_organization", { p_name: name, p_slug: slug });
  if (error) {
    return { status: "error", error: error.code === "23505" ? "slug_taken" : "generic" };
  }

  redirect({ href: "/dashboard", locale: await getLocale() });
  // redirect() throws and never returns; this line only satisfies the return type.
  return { status: "idle" };
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect({ href: "/login", locale: await getLocale() });
}
