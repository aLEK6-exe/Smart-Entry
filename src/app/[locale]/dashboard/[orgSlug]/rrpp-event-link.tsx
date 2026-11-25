import { getTranslations } from "next-intl/server";
import { CopyRow } from "@/components/copy-row";
import { buttonClasses } from "@/components/ui/button";
import { eventWhenText, type EventWhenFields } from "@/lib/event-when";
import { pageUrl } from "@/lib/page-url";
import { eventSaleState } from "@/lib/public-event";
import { withRrppCode } from "@/lib/rrpp";
import { shareMessage, whatsappShareUrl } from "@/lib/share";

type ShareEvent = EventWhenFields & { slug: string; status: string; title: string };

export async function RrppEventLink({
  code,
  event,
  locale,
}: {
  code: string | null;
  event: ShareEvent;
  locale: string;
}) {
  if (code === null || eventSaleState(event.status, event.endsAt, new Date()) !== "on_sale") {
    return null;
  }

  const [url, when, tEvents, tPublicEvent] = await Promise.all([
    pageUrl(withRrppCode(`/e/${event.slug}`, code), locale),
    eventWhenText(event, locale),
    getTranslations("Events"),
    getTranslations("PublicEvent"),
  ]);
  const whatsapp = whatsappShareUrl(shareMessage({ title: event.title, when, url }));

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <CopyRow label={tEvents("rrppLink")} value={url} />
      {whatsapp && (
        <a href={whatsapp} target="_blank" rel="noreferrer" className={buttonClasses("secondary", "self-start")}>
          {tPublicEvent("shareOnWhatsApp")}
        </a>
      )}
    </div>
  );
}
