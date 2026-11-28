import { SCAN_GUIDE, guideLang } from "@/lib/scan-guide";
import { GuideSections } from "@/components/scan-guide-view";

// SCN-17's "staff invite page" half: the install guide, in the page's own language, under the
// accept form. A closed <details> on purpose — the accept page cannot know the invite's role
// before `accept_invitation` runs (the invitations table is not readable by the invitee), so a
// manager's invitation must not open with install steps, while a door-staff member finds them
// one tap away. The words live in `src/lib/scan-guide.ts` (Appendix A), the same source the
// scanner reads.

export function ScanGuideSection({ locale }: { locale: string }) {
  const guide = SCAN_GUIDE[guideLang(locale)];
  return (
    <details className="rounded-ui-md border border-line bg-surface-1 px-4 font-body text-fg elevation-card sm:px-6">
      <summary className="min-h-11 cursor-pointer content-center rounded-ui-sm py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text">
        {guide.title}
      </summary>
      <div className="pt-1 pb-4">
        <GuideSections guide={guide} />
      </div>
    </details>
  );
}
