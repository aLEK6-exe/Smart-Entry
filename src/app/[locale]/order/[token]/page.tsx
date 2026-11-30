import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { CopyRow } from "@/components/copy-row";
import { ProofUpload } from "@/components/proof-upload";
import { Badge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link } from "@/i18n/navigation";
import { readBankRow, readCheckoutBankDetails, CHECKOUT_BANK_FIELDS } from "@/lib/checkout";
import { verifyOrderToken } from "@/lib/order-link";
import { orderLinkKeys } from "@/lib/order-link-server";
import {
  isOrderStatus,
  orderHolding,
  orderStepStates,
  readIssuedTickets,
  readOrderLines,
  type IssuedTicket,
  type OrderLineView,
  type OrderStatus,
  type OrderStepName,
} from "@/lib/order-status";
import { orderStatusTone } from "@/lib/order-status-tone";
import { publicPriceText } from "@/lib/public-event";
import { createSecretClient } from "@/lib/supabase/secret";
import { ticketPagePath } from "@/lib/ticket-link";
import { ticketSigner } from "@/lib/ticket-signer-server";
import { signTicketToken } from "@/lib/ticket-token";
import { structurePeopleTotal } from "@/lib/ticket-structure";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import type { BankDetailField } from "@/lib/org-settings";

// The buyer's order-status page (step 2.4, ORD-05, AUTH-05): `/order/{token}`, where the token is
// a signed magic link — the buyer has no account (D7), so the LINK is the login. The page is what
// the confirmation hands out and what 2.7's e-mail will carry.
//
// THE TOKEN IS THE WHOLE OF THE AUTHORITY and the page trusts nothing else: no cookie, no session,
// no order id in the query. One answer for every failure — the SAME 404 for a malformed token, an
// unknown kid, a bad signature and a wrong length — so a guesser cannot even learn WHY a guess
// failed. The order is then read through the secret-key client (service_role), because the buyer
// is anonymous: there is no RLS identity to read with, and the signature has already proved the
// visitor holds the link the server signed for exactly this order.
//
// WHAT IT SHOWS: the timeline (placed → payment sent → approved, the step that failed marked), the
// status badge, the instructions each status owes the buyer, and — while the order still holds its
// stock — the deadline, the copy rows to pay with (reference, exact amount, bank details), and the
// proof upload (2.3's component, re-used): the re-upload after a rejection is ORD-05's second half.
// A rejected order also shows the organizer's reason, verbatim: the buyer earned that answer.
// On an APPROVED order, 2.6 Part 5 adds the tickets block (ORD-21/22): the lines with their
// structure ("4 × General, group pass, 1 QR" — the same words the confirmation used), each line's
// tickets under it (the holder name as issued, "admits N" for a group pass), and the total in
// people. The lines come with the order's own read (order_items embedded); the tickets are a
// second read through the same secret client, and the block shows only when BOTH read whole — an
// approved order promised tickets, and a block that cannot name them is worse than no block.
// No index: this is the buyer's own business, not a page for a search engine.

