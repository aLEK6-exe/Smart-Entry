"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type ChangeEvent, type ReactNode } from "react";
import {
  EVENT_ADDRESS_MAX,
  EVENT_CATEGORY_MAX,
  EVENT_CITY_MAX,
  EVENT_DESCRIPTION_MAX,
  EVENT_MAP_URL_MAX,
  EVENT_VENUE_NAME_MAX,
  eventUpdateErrorField,
  type EventEditFormValues,
  type EventUpdateErrorField,
} from "@/lib/event-edit";
import { EVENT_TITLE_MAX, EVENT_TITLE_MIN, EVENT_YEAR_MAX, EVENT_YEAR_MIN } from "@/lib/events";
import { updateEvent } from "./actions";
import type { UpdateEventState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: UpdateEventState = { status: "idle" };

// The fields that have an input on the form. An error about any other field is shown above the
// button instead of under nothing.
const SHOWN_FIELDS: readonly EventUpdateErrorField[] = [
  "title",
  "description",
  "starts",
  "ends",
  "timezone",
  "venue_name",
  "address",
  "map_url",
  "category",
  "city",
];

// The numbers a message can name. A message that does not use them simply ignores them.
function limitsFor(field: EventUpdateErrorField | null): { min: number; max: number } {
  switch (field) {
    case "title":
      return { min: EVENT_TITLE_MIN, max: EVENT_TITLE_MAX };
    case "starts":
    case "ends":
      return { min: EVENT_YEAR_MIN, max: EVENT_YEAR_MAX };
    case "description":
      return { min: 0, max: EVENT_DESCRIPTION_MAX };
    case "venue_name":
      return { min: 0, max: EVENT_VENUE_NAME_MAX };
    case "address":
      return { min: 0, max: EVENT_ADDRESS_MAX };
    case "map_url":
      return { min: 0, max: EVENT_MAP_URL_MAX };
    case "category":
      return { min: 0, max: EVENT_CATEGORY_MAX };
    case "city":
      return { min: 0, max: EVENT_CITY_MAX };
    default:
      return { min: 0, max: 0 };
  }
}

// The ten values the form sends. Used to remember what was just saved and to compare it with
// what is on screen now.
const VALUE_KEYS: readonly (keyof EventEditFormValues)[] = [
  "title",
  "description",
  "startsAt",
  "endsAt",
  "timezone",
  "venueName",
  "address",
  "mapUrl",
  "category",
  "city",
];

function submittedValues(formData: FormData): EventEditFormValues {
  const values = {} as EventEditFormValues;
  for (const key of VALUE_KEYS) {
    const value = formData.get(key);
    values[key] = typeof value === "string" ? value : "";
  }
  return values;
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

type FieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * The ten editable fields of an event, filled in from what is stored. `values` comes from
 * eventEditFormValues, so the start and end are already in the event's own timezone.
 *
 * Same rules as the new-event form: the inputs are controlled (React 19 empties a form after its
 * action finishes, and a failed save must never wipe what someone just typed), there is no
 * maxLength (a browser cuts pasted text without saying so) and nothing is marked `required` (an
 * empty field gets a friendly message in the language of the site, not the browser's).
 *
 * Saving sends all ten values and the person stays on the form. "Saved" is shown only while the
 * form still matches what was sent: any edit hides it (the same idea as the settings form). Every
 * error is shown under its own field; an error about the whole form (locked, not allowed, not
 * found, generic) is shown above the button. When the timezone changes, the typed clock times are
 * kept and only the instants they point to move: they are never converted.
 */
export function EditEventForm({
  orgId,
  eventId,
  values,
  timeZones,
}: {
  orgId: string;
  eventId: string;
  values: EventEditFormValues;
  timeZones: readonly string[];
}) {
  const t = useTranslations("Events");
  const [form, setForm] = useState<EventEditFormValues>(values);
  const [savedForm, setSavedForm] = useState<EventEditFormValues | null>(null);

  // What was sent is remembered as it was sent, so "Saved" can tell whether the form has changed
  // since.
  const [state, action, pending] = useActionState(
    async (previous: UpdateEventState, formData: FormData): Promise<UpdateEventState> => {
      const result = await updateEvent(previous, formData);
      if (result.status === "saved") setSavedForm(submittedValues(formData));
      return result;
    },
    IDLE,
  );

  const set =
    (key: keyof EventEditFormValues) =>
    (event: ChangeEvent<FieldElement>) =>
      setForm((current) => ({ ...current, [key]: event.target.value }));

  // The stored timezone is always an option, even one the app's list does not have. Without it a
  // controlled select would quietly show another zone, and saving would change it unnoticed.
  const storedZone = values.timezone;
  const zones = timeZones.includes(storedZone) ? timeZones : [storedZone, ...timeZones];

  const errorField = state.status === "error" ? eventUpdateErrorField(state.error) : null;
  const errorText = (field: EventUpdateErrorField): string | null =>
    state.status === "error" && errorField === field
      ? t(`editErrors.${state.error}`, limitsFor(field))
      : null;
  const formError =
    state.status === "error" && (errorField === null || !SHOWN_FIELDS.includes(errorField))
      ? state.error
      : null;
  // "Saved" is shown only while the form still matches what was saved: any edit hides it.
  const saved =
    state.status === "saved" &&
    savedForm !== null &&
    VALUE_KEYS.every((key) => form[key] === savedForm[key]);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="eventId" value={eventId} />

      <Field label={t("titleLabel")} error={errorText("title")}>
        <input
          name="title"
          value={form.title}
          onChange={set("title")}
          autoComplete="off"
          aria-invalid={errorField === "title" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("descriptionLabel")} error={errorText("description")}>
        <textarea
          name="description"
          value={form.description}
          onChange={set("description")}
          rows={5}
          aria-invalid={errorField === "description" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("startsLabel")} error={errorText("starts")}>
        <input
          type="datetime-local"
          name="startsAt"
          value={form.startsAt}
          onChange={set("startsAt")}
          aria-invalid={errorField === "starts" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("endsLabel")} error={errorText("ends")}>
        <input
          type="datetime-local"
          name="endsAt"
          value={form.endsAt}
          onChange={set("endsAt")}
          aria-invalid={errorField === "ends" ? true : undefined}
          className={input}
        />
      </Field>

      <div className="flex flex-col gap-2">
        <Field label={t("timezoneLabel")} help={t("timezoneHelp")} error={errorText("timezone")}>
          <select
            name="timezone"
            value={form.timezone}
            onChange={set("timezone")}
            aria-invalid={errorField === "timezone" ? true : undefined}
            className={input}
          >
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </Field>
        {/* The typed clock times are never converted when the zone changes: the same "20:00"
            now means a different moment. Said out loud, and only while the zone differs. */}
        {form.timezone !== storedZone && (
          <p role="status" className="text-sm text-amber-300">
            {t("timezoneChangedNote")}
          </p>
        )}
      </div>

      <Field label={t("venueNameLabel")} error={errorText("venue_name")}>
        <input
          name="venueName"
          value={form.venueName}
          onChange={set("venueName")}
          autoComplete="off"
          aria-invalid={errorField === "venue_name" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("addressLabel")} error={errorText("address")}>
        <input
          name="address"
          value={form.address}
          onChange={set("address")}
          autoComplete="off"
          aria-invalid={errorField === "address" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("mapUrlLabel")} help={t("mapUrlHelp")} error={errorText("map_url")}>
        <input
          name="mapUrl"
          value={form.mapUrl}
          onChange={set("mapUrl")}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={errorField === "map_url" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("categoryLabel")} error={errorText("category")}>
        <input
          name="category"
          value={form.category}
          onChange={set("category")}
          autoComplete="off"
          aria-invalid={errorField === "category" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("cityLabel")} error={errorText("city")}>
        <input
          name="city"
          value={form.city}
          onChange={set("city")}
          autoComplete="off"
          aria-invalid={errorField === "city" ? true : undefined}
          className={input}
        />
      </Field>

      {formError && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`editErrors.${formError}`, limitsFor(null))}
        </p>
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
        {pending ? t("saving") : t("save")}
      </button>
    </form>
  );
}
