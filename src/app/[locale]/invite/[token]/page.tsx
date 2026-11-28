import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { SiteShell } from "@/components/site-shell";
import { Surface } from "@/components/ui/surface";
import { redirect } from "@/i18n/navigation";
import { invitePath } from "@/lib/invitations";
import { createClient } from "@/lib/supabase/server";
import { AcceptForm } from "./accept-form";
import { ScanGuideSection } from "./scan-guide-section";

// The secret is in the address. Keep the page out of search results, and keep the address out of
// the Referer header of anything this page might ever link to or load.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    // Signed out: sign in first, then come straight back here (login honours ?next=).
    redirect({ href: { pathname: "/login", query: { next: invitePath(token) } }, locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Opening the link never joins anyone. Link previews (WhatsApp, email scanners) fetch pages
  // too, and would otherwise use up the invitation. Joining happens only on the button press.
  return (
    <SiteShell width="md" middle>
      <Surface>
        <AcceptForm token={token} email={user.email ?? ""} />
      </Surface>
      {/* SCN-17: the install guide, closed by default (see the component's header). */}
      <ScanGuideSection locale={locale} />
    </SiteShell>
  );
}
