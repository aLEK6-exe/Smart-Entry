import "server-only";

import { notFound } from "next/navigation";
import { redirect } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/server";

export async function requirePlatformAdmin(locale: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect({ href: "/login", locale });

  const { data } = await supabase.rpc("is_platform_admin");
  if (data !== true) notFound();

  return supabase;
}
