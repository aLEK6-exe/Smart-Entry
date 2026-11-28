"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useActionState, useState, type ChangeEvent } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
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

// A date and time input with the EVENT'S timezone name beside it and a Clear button (some phones
// give a datetime-local input no way to empty it, and empty is how a side of the window is removed).
// The shared Field's label sits above the control and never around it, so the button is not inside
// a label. On a phone the timezone name and the button wrap under the input.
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
  error: string | undefined;
}) {
  return (
    <Field label={label} error={error}>
      {(control) => (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            {...control}
            type="datetime-local"
            name={name}
            value={value}
            onChange={onChange}
            className="min-w-0 grow basis-56"
          />
          <span className="font-body text-sm font-semibold break-all text-fg-muted">{timezone}</span>
          {value !== "" && (
            <Button variant="secondary" onClick={onClear} className="shrink-0">
              {clearText}
            </Button>
          )}
        </div>
      )}
    </Field>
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
  // The visibility select would not survive React's form reset by itself: after a save it would
  // show what the page was loaded with, and a second save would send that back.
  const keepChoices = useKeepChoicesOnReset();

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
  const errorText = (field: TicketTypeOptionsField): string | undefined =>
    state.status === "error" && errorField === field
      ? t(`errors.${errorKey(state.error)}`, errorValues(state.error))
      : undefined;
  const formError = state.status === "error" && errorField === null ? state.error : null;
  const saved = state.status === "saved" && savedForm !== null && sameForm(form, savedForm);

  return (
    <form ref={keepChoices} action={formAction} className="flex flex-col gap-5">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="ticketTypeId" value={ticketTypeId} />

      <p className="font-body text-sm text-fg-muted">{t("saleHelp")}</p>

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
        hint={t("minPerOrderHelp", { min: PER_ORDER_MIN, max: TICKET_QUANTITY_MAX })}
        error={errorText("minPerOrder")}
      >
        {(control) => (
          <Input
            {...control}
            type="text"
            name="minPerOrder"
            inputMode="numeric"
            value={form.minPerOrder}
            onChange={setText("minPerOrder")}
            autoComplete="off"
          />
        )}
      </Field>

      <Field
        label={t("maxPerOrderLabel")}
        hint={t("maxPerOrderHelp", { max: TICKET_QUANTITY_MAX })}
        error={errorText("maxPerOrder")}
      >
        {(control) => (
          <Input
            {...control}
            type="text"
            name="maxPerOrder"
            inputMode="numeric"
            value={form.maxPerOrder}
            onChange={setText("maxPerOrder")}
            autoComplete="off"
          />
        )}
      </Field>

      <Field
        label={t("visibilityLabel")}
        hint={t(`visibilityHelp.${form.visibility}`)}
        error={errorText("visibility")}
      >
        {(control) => (
          <Select {...control} name="visibility" value={form.visibility} onChange={setVisibility}>
            {TICKET_VISIBILITIES.map((visibility) => (
              <option key={visibility} value={visibility}>
                {t(`visibilityWord.${visibility}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        label={t("perkLabelLabel")}
        hint={t("perkLabelHelp", { max: PERK_LABEL_MAX })}
        error={errorText("perkLabel")}
      >
        {(control) => (
          <Input
            {...control}
            type="text"
            name="perkLabel"
            value={form.perkLabel}
            onChange={setText("perkLabel")}
            autoComplete="off"
          />
        )}
      </Field>

      {formError && (
        <div role="alert" className="flex flex-col gap-3">
          <Banner tone="danger">{t(`errors.${errorKey(formError)}`, errorValues(formError))}</Banner>
          {isStale(formError) && (
            <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
              {t("refreshButton")}
            </Button>
          )}
        </div>
      )}
      {saved && (
        <Banner tone="success" role="status">
          {t("saved")}
        </Banner>
      )}

      {/* Full width and stacked on a phone, side by side from the sm breakpoint. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button type="submit" loading={pending}>
          {t("saveButton")}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          {saved ? t("closeButton") : t("cancelButton")}
        </Button>
      </div>
    </form>
  );
}
