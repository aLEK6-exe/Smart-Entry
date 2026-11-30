"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import { Link } from "@/i18n/navigation";
import { cx } from "@/components/ui/cx";
import {
  BUYER_ID_NUMBER_MAX,
  BUYER_NAME_MAX,
  type BuyerField,
  type OrderError,
} from "@/lib/checkout";
import {
  OPEN_ORDERS_EMAIL_LIMIT,
  OPEN_ORDERS_IP_LIMIT,
  OPEN_ORDERS_PHONE_LIMIT,
} from "@/lib/constants";
import type { RecipientNamesMode } from "@/lib/event-settings";
import { publicPriceText, type PublicTicketTypeView } from "@/lib/public-event";
import {
  cleanHolderName,
  defaultDeliveryMode,
  holderFieldCount,
  modePickerVisible,
  nameFieldsVisible,
  structureForDisplay,
  structurePeopleTotal,
  type DeliveryMode,
  type LineStructure,
} from "@/lib/ticket-structure";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { legalTextsInForce } from "@/lib/legal-status";
import { lineTotalMinor } from "@/lib/ticket-types";
import type { BankDetailField } from "@/lib/org-settings";
import { placeOrder } from "./actions";
import { CopyRow } from "@/components/copy-row";
import { ProofUpload } from "@/components/proof-upload";
import { QuantityStepper } from "@/components/quantity-stepper";
import { firstQuantity, quantityOptions, stepQuantity } from "@/lib/ticket-picks";
import type { CheckoutState, PlacedOrderState } from "./types";

const IDLE: CheckoutState = { status: "idle" };

