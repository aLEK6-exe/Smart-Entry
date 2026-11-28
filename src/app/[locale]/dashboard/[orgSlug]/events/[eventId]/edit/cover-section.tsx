"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type ChangeEvent } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Surface } from "@/components/ui/surface";
import { COVER_ACCEPT, COVER_MAX_MB, earlyCoverFileError } from "@/lib/event-cover";
import { removeEventCover, uploadEventCover } from "./cover-actions";
import type { CoverState } from "./cover-types";

const IDLE: CoverState = { status: "idle" };

// The browser's own "choose a file" button inside the shared Input, as a small quiet button.
const FILE_INPUT =
  "file:mr-3 file:cursor-pointer file:rounded-ui-sm file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:font-body file:text-sm file:font-semibold file:text-fg";

// The preview is its own component so that `key={url}` gives every new cover a fresh "could not
// load" state: a failure of the old picture must not hide the new one.
function CoverPreview({ url }: { url: string }) {
  const t = useTranslations("Events");
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <Banner tone="warning" role="status">
        {t("coverPreviewFailed")}
      </Banner>
    );
  }
  return (
    // A plain <img>, not next/image: the Supabase host differs between local and hosted, and Phase
    // 1 has no image optimizer to send it through.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={t("coverAlt")}
      onError={() => setBroken(true)}
      className="max-h-64 min-h-24 w-full rounded-ui-sm border border-line bg-surface-2 object-contain"
    />
  );
}

/**
 * The cover image of an event, a card of its own, shown BEFORE the main form (above it on a phone,
 * beside it on desktop) and separate from it: the cover saves at once, the Save button of the form
 * does not touch it, and uploading does not touch what is typed in the form (the form keeps its
 * own state). The picture shown is always the stored one: after every change the server refreshes
 * the page and sends the new address, so nothing here guesses what was saved.
 *
 * The file is checked early, as soon as it is chosen, from what the browser reports (size and
 * type), so a 6 MB photo is never sent. The server checks again, by the first bytes of the file,
 * because the browser takes the type from the file name. A request that is too large for the
 * server to accept at all (see next.config.ts) ends as "upload_failed".
 *
 * `coverUrl` is null when the event has no cover. It is built on the server from the stored path.
 */
export function CoverSection({
  orgId,
  eventId,
  coverUrl,
}: {
  orgId: string;
  eventId: string;
  coverUrl: string | null;
}) {
  const t = useTranslations("Events");
  const fileInput = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<CoverState>(IDLE);
  const [pending, startTransition] = useTransition();
  const [doing, setDoing] = useState<"upload" | "remove">("upload");

  const hasCover = coverUrl !== null;

  // Choosing a file clears the last message and runs the early check, so the problem shows up
  // before anything is sent.
  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const problem = file ? earlyCoverFileError(file) : null;
    setState(problem ? { status: "error", error: problem } : IDLE);
  };

  const send = (kind: "upload" | "remove") => {
    const formData = new FormData();
    formData.set("orgId", orgId);
    formData.set("eventId", eventId);

    if (kind === "upload") {
      const file = fileInput.current?.files?.[0];
      const problem = file ? earlyCoverFileError(file) : "no_file";
      if (!file || problem) {
        setState({ status: "error", error: problem ?? "no_file" });
        return;
      }
      formData.set("file", file);
    }

    setDoing(kind);
    setState(IDLE);
    startTransition(async () => {
      let result: CoverState;
      try {
        result = kind === "upload" ? await uploadEventCover(formData) : await removeEventCover(formData);
      } catch {
        // The request never got an answer: too large for the server to accept, or the connection
        // dropped. Either way nothing was changed that this page can know about.
        result = { status: "error", error: kind === "upload" ? "upload_failed" : "generic" };
      }
      setState(result);
      // Whatever happened, the chosen file is spent: the next upload starts from a clean input.
      if (result.status === "uploaded" && fileInput.current) fileInput.current.value = "";
    });
  };

  return (
    <Surface as="section" aria-labelledby="cover-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="cover-heading" className="font-display text-lg font-semibold text-fg">
          {t("coverTitle")}
        </h2>
        <p className="mt-1 font-body text-sm text-fg-muted">{t("coverSavesAtOnce")}</p>
      </div>

      {coverUrl ? (
        <CoverPreview key={coverUrl} url={coverUrl} />
      ) : (
        <p className="rounded-ui-sm border border-dashed border-line-strong p-4 font-body text-sm text-fg-muted">
          {t("coverEmpty")}
        </p>
      )}

      {/* The one control of the card, so whatever goes wrong (the file, the upload, the removal)
          is said right under it. */}
      <Field
        label={t("coverFileLabel")}
        hint={t("coverHelp", { max: COVER_MAX_MB })}
        error={
          state.status === "error"
            ? t(`coverErrors.${state.error}`, { max: COVER_MAX_MB })
            : undefined
        }
      >
        {(control) => (
          <Input
            {...control}
            ref={fileInput}
            type="file"
            accept={COVER_ACCEPT}
            onChange={onChoose}
            disabled={pending}
            className={FILE_INPUT}
          />
        )}
      </Field>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => send("upload")} loading={pending && doing === "upload"} disabled={pending}>
          {hasCover ? t("coverReplace") : t("coverUpload")}
        </Button>
        {hasCover && (
          <Button
            variant="secondary"
            onClick={() => send("remove")}
            loading={pending && doing === "remove"}
            disabled={pending}
          >
            {t("coverRemove")}
          </Button>
        )}
      </div>

      {state.status === "uploaded" && (
        <Banner tone="success" role="status">
          {t("coverSaved")}
        </Banner>
      )}
      {state.status === "removed" && (
        <Banner tone="success" role="status">
          {t("coverRemoved")}
        </Banner>
      )}
    </Surface>
  );
}
