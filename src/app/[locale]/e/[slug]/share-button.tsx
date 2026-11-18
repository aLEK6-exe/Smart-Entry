import { getTranslations } from "next-intl/server";
import { buttonClasses } from "@/components/ui/button";
import type { PublicEventView } from "@/lib/public-event";
import { shareMessage, whatsappShareUrl } from "@/lib/share";
import { eventWhenText } from "@/lib/event-when";
import { pageUrl } from "@/lib/page-url";

// "Share on WhatsApp" for a buyer's page (step 1.15, Part 4; DLV-05).
//
// It is a server component on purpose: the whole thing is a link, so the public page stays free of
// client JavaScript (EVT-04, fast on 4G) and works with the in-app browsers of WhatsApp and
// Instagram, which 2.3 tests. `navigator.share` would open a chooser instead of WhatsApp and would
// cost a bundle; the requirement names WhatsApp.
//
// THE MESSAGE is built by `share.ts` from the same pieces the page shows — the title, the when (the
// hero's own sentence, through `eventWhenText`) and the place — so the sharer sends exactly what
// they are looking at. The words are the page's, not this file's: it holds no Spanish or English.
//
// THE ADDRESS is the page's own, in the sharer's language: `pageUrl` adds the `/en` prefix for
// English, because a message written in English should open an English page. (The plan said
// `publicEventUrl`, which always builds the unprefixed Spanish address; that would have sent an
// English message to a Spanish page.) The link-only page shares the TYPE's address, so the person
// who receives it lands on the same one-type page the sharer was sent.
//
// The RRPP code of DLV-05 is Phase 4 (decision (f)): this component takes the address from the page
// it is on and knows nothing about referral codes, so nothing here has to change when they arrive.

export type ShareButtonProps = {
  event: PublicEventView;
  /** The page's language, for the date and the address prefix. */
  locale: string;
  /** Set on the link-only page: that type's address is what gets shared. */
  ticketTypeId?: string | null;
};

export async function ShareButton({ event, locale, ticketTypeId = null }: ShareButtonProps) {
  const path =
    ticketTypeId === null ? `/e/${event.slug}` : `/e/${event.slug}/t/${ticketTypeId}`;

  const message = shareMessage({
    title: event.title,
    when: await eventWhenText(event, locale),
    place: event.venueName ?? event.address,
    url: await pageUrl(path, locale),
  });
  const href = whatsappShareUrl(message);
  // No message, no button: a share that sends nothing is worse than no share.
  if (href === null) return null;

  const t = await getTranslations("PublicEvent");
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      // Secondary on purpose: sharing is not the page's main action, and the buy button (2.1) will
      // be the primary one. `self-start` keeps it a pill instead of a full-width bar in the column.
      className={buttonClasses("secondary", "self-start")}
    >
      {t("shareOnWhatsApp")}
    </a>
  );
}
