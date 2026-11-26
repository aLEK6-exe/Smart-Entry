import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { readEmailLogRows, type EmailLogEntry } from "@/lib/email-log";
import { ORDER_STATUSES, orderBadgeTone, orderHolding } from "@/lib/order-status";
import { PROOF_BUCKET } from "@/lib/payment-proof";
import { can, type OrgRole } from "@/lib/permissions";
import {
  applyQueueFilters,
  countAwaiting,
  duplicateProofHashes,
  parseQueueStatus,
} from "@/lib/review-queue";
import { isReviewableStatus } from "@/lib/review";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { formatPriceMinor } from "@/lib/ticket-types";
import { loadTeamMembers } from "../../../team/team-members";
import { loadReviewOrders, loadTicketTypeNames } from "./load-review-orders";
import { ExtendHoldButton, ReopenExpiredButton } from "./hold-controls";
import { ProofPreview } from "./proof-preview";
import { ResendTicketsButton } from "./resend-button";
import { ReviewControls } from "./review-controls";
import { RrppAssignment } from "./rrpp-assignment";
import { VoidControl } from "./void-control";

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The edit form's own input style: the queue's filter selects are the dashboard's inputs too.
const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

// Step 2.5, Part 3: the review queue's READ side. One page, one query: every order of the event
// with its lines and its proofs (load-review-orders.ts, through the signed-in organizer's client,
// so row-level security applies), filtered in memory (review-queue.ts) because the awaiting count
// needs the whole set anyway. Part 4 adds the write side on top of these rows: the approve and
// reject buttons, the reason, and the proof preview.
//
// WHO MAY OPEN IT: owner, manager and payment_reviewer (view_orders — the events/new rule widened
// by exactly the one role the RLS read policies already allow). Everyone else, a removed member
// included, gets the same 404 as a wrong address, so nobody can tell the page exists.
export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
  searchParams: Promise<{ status?: string | string[]; type?: string | string[]; rrpp?: string | string[] }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  const { status: rawStatus, type: rawType, rrpp: rawRrpp } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("Orders");
  const tEvents = await getTranslations("Events");
  const tRrpp = await getTranslations("Orders.rrpp");
  // The status words and the rejection label are the buyer's page's own words (order-status.ts
  // decides the tone): the buyer's page and the organizer's queue are one product, not two.
  const tOrder = await getTranslations("Order");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see that user is set.
    return null;
  }

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();

  // Owner, manager and payment_reviewer (view_orders, the matrix's "all orders and payment
  // proofs" row). A door_staff or rrpp member gets the same 404 as a wrong address.
  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "view_orders")) notFound();

  // 2.9 Part 4: the two organizer doors render only for the roles the database's doors admit —
  // the void press on approved rows (void_tickets: owner/manager, never the reviewer who may
  // approve) and the comp/cash form's link (create_comp_orders: owner/manager). A reviewer's
  // queue looks exactly as it did, because a button that would always answer not_allowed is a
  // lie, and the page refuses to draw it.
  const canVoid = can({ role }, "void_tickets");
  const canComp = can({ role }, "create_comp_orders");
  // 2.9 Part 6: the audit view's link — owner/manager only (the audit read policy's own set);
  // the reviewer's queue stays exactly as it was.
  const canViewAudit = can({ role }, "view_audit_log");
  const canReassign = can({ role }, "reassign_order_attribution");

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization of
  // the address: an event of another organization is a 404 here even if the person can read it.
  // No event-status gate, the same decision the database made in Part 2: reviewing money the
  // buyer says they sent is the organizer's judgment, whatever the event's lifecycle says.
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();

  const [orders, typeNames, team] = await Promise.all([
    loadReviewOrders(supabase, event.id),
    loadTicketTypeNames(supabase, event.id),
    canReassign ? loadTeamMembers(supabase, org.id) : null,
  ]);
  const promoters = (team ?? [])
    .filter((member) => member.role === "rrpp")
    .map(({ id, email }) => ({ id, label: email ?? tRrpp("reference", { suffix: id.slice(-8) }) }));
  const referralLabels = new Map(promoters.map(({ id, label }) => [id, label]));
  for (const order of orders ?? []) {
    const id = order.rrppMembershipId;
    if (id !== null && !referralLabels.has(id)) {
      referralLabels.set(id, tRrpp("reference", { suffix: id.slice(-8) }));
    }
  }

  // The page's language for the amounts and the clock: Spanish uses the Paraguayan format (D16),
  // English its own. Every instant is shown in the EVENT'S timezone, read from the event row.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timezone = typeof event.timezone === "string" ? event.timezone : "";
  const instant = (iso: string): string | null => formatSaleInstant(iso, timezone, formatLocale);
  // An amount that cannot be formatted is said so, never replaced by a guess. The currency is the
  // ORDER'S own (a row carries what was charged), not the event's today-value.
  const price = (minor: number, currency: string): string =>
    formatPriceMinor(minor, currency, formatLocale) ?? t("priceUnavailable");

  // The filters the address carries. The status defaults to "awaiting" (the queue's own view);
  // anything the page does not know is that default. The type is honored only when it names one
  // of THIS event's types — a stale or foreign id is the default (all), never an empty list.
  const statusFilter = parseQueueStatus(typeof rawStatus === "string" ? rawStatus : undefined);
  const typeFilter =
    typeNames !== null && typeof rawType === "string" && typeNames.has(rawType) ? rawType : null;
  const rrppFilter =
    typeof rawRrpp === "string" && (rawRrpp === "none" || referralLabels.has(rawRrpp)) ? rawRrpp : null;

  // All-or-nothing (review-queue.ts): either both reads succeeded, or the page says it could not
  // load the orders — a queue an organizer may approve half of must never be a queue that quietly
  // dropped a row, and a queue whose lines it cannot name is the same refusal.
  const loadFailed = orders === null || typeNames === null;
  const filtered = loadFailed ? [] : applyQueueFilters(orders, statusFilter, typeFilter, rrppFilter);
  const awaiting = orders === null ? 0 : countAwaiting(orders);
  const duplicates = orders === null ? new Set<string>() : duplicateProofHashes(orders);

  // Part 4: the preview's short-lived signed URLs, minted HERE on the server for the newest proof
  // of every REVIEWABLE row (nobody needs to zoom in on history). A mint that fails draws no
  // preview, not a load failure — the row keeps its facts, and the organizer can refresh. The
  // bucket is private; the URL is the only door and it closes in five minutes.
  const proofUrls = new Map<string, string>();
  if (!loadFailed) {
    for (const order of filtered) {
      if (!isReviewableStatus(order.status) || order.proof === null) continue;
      const { data } = await supabase.storage
        .from(PROOF_BUCKET)
        .createSignedUrl(order.proof.storagePath, 300);
      if (data && typeof data.signedUrl === "string" && data.signedUrl !== "") {
        proofUrls.set(order.id, data.signedUrl);
      }
    }
  }

  // 2.7 Part 5: the per-order DELIVERY LOG (DLV-04's organizer half). Read through the SIGNED-IN
  // organizer's client — never the service role — so row-level security is the gate: the email_log
  // read policy is owner, manager and admin, so a payment_reviewer's identical query returns
  // nothing and their rows simply carry no block (the log is the money team's trail, not the
  // reviewer's). One query for the filtered orders' ids, grouped here, read per order with
  // readEmailLogRows' all-or-nothing (an organizer shown two of three sends would trust a log that
  // lies — a row that will not vouch draws no block, the same silence as a reviewer's).
  const emailLogs = new Map<string, readonly EmailLogEntry[]>();
  if (!loadFailed && filtered.length > 0) {
    const { data: logRows } = await supabase
      .from("email_log")
      .select("id, order_id, type, status, provider_id, error, created_at")
      .in(
        "order_id",
        filtered.map((order) => order.id),
      )
      .order("created_at", { ascending: false });
    if (Array.isArray(logRows)) {
      const byOrder = new Map<string, unknown[]>();
      for (const row of logRows) {
        if (typeof row !== "object" || row === null) continue;
        const orderId = (row as Record<string, unknown>).order_id;
        if (typeof orderId !== "string") continue;
        const list = byOrder.get(orderId) ?? [];
        list.push(row);
        byOrder.set(orderId, list);
      }
      for (const [orderId, rows] of byOrder) {
        const entries = readEmailLogRows(rows);
        if (entries !== null && entries.length > 0) emailLogs.set(orderId, entries);
      }
    }
  }

  // A plain GET form, no script: the address is the whole state of the filter, so it can be
  // shared, bookmarked and reloaded. getPathname builds the localized action (the /es prefix),
  // and the form replaces the whole query string with its own two fields.
  const formAction = getPathname({
    href: `/dashboard/${org.slug}/events/${event.id}/orders`,
    locale,
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <Link href={`/dashboard/${org.slug}`} className="text-sm opacity-70 underline">
          {tEvents("newBack", { name: org.name })}
        </Link>
        <h1 className="text-2xl font-bold">{t("title")}</h1>
        <p className="break-words text-sm opacity-70">{event.title}</p>
        {/* ORD-14's count, the queue's own header: how much work is waiting, whatever filter the
            rows below are showing. Zero says nothing — the rows already say it. */}
        {awaiting > 0 && <p className="text-sm">{t("awaiting", { count: awaiting })}</p>}
        {/* 2.9 Part 4, ORD-11: the comp/cash form's door, for the two roles the database's door
            admits. The queue stays the reviewer's page it always was; this one link widens only
            for owners and managers. */}
        {canComp && (
          <Link
            href={`/dashboard/${org.slug}/events/${event.id}/orders/new`}
            className="text-sm underline"
          >
            {t("newOrderLink")}
          </Link>
        )}
        {/* 2.9 Part 6, FRD-07: the event's audit trail, read beside the work it records. The
            link widens only for owners and managers — the door's own set — and the page it
            opens has no write of any kind. */}
        {canViewAudit && (
          <Link
            href={`/dashboard/${org.slug}/events/${event.id}/audit`}
            className="text-sm underline"
          >
            {t("auditLink")}
          </Link>
        )}
      </header>

      {loadFailed ? (
        <p role="alert" className="text-sm text-amber-300">
          {t("loadFailed")}
        </p>
      ) : (
        <>
          {canReassign && team === null && <p role="alert" className="text-sm text-danger">{tRrpp("loadFailed")}</p>}
          <form method="get" action={formAction} className="flex flex-col gap-3">
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterStatus")}</span>
              <select name="status" defaultValue={statusFilter} className={input}>
                <option value="awaiting">{t("filterAwaiting")}</option>
                {ORDER_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {tOrder(`statuses.${status}`)}
                  </option>
                ))}
                <option value="all">{t("filterAll")}</option>
              </select>
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="opacity-70">{t("filterType")}</span>
              <select name="type" defaultValue={typeFilter ?? ""} className={input}>
                <option value="">{t("filterAll")}</option>
                {[...typeNames.entries()].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {referralLabels.size > 0 && (
              <label className="flex flex-col gap-2 text-sm">
                <span className="opacity-70">{tRrpp("filter")}</span>
                <select name="rrpp" defaultValue={rrppFilter ?? ""} className={input}>
                  <option value="">{t("filterAll")}</option>
                  <option value="none">{tRrpp("none")}</option>
                  {[...referralLabels].map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                </select>
              </label>
            )}
            <button
              type="submit"
              className="self-start rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold"
            >
              {t("filterApply")}
            </button>
          </form>

          {orders.length === 0 ? (
            <section className="flex flex-col gap-1 rounded-xl border border-white/15 p-4">
              <h2 className="font-semibold">{t("emptyTitle")}</h2>
              <p className="text-sm opacity-70">{t("emptyBody")}</p>
            </section>
          ) : filtered.length === 0 ? (
            <p className="text-sm opacity-70">{t("emptyFiltered")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {filtered.map((order) => {
                // A time or amount that cannot be shown draws no line rather than a wrong one —
                // the same rule as the buyer's page.
                const placed = instant(order.placedAt);
                const deadline =
                  orderHolding(order.status) && order.expiresAt !== null
                    ? instant(order.expiresAt)
                    : null;
                const proofAt = order.proof === null ? null : instant(order.proof.uploadedAt);
                // ORD-15: the newest proof's hash, seen on another order of this event. A warning,
                // never a block — the same screenshot twice is what the organizer wants to SEE.
                const duplicate = order.proof !== null && duplicates.has(order.proof.fileHash);
                const referralLabel = referralLabels.get(order.rrppMembershipId ?? "") ?? tRrpp("none");
                return (
                  <li key={order.id} className="flex flex-col gap-2 rounded-xl border border-white/15 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 break-all font-mono text-sm">{order.reference}</p>
                      <Badge tone={orderBadgeTone(order.status)}>
                        {tOrder(`statuses.${order.status}`)}
                      </Badge>
                    </div>
                    <div className="flex flex-col gap-0.5 text-sm">
                      <p>
                        <span className="opacity-70">{t("buyer")}: </span>
                        {order.buyerName}
                      </p>
                      <p className="opacity-70">{order.buyerEmail}</p>
                      {order.buyerPhone !== "" && <p className="opacity-70">{order.buyerPhone}</p>}
                    </div>
                    <ul className="flex flex-col gap-0.5 text-sm">
                      {order.lines.map((line) => (
                        <li key={line.ticketTypeId}>
                          {t("lineQuantity", {
                            count: line.quantity,
                            name: typeNames.get(line.ticketTypeId) ?? t("typeMissing"),
                          })}
                          <span className="opacity-70">
                            {" · "}
                            {t("unitPrice", { price: price(line.unitPriceMinor, order.currency) })}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-sm">
                      <span className="opacity-70">{t("total")}: </span>
                      <span className="font-semibold">{price(order.totalMinor, order.currency)}</span>
                    </p>
                    {canReassign && team !== null && (promoters.length > 0 || order.rrppMembershipId !== null) ? (
                      <RrppAssignment
                        orgId={org.id}
                        eventId={event.id}
                        orderId={order.id}
                        current={order.rrppMembershipId}
                        currentLabel={referralLabel}
                        promoters={promoters}
                      />
                    ) : order.rrppMembershipId !== null && (
                      <p className="text-sm text-fg-muted">{tRrpp("current", { label: referralLabel })}</p>
                    )}
                    {placed !== null && (
                      <p className="text-sm opacity-70">
                        {t("placed")}: {placed}
                      </p>
                    )}
                    {deadline !== null && (
                      <p className="text-sm opacity-70">
                        {t("deadline")}: {deadline}
                      </p>
                    )}
                    {/* A proof-less order says so (pending_payment rows are in the queue under the
                        status filter); a proof whose TIME cannot be shown draws no line rather
                        than a wrong one — the same rule as placed and deadline. */}
                    {order.proof === null && (
                      <p className="text-sm">
                        <span className="opacity-70">{t("proof")}: </span>
                        {t("proofNone")}
                      </p>
                    )}
                    {order.proof !== null && proofAt !== null && (
                      <p className="text-sm">
                        <span className="opacity-70">{t("proof")}: </span>
                        {t("proofUploaded", { time: proofAt })}
                      </p>
                    )}
                    {duplicate && <p className="text-sm text-amber-300">{t("duplicate")}</p>}
                    {/* Part 4's write side: the two presses and the preview live only on the rows
                        that wait (proof_submitted) — history has nothing to decide and nothing to
                        zoom in on. */}
                    {isReviewableStatus(order.status) && (
                      <div className="flex flex-col gap-2">
                        <ReviewControls
                          orgId={org.id}
                          eventId={event.id}
                          orderId={order.id}
                        />
                        {proofUrls.has(order.id) && order.proof !== null && (
                          <ProofPreview
                            url={proofUrls.get(order.id)!}
                            mimeType={order.proof.mimeType}
                          />
                        )}
                      </div>
                    )}
                    {/* 2.8 Part 3, ORD-06: the hold doors. "Extender plazo" on every row that
                        still holds — pending, awaiting or rejected, whatever filter shows it —
                        because the buyer's clock is the organizer's to move; "Reabrir pedido" on
                        an expired row, because the stock the expiry released may still be there.
                        Both are one press (hold-controls.tsx says why) and both answer under
                        themselves when the door refuses. */}
                    {orderHolding(order.status) && (
                      <ExtendHoldButton orgId={org.id} eventId={event.id} orderId={order.id} />
                    )}
                    {order.status === "expired" && (
                      <ReopenExpiredButton orgId={org.id} eventId={event.id} orderId={order.id} />
                    )}
                    {/* Why it was rejected, in the organizer's own words, verbatim (ORD-10): the
                        buyer's page already shows this same text to the buyer. */}
                    {order.status === "rejected" &&
                      order.rejectReason !== null &&
                      order.rejectReason !== "" && (
                        <div className="flex flex-col gap-0.5 text-sm">
                          <span className="opacity-70">{tOrder("rejectReasonLabel")}</span>
                          <p className="whitespace-pre-line">{order.rejectReason}</p>
                        </div>
                      )}
                    {/* 2.7 Part 5, DLV-03's organizer half: the resend on an approved row (the
                        sender itself re-checks the status, so a stale press sends nothing).
                        2.9 Part 4, ORD-12: beside it, the void press — owner/manager only (the
                        reviewer who may approve may not un-approve), one press in a disclosure
                        with an optional reason (void-control.tsx says why). */}
                    {order.status === "approved" && (
                      <div className="flex flex-col gap-2">
                        <ResendTicketsButton orgId={org.id} eventId={event.id} orderId={order.id} />
                        {canVoid && (
                          <VoidControl orgId={org.id} eventId={event.id} orderId={order.id} />
                        )}
                      </div>
                    )}
                    {/* 2.7 Part 5, DLV-04: the per-order delivery log. Each row names what left,
                        when, and how it ended — the error word is the log's own sanitized word,
                        never an address (the log is append-only). Owners and managers only: the
                        query above already decided, through RLS, who holds this trail. */}
                    {emailLogs.has(order.id) && (
                      <div className="flex flex-col gap-1 rounded-xl border border-white/15 p-3 text-sm">
                        <span className="opacity-70">{t("logHeading")}</span>
                        <ul className="flex flex-col gap-0.5">
                          {emailLogs.get(order.id)!.map((entry) => {
                            const at = instant(entry.createdAt);
                            return (
                              <li key={entry.id}>
                                {t(`logTypes.${entry.type}`)}
                                {" · "}
                                <span
                                  className={
                                    entry.status === "failed"
                                      ? "text-amber-300"
                                      : entry.status === "sent"
                                        ? "text-emerald-300"
                                        : "opacity-70"
                                  }
                                >
                                  {t(`logStatuses.${entry.status}`)}
                                </span>
                                {at !== null && <span className="opacity-70"> · {at}</span>}
                                {entry.error !== null && (
                                  <span className="opacity-70"> · {entry.error}</span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </main>
  );
}
