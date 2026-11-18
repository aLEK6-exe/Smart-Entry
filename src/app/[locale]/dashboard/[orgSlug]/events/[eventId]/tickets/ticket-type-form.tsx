"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState, type ChangeEvent, type ReactNode } from "react";
import {
  TICKET_DESCRIPTION_MAX,
  TICKET_NAME_MAX,
  TICKET_NAME_MIN,
  TICKET_QUANTITY_MAX,
  TICKET_QUANTITY_MIN,
  TICKET_TYPES_MAX_PER_EVENT,
  currencyExponent,
  ticketTypeErrorField,
  type TicketTypeError,
  type TicketTypeField,
  type TicketTypeFormValues,
} from "@/lib/ticket-types";
import type { TicketTypeState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: TicketTypeState = { status: "idle" };

function sameForm(a: TicketTypeFormValues, b: TicketTypeFormValues): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.price === b.price &&
    a.quantity === b.quantity
  );
}

// Errors that say the page on screen is out of date (Part 4.2): the event or the ticket type is
// gone, the event was locked in another tab, or the person lost the right to change it. They come
// with a Refresh button, never an automatic refresh, so the message can be read. Used by the edit
// form below and by the row, for a delete.
const STALE_ERRORS: ReadonlySet<TicketTypeError> = new Set<TicketTypeError>([
  "event_locked",
  "not_found",
  "not_allowed",
]);

export function isStaleTicketTypeError(error: TicketTypeError): boolean {
  return STALE_ERRORS.has(error);
}

// The numbers an error text may use, so the text follows the TICKET_* constants and never a copy
// of them. Values a text does not use are ignored by the message. Exported for the row.
export function errorValues(error: TicketTypeError, currency: string): Record<string, string | number> {
  switch (error) {
    case "name_invalid":
      return { min: TICKET_NAME_MIN, max: TICKET_NAME_MAX };
    case "description_invalid":
      return { max: TICKET_DESCRIPTION_MAX };
    case "price_invalid":
      return { currency };
    case "quantity_invalid":
    case "quantity_below_sold":
      return { min: TICKET_QUANTITY_MIN, max: TICKET_QUANTITY_MAX };
    case "too_many_ticket_types":
      return { max: TICKET_TYPES_MAX_PER_EVENT };
    default:
      return {};
  }
}

function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="opacity-70">{label}</span>
      {children}
      {help && <span className="text-xs opacity-60">{help}</span>}
      {error && (
        <span role="alert" className="text-sm text-amber-300">
          {error}
        </span>
      )}
    </label>
  );
}

/**
 * The form of one ticket type: name, description, price and quantity. It is written for adding and
 * for editing (Part 4.2 gives it the values of a row, `updateTicketType` and its own texts): the
 * `action`, the starting values and the three texts come from outside, and `ticketTypeId`, when
 * there is one, travels as a hidden input.
 *
 * The inputs are controlled on purpose: React 19 empties a form after its action finishes, and a
 * failed save must never wipe what someone just typed. There is no maxLength anywhere (a browser
 * cuts pasted text without saying so; a too-long value is refused with a message and never cut
 * short) and nothing is `required` (an empty field gets a friendly message in the language of the
 * site, not the browser's). The price is text, never a number input: the browser would change what
 * was typed ("50.000" is not fifty thousand to it).
 *
 * The currency is shown but never sent: the action reads the event's own. After a save the fields
 * show the values the state carries (empty for an add) and the confirmation is shown only while
 * the form still matches them: any edit hides it.
 */