// Cloudflare Turnstile's script, once loaded, leaves this on the window (ORD-13, 2.9 Part 5).
// Declared here because the widget is the form's business: the server hands over the SITE key as
// a prop and never the secret, and the script is the only thing that touches this interface.
type TurnstileApi = {
  render: (container: HTMLElement, params: {
    sitekey: string;
    callback: (token: string) => void;
    /** The token expired on Cloudflare's clock: it is no longer a token, and is cleared. */
    "expired-callback"?: () => void;
  }) => string;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

// Errors that say the page on screen is out of date: the sale closed, the stock moved, the type
// went away. They come with a Refresh button, never an automatic refresh, so the message can be
// read (the same set the dashboard forms keep for their own stale cases).
//
// NOT here, on purpose: the open-order limits' three words and captcha_failed. None of them says
// the page is stale — the door's answer is FINAL, and a refresh asks the buyer the same question
// (the same email, phone or address still holds its open orders; the same challenge still has to
// be passed), so a Refresh button would only walk them back into the same refusal.
const STALE_ERRORS: ReadonlySet<OrderError> = new Set<OrderError>([
  "event_not_on_sale",
  "sold_out",
  "window_not_open",
  "ticket_type_not_available",
]);

// The bank fields in display order, with their label keys.
const BANK_LABEL_KEYS: Readonly<Record<BankDetailField, string>> = {
  bank: "bankBank",
  holder: "bankHolder",
  account: "bankAccount",
  notes: "bankNotes",
};

// The numbers an error text may use, so the text follows the constants and never a copy of them.
function errorValues(error: OrderError, maxEntriesPerOrder: number): Record<string, number> {
  switch (error) {
    case "buyer_name_invalid":
      return { max: BUYER_NAME_MAX };
    case "buyer_id_number_invalid":
      return { max: BUYER_ID_NUMBER_MAX };
    case "too_many_entries":
      return { max: maxEntriesPerOrder };
    // The open-order limits (2.9 Part 5, ORD-13): one {max} per word, straight from
    // constants.ts — the same numbers the migration pins (open-order-limits-sql.test.ts).
    case "open_orders_email_limit":
      return { max: OPEN_ORDERS_EMAIL_LIMIT };
    case "open_orders_phone_limit":
      return { max: OPEN_ORDERS_PHONE_LIMIT };
    case "open_orders_ip_limit":
      return { max: OPEN_ORDERS_IP_LIMIT };
    default:
      return {};
  }
}

/** What the form needs to know about the event; the secret side stays on the server. */
export type CheckoutEventInfo = {
  slug: string;
  currency: string;
  timeZone: string;
  maxEntriesPerOrder: number;
  /**
   * The three structure settings (2.6 Part 4, EVT-10/ORD-19/20): which delivery modes the picker
   * may offer, and whether holder names are off, optional or required. Public page data — the
   * buyer's own browser draws the picker — read through the same anonymous door as the price.
   */
  allowSeparate: boolean;
  allowGroup: boolean;
  recipientNames: RecipientNamesMode;
};

/** One line of the live summary. */
type SummaryLine = {
  id: string;
  name: string;
  quantity: number;
  totalText: string | null;
  /** The ORD-21 structure text ("Group pass · 1 QR" / "4 separate tickets"), when there is one. */
  structureText: string | null;
  /** The holder names as they will be stored; the live summary does not repeat them. */
  holderNames: readonly string[] | null;
};

/**
 * The checkout form (step 2.2, ORD-01..03) and, once the order is placed, the confirmation that
 * replaces it. It is the one client component of the step: the live total, the field errors and
 * the clipboard cannot be done on the server, and everything the buyer submits is re-checked by
 * `placeOrder` and then by `create_order` under its locks.
 *
 * The inputs follow the rules every form of this project follows: controlled (React 19 empties a
 * form after its action, and a failed submit must never wipe what somebody just typed), no
 * maxLength (a browser cuts pasted text without saying so; a too-long value is refused with a
 * message under its own field) and nothing `required` (an empty field gets the site's own message,
 * in the site's language, not the browser's). The quantity is a − and a +, never a number input:
 * they step through the bounds the event page already showed (ticket-picks.ts), so nobody can
 * type a number the sale refuses. The quantities START from what the buyer picked on the event
 * page (`initialQuantities`, read from the address by the page), and the types they picked come
 * first.
 *
 * After a successful submit the form is replaced by ORD-03: the reference, the exact amount and
 * the bank details, each with a copy button. The copy can fail (no clipboard outside a secure
 * context, a permission refused), so every value is also select-all text: press and hold, and the
 * phone selects it in one gesture.
 *
 * THE STRUCTURE OF A LINE (2.6 Part 4, ORD-19/20): a line that carries more than one person
 * while the event allows both modes gets the ORD-19 picker (two radios, each saying what its
 * mode means); the name fields follow from the mode — one per person for separate tickets, one
 * for a group pass — always honoring the event's recipient_names: none on a names-off event,
 * pre-filled-but-optional on an optional one, demanded on a required one. A line of one person
 * shows no picker (it is a separate ticket, the only thing it can be) but still its one name
 * field when the event asks for names: the database demands one name for a separate line of one
 * on a names-required event, so the form must offer it. The first name field of every line is
 * pre-filled with the buyer's name, live, until the buyer types their own. A group-only event
 * offers no quantity 1 at all (a pass of one is not a thing) and forces the group field set.
 * What the form sends is `mode-{typeId}` (a hidden input, the same reset-proof rule as the
 * quantities) and `name-{typeId}-{index}`; the submitted mode rides the hidden input, and the
 * radios' own name is only their grouping. Everything is re-cleaned by the action and re-checked
 * by create_order under its locks.
 *
 * TURNSTILE (2.9 Part 5, ORD-13): when the server hands a site key, the challenge renders
 * between the buyer's last field and the button, its token rides a hidden input (the same
 * reset-proof rule) and the action verifies it server-side before create_order — FAIL-CLOSED,
 * so a blocked script's empty token meets an honest captcha_failed instead of a silent pass.
 * No site key, no widget: the demo path renders nothing and verifies nothing.
 */
export function CheckoutForm({
  event,
  types: typesOnSale,
  initialQuantities,
  ticketType,
  rrppCode,
  locale,
  turnstileSiteKey,
}: {
  event: CheckoutEventInfo;
  /** Only the types a buyer may pick now; everything else stays on the event page. */
  types: readonly PublicTicketTypeView[];
  /**
   * What the buyer picked on the event page, already cleaned by the page against `types`. Empty
   * when they came straight here.
   */
  initialQuantities: Readonly<Record<string, number>>;
  /** The link-only type this checkout was opened on, when it was. */
  ticketType: string | null;
  rrppCode: string | null;
  locale: string;
  /**
   * The Turnstile site key (2.9 Part 5, ORD-13), read by the page (a server component) from
   * NEXT_PUBLIC_TURNSTILE_SITE_KEY. null means "no widget" — the demo path, where the action
   * verifies nothing either (no secret key, no check).
   */
  turnstileSiteKey: string | null;
}) {
  const t = useTranslations("Checkout");
  // The same free word as the event page: one translation of "Gratis" in the product, not two.
  const tPublic = useTranslations("PublicEvent");
  const router = useRouter();

  // The types the buyer arrived with come first, in the organizer's order; the rest follow, in
  // the organizer's order too. WHICH types come first is decided once, from the address: the
  // list must not jump around while the buyer presses − and +. The types themselves are always
  // the page's latest: a Refresh after a stale error must show what is on sale now.
  const [arrivedWith] = useState<ReadonlySet<string>>(() => new Set(Object.keys(initialQuantities)));
  const types = useMemo<readonly PublicTicketTypeView[]>(
    () => [
      ...typesOnSale.filter((type) => arrivedWith.has(type.id)),
      ...typesOnSale.filter((type) => !arrivedWith.has(type.id)),
    ],
    [typesOnSale, arrivedWith],
  );

  // React 19 resets a form's DOM after its action finishes — a FAILED action included — and it
  // restores controlled text inputs but not controlled radios: a mode picker can be left showing
  // the default while the state still holds the buyer's choice (found by hand in the 2.2 tests,
  // on the selects the quantities used to be). Two guards: what is submitted comes from hidden
  // inputs, which a form reset never touches, and the mode picker and the name fields are
  // remounted once per action answer (the counter below changes the key), so the DOM picks the
  // controlled value up again. The − and + of a quantity are buttons: a reset has nothing to
  // rewrite there.
  const [actionCount, setActionCount] = useState(0);
  const [state, formAction, pending] = useActionState(
    async (previous: CheckoutState, formData: FormData): Promise<CheckoutState> => {
      const result = await placeOrder(previous, formData);
      setActionCount((count) => count + 1);
      return result;
    },
    IDLE,
  );
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    // What the buyer picked on the event page, when they picked there.
    if (Object.keys(initialQuantities).length > 0) return { ...initialQuantities };
    // A checkout opened from a link-only type starts at that type's minimum: the buyer already
    // chose WHAT to buy by opening the link; every other picker starts at 0. A group-only event
    // starts at two when the minimum is one — it offers no quantity 1 at all (ORD-19).
    if (ticketType === null) return {};
    const opened = types.find((type) => type.id === ticketType);
    if (opened === undefined) return {};
    const first = firstQuantity(opened, event.allowSeparate);
    return first > opened.maxSelectable ? {} : { [ticketType]: first };
  });
  const [buyer, setBuyer] = useState({ name: "", email: "", phone: "", idNumber: "" });

  // The structure of every line (2.6 Part 4): the mode its radios chose and the names its fields
  // typed. The mode lives in state even when no picker is shown — a group-only event's lines are
  // group passes from the first render — and the first name field of every line is pre-filled
  // with the buyer's name until the buyer types there (the ref remembers which lines those are).
  const structureSettings = useMemo(
    () => ({
      allowSeparate: event.allowSeparate,
      allowGroup: event.allowGroup,
      recipientNames: event.recipientNames,
    }),
    [event.allowSeparate, event.allowGroup, event.recipientNames],
  );
  const defaultMode = defaultDeliveryMode(structureSettings);
  const [modes, setModes] = useState<Record<string, DeliveryMode>>({});
  const [holders, setHolders] = useState<Record<string, string[]>>({});
  const untouchedFirst = useRef<ReadonlySet<string>>(new Set());

  // Belt and braces for the same reset: if the remount inside the action's own continuation is
  // clobbered by the reset, this runs after the state's render and remounts the pickers again.
  // The setState-in-effect rule does not fit here: React's own action reset is the external
  // system this synchronizes with — without it the pickers show 0 while the summary and the next
  // submit both say 2 (tried both ways by hand; React 19 restores controlled inputs after an
  // action, but not controlled selects).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a framework workaround, see above
    if (state.status !== "idle") setActionCount((count) => count + 1);
  }, [state]);

  const setQuantity = (id: string, quantity: number) => {
    setQuantities((current) => ({ ...current, [id]: quantity }));
    // A line of one cannot be a group pass (ORD-19): back to separate the moment it is a choice.
    // A group-only event never offers 1, so the reset only ever runs where separate exists.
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
    // Typing in a line's FIRST field ends the prefill for that line, even when the typing empties
    // it: the buyer said what they want there, and the form must not fight them.
    if (index === 0) {
      untouchedFirst.current = new Set([...untouchedFirst.current, typeId]);
    }
    setHolders((current) => {
      const line = [...(current[typeId] ?? [])];
      while (line.length < index) line.push("");
      line[index] = value;
      return { ...current, [typeId]: line };
    });
  };
  const lineMode = (typeId: string): DeliveryMode => modes[typeId] ?? defaultMode;

  // Turnstile (2.9 Part 5, ORD-13): the script is loaded once and the widget rendered into the
  // container below it — only when the server handed a site key. The token it mints rides the
  // hidden input (the same reset-proof rule as the quantities: React's automatic reset after a
  // failed action cannot touch a hidden input, and the widget's own DOM survives the reset too,
  // so a buyer who fixes one field does not solve the challenge twice). A blocked script — an
  // offline phone, a refused domain — simply never mints a token: the hidden input stays empty
  // and the action's FAIL-CLOSED check answers captcha_failed, which is the honest behavior; the
  // page never pretends the challenge passed. An expired token is cleared the moment Cloudflare
  // says so, never sent as if it were fresh.
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileContainer = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetId = useRef<string | null>(null);
  useEffect(() => {
    if (turnstileSiteKey === null) return;
    let cancelled = false;
    const renderWidget = (): void => {
      if (cancelled || turnstileContainer.current === null || turnstileWidgetId.current !== null) {
        return;
      }
      const api = window.turnstile;
      if (api === undefined) return;
      turnstileWidgetId.current = api.render(turnstileContainer.current, {
        sitekey: turnstileSiteKey,
        callback: setTurnstileToken,
        "expired-callback": () => setTurnstileToken(""),
      });
    };
    const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (script === null) {
      script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    if (window.turnstile !== undefined) renderWidget();
    else script.addEventListener("load", renderWidget);
    return () => {
      cancelled = true;
      script?.removeEventListener("load", renderWidget);
      // No turnstile.remove() here on purpose: the container's DOM dies with the form (the
      // confirmation replaces it), and the API may not even be loaded at unmount time.
    };
  }, [turnstileSiteKey]);

  // The prefill (ORD-20): every line's first name field follows the buyer's own name, live — the
  // buyer usually types their name after picking the tickets — until they type in that field
  // themselves. The setState-in-effect rule does not fit here for the same reason as the remount
  // above: the buyer section's own typing is the external system this synchronizes with.
  useEffect(() => {
    setHolders((current) => {
      let changed = false;
      const next: Record<string, string[]> = { ...current };
      for (const type of types) {
        const quantity = quantities[type.id] ?? 0;
        if (quantity === 0) continue;
        // Only lines whose name fields EXIST: a names-off event renders none, so its lines carry
        // no prefill either — the confirmation must not show a holder name no field ever asked
        // for (found by hand in the 2.6 Part 5 test).
        if (!nameFieldsVisible(quantity, structureSettings)) continue;
        if (untouchedFirst.current.has(type.id)) continue;
        const line = current[type.id] ?? [];
        if ((line[0] ?? "") === buyer.name) continue;
        next[type.id] = [buyer.name, ...line.slice(1)];
        changed = true;
      }
      return changed ? next : current;
    });
  }, [buyer.name, types, quantities, structureSettings]);

  // The live summary, from the page's prices. The placed order's own total is what the
  // confirmation shows: the server copied the price under the lock, and this is display only.
  // Each line carries its ORD-21 structure text, the live echo of the picker right above it.
  const structureText = (mode: DeliveryMode, quantity: number): string =>
    mode === "group" ? t("structureGroup") : t("structureSeparate", { count: quantity });
  const selected: SummaryLine[] = [];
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
      structureText: structureText(lineMode(type.id), quantity),
      holderNames: null,
    });
  }
  const totalText = publicPriceText(totalMinor, event.currency, tPublic("free"), locale);
  // The event's cap, live: EVT-05 counts people across every line, and the submit is refused
  // while the selection cannot obey it, with the same message the server would answer.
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
    // A line error whose line is no longer on the page (after a refresh, say) is shown above the
    // button instead of vanishing under a row that is not there any more.
    (state.lineTypeId === null || !shownTypeIds.has(state.lineTypeId))
      ? state.error
      : null;

  if (state.status === "placed") {
    return (
      <Confirmation
        order={state.order}
        event={event}
        types={types}
        quantities={quantities}
        modes={modes}
        holders={holders}
        locale={locale}
      />
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-8">
      <input type="hidden" name="slug" value={event.slug} />
      {/* The order link (2.4) is built in the language the buyer is reading; pageUrl reads the
          locale from the form, never from a cookie, for the same reason page-url.ts gives. */}
      <input type="hidden" name="locale" value={locale} />
      {ticketType !== null && <input type="hidden" name="ticketType" value={ticketType} />}
      {rrppCode !== null && <input type="hidden" name="rrppCode" value={rrppCode} />}

      {/* ORD-01, the first half: the quantities. A sold-out or closed type is not here — the
          event page tells the buyer about those; this page is for buying. */}
      <section className="flex flex-col gap-3">
        <h1 className="font-display text-xl font-bold">{t("heading")}</h1>
        <ul className="flex flex-col gap-3">
          {types.map((type) => {
            const quantity = quantities[type.id] ?? 0;
            const mode = lineMode(type.id);
            return (
            <Surface as="li" key={type.id} className="flex flex-col gap-2">
              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-display text-lg font-semibold break-words">{type.name}</p>
                  <p className="text-sm text-fg-muted">
                    {publicPriceText(type.priceMinor, event.currency, tPublic("free"), locale)}
                  </p>
                </div>
                {/* The submitted quantity is the hidden input below: a hidden input is not a
                    resettable control, so React's automatic form reset after a failed action
                    cannot rewrite what the buyer chose. The − and + are what the buyer presses;
                    they step through the quantities the type offers now. */}
                <input type="hidden" name={`qty-${type.id}`} value={String(quantity)} />
                <QuantityStepper
                  value={quantity}
                  onStep={(by) => setQuantity(type.id, stepQuantity(type, event.allowSeparate, quantity, by))}
                  canDecrease={quantity > 0}
                  canIncrease={quantity < (quantityOptions(type, event.allowSeparate).at(-1) ?? 0)}
                  label={tPublic("quantityOf", { name: type.name })}
                  decreaseLabel={tPublic("removeOne", { name: type.name })}
                  increaseLabel={tPublic("addOne", { name: type.name })}
                />
              </div>

              {/* The structure of a chosen line (2.6 Part 4, ORD-19/20). The submitted mode is
                  the hidden input, never the radios (the same reset rule as the quantities); the
                  radios' own name is only their grouping. The picker and the name fields are
                  remounted after every action answer (see the note on the action counter). */}
              {quantity > 0 && (
                <>
                  <input type="hidden" name={`mode-${type.id}`} value={mode} />
                  {modePickerVisible(quantity, structureSettings) && (
                    <fieldset
                      key={`mode-${type.id}:${actionCount}`}
                      className="flex flex-col gap-2"
                    >
                      <legend className="font-body text-sm font-medium text-fg">
                        {t("modeLabel")}
                      </legend>
                      {(["separate", "group"] as const).map((option) => (
                        <label
                          key={option}
                          // The chosen way wears the accent: its line and a tinted fill. One fill per
                          // state, never two on the same element.
                          className={cx(
                            "flex min-h-11 cursor-pointer items-start gap-3 rounded-ui-sm border px-3.5 py-2.5",
                            mode === option ? "border-accent-text bg-accent-soft" : "border-line-strong bg-surface-3",
                          )}
                        >
                          <input
                            type="radio"
                            name={`mode-picker-${type.id}`}
                            checked={mode === option}
                            onChange={() => setMode(type.id, option)}
                            className="mt-0.5 size-5 shrink-0 accent-accent"
                          />
                          <span className="flex min-w-0 flex-col">
                            <span className="font-body text-sm font-medium text-fg">
                              {option === "separate" ? t("modeSeparate") : t("modeGroup")}
                            </span>
                            <span className="font-body text-sm text-fg-muted">
                              {option === "separate" ? t("modeSeparateHelp") : t("modeGroupHelp")}
                            </span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}
                  {nameFieldsVisible(quantity, structureSettings) && (
                    <div
                      key={`names-${type.id}:${actionCount}`}
                      className="flex flex-col gap-3"
                    >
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
                  {/* A stale line error (the stock moved, the window changed) comes with the
                      same Refresh button the whole-form stale errors get: the page on screen
                      is out of date, and the message says so. */}
                  {state.status === "error" && state.lineTypeId === type.id && STALE_ERRORS.has(state.error) && (
                    <button
                      type="button"
                      onClick={() => router.refresh()}
                      className={buttonClasses("secondary", "self-start")}
                    >
                      {t("refresh")}
                    </button>
                  )}
                </div>
              )}
            </Surface>
            );
          })}
        </ul>
      </section>

      {/* The live summary, once there is something in it: an empty box that says "nothing yet"
          under a list of tickets at zero says the same thing twice. The bounds each stepper
          walks are already the sale's own, so the only live guard left is the event's cap across
          every line. */}
      {selected.length > 0 && (
        <Surface as="section" className="flex flex-col gap-2">
          <h2 className="font-display text-xl font-bold">{t("summaryHeading")}</h2>
          <SummaryList lines={selected} totalText={totalText} emptyText={t("summaryEmpty")} />
          {overCap && (
            <p role="alert" className="font-body text-sm font-medium text-danger">
              {t("errors.too_many_entries", errorValues("too_many_entries", event.maxEntriesPerOrder))}
            </p>
          )}
        </Surface>
      )}

      {/* ORD-01, the second half: the buyer. */}
      <Surface as="section" className="flex flex-col gap-4">
        <h2 className="font-display text-xl font-bold">{t("buyerHeading")}</h2>
        <Field label={t("nameLabel")} error={errorText("name") ?? undefined}>
          {(control) => (
            <Input
              {...control}
              name="buyerName"
              type="text"
              value={buyer.name}
              onChange={(event_) => setBuyerField("name")(event_.target.value)}
              autoComplete="name"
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
              autoComplete="email"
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
              autoComplete="tel"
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
        <div role="alert" className="flex flex-col gap-3">
          <p className="font-body text-sm font-medium text-danger">
            {t(`errors.${formError}`, errorValues(formError, event.maxEntriesPerOrder))}
          </p>
          {STALE_ERRORS.has(formError) && (
            <button
              type="button"
              onClick={() => router.refresh()}
              className={buttonClasses("secondary", "self-start")}
            >
              {t("refresh")}
            </button>
          )}
        </div>
      )}

      {/* Turnstile (ORD-13, 2.9 Part 5): rendered only when the server handed a site key, and
          the token rides the hidden input — see the effect above. The challenge sits between
          the buyer's last field and the button, where a human expects to prove they are one. */}
      {turnstileSiteKey !== null && (
        <div className="flex flex-col gap-2">
          <div ref={turnstileContainer} />
          <input type="hidden" name="turnstileToken" value={turnstileToken} />
        </div>
      )}

      {/* The form is longer than a phone. The submit sticks to the bottom while the buyer
          fills the fields, and sits under the last field once they scroll that far — no blank
          reserved beneath it. */}
      <div className="sticky bottom-0 z-30 -mx-4 border-t border-line bg-page px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-2">
          <Button
            type="submit"
            loading={pending}
            // Nothing chosen, or a selection the event's cap refuses: the button waits instead of
            // sending the request to be told the same thing. An empty Turnstile token is NOT here on
            // purpose: a blocked script's empty token must meet the action's honest captcha_failed,
            // not a button that says nothing about why it will not press.
            disabled={selected.length === 0 || overCap}
            className="w-full"
          >
            {/* The amount rides the button, as it does on the event page's: the last thing read
                before pressing is what it costs. */}
            {selected.length > 0 && totalText !== null ? `${t("submit")} · ${totalText}` : t("submit")}
          </Button>

          {/* What pressing the button accepts, said where it is pressed. HELD until the texts are
              in force (legal-status.ts): nobody is asked to accept a draft. The two texts open in a
              new tab, so reading them does not lose what the buyer typed. */}
          {legalTextsInForce() && (
            <p className="text-center font-body text-sm text-fg-muted">
              {t.rich("legal", {
                terms: (chunks) => (
                  <Link href="/terms" target="_blank" className={textLinkClasses("inline")}>
                    {chunks}
                  </Link>
                ),
                privacy: (chunks) => (
                  <Link href="/privacy" target="_blank" className={textLinkClasses("inline")}>
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}

/** The summary the form and the confirmation share: one line per chosen type, then the total. */
function SummaryList({
  lines,
  totalText,
  emptyText,
  peopleTotal,
}: {
  lines: readonly SummaryLine[];
  totalText: string | null;
  emptyText: string;
  /** The ORD-21 total in people; null (the live summary) keeps the list as it was before 2.6. */
  peopleTotal?: number | null;
}) {
  const t = useTranslations("Checkout");
  if (lines.length === 0) {
    return <p className="font-body text-sm text-fg-muted">{emptyText}</p>;
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {lines.map((line) => (
        <li key={line.id} className="flex items-baseline justify-between gap-4 font-body text-sm">
          <div className="flex min-w-0 flex-col gap-0.5">
            {/* The structure joins the line inline (ORD-21: "4 × General, group pass, 1 QR"), the
                same one-line shape the buyer's status page shows — one product, one voice. */}
            <span className="min-w-0">
              {t("summaryLine", { quantity: line.quantity, name: line.name })}
              {line.structureText !== null && (
                <span className="text-fg-muted"> · {line.structureText}</span>
              )}
            </span>
            {line.holderNames !== null && line.holderNames.length > 0 && (
              <span className="text-fg-muted">
                {t("holderNamesLabel")}: {line.holderNames.join(" · ")}
              </span>
            )}
          </div>
          <span className="shrink-0 tabular-nums text-fg-muted">{line.totalText}</span>
        </li>
      ))}
      <li className="mt-1 flex items-baseline justify-between gap-4 border-t border-line pt-2">
        <span className="font-body text-sm font-semibold">{t("totalLabel")}</span>
        <span className="font-display text-lg font-bold tabular-nums">{totalText}</span>
      </li>
      {peopleTotal != null && (
        <li className="font-body text-sm text-fg-muted">
          {t("peopleTotal", { count: peopleTotal })}
        </li>
      )}
    </ul>
  );
}

/**
 * The confirmation (ORD-03): the order exists, the stock is reserved, and this is everything the
 * buyer needs to pay. No submit button and no form: a refresh takes the buyer back to an empty
 * checkout, and a second order would be a second reservation — the expiry job (2.8) is what
 * untangles that, not this page.
 *
 * The last block (2.4) is the order link: the signed magic link this app gives the buyer instead
 * of an account (AUTH-05, D7). Until the order e-mail exists (2.7) the confirmation is the only
 * place the link is handed out, so the help text says the one thing that matters: SAVE IT, because
 * a refresh loses the page and there is no e-mail in the mailbox yet to bring it back.
 */
function Confirmation({
  order,
  event,
  types,
  quantities,
  modes,
  holders,
  locale,
}: {
  order: PlacedOrderState;
  event: CheckoutEventInfo;
  types: readonly PublicTicketTypeView[];
  quantities: Readonly<Record<string, number>>;
  modes: Readonly<Record<string, DeliveryMode>>;
  holders: Readonly<Record<string, readonly string[]>>;
  locale: string;
}) {
  const t = useTranslations("Checkout");
  const tPublic = useTranslations("PublicEvent");
  const transferRef = useRef<HTMLDivElement>(null);

  // The form was submitted from the bottom of a long page. Land on the transfer details,
  // which sit under the "order placed" line, instead of leaving the buyer down at the proof button.
  useEffect(() => {
    const node = transferRef.current;
    if (node === null) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = window.requestAnimationFrame(() => {
      node.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // The deadline in the event's timezone, the clock the whole public side speaks.
  const deadline = formatSaleInstant(order.expiresAt, event.timeZone, locale);

  // The echo of what was bought, from the buyer's own selection; the total is the SERVER's,
  // copied under the lock, not the live one the form added up. Each line carries its ORD-21
  // structure (2.6 Part 4): the mode the buyer picked and the names as they will be stored —
  // cleaned here the way cleanTicketStructure cleans them, then read by the skeptical reader
  // both displays share, so a line the reader refuses shows no structure at all rather than a
  // made-up one. All-or-nothing like the totals: a people count over half the lines is not a
  // count the buyer can trust.
  const defaultMode = defaultDeliveryMode({
    allowSeparate: event.allowSeparate,
    allowGroup: event.allowGroup,
    recipientNames: event.recipientNames,
  });
  const lines: SummaryLine[] = [];
  const structureLines: LineStructure[] = [];
  for (const type of types) {
    const quantity = quantities[type.id] ?? 0;
    if (quantity === 0) continue;
    const mode = modes[type.id] ?? defaultMode;
    const names: string[] = [];
    for (let index = 0; index < holderFieldCount(mode, quantity); index += 1) {
      const name = cleanHolderName(holders[type.id]?.[index] ?? "");
      if (name !== "") names.push(name);
    }
    const structure = structureForDisplay({
      typeName: type.name,
      quantity,
      deliveryMode: mode,
      holderNames: names,
    });
    lines.push({
      id: type.id,
      name: type.name,
      quantity,
      totalText: publicPriceText(lineTotalMinor(type.priceMinor, quantity) ?? 0, order.currency, tPublic("free"), locale),
      structureText:
        structure === null
          ? null
          : structure.mode === "group"
            ? t("structureGroup")
            : t("structureSeparate", { count: structure.quantity }),
      holderNames: structure === null ? null : structure.holderNames,
    });
    if (structure !== null) structureLines.push(structure);
  }
  const totalText = publicPriceText(order.totalMinor, order.currency, tPublic("free"), locale);
  const peopleTotal =
    structureLines.length === lines.length ? structurePeopleTotal(structureLines) : null;

  return (
    <div className="flex flex-col gap-8">
      <Surface className="flex flex-col gap-3">
        <h1 className="font-display text-2xl font-bold text-balance">{t("placedTitle")}</h1>
        <p className="font-body text-sm text-fg-muted">{t("placedBody")}</p>
        {deadline !== null && (
          <p className="font-body text-sm font-medium text-fg">{t("deadline", { time: deadline })}</p>
        )}
      </Surface>

      {/* Where the money goes, directly under the placed order. The ref is where the page
          scrolls once the order exists. */}
      <div ref={transferRef} className="scroll-mt-4">
        {order.bank !== null ? (
          <Surface className="flex flex-col gap-5">
            <h2 className="font-display text-xl font-bold">{t("bankHeading")}</h2>
            {(Object.keys(BANK_LABEL_KEYS) as BankDetailField[])
              .filter((field) => order.bank?.[field].trim() !== "")
              .map((field) => (
                <CopyRow
                  key={field}
                  label={t(BANK_LABEL_KEYS[field])}
                  value={order.bank?.[field] ?? ""}
                  preLine={field === "notes"}
                  copyable={field !== "notes"}
                />
              ))}
          </Surface>
        ) : (
          <p role="status" className="font-body text-sm text-fg-muted">
            {t("noBank")}
          </p>
        )}
      </div>

      {/* The two things to copy for the transfer: the reference for the concept, the exact amount. */}
      <Surface className="flex flex-col gap-5">
        <CopyRow label={t("referenceLabel")} value={order.reference} big />
        {totalText !== null && <CopyRow label={t("amountLabel")} value={totalText} />}
      </Surface>

      <Surface as="section" className="flex flex-col gap-2">
        <h2 className="font-display text-xl font-bold">{t("summaryHeading")}</h2>
        <SummaryList
          lines={lines}
          totalText={totalText}
          emptyText={t("summaryEmpty")}
          peopleTotal={peopleTotal}
        />
      </Surface>

      {/* The order link (2.4): what stands in for an account. A button copies it; the address
          itself stays off the page. Shown only when the server could sign it — a build with no
          signing key loses the block, not the order. */}
      {order.statusUrl !== null && (
        <div className="flex flex-col gap-2">
          <CopyRow label={t("orderLinkLabel")} value={order.statusUrl} showValue={false} />
          <p className="font-body text-sm text-fg-muted">{t("orderLinkHelp")}</p>
        </div>
      )}

      {/* The last step of paying (ORD-04): the transfer receipt, sent from the phone the buyer
          is already on. Its own ids come from the placed order, never from a hidden field a stale
          tab could have written. */}
      <ProofUpload orderId={order.id} eventId={order.eventId} orderToken={order.orderToken} />
    </div>
  );
}
