"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

// The proof preview (ORD-08, Part 4). The bytes arrive through a short-lived signed URL minted on
// the server (the page, TTL ~5 minutes) — the private bucket never becomes public. Images open in
// a zoom dialog at NATURAL size with the page scrolling around it (the mobile-first way: no
// pinch-zoom fighting the browser, the dialog itself scrolls); a PDF is an "open" link into the
// browser's own viewer. Anything else draws nothing — a preview this page cannot honestly show is
// better absent than guessed.
//
// A plain <img>, not next/image: the address is a per-render signed URL (a query token the image
// optimizer would have to fetch through, and cache), and the dialog needs the file's own pixels,
// not a resized derivative of them.

const IMAGE_MIME = /^image\/(jpeg|png|webp)$/;

export function ProofPreview({ url, mimeType }: { url: string; mimeType: string }) {
  const t = useTranslations("Orders");
  const [zoomed, setZoomed] = useState(false);

  // Escape closes the dialog too, the way every modal answers the keyboard.
  useEffect(() => {
    if (!zoomed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  if (mimeType === "application/pdf") {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="self-start text-sm underline"
      >
        {t("proofOpen")}
      </a>
    );
  }
  if (!IMAGE_MIME.test(mimeType)) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className="self-start rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold"
      >
        {t("proofView")}
      </button>
      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("proofDialogLabel")}
          className="fixed inset-0 z-50 overflow-auto bg-black/80"
          onClick={() => setZoomed(false)}
        >
          {/* The click that closes is the backdrop's; a click ON the image must not close it
              (stopPropagation), or zooming around a phone means losing the dialog. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={t("proofDialogLabel")}
            onClick={(event) => event.stopPropagation()}
            className="mx-auto block w-auto max-w-none"
          />
          <button
            type="button"
            onClick={() => setZoomed(false)}
            className="fixed right-4 top-4 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white"
          >
            {t("proofClose")}
          </button>
        </div>
      )}
    </>
  );
}
