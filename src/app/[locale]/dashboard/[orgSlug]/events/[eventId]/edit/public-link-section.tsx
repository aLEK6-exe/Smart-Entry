"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

// Same look as the other buttons of the dashboard forms.
const primaryButton =
  "rounded-xl bg-violet-600 px-4 py-3 text-base font-semibold disabled:opacity-60";
const secondaryButton =
  "rounded-xl border border-white/20 px-4 py-3 text-base font-semibold disabled:opacity-60";

// How long the "copied" or "could not copy" line stays before it goes away by itself.
const COPY_MESSAGE_MS = 2500;

type CopyState = "idle" | "copied" | "failed";

/**
 * The public address of an event, with the two things an organizer wants right after publishing:
 * "Share on WhatsApp" and "Copy link" (step 1.15, Part 5; DLV-05).
 *
 * IT IS THE ONLY CLIENT COMPONENT OF THE STEP, and only for the clipboard: `navigator.clipboard` is
 * the one thing here that cannot be done on the server. Everything else — the heading, the help, the
 * address itself, the WhatsApp link — would work without JavaScript, and does: this component is
 * rendered on the server first like any other, and the copy button is the only part that needs
 * hydration. The dashboard is behind a login and is not the 4G page EVT-04 is about, so a client
 * component here costs nothing that matters.
 *
 * THE ADDRESS AND THE MESSAGE ARE BUILT ON THE SERVER (page.tsx) and passed in: the origin comes
 * from the request (`siteOrigin()`), and the words of the message come from the messages, exactly as
 * on the buyer's side. This file holds no Spanish or English word of its own beyond the keys it
 * reads, and it cannot build an address that disagrees with the one the public page advertises.
 *
 * THE COPY CAN FAIL, and it is not always the browser's fault: `navigator.clipboard` only exists in a
 * secure context, so a test over plain http on a LAN address has no clipboard at all. That is why the
 * address is ALSO a read-only input that selects itself on focus: the button is the convenience, and
 * selecting the text by hand is the fallback that always works. The message says so.
 *
 * The "copied" line is a `role="status"` and the failure a `role="alert"`, and both go away by
 * themselves, so a screen reader hears the outcome once instead of finding a stale line later.
 */
export function PublicLinkSection({ url, shareHref }: { url: string; shareHref: string | null }) {
  const t = useTranslations("Events");
  // The same label as the buyer's button, on purpose: it is the same action, and two translations of
  // "Share on WhatsApp" in one product would drift apart.
  const tShare = useTranslations("PublicEvent");
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | null>(null);

  // A pending timer outlives the component when the organizer navigates away mid-message.
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    let next: CopyState;
    try {
      await navigator.clipboard.writeText(url);
      next = "copied";
    } catch {
      // No clipboard (not a secure context), or the permission was refused.
      next = "failed";
    }
    setState(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), COPY_MESSAGE_MS);
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-white/15 p-4">
      <header className="flex flex-col gap-1">
        <h2 className="text-lg font-bold">{t("publicLinkTitle")}</h2>
        <p className="text-xs opacity-60">{t("publicLinkHelp")}</p>
      </header>

      {/* Read-only and self-selecting: the fallback when the clipboard is not there. */}
      <input
        readOnly
        value={url}
        aria-label={t("publicLinkInput")}
        onFocus={(event) => event.currentTarget.select()}
        spellCheck={false}
        autoComplete="off"
        className="w-full rounded-xl border border-white/20 bg-white/5 px-3 py-3 text-sm"
      />

      <div className="flex flex-wrap gap-3">
        {/* Sharing is the reason this block exists, so it is the primary action. */}
        {shareHref !== null && (
          <a href={shareHref} target="_blank" rel="noreferrer" className={primaryButton}>
            {tShare("shareOnWhatsApp")}
          </a>
        )}
        <button type="button" onClick={copy} className={secondaryButton}>
          {t("publicLinkCopy")}
        </button>
      </div>

      {state === "copied" && (
        <p role="status" className="text-sm text-emerald-300">
          {t("publicLinkCopied")}
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-amber-300">
          {t("publicLinkCopyFailed")}
        </p>
      )}
    </section>
  );
}
