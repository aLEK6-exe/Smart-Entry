"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import type {
  TicketTypeOptionsError,
  TicketTypeOptionsFormError,
  TicketTypeOptionsFormValues,
} from "@/lib/ticket-type-options";
import { ticketTypeFormValues, type TicketTypeView } from "@/lib/ticket-types";
import { deleteTicketType, moveTicketType, setTicketTypeActive, updateTicketType } from "./actions";
import { TicketTypeForm, errorValues } from "./ticket-type-form";
import { TicketTypeOptionsForm } from "./ticket-type-options-form";
import { TicketTypeItem, type TicketTypeFacts } from "./ticket-type-item";
import type { DeleteTicketTypeState, HideMoveTicketTypeState } from "./types";

const IDLE: HideMoveTicketTypeState = { status: "idle" };

// The heading of an opened panel (the edit form, the options form), so it says which one is open.
const panelHeading = "font-display text-base font-semibold break-words text-fg";

// An error that says the page on screen is out of date (a small local copy of the rule of
// ticket-type-form.tsx, for the wider TicketTypeOptionsError): its message comes with Refresh.
const STALE_ERRORS: ReadonlySet<TicketTypeOptionsError> = new Set<TicketTypeOptionsError>([
  "event_locked",
  "not_found",
  "not_allowed",
]);

// The errors with a text and values that this row can show are the four-field ones (delete, hide,
// show, move can only raise those). `direction_invalid` has no text and the options-form errors
// belong to a form this row does not have, so all of them read as generic.
type FourFieldError = Exclude<TicketTypeOptionsError, TicketTypeOptionsFormError | "direction_invalid">;
const NO_ROW_TEXT: ReadonlySet<TicketTypeOptionsError> = new Set<TicketTypeOptionsError>([
  "direction_invalid",
  "sale_window_invalid",
  "min_per_order_invalid",
  "max_per_order_invalid",
  "visibility_invalid",
  "perk_label_invalid",
]);
function isFourFieldError(error: TicketTypeOptionsError): error is FourFieldError {
  return !NO_ROW_TEXT.has(error);
}

// One panel at a time: the buttons only show in "view", so opening one closes the others.
type Mode = "view" | "editing" | "options" | "confirming";

/**
 * One readable ticket type of an event that can still change: the row of Part 3 plus Edit, Options
 * and Delete (TKT-02, TKT-03). Only owners and managers reach the page, and the actions check again.
 *
 * Edit opens the form of Part 4.1 in place, prefilled. After a save the row stays open: the form
 * shows "Saved" until something is typed again, and its Cancel reads Close while that shows. The
 * row above it shows the stored values (the page is revalidated by the action).
 *
 * Options opens the form of step 1.12 (sale window, min/max, visibility, perk label) the same way.
 * The page passes its starting values and the event's timezone name, already worked out on the
 * server; when the values could not be worked out (null: an event timezone that cannot show a stored
 * window) the panel shows the unreadable notice and no form, because an empty form saved would wipe
 * the window.
 *
 * Hide or Show and Up and Down (step 1.12, Part 4.2) send at once, with no confirmation: hiding is
 * reversible and a move is one place. Hide or Show sends the TARGET value worked out from the row's
 * own `isActive` (never a toggle, so a stale page cannot flip it back); Up and Down send the
 * direction and the database moves the type one place from where it is NOW. The page passes the
 * row's `position` (its index in the whole list, unreadable and hidden rows included) and the
 * `count`: the first row has no Up and the last no Down. Delete, Hide or Show and the moves share
 * one pending flag and one error area, and each new action clears the previous error.
 *
 * Delete asks first, as the cancel does in lifecycle-section.tsx: nothing is sent until the confirm
 * button. A ticket type with sold or reserved entries is refused with a hint to lower its quantity
 * instead (TKT-04). An error that says the page on screen is out of date (not found, event locked,
 * not allowed) comes with a Refresh button and the page is never refreshed by itself.
 */
