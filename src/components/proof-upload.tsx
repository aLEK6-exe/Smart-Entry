"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type ChangeEvent } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import {
  earlyProofFileError,
  needsCompression,
  pickProofFile,
  PROOF_ACCEPT,
  PROOF_COMPRESS_MAX_DIMENSION,
  PROOF_COMPRESS_QUALITY,
  PROOF_MAX_MB,
  proofFileKind,
} from "@/lib/payment-proof";
import { uploadProof } from "./proof-actions";
import type { ProofState } from "./proof-types";

const IDLE: ProofState = { status: "idle" };

// The canvas of ORD-04: the rules live in payment-proof.ts (pure, unit-tested), this is the only
// impure part — the browser itself. The path is the one every in-app browser can take, WhatsApp
// and Instagram included (they wrap the phone's own engine: WKWebView on iOS, Chromium WebView on
// Android): a plain <img> fed from an object URL, drawn onto a plain canvas — no OffscreenCanvas,
// no createImageBitmap, whose support in those WebViews has holes — and saved as JPEG, because
// every one of those engines encodes JPEG. Null means the canvas could not answer (a decode or
// encode that failed), and pickProofFile then sends the buyer's own file untouched.
async function compressProofImage(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("could not decode the file"));
      element.src = url;
    });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const scale = Math.min(1, PROOF_COMPRESS_MAX_DIMENSION / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/jpeg", PROOF_COMPRESS_QUALITY),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The proof upload in the checkout confirmation (step 2.3, ORD-04) and on the order-status page
 * (step 2.4, ORD-05, the re-upload on rejection): wherever the buyer is, this is the last step of
 * paying — send the transfer receipt. It works where the buyer already is: the phone, inside the
 * WhatsApp or Instagram in-app browser, from the camera or the gallery. It moved from the checkout
 * route to src/components when the order page became its second reader, the same move
 * event-when.ts made in 1.15.
 *
 * The file is checked early, the moment it is chosen, from the file's OWN first bytes (never from
 * its name or the type the browser reports — in an in-app browser the type is only the extension,
 * and a screenshot saved without one arrives with an empty type that is perfectly good), so a
 * wrong or oversized file is never sent and never compressed either. An image over the compression
 * threshold is re-encoded here (see compressProofImage) and sent only when the re-encode is
 * genuinely smaller; the action checks the bytes again, and attach_payment_proof checks the rest.
 *
 * `refreshOnUpload` is the order page's: there the page AROUND this block shows the order's
 * status, and a successful re-upload must move it (the server page re-renders proof_submitted).
 * The confirmation passes nothing and never refreshes — a router refresh there would re-read the
 * checkout with the placed order's stock gone and unmount the confirmation with the reference
 * inside it, the exact trap the 2.2 bug note pinned.
 */
export function ProofUpload({
  orderId,
  eventId,
  orderToken,
  refreshOnUpload = false,
}: {
  orderId: string;
  eventId: string;
  orderToken: string;
  refreshOnUpload?: boolean;
}) {
  const t = useTranslations("Checkout");
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File | null>(null);
  const [compressed, setCompressed] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [early, setEarly] = useState<string | null>(null);
  const [state, setState] = useState<ProofState>(IDLE);
  const [pending, startTransition] = useTransition();

  const onChoose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setEarly(null);
    setCompressed(false);
    if (!file) {
      setChosen(null);
      return;
    }
    // The first bytes are enough for the sniffer (at most 12), and reading a slice never reads
    // the whole file into memory just to refuse it.
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const problem = earlyProofFileError({ size: file.size, bytes: head });
    if (problem !== null) {
      setChosen(null);
      setEarly(problem);
      return;
    }
    if (needsCompression(proofFileKind(head), file.size)) {
      setCompressing(true);
      try {
        const blob = await compressProofImage(file);
        // The decision is payment-proof.ts's own: a re-encode that grew, or a canvas that
        // answered with nothing, sends the buyer's own file instead.
        if (blob !== null && pickProofFile(file.size, blob.size) === "compressed") {
          setChosen(new File([blob], "proof.jpg", { type: "image/jpeg" }));
          setCompressed(true);
        } else {
          setChosen(file);
        }
      } catch {
        // The canvas could not take this file; the original is sent as picked.
        setChosen(file);
      } finally {
        setCompressing(false);
      }
    } else {
      setChosen(file);
    }
  };

  const send = () => {
    if (chosen === null) {
      setEarly("no_file");
      return;
    }
    const formData = new FormData();
    formData.set("orderId", orderId);
    formData.set("eventId", eventId);
    formData.set("orderToken", orderToken);
    formData.set("file", chosen);
    setState(IDLE);
    startTransition(async () => {
      let result: ProofState;
      try {
        result = await uploadProof(formData);
      } catch {
        // The request never got an answer: too large for the server to accept (see
        // next.config.ts), or the connection dropped on the way in.
        result = { status: "error", error: "upload_failed" };
      }
      setState(result);
      // Whatever happened, the chosen file is spent: the next upload starts from a clean input.
      if (result.status === "uploaded") {
        if (fileInput.current) fileInput.current.value = "";
        setChosen(null);
        setCompressed(false);
        // The order page's surrounding status must catch up; the confirmation never does (see
        // the header — its refresh would unmount the placed order with the reference inside).
        if (refreshOnUpload) router.refresh();
      }
    });
  };

  if (state.status === "uploaded") {
    return (
      <Banner tone="success" role="status">
        {t("proofDone")}
      </Banner>
    );
  }

  return (
    <Surface as="section" className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-bold">{t("proofHeading")}</h2>
        <p className="font-body text-sm text-fg-muted">{t("proofHelp", { max: PROOF_MAX_MB })}</p>
      </header>

      <label className="flex flex-col gap-2">
        <span className="font-body text-sm text-fg-muted">{t("proofChoose")}</span>
        <input
          ref={fileInput}
          type="file"
          accept={PROOF_ACCEPT}
          onChange={onChoose}
          disabled={pending || compressing}
          aria-invalid={early !== null || state.status === "error" ? true : undefined}
          className="block min-h-11 w-full rounded-ui-sm border border-line-strong bg-surface-3 px-3.5 py-2.5 font-body text-base text-fg file:mr-3 file:rounded-ui-sm file:border-0 file:bg-surface-2 file:px-3 file:py-1.5 file:font-body file:text-sm file:font-semibold file:text-fg aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-50"
        />
      </label>

      {compressing && (
        <p role="status" className="font-body text-sm text-fg-muted">
          {t("proofCompressing")}
        </p>
      )}
      {compressed && !compressing && (
        <p role="status" className="font-body text-sm text-fg-muted">
          {t("proofCompressed")}
        </p>
      )}
      {early !== null && (
        <p role="alert" className="font-body text-sm font-medium text-danger">
          {t(`proofErrors.${early}`, { max: PROOF_MAX_MB })}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className="font-body text-sm font-medium text-danger">
          {t(`proofErrors.${state.error}`, { max: PROOF_MAX_MB })}
        </p>
      )}

      {/* Same idea as checkout's confirm button: the proof form sits under the bank
          details, so the send action stays pinned to the bottom until the file is sent. */}
      <div aria-hidden="true" className="h-16" />
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-page/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
        <div className="mx-auto w-full max-w-xl">
          <Button onClick={send} loading={pending} disabled={chosen === null || compressing} className="w-full">
            {t("proofSend")}
          </Button>
        </div>
      </div>
    </Surface>
  );
}
