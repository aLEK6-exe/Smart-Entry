"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useState } from "react";
import { Link } from "@/i18n/navigation";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { cx } from "@/components/ui/cx";
import { CopyRow } from "@/components/copy-row";
import {
  BUYER_ID_NUMBER_MAX,
  BUYER_NAME_MAX,
  type BuyerField,
} from "@/lib/checkout";
import type { CompError } from "@/lib/comp-order";
import type { RecipientNamesMode } from "@/lib/event-settings";
import { publicPriceText, type PublicTicketTypeView } from "@/lib/public-event";
import {
  defaultDeliveryMode,
  holderFieldCount,
  modePickerVisible,
  nameFieldsVisible,
  type DeliveryMode,
} from "@/lib/ticket-structure";
import { lineTotalMinor } from "@/lib/ticket-types";
import { createCompCashOrder } from "./actions";
import type { CompState } from "./types";

const IDLE: CompState = { status: "idle" };

// The heading of each card of the form: an h3, under the page's own h2.
const SECTION_HEADING = "font-display text-base font-semibold text-fg";

// A radio option (the dashboard's pattern): the native control in the accent color, inside a
// label at least 44 px tall. Every option here is two lines, a name and what it means, so the
// control lines up with the first one.
const RADIO_LABEL = "flex min-h-11 cursor-pointer items-start gap-3 py-1.5 font-body text-sm text-fg";
const RADIO_INPUT = "mt-0.5 size-5 shrink-0 accent-accent";

// Errors that say the page on screen is out of date (the checkout's own set) — plus the comp
// form's own authority word: the page rendered only after proving the organizer owns or manages
// the event, so a comp_not_allowed means the membership was deleted or its role edited while the
// form sat open. In every case the Refresh button re-reads the truth (which may be the honest
// 404), never automatically.
const STALE_ERRORS: ReadonlySet<CompError> = new Set<CompError>([
  "event_not_on_sale",
  "sold_out",
  "window_not_open",
  "ticket_type_not_available",
  "comp_not_allowed",
  "rrpp_not_available",
]);

/** What the form needs to know about the event; the fresh read stays on the server. */
export type CompEventInfo = {
  currency: string;
  maxEntriesPerOrder: number;
  /** The three structure settings (EVT-10/ORD-19/20): the same facts the buyer's picker reads. */
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
};

// The numbers an error text may use, so the text follows the constants and never a copy of them.
function errorValues(error: CompError, maxEntriesPerOrder: number): Record<string, number> {
  switch (error) {
    case "buyer_name_invalid":
      return { max: BUYER_NAME_MAX };
    case "buyer_id_number_invalid":
      return { max: BUYER_ID_NUMBER_MAX };
    case "too_many_entries":
      return { max: maxEntriesPerOrder };
    default:
      return {};
  }
}

/**
 * The comp/cash form (2.9 Part 4, ORD-11): the organizer's twin of the checkout — the same
 * quantities, the same buyer fields, the same line structure the event's settings demand
 * (the door composes create_order verbatim, so a names-required event refuses a nameless comp,
 * and the form must offer the fields the sale demands) — with the one field that is the
 * organizer's alone: the source. The inputs follow the rules every form of this project follows
 * (controlled, no maxLength, no required: the site's own message in the site's own language);
 * the selects are remounted after every action answer (the checkout's own found-by-hand rule:
 * React 19 restores controlled inputs after an action but not controlled selects).
 *
 * DELIBERATELY NOT HERE, the checkout form's live NAME PREFILL: the organizer names the person
 * they are comping, and a blank is not a hole — the database writes the buyer's name and the
 * numbered guests (ORD-20's defaults, the door's own honest fill), so a prefill would only
 * fight the organizer on the line they opened on purpose.
 *
 * After a successful press the form becomes the confirmation: the reference to copy, the total,
 * the tickets the door issued, and what the e-mail did — the buyer form's own rule (a refresh
 * loses the created state, and the next comp is a fresh press, never an accident).
 */
