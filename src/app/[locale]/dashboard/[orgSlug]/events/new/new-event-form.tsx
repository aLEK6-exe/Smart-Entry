"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useKeepChoicesOnReset } from "@/components/ui/use-keep-choices-on-reset";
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
  // The timezone select would not survive React's form reset by itself: a refused save would put
  // it back to the default while the state kept the chosen zone.
  const keepChoices = useKeepChoicesOnReset();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [timeZone, setTimeZone] = useState<string>(DEFAULT_TIMEZONE);
  const [currency, setCurrency] = useState(defaultCurrency);

  const errorField = state.status === "error" ? eventErrorField(state.error) : null;
  const errorText = (field: EventErrorField): string | undefined =>
    state.status === "error" && errorField === field
      ? t(`errors.${state.error}`, limitsFor(field))
      : undefined;
  const formError =
    state.status === "error" && (errorField === null || !SHOWN_FIELDS.includes(errorField))
      ? state.error
      : null;

  // What the public link will be: the address as typed, or, while that is empty, the one the
  // server builds from the title (cleanEventSlug does the same).
  const typedSlug = slug.trim();
  const linkSlug = typedSlug === "" ? slugify(title) : typedSlug;

  return (
    <form ref={keepChoices} action={action} className="flex flex-col gap-5">
      <input type="hidden" name="orgId" value={orgId} />

      <Field label={t("titleLabel")} error={errorText("title")}>
        {(control) => (
          <Input
            {...control}
            name="title"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (!slugEdited) setSlug(slugify(event.target.value));
            }}
            autoComplete="off"
          />
        )}
      </Field>

      <Field label={t("slugLabel")} hint={t("slugHelp", limitsFor("slug"))} error={errorText("slug")}>
        {(control) => (
          <>
            <Input
              {...control}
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
              className="font-mono"
            />
            <p className="font-body text-sm text-fg-muted">
              {t("publicLink")} <span className="font-mono break-all text-fg">/e/{linkSlug || "…"}</span>
            </p>
          </>
        )}
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t("startsLabel")} error={errorText("starts")}>
          {(control) => (
            <Input
              {...control}
              type="datetime-local"
              name="startsAt"
              value={startsAt}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          )}
        </Field>

        <Field label={t("endsLabel")} error={errorText("ends")}>
          {(control) => (
            <Input
              {...control}
              type="datetime-local"
              name="endsAt"
              value={endsAt}
              onChange={(event) => setEndsAt(event.target.value)}
            />
          )}
        </Field>
      </div>

      <Field label={t("timezoneLabel")} hint={t("timezoneHelp")} error={errorText("timezone")}>
        {(control) => (
          <Select
            {...control}
            name="timezone"
            value={timeZone}
            onChange={(event) => setTimeZone(event.target.value)}
          >
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label={t("currencyLabel")} hint={t("currencyHelp")} error={errorText("currency")}>
        {(control) => (
          <Input
            {...control}
            name="currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            // Capitals are only shown here. The text is upper-cased when it is saved, after its
            // shape is checked (upper-casing first would let a letter like "ß" turn into "SS").
            className="font-mono uppercase sm:max-w-40"
          />
        )}
      </Field>

      {formError && (
        <Banner tone="danger" role="alert">
          {t(`errors.${formError}`, limitsFor(null))}
        </Banner>
      )}

      <Button type="submit" loading={pending} className="w-full sm:w-auto sm:self-start">
        {t("create")}
      </Button>
    </form>
  );
}