export function TicketTypeRow({
  orgId,
  eventId,
  currency,
  ticketType,
  priceText,
  quantityText,
  facts,
  optionsInitial,
  timezone,
  isActive,
  position,
  count,
}: {
  orgId: string;
  eventId: string;
  currency: string;
  ticketType: TicketTypeView;
  priceText: string;
  quantityText: string;
  facts: TicketTypeFacts;
  optionsInitial: TicketTypeOptionsFormValues | null;
  timezone: string;
  isActive: boolean;
  position: number;
  count: number;
}) {
  const t = useTranslations("Tickets");
  const router = useRouter();
  const titleId = useId();
  const [mode, setMode] = useState<Mode>("view");
  const [state, setState] = useState<HideMoveTicketTypeState>(IDLE);
  const [pending, startTransition] = useTransition();

  // After a delete is done the row goes away with the refreshed list; until then it stays shut.
  // (Hide, show and move never leave "done" in the state: the row stays and must stay usable.)
  const busy = pending || state.status === "done";

  const requestData = (extra: Record<string, string> = {}) => {
    const formData = new FormData();
    formData.set("orgId", orgId);
    formData.set("eventId", eventId);
    formData.set("ticketTypeId", ticketType.id);
    for (const [key, value] of Object.entries(extra)) formData.set(key, value);
    return formData;
  };

  // Hide, show and move: send now, show the error if there is one. The page is revalidated by the
  // action, so a success needs nothing here but a clean state.
  const change = (
    action: (formData: FormData) => Promise<HideMoveTicketTypeState>,
    extra: Record<string, string>,
  ) => {
    const formData = requestData(extra);
    setState(IDLE);
    startTransition(async () => {
      let result: HideMoveTicketTypeState;
      try {
        result = await action(formData);
      } catch {
        // No answer (the connection dropped): the person can try again or refresh.
        result = { status: "error", error: "generic" };
      }
      setState(result.status === "error" ? result : IDLE);
    });
  };

  const remove = () => {
    const formData = requestData();

    setState(IDLE);
    startTransition(async () => {
      let result: DeleteTicketTypeState;
      try {
        result = await deleteTicketType(formData);
      } catch {
        // The request never got an answer (the connection dropped). Nothing this page can know
        // about was changed: the person can try again or refresh.
        result = { status: "error", error: "generic" };
      }
      setState(result);
      if (result.status === "error") setMode("view");
    });
  };

  const shownError = state.status === "error" ? (isFourFieldError(state.error) ? state.error : "generic") : null;

  return (
    <TicketTypeItem
      name={ticketType.name}
      description={ticketType.description}
      priceText={priceText}
      quantityText={quantityText}
      facts={facts}
    >
      {state.status === "error" && shownError !== null && (
        <div role="alert" className="flex flex-col gap-3">
          <Banner tone="danger">{t(`errors.${shownError}`, errorValues(shownError, currency))}</Banner>
          {shownError === "ticket_type_in_use" && (
            <p className="font-body text-sm text-fg">{t("inUseHint")}</p>
          )}
          {STALE_ERRORS.has(shownError) && (
            <Button variant="secondary" onClick={() => router.refresh()} className="self-start">
              {t("refreshButton")}
            </Button>
          )}
        </div>
      )}

      {/* Six buttons at most, in two groups: what changes the type (Edit, Options, Hide or Show),
          then its place and Delete, which sits apart at the end. From the sm breakpoint the groups
          share one line when it holds them and take one line each when it does not (the Spanish
          words are longer). On a phone the groups dissolve into a grid of two columns: three
          columns would cut the longer words at 360 px. */}
      {mode === "view" && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <div className="contents sm:flex sm:gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setState(IDLE);
                setMode("editing");
              }}
              disabled={busy}
              aria-label={t("editLabel", { name: ticketType.name })}
            >
              {t("editButton")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setState(IDLE);
                setMode("options");
              }}
              disabled={busy}
              aria-label={t("optionsLabel", { name: ticketType.name })}
            >
              {t("optionsButton")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => change(setTicketTypeActive, { isActive: isActive ? "false" : "true" })}
              disabled={busy}
              aria-label={t(isActive ? "hideLabel" : "showLabel", { name: ticketType.name })}
            >
              {t(isActive ? "hideButton" : "showButton")}
            </Button>
          </div>
          <div className="contents sm:flex sm:grow sm:flex-wrap sm:gap-2">
            {position > 0 && (
              <Button
                variant="secondary"
                onClick={() => change(moveTicketType, { direction: "up" })}
                disabled={busy}
                aria-label={t("moveUpLabel", { name: ticketType.name })}
              >
                <span aria-hidden="true">↑</span>
                {t("moveUpButton")}
              </Button>
            )}
            {position < count - 1 && (
              <Button
                variant="secondary"
                onClick={() => change(moveTicketType, { direction: "down" })}
                disabled={busy}
                aria-label={t("moveDownLabel", { name: ticketType.name })}
              >
                <span aria-hidden="true">↓</span>
                {t("moveDownButton")}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setState(IDLE);
                setMode("confirming");
              }}
              disabled={busy}
              aria-label={t("deleteLabel", { name: ticketType.name })}
              className="sm:ml-auto"
            >
              {t("deleteButton")}
            </Button>
          </div>
        </div>
      )}

      {mode === "confirming" && (
        <div
          role="alertdialog"
          aria-labelledby={titleId}
          className="flex flex-col gap-3 rounded-ui-md border border-danger bg-danger-soft p-4 text-fg"
        >
          <div className="flex flex-col gap-1">
            <p id={titleId} className="font-body text-sm font-semibold break-words">
              {t("deleteTitle", { name: ticketType.name })}
            </p>
            <p className="font-body text-sm">{t("deleteBody")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={remove} loading={busy}>
              {t("deleteConfirm")}
            </Button>
            <Button variant="ghost" onClick={() => setMode("view")} disabled={busy}>
              {t("deleteKeep")}
            </Button>
          </div>
        </div>
      )}

      {mode === "editing" && (
        <div className="flex flex-col gap-4">
          <h4 className={panelHeading}>{t("editLabel", { name: ticketType.name })}</h4>
          <TicketTypeForm
            orgId={orgId}
            eventId={eventId}
            ticketTypeId={ticketType.id}
            currency={currency}
            initial={ticketTypeFormValues(ticketType, currency)}
            action={updateTicketType}
            submitText={t("saveButton")}
            savedText={t("saved")}
            edit={{
              onClose: () => setMode("view"),
              cancelText: t("cancelButton"),
              closeText: t("closeButton"),
              refreshText: t("refreshButton"),
            }}
          />
        </div>
      )}
      {mode === "options" && (
        <div className="flex flex-col gap-4">
          <h4 className={panelHeading}>{t("optionsLabel", { name: ticketType.name })}</h4>
          {optionsInitial === null ? (
            <>
              <div role="note">
                <Banner tone="warning">{t("unreadable")}</Banner>
              </div>
              <Button variant="secondary" onClick={() => setMode("view")} className="self-start">
                {t("closeButton")}
              </Button>
            </>
          ) : (
            <TicketTypeOptionsForm
              orgId={orgId}
              eventId={eventId}
              ticketTypeId={ticketType.id}
              timezone={timezone}
              initial={optionsInitial}
              onClose={() => setMode("view")}
            />
          )}
        </div>
      )}
    </TicketTypeItem>
  );
}