export function CompForm({
  orgId,
  eventId,
  queueHref,
  event,
  types,
  promoters,
  locale,
}: {
  orgId: string;
  eventId: string;
  /** The queue's own address, for the confirmation's way back. */
  queueHref: string;
  event: CompEventInfo;
  types: readonly PublicTicketTypeView[];
  promoters: readonly { id: string; label: string }[] | null;
  locale: string;
}) {
  const t = useTranslations("CompOrder");
  const tPublic = useTranslations("PublicEvent");
  const tRrpp = useTranslations("Orders.rrpp");
  const router = useRouter();
  const ticketsHeadingId = useId();
  const summaryHeadingId = useId();
  const buyerHeadingId = useId();

  const [actionCount, setActionCount] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (previous: CompState, formData: FormData): Promise<CompState> => {
      const result = await createCompCashOrder(previous, formData);
      setActionCount((count) => count + 1);
      return result;
    },
    IDLE,
  );

  const [source, setSource] = useState<"comp" | "cash">("comp");
  const [rrppMembershipId, setRrppMembershipId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [buyer, setBuyer] = useState({ name: "", email: "", phone: "", idNumber: "" });
  const structureSettings = {
    allowSeparate: event.allowSeparate,
    allowGroup: event.allowGroup,
    recipientNames: event.recipientNames,
  };
  const defaultMode = defaultDeliveryMode(structureSettings);
  const [modes, setModes] = useState<Record<string, DeliveryMode>>({});
  const [holders, setHolders] = useState<Record<string, string[]>>({});

  // Belt and braces for React's action reset (the checkout's own comment, replayed): if the
  // remount inside the action's own continuation is clobbered by the reset, this runs after the
  // state's render and remounts the pickers again.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a framework workaround, see above
    if (state.status !== "idle") setActionCount((count) => count + 1);
  }, [state]);

  const setQuantity = (id: string) => (value: string) => {
    const quantity = Number(value);
    setQuantities((current) => ({ ...current, [id]: quantity }));
    // A line of one cannot be a group pass (ORD-19, the checkout's own rule).
    if (quantity === 1 && event.allowSeparate) {
      setModes((current) => (current[id] === undefined ? current : { ...current, [id]: "separate" }));
    }
  };
  const setBuyerField = (field: keyof typeof buyer) => (value: string) => {
    setBuyer((current) => ({ ...current, [field]: value }));
  };
  const setMode = (typeId: string, mode: DeliveryMode) => {
    setModes((current) => ({ ...current, [typeId]: mode }));
  };
  const setHolder = (typeId: string, index: number) => (value: string) => {
    setHolders((current) => {
      const line = [...(current[typeId] ?? [])];
      while (line.length < index) line.push("");
      line[index] = value;
      return { ...current, [typeId]: line };
    });
  };
  const lineMode = (typeId: string): DeliveryMode => modes[typeId] ?? defaultMode;

  // The live summary, from the page's prices; the created order's own total is what the
  // confirmation shows (the server copied the price under the lock).
  const selected: { id: string; name: string; quantity: number; totalText: string | null; structureText: string | null }[] = [];
  let totalMinor = 0;
  let entries = 0;
  for (const type of types) {
    const quantity = quantities[type.id] ?? 0;
    if (quantity === 0) continue;
    const lineTotal = lineTotalMinor(type.priceMinor, quantity) ?? 0;
    totalMinor += lineTotal;
    entries += quantity;
    selected.push({
      id: type.id,
      name: type.name,
      quantity,
      totalText: publicPriceText(lineTotal, event.currency, tPublic("free"), locale),
      structureText:
        lineMode(type.id) === "group" ? t("structureGroup") : t("structureSeparate", { count: quantity }),
    });
  }
  const totalText = publicPriceText(totalMinor, event.currency, tPublic("free"), locale);
  const overCap = entries > event.maxEntriesPerOrder;

  // Where the error goes: under a buyer field, under a ticket line, or above the button.
  const errorText = (field: BuyerField): string | null =>
    state.status === "error" && state.field === field
      ? t(`errors.${state.error}`, errorValues(state.error, event.maxEntriesPerOrder))
      : null;
  const lineError = (typeId: string): string | null =>
    state.status === "error" && state.lineTypeId === typeId
      ? t(`errors.${state.error}`, errorValues(state.error, event.maxEntriesPerOrder))
      : null;
  const shownTypeIds = new Set(types.map((type) => type.id));
  const formError =
    state.status === "error" &&
    state.field === null &&
    (state.lineTypeId === null || !shownTypeIds.has(state.lineTypeId))
      ? state.error
      : null;

  if (state.status === "created") {
    return <CompConfirmation state={state} locale={locale} queueHref={queueHref} />;
  }

  return (
    <form action={formAction} className="flex w-full max-w-2xl flex-col gap-6">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      {/* The submitted source is the hidden input, not the radios (the same reset-proof rule as
          the quantities and the modes); the radios' own name is only their grouping. */}
      <input type="hidden" name="source" value={source} />

      <Surface as="section" className="flex flex-col gap-5">
        {/* ORD-11's one organizer-only field: the source. The form cannot send the third enum
            word ('buyer' — the buyer's own door's word), and the action refuses anything but
            these two before the door is ever called. */}
        <fieldset className="flex flex-col">
          <legend className={cx(SECTION_HEADING, "mb-2")}>{t("sourceLabel")}</legend>
          {(["comp", "cash"] as const).map((option) => (
            <label key={option} className={RADIO_LABEL}>
              <input
                type="radio"
                name="source-picker"
                checked={source === option}
                onChange={() => setSource(option)}
                className={RADIO_INPUT}
              />
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{option === "comp" ? t("sourceComp") : t("sourceCash")}</span>
                <span className="text-fg-muted">
                  {option === "comp" ? t("sourceCompHelp") : t("sourceCashHelp")}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        {source === "cash" && (promoters === null ? (
          <Banner tone="warning" role="status">
            {tRrpp("loadFailed")}
          </Banner>
        ) : promoters.length > 0 && (
          <Field label={t("cashPromoter")} hint={t("cashPromoterHelp")}>
            {(control) => (
              <Select
                {...control}
                key={actionCount}
                name="rrppMembershipId"
                value={rrppMembershipId}
                onChange={(event) => setRrppMembershipId(event.target.value)}
              >
                <option key="unattributed" value="">{tRrpp("none")}</option>
                {promoters.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </Select>
            )}
          </Field>
        ))}
      </Surface>

      {/* The quantities, the checkout's own shape: only the types on sale NOW, the select
          bounded by the sale's own numbers, the submitted value on the hidden input. */}
      <Surface as="section" aria-labelledby={ticketsHeadingId} className="flex flex-col gap-4">
        <h3 id={ticketsHeadingId} className={SECTION_HEADING}>
          {t("ticketsHeading")}
        </h3>
        <ul className="flex flex-col gap-3">
          {types.map((type) => {
            const quantity = quantities[type.id] ?? 0;
            const mode = lineMode(type.id);
            return (
              <li
                key={type.id}
                className="flex flex-col gap-3 rounded-ui-sm border border-line bg-surface-2 p-3"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="flex min-w-0 flex-col">
                    <p className="font-body text-base font-semibold break-words text-fg">{type.name}</p>
                    <p className="font-body text-sm tabular-nums text-fg-muted">
                      {publicPriceText(type.priceMinor, event.currency, tPublic("free"), locale)}
                    </p>
                  </div>
                  <input type="hidden" name={`qty-${type.id}`} value={String(quantity)} />
                  <Select
                    key={`${type.id}:${actionCount}`}
                    value={String(quantity)}
                    onChange={(event_) => setQuantity(type.id)(event_.target.value)}
                    aria-label={`${type.name}: ${t("quantityLabel")}`}
                    className="w-20 shrink-0 text-center tabular-nums"
                  >
                    {quantityOptions(type, event.allowSeparate).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </Select>
                </div>

                {/* The structure of a chosen line (2.6's own rules, the door composes them
                    verbatim): the picker and the name fields the event's settings demand. */}
                {quantity > 0 && (
                  <>
                    <input type="hidden" name={`mode-${type.id}`} value={mode} />
                    {modePickerVisible(quantity, structureSettings) && (
                      <fieldset key={`mode-${type.id}:${actionCount}`} className="flex flex-col">
                        <legend className="mb-1 font-body text-sm font-medium text-fg">{t("modeLabel")}</legend>
                        {(["separate", "group"] as const).map((option) => (
                          <label key={option} className={RADIO_LABEL}>
                            <input
                              type="radio"
                              name={`mode-picker-${type.id}`}
                              checked={mode === option}
                              onChange={() => setMode(type.id, option)}
                              className={RADIO_INPUT}
                            />
                            <span className="flex min-w-0 flex-col">
                              <span className="font-medium">
                                {option === "separate" ? t("modeSeparate") : t("modeGroup")}
                              </span>
                              <span className="text-fg-muted">
                                {option === "separate" ? t("modeSeparateHelp") : t("modeGroupHelp")}
                              </span>
                            </span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {nameFieldsVisible(quantity, structureSettings) && (
                      <div key={`names-${type.id}:${actionCount}`} className="flex flex-col gap-3">
                        <p className="font-body text-sm text-fg-muted">{t("holderNameHelp")}</p>
                        {Array.from({ length: holderFieldCount(mode, quantity) }, (_, index) => (
                          <Field
                            key={index}
                            label={
                              mode === "group"
                                ? t("holderNameGroupLabel")
                                : t("holderNameLabel", { number: index + 1 })
                            }
                          >
                            {(control) => (
                              <Input
                                {...control}
                                name={`name-${type.id}-${index}`}
                                type="text"
                                value={holders[type.id]?.[index] ?? ""}
                                onChange={(event_) => setHolder(type.id, index)(event_.target.value)}
                                autoComplete="off"
                              />
                            )}
                          </Field>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {lineError(type.id) !== null && (
                  <div role="alert" className="flex flex-col gap-2">
                    <p className="font-body text-sm font-medium text-danger">{lineError(type.id)}</p>
                    {state.status === "error" && state.lineTypeId === type.id && STALE_ERRORS.has(state.error) && (
                      <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
                        {t("refresh")}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Surface>

      {/* The live summary, the event's cap the only live guard left. */}
      <Surface as="section" aria-labelledby={summaryHeadingId} className="flex flex-col gap-3">
        <h3 id={summaryHeadingId} className={SECTION_HEADING}>
          {t("summaryHeading")}
        </h3>
        {selected.length === 0 ? (
          <p className="font-body text-sm text-fg-muted">{t("summaryEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {selected.map((line) => (
              <li
                key={line.id}
                className="flex items-baseline justify-between gap-4 py-3 font-body text-sm text-fg first:pt-0"
              >
                <span className="min-w-0">
                  {t("summaryLine", { quantity: line.quantity, name: line.name })}
                  <span className="text-fg-muted"> · {line.structureText}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums text-fg-muted">{line.totalText}</span>
              </li>
            ))}
            <li className="flex items-baseline justify-between gap-4 pt-3">
              <span className="font-body text-sm font-semibold text-fg">{t("totalLabel")}</span>
              <span className="font-display text-lg font-bold whitespace-nowrap tabular-nums text-fg">
                {totalText}
              </span>
            </li>
          </ul>
        )}
        {overCap && (
          <p role="alert" className="font-body text-sm font-medium text-danger">
            {t("errors.too_many_entries", errorValues("too_many_entries", event.maxEntriesPerOrder))}
          </p>
        )}
      </Surface>

      {/* The buyer, the checkout's own fields and the same early rules. */}
      <Surface as="section" aria-labelledby={buyerHeadingId} className="flex flex-col gap-5">
        <h3 id={buyerHeadingId} className={SECTION_HEADING}>
          {t("buyerHeading")}
        </h3>
        <Field label={t("nameLabel")} error={errorText("name") ?? undefined}>
          {(control) => (
            <Input
              {...control}
              name="buyerName"
              type="text"
              value={buyer.name}
              onChange={(event_) => setBuyerField("name")(event_.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field label={t("emailLabel")} hint={t("emailHelp")} error={errorText("email") ?? undefined}>
          {(control) => (
            <Input
              {...control}
              name="buyerEmail"
              type="text"
              inputMode="email"
              value={buyer.email}
              onChange={(event_) => setBuyerField("email")(event_.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field label={t("phoneLabel")} hint={t("phoneHelp")} error={errorText("phone") ?? undefined}>
          {(control) => (
            <Input
              {...control}
              name="buyerPhone"
              type="text"
              inputMode="tel"
              value={buyer.phone}
              onChange={(event_) => setBuyerField("phone")(event_.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field
          label={t("idNumberLabel")}
          labelSuffix={t("idNumberOptional")}
          error={errorText("idNumber") ?? undefined}
        >
          {(control) => (
            <Input
              {...control}
              name="buyerIdNumber"
              type="text"
              value={buyer.idNumber}
              onChange={(event_) => setBuyerField("idNumber")(event_.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
      </Surface>

      {formError !== null && (
        <div className="flex flex-col gap-3">
          <Banner tone="danger" role="alert">
            {t(`errors.${formError}`, errorValues(formError, event.maxEntriesPerOrder))}
          </Banner>
          {STALE_ERRORS.has(formError) && (
            <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
              {t("refresh")}
            </Button>
          )}
        </div>
      )}

      <Button
        type="submit"
        loading={pending}
        disabled={selected.length === 0 || overCap}
        className="w-full sm:w-auto sm:self-start"
      >
        {t("submit")}
      </Button>
    </form>
  );
}

/**
 * 0 and every quantity from the type's minimum to its real per-order maximum — the checkout's
 * own bounds, replayed (a group-only event offers no quantity 1 at all; a pass of one is not a
 * thing, ORD-19).
 */
function quantityOptions(type: PublicTicketTypeView, allowSeparate: boolean): number[] {
  const options: number[] = [0];
  const first = allowSeparate ? type.minPerOrder : Math.max(2, type.minPerOrder);
  for (let value = first; value <= type.maxSelectable; value += 1) options.push(value);
  return options;
}

/**
 * The confirmation: the order exists, born approved with its tickets issued — the reference to
 * copy, the total (kept, not zeroed: comp says why nothing will be collected), the count, and
 * what the e-mail did. No second submit from here: the next comp is a fresh press, never an
 * accident, and the queue is one link away.
 */
function CompConfirmation({
  state,
  locale,
  queueHref,
}: {
  state: CompState & { status: "created" };
  locale: string;
  queueHref: string;
}) {
  const t = useTranslations("CompOrder");
  const tPublic = useTranslations("PublicEvent");
  const order = state.order;

  const totalText = publicPriceText(order.totalMinor, order.currency, tPublic("free"), locale);

  // What the e-mail did: sent and skipped are a line of the success box; a failed send is its
  // own caution under it, because the organizer has something left to do (resend from the queue).
  const emailText = t(
    state.email === "sent" ? "emailSent" : state.email === "failed" ? "emailFailed" : "emailSkipped",
  );

  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <section className="flex flex-col gap-4 rounded-ui-md border border-success bg-success-soft p-4 text-fg">
        <div>
          <h3 className="font-display text-base font-semibold">{t("createdTitle")}</h3>
          <p className="mt-1 font-body text-sm">{t("createdBody")}</p>
          <p className="mt-1 font-body text-sm font-medium">
            {t("ticketsIssued", { count: order.ticketsIssued })}
          </p>
        </div>
        <CopyRow label={t("referenceLabel")} value={order.reference} big />
        {totalText !== null && <CopyRow label={t("amountLabel")} value={totalText} />}
        {state.email !== "failed" && (
          <p
            role="status"
            className={cx("font-body text-sm", state.email === "sent" ? "font-medium text-success" : "text-fg-muted")}
          >
            {emailText}
          </p>
        )}
      </section>

      {state.email === "failed" && (
        <Banner tone="warning" role="status">
          {emailText}
        </Banner>
      )}

      <Link href={queueHref} className={buttonClasses("secondary", "w-full sm:w-auto sm:self-start")}>
        {t("backToQueue")}
      </Link>
    </div>
  );
}
