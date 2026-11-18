"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, type ReactNode } from "react";
import { DEFAULT_TIMEZONE } from "@/lib/constants";
import {
  EVENT_TITLE_MAX,
  EVENT_TITLE_MIN,
  EVENT_YEAR_MAX,
  EVENT_YEAR_MIN,
  eventErrorField,
  type EventErrorField,
} from "@/lib/events";
import { SLUG_MAX, SLUG_MIN, slugify } from "@/lib/slug";
import { createEvent } from "./actions";
import type { CreateEventState } from "./types";

const input =
  "w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-base outline-none focus:border-violet-400";

const IDLE: CreateEventState = { status: "idle" };

// The fields that have an input on the form. An error about any other field is shown above the
// button instead of under nothing.
const SHOWN_FIELDS: readonly EventErrorField[] = [
  "title",
  "slug",
  "starts",
  "ends",
  "timezone",
  "currency",
];

// The numbers a message can name. A message that does not use them simply ignores them.
function limitsFor(field: EventErrorField | null): { min: number; max: number } {
  if (field === "title") return { min: EVENT_TITLE_MIN, max: EVENT_TITLE_MAX };
  if (field === "slug") return { min: SLUG_MIN, max: SLUG_MAX };
  if (field === "starts" || field === "ends") return { min: EVENT_YEAR_MIN, max: EVENT_YEAR_MAX };
  return { min: 0, max: 0 };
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
 * Title, short address, start, end, timezone and currency of a new event (a draft). The times are
 * read in the timezone chosen here. The currency starts as the organization's default; if it is
 * left blank the action falls back to that same default.
 *
 * The inputs are controlled on purpose: React 19 empties a form after its action finishes, and a
 * failed save must never wipe what someone just typed.
 *
 * There is no maxLength on any input. A browser cuts pasted text to fit without saying so, and the
 * rule here is that a value that is too long is refused with a message and never cut short. Browsers
 * also count a character like an emoji as two, the database counts it as one.
 *
 * Nothing is marked `required` either: an empty field is answered by the same friendly message,
 * in the language of the site, under the same field, as any other mistake.
 */
export function NewEventForm({
  orgId,
  timeZones,
  defaultCurrency,
}: {
  orgId: string;
  timeZones: readonly string[];
  defaultCurrency: string;
}) {
  const t = useTranslations("Events");
  const [state, action, pending] = useActionState(createEvent, IDLE);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [timeZone, setTimeZone] = useState<string>(DEFAULT_TIMEZONE);
  const [currency, setCurrency] = useState(defaultCurrency);

  const errorField = state.status === "error" ? eventErrorField(state.error) : null;
  const errorText = (field: EventErrorField): string | null =>
    state.status === "error" && errorField === field
      ? t(`errors.${state.error}`, limitsFor(field))
      : null;
  const formError =
    state.status === "error" && (errorField === null || !SHOWN_FIELDS.includes(errorField))
      ? state.error
      : null;

  // What the public link will be: the address as typed, or, while that is empty, the one the
  // server builds from the title (cleanEventSlug does the same).
  const typedSlug = slug.trim();
  const linkSlug = typedSlug === "" ? slugify(title) : typedSlug;

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="orgId" value={orgId} />

      <Field label={t("titleLabel")} error={errorText("title")}>
        <input
          name="title"
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (!slugEdited) setSlug(slugify(event.target.value));
          }}
          autoComplete="off"
          aria-invalid={errorField === "title" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("slugLabel")} help={t("slugHelp", limitsFor("slug"))} error={errorText("slug")}>
        <input
          name="slug"
          value={slug}
          onChange={(event) => {
            setSlug(event.target.value.toLowerCase());
            setSlugEdited(true);
          }}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={errorField === "slug" ? true : undefined}
          className={`${input} font-mono`}
        />
        <span className="text-xs opacity-60">
          {t("publicLink")} <span className="break-all font-mono">/e/{linkSlug || "…"}</span>
        </span>
      </Field>

      <Field label={t("startsLabel")} error={errorText("starts")}>
        <input
          type="datetime-local"
          name="startsAt"
          value={startsAt}
          onChange={(event) => setStartsAt(event.target.value)}
          aria-invalid={errorField === "starts" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("endsLabel")} error={errorText("ends")}>
        <input
          type="datetime-local"
          name="endsAt"
          value={endsAt}
          onChange={(event) => setEndsAt(event.target.value)}
          aria-invalid={errorField === "ends" ? true : undefined}
          className={input}
        />
      </Field>

      <Field label={t("timezoneLabel")} help={t("timezoneHelp")} error={errorText("timezone")}>
        <select
          name="timezone"
          value={timeZone}
          onChange={(event) => setTimeZone(event.target.value)}
          aria-invalid={errorField === "timezone" ? true : undefined}
          className={input}
        >
          {timeZones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </Field>

      <Field label={t("currencyLabel")} help={t("currencyHelp")} error={errorText("currency")}>
        <input
          name="currency"
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={errorField === "currency" ? true : undefined}
          // Capitals are only shown here. The text is upper-cased when it is saved, after its
          // shape is checked (upper-casing first would let a letter like "ß" turn into "SS").
          className={`${input} font-mono uppercase`}
        />
      </Field>

      {formError && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`errors.${formError}`, limitsFor(null))}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60"
      >
        {pending ? t("creating") : t("create")}
      </button>
    </form>
  );
}
