"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition, type ChangeEvent } from "react";
import { COVER_ACCEPT, COVER_MAX_MB, earlyCoverFileError } from "@/lib/event-cover";
import { removeEventCover, uploadEventCover } from "./cover-actions";
import type { CoverState } from "./cover-types";

const IDLE: CoverState = { status: "idle" };

// Same look as the other buttons and inputs of the dashboard forms.
const primaryButton =
  "rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60";
const secondaryButton =
  "rounded-xl border border-white/20 px-4 py-3 text-base font-semibold disabled:opacity-60";

// The preview is its own component so that `key={url}` gives every new cover a fresh "could not
// load" state: a failure of the old picture must not hide the new one.
function CoverPreview({ url }: { url: string }) {
  const t = useTranslations("Events");
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <p role="status" className="rounded-xl border border-white/15 p-4 text-sm opacity-70">
        {t("coverPreviewFailed")}
      </p>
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
      className="max-h-64 w-full rounded-xl bg-white/5 object-contain"
    />
  );
}

/**
 * The cover image of an event, shown ABOVE the main form and separate from it: the cover saves at
 * once, the Save button of the form below does not touch it, and uploading does not touch what is
 * typed in the form (the form keeps its own state). The picture shown is always the stored one:
 * after every change the server refreshes the page and sends the new address, so nothing here
 * guesses what was saved.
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
    <section className="flex flex-col gap-4 rounded-xl border border-white/15 p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-bold">{t("coverTitle")}</h2>
        <p className="text-xs opacity-60">{t("coverHelp", { max: COVER_MAX_MB })}</p>
        <p className="text-xs opacity-60">{t("coverSavesAtOnce")}</p>
      </header>

      {coverUrl ? (
        <CoverPreview key={coverUrl} url={coverUrl} />
      ) : (
        <p className="rounded-xl border border-dashed border-white/20 p-4 text-sm opacity-70">
          {t("coverEmpty")}
        </p>
      )}

      <label className="flex flex-col gap-2 text-sm">
        <span className="opacity-70">{t("coverFileLabel")}</span>
        <input
          ref={fileInput}
          type="file"
          accept={COVER_ACCEPT}
          onChange={onChoose}
          disabled={pending}
          aria-invalid={state.status === "error" ? true : undefined}
          className="w-full rounded-xl border border-white/20 bg-white/5 px-3 py-3 text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-white disabled:opacity-60"
        />
      </label>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => send("upload")} disabled={pending} className={primaryButton}>
          {pending && doing === "upload"
            ? t("coverUploading")
            : hasCover
              ? t("coverReplace")
              : t("coverUpload")}
        </button>
        {hasCover && (
          <button
            type="button"
            onClick={() => send("remove")}
            disabled={pending}
            className={secondaryButton}
          >
            {pending && doing === "remove" ? t("coverRemoving") : t("coverRemove")}
          </button>
        )}
      </div>

      {state.status === "error" && (
        <p role="alert" className="text-sm text-amber-300">
          {t(`coverErrors.${state.error}`, { max: COVER_MAX_MB })}
        </p>
      )}
      {state.status === "uploaded" && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t("coverSaved")}
        </p>
      )}
      {state.status === "removed" && (
        <p
          role="status"
          className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm"
        >
          {t("coverRemoved")}
        </p>
      )}
    </section>
  );
}