export function TicketTypeForm({
  orgId,
  eventId,
  ticketTypeId,
  currency,
  initial,
  action,
  submitText,
  pendingText,
  savedText,
  edit,
}: {
  orgId: string;
  eventId: string;
  ticketTypeId?: string;
  currency: string;
  initial: TicketTypeFormValues;
  action: (previous: TicketTypeState, formData: FormData) => Promise<TicketTypeState>;
  submitText: string;
  pendingText: string;
  savedText: string;
  // Opt-in (Part 4.2), for the form that lives in a row of the list. Without it the form is the
  // add form and nothing below changes. With it: a button that closes the form (Cancel, and Close
  // while the confirmation shows, because nothing is left to cancel), and a Refresh button under
  // an error that says the page is out of date.
  edit?: { onClose: () => void; cancelText: string; closeText: string; refreshText: string };
}) {
  const t = useTranslations("Tickets");
  const router = useRouter();
  const [form, setForm] = useState<TicketTypeFormValues>(initial);
  const [savedForm, setSavedForm] = useState<TicketTypeFormValues | null>(null);

  const [state, formAction, pending] = useActionState(
    async (previous: TicketTypeState, formData: FormData): Promise<TicketTypeState> => {
      const result = await action(previous, formData);
      if (result.status === "saved") {
        setForm(result.values);
        setSavedForm(result.values);
      }
      return result;
    },
    IDLE,
  );

  const set =
    (field: TicketTypeField) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((current) => ({ ...current, [field]: event.target.value }));

  const errorField = state.status === "error" ? ticketTypeErrorField(state.error) : null;
  const errorText = (field: TicketTypeField): string | null =>
    state.status === "error" && errorField === field
      ? t(`errors.${state.error}`, errorValues(state.error, currency))
      : null;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  const saved = state.status === "saved" && savedForm !== null && sameForm(form, savedForm);

  // The rule of the price, from the currency's decimals. A currency that cannot be read shows no
  // rule and no code: saving then says currency_invalid, which is not the person's to fix here.
  const exponent = currencyExponent(currency);
  const priceHelp =
    exponent === null
      ? undefined
      : exponent === 0
        ? t("priceHelpWhole", { currency })
        : t("priceHelpDecimals", { currency, decimals: exponent });

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      {ticketTypeId && <input type="hidden" name="ticketTypeId" value={ticketTypeId} />}

      <Field
        label={t("nameLabel")}
        help={t("nameHelp", { max: TICKET_NAME_MAX })}
        error={errorText("name")}
      >
        <input
          type="text"
          name="name"
          value={form.name}
          onChange={set("name")}
          autoComplete="off"
          aria-invalid={errorField === "name" ? true : undefined}
          className={input}
        />
      </Field>

      <Field
        label={t("descriptionLabel")}
        help={t("descriptionHelp", { max: TICKET_DESCRIPTION_MAX })}
        error={errorText("description")}
      >
        <textarea
          name="description"
          value={form.description}
          onChange={set("description")}
          rows={3}
          aria-invalid={errorField === "description" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("priceLabel")} help={priceHelp} error={errorText("price")}>
        <span className="flex items-center gap-2">
          <input
            type="text"
            name="price"
            inputMode="decimal"
            value={form.price}
            onChange={set("price")}
            autoComplete="off"
            aria-invalid={errorField === "price" ? true : undefined}
            className={`${input} min-w-0 flex-1`}
          />
          {exponent !== null && (
            <span className="shrink-0 text-sm font-semibold">{currency}</span>
          )}
        </span>
      </Field>

      <Field
        label={t("quantityLabel")}
        help={t("quantityHelp", { min: TICKET_QUANTITY_MIN, max: TICKET_QUANTITY_MAX })}
        error={errorText("quantity")}
      >
        <input
          type="text"
          name="quantity"
          inputMode="numeric"
          value={form.quantity}
          onChange={set("quantity")}
          autoComplete="off"
          aria-invalid={errorField === "quantity" ? true : undefined}
          className={input}
        />
      </Field>

      {formError && (
        <div role="alert" className="flex flex-col gap-2 text-sm text-amber-300">
          <p>{t(`errors.${formError}`, errorValues(formError, currency))}</p>
          {edit && isStaleTicketTypeError(formError) && (
            <button
              type="button"
              onClick={() => router.refresh()}
              className="self-start rounded-lg bg-white/10 px-3 py-2 text-white"
            >
              {edit.refreshText}
            </button>
          )}
        </div>
      )}
      {saved && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {savedText}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? pendingText : submitText}
      </button>
      {edit && (
        <button
          type="button"
          onClick={edit.onClose}
          disabled={pending}
          className="w-full rounded-xl border border-white/20 px-4 py-3 text-base font-semibold disabled:opacity-60"
        >
          {saved ? edit.closeText : edit.cancelText}
        </button>
      )}
    </form>
  );
}
