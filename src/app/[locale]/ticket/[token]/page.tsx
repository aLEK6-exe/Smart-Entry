import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { BuyerShell } from "@/components/buyer-shell";
import { KeepAwake } from "@/components/keep-awake";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link as LocaleLink } from "@/i18n/navigation";
import { orderLinkPath } from "@/lib/order-link";
import { orderLinkToken } from "@/lib/order-link-server";
import { createSecretClient } from "@/lib/supabase/secret";
import { ticketQrSvg } from "@/lib/ticket-qr";
import { signTicketToken, verifyTicketToken } from "@/lib/ticket-token";
import { ticketPagePath } from "@/lib/ticket-link";
import { ticketPublicKeys, ticketSigner } from "@/lib/ticket-signer-server";
import { readSiblingTickets, readTicketPage } from "@/lib/ticket-view";
import { formatSaleInstant } from "@/lib/ticket-type-options";

// The web ticket page (step 2.7, DLV-02, DLV-06, UX-07): `/ticket/{token}`, where the token is the
// ticket's own QR token — the SAME STRING the door scanner reads (ticket-link.ts's design), so the
// buyer who holds this page holds exactly what the buyer who holds the QR holds.
//
// THE TOKEN IS THE WHOLE OF THE AUTHORITY, the order page's pattern: no cookie, no session, and ONE
// 404 for every failure — malformed, unknown kid, bad signature — so a guesser cannot even learn
// WHY a guess failed. The ticket is then read through the secret-key client (the buyer is
// anonymous, D7; the signature already proved the visitor holds what the server signed for exactly
// this ticket), and readTicketPage vouches for the row whole or the page does not show.
//
// THE QR IS THE URL'S OWN TOKEN, rendered server-side as an SVG on a solid white card with its
// quiet zone (UX-07: black on white, never inverted, never tinted — legibility beats style, because
// the thing that reads it is a camera on a cracked phone at a dark door). No signer is needed to
// draw it: the token in the address bar is already signed; a build without a signing key still
// shows this page and this QR. The SIBLINGS' links are the signer's business (each sibling's token
// is minted fresh at render, the FRD-01 design), and they degrade the same honest way the order
// link always has: no signer, no links — the list still names every ticket of the order.
//
// WHAT IT SHOWS: the event (title, when in the event's own timezone, where), the holder (DLV-06),
// the type and its perk, the group pass's usage ("N of M used · R left, as of the last sync" —
// entries_used is zero until 3.4's sync engine exists, and the page says so rather than hiding it),
// the voided notice when the ticket was voided (2.9's void is the referee; this page reports), the
// order's other tickets each on their own page, and the buyer's order link. No index: the holder's
// own business. KeepAwake holds the screen on while the QR is shown (UX-07's brightness sentence,
// the only door browsers open for it).
type PageProps = {
  params: Promise<{ locale: string; token: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Ticket" });
  // The holder's ticket is nobody else's business: no index, and a title that names no event.
  return { title: t("title"), referrer: "no-referrer", robots: { index: false } };
}

export default async function TicketPage({ params }: PageProps) {
  const { locale, token } = await params;
  setRequestLocale(locale);

  // The token, and nothing else. Every failure is the same notFound.
  const verified = verifyTicketToken(token, { keys: ticketPublicKeys() });
  if (!verified.ok) notFound();

  const supabase = createSecretClient();
  const { data, error } = await supabase
    .from("tickets")
    .select(
      `id, order_id, holder_name, entries, entries_used, status,
       ticket_types ( name, perk_label ),
       events ( id, title, starts_at, ends_at, timezone, venue_name, address ),
       orders ( reference )`,
    )
    .eq("id", verified.claims.ticketId)
    .eq("event_id", verified.claims.eventId)
    .eq("entries", verified.claims.entries)
    .maybeSingle();

  const t = await getTranslations("Ticket");

  // A read that failed is not a page that does not exist: the token is fine, the database hiccuped.
  if (error !== null) {
    return (
      <BuyerShell>
        <Surface className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold text-balance">{t("heading")}</h1>
          <p role="alert" className="font-body text-sm font-medium text-danger">
            {t("readError")}
          </p>
        </Surface>
      </BuyerShell>
    );
  }

  const view = readTicketPage(data);
  // A token the server signed points at a ticket that must exist (tickets are never deleted), so
  // this is the same answer for a case that cannot happen.
  if (view === null) notFound();

  const when = formatSaleInstant(view.eventStartsAt, view.eventTimezone, locale);
  // The QR is the URL's own token: already signed, already the string the scanner reads.
  const qrSvg = await ticketQrSvg(token);

  // The order's tickets (DLV-02's list), all-or-nothing: a list that cannot name them all is worse
  // than no list. Each sibling's link is minted fresh — the URL token opens THIS ticket only.
  const { data: siblingRows } = await supabase
    .from("tickets")
    .select(
      `id, ticket_type_id, holder_name, entries, status,
       ticket_types ( id, name, sort_order, created_at )`,
    )
    .eq("order_id", view.orderId);
  const siblings = siblingRows === null ? null : readSiblingTickets(siblingRows);
  const signer = ticketSigner();
  // Minting can only fail on a row the readers did not vouch for (entries past NFR-03's ceiling);
  // the degrade is one link fewer, never a page that dies.
  const mint = (ticketId: string, entries: number): string | null => {
    if (signer === null) return null;
    try {
      return signTicketToken({ eventId: view.eventId, ticketId, entries }, signer);
    } catch {
      return null;
    }
  };
  const siblingLinks =
    siblings === null ? null : new Map(siblings.map((sibling) => [sibling.ticketId, mint(sibling.ticketId, sibling.entries)]));

  // The buyer's order link (the login IS the link, D7): the same token the e-mail carries.
  const orderToken = orderLinkToken(view.orderId);

  const voided = view.status === "voided";
  const groupPass = view.entries > 1;
  const left = Math.max(0, view.entries - view.entriesUsed);

  return (
    <BuyerShell>
      <KeepAwake />

      <Surface className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold text-balance">{t("heading")}</h1>
          <Badge tone={voided ? "danger" : "success"}>{voided ? t("voidedBadge") : t("validBadge")}</Badge>
        </div>
        <p className="font-body text-base font-medium text-fg">{view.eventTitle}</p>
        {when !== null && <p className="font-body text-sm text-fg-muted">{when}</p>}
        {view.eventVenue !== null && <p className="font-body text-sm text-fg-muted">{view.eventVenue}</p>}
        <p className="font-body text-sm text-fg-muted">{t("orderLabel", { reference: view.orderReference })}</p>
      </Surface>

      {/* The voided notice (2.9's void is the referee; this page reports): above the QR, in the
          danger color, so the holder reads it before the code they are about to show. */}
      {voided && (
        // A plain element, so the danger tint is its one fill.
        <div className="flex flex-col gap-1 rounded-ui-md border border-danger bg-danger-soft p-4 sm:p-6">
          <p role="alert" className="font-body text-sm font-semibold text-danger">
            {t("voidedNotice")}
          </p>
          <p className="font-body text-sm text-fg-muted">{t("voidedHelp")}</p>
        </div>
      )}

      {/* The QR card (UX-07): solid white, the quiet zone the QR itself carries, black on white,
          never inverted, never tinted. The SVG is server-rendered — no image request, no client
          bundle — and scales to the card. bg-white is a plain color on purpose, the one place a
          token would be wrong: the tile is white in the dark theme too. The line around it only
          marks its edge on the white card of the light theme. */}
      <Surface className="flex flex-col items-center gap-4">
        <div
          role="img"
          aria-label={t("qrLabel")}
          className="w-full max-w-80 rounded-ui-md border border-line bg-white p-4 [&_svg]:h-auto [&_svg]:w-full"
          // The SVG is built by ticket-qr.ts from the signed token — no user text ever reaches it.
          dangerouslySetInnerHTML={{ __html: qrSvg }}
        />
        <p className="font-body text-sm text-fg-muted">{t("qrHelp")}</p>
        <div className="flex w-full flex-col gap-1 border-t border-line pt-4">
          <p className="font-body text-sm font-medium text-fg">{t("holderLabel", { name: view.holderName })}</p>
          <p className="font-body text-sm text-fg">
            {view.typeName}
            {view.typePerk !== null && <span className="text-fg-muted"> · {view.typePerk}</span>}
          </p>
          {groupPass && (
            <p className="font-body text-sm text-fg">
              {t("admits", { count: view.entries })}
            </p>
          )}
        </div>
        {/* The group pass's own arithmetic (DLV-02): what the last sync saw. entries_used is zero
            until 3.4's sync engine exists, and the note says so rather than hiding the line. */}
        {groupPass && (
          <p className="font-body text-sm text-fg">
            {t("groupUsage", { used: view.entriesUsed, total: view.entries, left })}
            <span className="text-fg-muted"> {t("syncNote")}</span>
          </p>
        )}
      </Surface>

      {/* The order's tickets (DLV-02): every one of them, each on its own unguessable page. The
          ticket this page IS carries no link — the buyer is standing on it. */}
      {siblings !== null && siblings.length > 1 && (
        <Surface as="section" className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-bold">{t("siblingsHeading")}</h2>
          <ul className="flex flex-col gap-2">
            {siblings.map((sibling) => {
              const siblingToken = siblingLinks?.get(sibling.ticketId) ?? null;
              const isCurrent = sibling.ticketId === view.ticketId;
              const line = (
                <>
                  <span className="font-medium">{sibling.holderName}</span>
                  <span className="text-fg-muted"> · {sibling.typeName}</span>
                  {sibling.entries > 1 && (
                    <span className="text-fg-muted"> — {t("admits", { count: sibling.entries })}</span>
                  )}
                  {sibling.status === "voided" && <span className="text-danger"> · {t("voidedBadge")}</span>}
                  {isCurrent && (
                    <span className="text-fg-muted"> · {t("currentTicket")}</span>
                  )}
                </>
              );
              return (
                <li key={sibling.ticketId} className="font-body text-sm text-fg">
                  {isCurrent || siblingToken === null ? (
                    line
                  ) : (
                    <LocaleLink
                      href={ticketPagePath(siblingToken)}
                      className={textLinkClasses("inline")}
                    >
                      {line}
                    </LocaleLink>
                  )}
                </li>
              );
            })}
          </ul>
        </Surface>
      )}

      {/* The buyer's order (the link is the login, D7): what was bought, what it cost, where the
          proof went — everything this ticket's page deliberately does not repeat. */}
      {orderToken !== null && (
        <LocaleLink href={orderLinkPath(orderToken)} className={buttonClasses("secondary", "self-start")}>
          {t("orderLink")}
        </LocaleLink>
      )}
    </BuyerShell>
  );
}