type PageProps = {
  params: Promise<{ locale: string; token: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Order" });
  // The buyer's order is nobody else's business: no index, and a title that names no order.
  return { title: t("title"), referrer: "no-referrer", robots: { index: false } };
}

/** One step of the timeline, walked in order: placed, proof, approved. */
const STEP_LABEL_KEYS: Readonly<Record<OrderStepName, string>> = {
  placed: "stepPlaced",
  proof: "stepProof",
  approved: "stepApproved",
};

// The bank fields in display order, with their label keys (the same words the confirmation shows,
// so the buyer reads one product, not two).
const BANK_LABEL_KEYS: Readonly<Record<BankDetailField, string>> = {
  bank: "bankBank",
  holder: "bankHolder",
  account: "bankAccount",
  notes: "bankNotes",
};

/** The row the secret client read, narrowed to what the page shows — or null when it cannot. */
function readOrderRow(data: unknown): OrderView | null {
  if (typeof data !== "object" || data === null) return null;
  const row = data as Record<string, unknown>;
  const {
    id,
    event_id,
    reference,
    status,
    total_minor,
    currency,
    expires_at,
    reject_reason,
    order_items: orderItems,
    events,
  } = row;
  if (typeof id !== "string" || typeof event_id !== "string") return null;
  if (typeof reference !== "string" || reference === "") return null;
  if (!isOrderStatus(status)) return null;
  if (typeof total_minor !== "number" || !Number.isSafeInteger(total_minor) || total_minor < 0) return null;
  if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return null;
  if (expires_at !== null && typeof expires_at !== "string") return null;
  if (reject_reason !== null && typeof reject_reason !== "string") return null;
  let event = events;
  if (Array.isArray(event)) event = event[0];
  if (typeof event !== "object" || event === null) return null;
  const eventRow = event as Record<string, unknown>;
  if (typeof eventRow.title !== "string" || eventRow.title === "") return null;
  if (typeof eventRow.timezone !== "string" || eventRow.timezone === "") return null;
  const { override, orgBank } = readBankRow(eventRow);
  return {
    id,
    eventId: event_id,
    reference,
    status,
    totalMinor: total_minor,
    currency,
    expiresAt: expires_at,
    rejectReason: reject_reason,
    // The lines are readOrderLines' business (Part 5): raw until that reader vouches for them.
    orderItems,
    eventTitle: eventRow.title,
    eventTimezone: eventRow.timezone,
    bank: readCheckoutBankDetails(override, orgBank),
  };
}

type OrderView = {
  id: string;
  eventId: string;
  reference: string;
  status: OrderStatus;
  totalMinor: number;
  currency: string;
  /** ISO text or null; the deadline line only shows while the hold runs. */
  expiresAt: string | null;
  rejectReason: string | null;
  /** The order's lines, raw from the embed; readOrderLines reads them or refuses them whole. */
  orderItems: unknown;
  eventTitle: string;
  eventTimezone: string;
  bank: ReturnType<typeof readCheckoutBankDetails>;
};

/** The timeline dot and its label, per step state. */
function stepDot(state: string): string {
  switch (state) {
    case "done":
      return "border-accent bg-accent";
    case "current":
      return "border-accent bg-transparent";
    case "danger":
      return "border-danger bg-danger";
    default:
      return "border-line-strong bg-transparent";
  }
}

function stepText(state: string): string {
  switch (state) {
    case "done":
    case "current":
      return "text-fg";
    case "danger":
      return "text-danger";
    default:
      return "text-fg-muted";
  }
}

export default async function OrderStatusPage({ params }: PageProps) {
  const { locale, token } = await params;
  setRequestLocale(locale);

  // The token, and nothing else. Every failure is the same notFound.
  const verified = verifyOrderToken(token, { keys: orderLinkKeys() });
  if (!verified.ok) notFound();

  const supabase = createSecretClient();
  const { data, error } = await supabase
    .from("orders")
    .select(
      `id, event_id, reference, status, total_minor, currency, expires_at, reject_reason,
       order_items ( quantity, delivery_mode, holder_names,
                     ticket_types ( id, name, sort_order, created_at ) ),
       events ( title, timezone, bank_details_override, organizations ( bank_details ) )`,
    )
    .eq("id", verified.orderId)
    .maybeSingle();

  const t = await getTranslations("Order");
  // The copy rows and the bank labels are the confirmation's own words: one product, one voice.
  const tCheckout = await getTranslations("Checkout");
  const tPublic = await getTranslations("PublicEvent");

  // A read that failed is not a page that does not exist: the token is fine, the database hiccuped.
  if (error !== null) {
    return (
      <SiteShell>
        <Surface className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-bold text-balance">{t("heading")}</h1>
          <p role="alert" className="font-body text-sm font-medium text-danger">
            {t("readError")}
          </p>
        </Surface>
      </SiteShell>
    );
  }

  const order = readOrderRow(data);
  // A token nobody signed says notFound; a token the server signed points at an order that must
  // exist (orders are never deleted), so this is the same answer for a case that cannot happen.
  if (order === null) notFound();

  const holding = orderHolding(order.status);
  const steps = orderStepStates(order.status);
  const amountText = publicPriceText(order.totalMinor, order.currency, tPublic("free"), locale);
  const deadline =
    holding && order.expiresAt !== null
      ? formatSaleInstant(order.expiresAt, order.eventTimezone, locale)
      : null;

  // The tickets block (Part 5, ORD-21/22; 2.7 Part 4 adds each ticket's own page link), on an
  // approved order only: the lines with their structure from the order's own read, and the tickets
  // issued at approval from a second read through the same secret client. The tickets are placed
  // under their line — one order line per type, so the type id is the key — in the line's own
  // order, the holder names alphabetically within a line (the issued_at of one approval's batch is
  // one clock tick; determinism is the promise, not the order somebody typed). Both readers must
  // vouch whole: an approved order PROMISED tickets, and a block that cannot name them all is
  // worse than no block at all. Each ticket links to its own unguessable page (DLV-02), the token
  // minted fresh at render with the current signer — no signer, no links; the block still names
  // every ticket of the order (the same honest degrade the order link taught).
  let ticketsBlock: {
    lines: readonly OrderLineView[];
    tickets: readonly IssuedTicket[];
    links: ReadonlyMap<string, string>;
  } | null = null;
  if (order.status === "approved") {
    const lines = readOrderLines(order.orderItems);
    if (lines !== null) {
      const { data: ticketRows, error: ticketError } = await supabase
        .from("tickets")
        .select("id, ticket_type_id, holder_name, entries")
        .eq("order_id", order.id);
      const lineOrder = new Map(lines.map((line, index) => [line.ticketTypeId, index]));
      const tickets =
        ticketError !== null
          ? null
          : readIssuedTickets(
              [...(ticketRows ?? [])].sort((a, b) => {
                const aLine = lineOrder.get((a as { ticket_type_id?: string }).ticket_type_id ?? "") ?? lines.length;
                const bLine = lineOrder.get((b as { ticket_type_id?: string }).ticket_type_id ?? "") ?? lines.length;
                if (aLine !== bLine) return aLine - bLine;
                const aName = (a as { holder_name?: string }).holder_name ?? "";
                const bName = (b as { holder_name?: string }).holder_name ?? "";
                return aName < bName ? -1 : aName > bName ? 1 : 0;
              }),
            );
      if (tickets !== null && tickets.length > 0) {
        const signer = ticketSigner();
        const links = new Map<string, string>();
        if (signer !== null) {
          for (const ticket of tickets) {
            try {
              links.set(
                ticket.ticketId,
                signTicketToken({ eventId: order.eventId, ticketId: ticket.ticketId, entries: ticket.entries }, signer),
              );
            } catch {
              // A row the reader vouched for cannot fail the mint; one link fewer either way.
            }
          }
        }
        ticketsBlock = { lines, tickets, links };
      }
    }
  }
  // The people total, all-or-nothing like the confirmation's: only when every line's structure
  // read whole does the page count the people on them.
  const peopleTotal =
    ticketsBlock !== null && ticketsBlock.lines.every((line) => line.structure !== null)
      ? structurePeopleTotal(
          ticketsBlock.lines.map((line) => {
            if (line.structure === null) throw new Error("every line read whole — the guard said so");
            return line.structure;
          }),
        )
      : null;

  return (
    <SiteShell snug>
      <Surface className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold text-balance">{t("heading")}</h1>
          <Badge tone={orderStatusTone(order.status)}>{t(`statuses.${order.status}`)}</Badge>
        </div>
        <p className="font-body text-sm text-fg-muted">{order.eventTitle}</p>

        {/* The timeline (ORD-05): three steps, the one the order stands on marked, the failed one
            in danger. Mobile-first: a vertical walk reads at a glance and needs no min-width. */}
        <ol className="mt-1 flex flex-col gap-2.5" aria-label={t("stepsLabel")}>
          {(Object.keys(steps) as OrderStepName[]).map((step) => {
            const state = steps[step];
            return (
              <li key={step} className="flex items-center gap-3">
                <span aria-hidden="true" className={cx("size-3.5 shrink-0 rounded-full border-2", stepDot(state))} />
                <span className={cx("font-body text-sm", stepText(state))}>{t(STEP_LABEL_KEYS[step])}</span>
              </li>
            );
          })}
        </ol>

        <p className="font-body text-sm text-fg">{t(`instructions.${order.status}`)}</p>
        {deadline !== null && (
          <p className="font-body text-sm text-fg-muted">{t("deadline", { time: deadline })}</p>
        )}
      </Surface>

      {/* The tickets an approval issued (2.6 Part 5, ORD-21/22; 2.7 Part 4 links each to its own
          page, DLV-02): the lines with their structure — the confirmation's own words, so the
          buyer reads one product — each line's tickets under it, and the total in people. A group
          pass says how many it admits; a separate ticket's name says the rest. Each ticket is a
          link to its own unguessable page — the QR, the siblings, the whole of it. */}
      {ticketsBlock !== null && (
        <Surface as="section" className="flex flex-col gap-4">
          <h2 className="font-display text-xl font-bold">{t("ticketsHeading")}</h2>
          {ticketsBlock.lines.map((line) => {
            const lineTickets = ticketsBlock.tickets.filter(
              (ticket) => ticket.ticketTypeId === line.ticketTypeId,
            );
            return (
              <div key={line.ticketTypeId} className="flex flex-col gap-1.5">
                <p className="font-body text-sm font-medium text-fg">
                  {tCheckout("summaryLine", { quantity: line.quantity, name: line.typeName })}
                  {line.structure !== null && (
                    <span className="font-normal text-fg-muted">
                      {" · "}
                      {line.structure.mode === "group"
                        ? tCheckout("structureGroup")
                        : tCheckout("structureSeparate", { count: line.structure.quantity })}
                    </span>
                  )}
                </p>
                <ul className="flex flex-col gap-1">
                  {lineTickets.map((ticket) => {
                    const ticketToken = ticketsBlock.links.get(ticket.ticketId);
                    const lineText = (
                      <>
                        {ticket.holderName}
                        {ticket.entries > 1 && (
                          <span className="text-fg-muted"> — {t("ticketAdmits", { count: ticket.entries })}</span>
                        )}
                      </>
                    );
                    return (
                      <li key={ticket.ticketId} className="font-body text-sm text-fg">
                        {ticketToken === undefined ? (
                          lineText
                        ) : (
                          <Link
                            href={ticketPagePath(ticketToken)}
                            className={textLinkClasses("inline")}
                          >
                            {lineText}
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          {peopleTotal !== null && (
            <p className="font-body text-sm text-fg-muted">
              {tCheckout("peopleTotal", { count: peopleTotal })}
            </p>
          )}
        </Surface>
      )}

      {/* Why it was rejected, in the organizer's own words. */}
      {order.status === "rejected" && order.rejectReason !== null && order.rejectReason !== "" && (
        // The danger tint, not a plain card: this is the one block on the page the buyer has to
        // act on. A plain element, so it carries one fill.
        <div className="flex flex-col gap-1 rounded-ui-md border border-danger bg-danger-soft p-4 sm:p-6">
          <p className="font-body text-sm font-semibold text-danger">{t("rejectReasonLabel")}</p>
          <p className="font-body text-sm whitespace-pre-line text-fg">{order.rejectReason}</p>
        </div>
      )}

      {/* What the buyer pays with, only while paying is what is left to do. */}
      {holding && (
        <Surface className="flex flex-col gap-5">
          <CopyRow label={tCheckout("referenceLabel")} value={order.reference} big />
          {amountText !== null && <CopyRow label={tCheckout("amountLabel")} value={amountText} />}
          {order.bank !== null ? (
            (CHECKOUT_BANK_FIELDS as readonly BankDetailField[])
              .filter((field) => order.bank?.[field].trim() !== "")
              .map((field) => (
                <CopyRow
                  key={field}
                  label={tCheckout(BANK_LABEL_KEYS[field])}
                  value={order.bank?.[field] ?? ""}
                  preLine={field === "notes"}
                  copyable={field !== "notes"}
                />
              ))
          ) : (
            <p role="status" className="font-body text-sm text-fg-muted">
              {tCheckout("noBank")}
            </p>
          )}
        </Surface>
      )}

      {/* The proof (2.3's upload, re-used): the first upload while pending, the correction while
          the review runs, the re-upload after a rejection — ORD-05's second half. The page around
          it refreshes on success, so the status the buyer just moved is the one they see. */}
      {holding && <ProofUpload orderId={order.id} eventId={order.eventId} orderToken={token} refreshOnUpload />}
    </SiteShell>
  );
}
