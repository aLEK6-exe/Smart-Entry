"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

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
        className={buttonClasses("secondary", "self-start")}
      >
        <Icon name="external" />
        {t("proofOpen")}
      </a>
    );
  }
  if (!IMAGE_MIME.test(mimeType)) return null;

  return (
    <>
      {/* The file is fetched only when the reviewer asks for it: the list itself downloads no
          proof, so a long queue on a phone's data plan costs nothing until a press. */}
      <Button variant="secondary" onClick={() => setZoomed(true)} className="shrink-0 self-start">
        <Icon name="receipt" />
        {t("proofView")}
      </Button>
      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("proofDialogLabel")}
          className="fixed inset-0 z-50 overflow-auto bg-page p-4 pt-20"
          onClick={() => setZoomed(false)}
        >
          {/* The click that closes is the backdrop's; a click ON the image must not close it
              (stopPropagation), or zooming around a phone means losing the dialog. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={t("proofDialogLabel")}
            onClick={(event) => event.stopPropagation()}
            className="mx-auto block w-auto max-w-none rounded-ui-sm border border-line elevation-raised"
          />
          {/* The close button stays in the corner while the proof scrolls under it. */}
          <div className="fixed top-4 right-4">
            <Button
              variant="secondary"
              onClick={() => setZoomed(false)}
              className="bg-surface-1 elevation-raised"
            >
              {t("proofClose")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
