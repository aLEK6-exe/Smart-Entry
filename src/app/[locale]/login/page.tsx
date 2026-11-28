import { setRequestLocale } from "next-intl/server";
import { SiteShell } from "@/components/site-shell";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/invitations";
import { createClient } from "@/lib/supabase/server";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  // ?next= is where the person was going before being sent to sign in (for example an invite
  // link). It comes from the address bar, so safeNextPath keeps only same-site paths; anything
  // else (or a repeated ?next=a&next=b) falls back to /dashboard. Paths are written without the
  // language prefix, like every other href here: redirect() adds it.
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(rawNext);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    redirect({ href: next, locale });
  }

  // One card in the middle of the screen: there is nothing else to do on this page.
  return (
    <SiteShell width="md" middle>
      <Surface>
        <LoginForm next={next} />
      </Surface>
    </SiteShell>
  );
}
