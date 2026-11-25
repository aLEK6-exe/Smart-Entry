import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

export async function isPlatformAdmin(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_platform_admin");
  return error === null && data === true;
}
