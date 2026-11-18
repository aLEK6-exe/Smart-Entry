"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useId, useState, type ChangeEvent, type ReactNode } from "react";
import {
  PERK_LABEL_MAX,
  PER_ORDER_MIN,
  TICKET_VISIBILITIES,
  parseTicketVisibility,
  ticketTypeOptionsErrorField,
  type TicketTypeOptionsError,
  type TicketTypeOptionsField,
  type TicketTypeOptionsFormValues,
} from "@/lib/ticket-type-options";
import { TICKET_QUANTITY_MAX } from "@/lib/ticket-types";
import { updateTicketTypeOptions } from "./actions";
import type { TicketTypeOptionsState } from "./types";

const inputBase =
  "rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";
const input = `w-full ${inputBase}`;

const IDLE: TicketTypeOptionsState = { status: "idle" };

function sameForm(a: TicketTypeOptionsFormValues, b: TicketTypeOptionsFormValues): boolean {
  return (
    a.saleStartsAt === b.saleStartsAt &&
    a.saleEndsAt === b.saleEndsAt &&
    a.minPerOrder === b.minPerOrder &&
    a.maxPerOrder === b.maxPerOrder &&
    a.visibility === b.visibility &&
    a.perkLabel === b.perkLabel
  );
}

// Errors that say the page on screen is out of date (the same three as the four-field form, which
// keeps its own set typed for its own errors): they come with a Refresh button, never an automatic
// refresh, so the message can be read.
function isStale(error: TicketTypeOptionsError): boolean {
  return error === "event_locked" || error === "not_found" || error === "not_allowed";
}

// The numbers an error text may use, so the text follows the constants and never a copy of them.
function errorValues(error: TicketTypeOptionsError): Record<string, string | number> {
  switch (error) {
    case "min_per_order_invalid":
      return { min: PER_ORDER_MIN, max: TICKET_QUANTITY_MAX };
    case "max_per_order_invalid":
      return { max: TICKET_QUANTITY_MAX };
    case "perk_label_invalid":
      return { max: PERK_LABEL_MAX };
    default:
      return {};
  }
}

// direction_invalid belongs to the move action (Part 4.2) and has no text here: it can't come from
// this form, and if it ever did it reads as the generic one.
const errorKey = (error: TicketTypeOptionsError): string =>
  error === "direction_invalid" ? "generic" : error;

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

// A date and time input with the EVENT'S timezone name beside it and a Clear button (some phones
// give a datetime-local input no way to empty it, and empty is how a side of the window is removed).
// It is not a <label> around the input because it holds a button.
function DateField({
  label,
  name,
  value,
  onChange,
  onClear,
  clearText,
  timezone,
  error,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onClear: () => void;
  clearText: string;
  timezone: string;
  error: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2 text-sm">
      <label htmlFor={id} className="opacity-70">
        {label}
      </label>
      <span className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="datetime-local"
          name={name}
          value={value}
          onChange={onChange}
          aria-invalid={error ? true : undefined}
          className={`${inputBase} min-w-0 grow basis-56`}
        />
        <span className="break-all text-xs font-semibold opacity-80">{timezone}</span>
        {value !== "" && (
          <button
            type="button"
            onClick={onClear}
            className="shrink-0 rounded-lg bg-white/10 px-3 py-2 text-sm"
          >
            {clearText}
          </button>
        )}
      </span>
      {error && (
        <span role="alert" className="text-sm text-amber-300">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * The options of ONE ticket type: sale window, min and max per order, visibility and perk label
 * (step 1.12, Part 4.1). It is a separate form from the four-field one because `update_ticket_type`
 * keeps its four values; `updateTicketTypeOptions` always sends all six.
 *
 * The inputs are controlled and nothing has maxLength or `required`, for the reasons written in
 * ticket-type-form.tsx. The window is typed on the clock of the EVENT'S timezone, shown beside the
 * inputs; that name is only shown: the action reads the zone from the event and the form never
 * sends it. Empty means no limit (min: 1). An error sits under its input (the helper says which),
 * the others above the button; an error that says the page is out of date comes with Refresh.
 *
 * The confirmation shows while the form still matches what was just saved and any edit hides it
 * (the same idea as the four-field form). It is self-contained: it imports its own action and
 * texts, so the row only decides when it is open (Part 4.2 changes the row, not this file).
 */
export function TicketTypeOptionsForm({
  orgId,
  eventId,
  ticketTypeId,
  timezone,
  initial,
  onClose,
}: {
  orgId: string;
  eventId: string;
  ticketTypeId: string;
  timezone: string;
  initial: TicketTypeOptionsFormValues;
  onClose: () => void;
}) {
  const t = useTranslations("Tickets");
  const router = useRouter();
  const [form, setForm] = useState<TicketTypeOptionsFormValues>(initial);
  const [savedForm, setSavedForm] = useState<TicketTypeOptionsFormValues | null>(null);

  const [state, formAction, pending] = useActionState(
    async (previous: TicketTypeOptionsState, formData: FormData): Promise<TicketTypeOptionsState> => {
      // What is sent is what is on screen now; a save the person typed over meanwhile hides "saved".
      const sent = form;
      let result: TicketTypeOptionsState;
      try {
        result = await updateTicketTypeOptions(previous, formData);
      } catch {
        // The request never got an answer (the connection dropped): nothing is known to have changed.
        result = { status: "error", error: "generic" };
      }
      if (result.status === "saved") setSavedForm(sent);
      return result;
    },
    IDLE,
  );

  const setText =
    (field: "saleStartsAt" | "saleEndsAt" | "minPerOrder" | "maxPerOrder" | "perkLabel") =>
    (event: ChangeEvent<HTMLInputElement>) =>
      setForm((current) => ({ ...current, [field]: event.target.value }));
  const clear = (field: "saleStartsAt" | "saleEndsAt") => () =>
    setForm((current) => ({ ...current, [field]: "" }));
  const setVisibility = (event: ChangeEvent<HTMLSelectElement>) => {
    const visibility = parseTicketVisibility(event.target.value);
    if (visibility !== null) setForm((current) => ({ ...current, visibility }));
  };

  const errorField = state.status === "error" ? ticketTypeOptionsErrorField(state.error) : null;
  const errorText = (field: TicketTypeOptionsField): string | null =>
    state.status === "error" && errorField === field
      ? t(`errors.${errorKey(state.error)}`, errorValues(state.error))
      : null;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  const saved = state.status === "saved" && savedForm !== null && sameForm(form, savedForm);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="ticketTypeId" value={ticketTypeId} />

      <p className="text-xs opacity-60">{t("saleHelp")}</p>

      <DateField
        label={t("saleStartsLabel")}
        name="saleStartsAt"
        value={form.saleStartsAt}
        onChange={setText("saleStartsAt")}
        onClear={clear("saleStartsAt")}
        clearText={t("clearButton")}
        timezone={timezone}
        error={errorText("saleStartsAt")}
      />
      <DateField
        label={t("saleEndsLabel")}
        name="saleEndsAt"
        value={form.saleEndsAt}
        onChange={setText("saleEndsAt")}
        onClear={clear("saleEndsAt")}
        clearText={t("clearButton")}
        timezone={timezone}
        error={errorText("saleEndsAt")}
      />

      <Field
        label={t("minPerOrderLabel")}
        help={t("minPerOrderHelp", { min: PER_ORDER_MIN, max: TICKET_QUANTITY_MAX })}
        error={errorText("minPerOrder")}
      >
        <input
          type="text"
          name="minPerOrder"
          inputMode="numeric"
          value={form.minPerOrder}
          onChange={setText("minPerOrder")}
          autoComplete="off"
          aria-invalid={errorField === "minPerOrder" ? true : undefined}
          className={input}
        />
      </Field>

      <Field
        label={t("maxPerOrderLabel")}
        help={t("maxPerOrderHelp", { max: TICKET_QUANTITY_MAX })}
        error={errorText("maxPerOrder")}
      >
        <input
          type="text"
          name="maxPerOrder"
          inputMode="numeric"
          value={form.maxPerOrder}
          onChange={setText("maxPerOrder")}
          autoComplete="off"
          aria-invalid={errorField === "maxPerOrder" ? true : undefined}
          className={input}
        />
      </Field>

      <Field
        label={t("visibilityLabel")}
        help={t(`visibilityHelp.${form.visibility}`)}
        error={errorText("visibility")}
      >
        <select
          name="visibility"
          value={form.visibility}
          onChange={setVisibility}
          aria-invalid={errorField === "visibility" ? true : undefined}
          className={input}
        >
          {TICKET_VISIBILITIES.map((visibility) => (
            <option key={visibility} value={visibility}>
              {t(`visibilityWord.${visibility}`)}
            </option>
          ))}
        </select>
      </Field>

      <Field
        label={t("perkLabelLabel")}
        help={t("perkLabelHelp", { max: PERK_LABEL_MAX })}
        error={errorText("perkLabel")}
      >
        <input
          type="text"
          name="perkLabel"
          value={form.perkLabel}
          onChange={setText("perkLabel")}
          autoComplete="off"
          aria-invalid={errorField === "perkLabel" ? true : undefined}
          className={input}
        />
      </Field>

      {formError && (
        <div role="alert" className="flex flex-col gap-2 text-sm text-amber-300">
          <p>{t(`errors.${errorKey(formError)}`, errorValues(formError))}</p>
          {isStale(formError) && (
            <button
              type="button"
              onClick={() => router.refresh()}
              className="self-start rounded-lg bg-white/10 px-3 py-2 text-white"
            >
              {t("refreshButton")}
            </button>
          )}
        </div>
      )}
      {saved && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t("saved")}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? t("saving") : t("saveButton")}
      </button>
      <button
        type="button"
        onClick={onClose}
        disabled={pending}
        className="w-full rounded-xl border border-white/20 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {saved ? t("closeButton") : t("cancelButton")}
      </button>
    </form>
  );
}
