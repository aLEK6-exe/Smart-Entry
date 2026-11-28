"use client";

// Spike A2: offline verification with the PUBLIC key only. After the page has loaded,
// nothing here makes a network request; it is the same verifyTicketToken the scanner
// will use (Spike B adds the camera).

import { useState, useSyncExternalStore } from "react";
import { isUuid } from "@/lib/encoding";
import { parsePublicKeyRing } from "@/lib/keys";
import {
  verifyTicketToken,
  type TokenFailure,
  type VerifyResult,
} from "@/lib/ticket-token";

const FAILURE_LABEL: Record<TokenFailure, string> = {
  malformed: "INVALID: not a Smart Entry code",
  unknown_kid: "FORGED: unknown signing key",
  bad_signature: "FORGED: signature does not match",
  wrong_event: "WRONG EVENT: valid ticket for another event",
};

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

const field =
  "w-full rounded-lg border border-line-strong bg-surface-3 p-2 font-mono text-xs text-fg";

export function VerifyForm() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const [token, setToken] = useState("");
  const [keyText, setKeyText] = useState(process.env.NEXT_PUBLIC_SIGNING_PUBLIC_KEYS ?? "");
  const [eventText, setEventText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ result: VerifyResult; ms: number } | null>(null);

  function onVerify() {
    setOutcome(null);
    const { keys, errors } = parsePublicKeyRing(keyText);
    if (keys.size === 0) {
      setProblem(errors.length > 0 ? errors.join("; ") : "Add at least one public key.");
      return;
    }
    const eventId = eventText.trim();
    if (eventId !== "" && !isUuid(eventId)) {
      setProblem("The event id is not a valid UUID.");
      return;
    }
    setProblem(errors.length > 0 ? `Ignored: ${errors.join("; ")}` : null);

    const start = performance.now();
    const result = verifyTicketToken(token.trim(), {
      keys,
      eventId: eventId === "" ? undefined : eventId,
    });
    setOutcome({ result, ms: performance.now() - start });
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Spike A2: offline verify</h1>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            online ? "bg-success-soft text-success" : "bg-warning-soft text-warning"
          }`}
        >
          {online ? "Online" : "Offline"}
        </span>
      </div>
      <p className="text-sm text-fg-muted">
        Paste the token text, then turn the network off (DevTools, Network, Offline, or airplane
        mode) and verify again. It must give the same answer.
      </p>

      <label className="text-sm text-fg-muted" htmlFor="token">
        Token
      </label>
      <textarea
        id="token"
        rows={4}
        value={token}
        onChange={(event) => setToken(event.target.value)}
        className={field}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />

      <label className="text-sm text-fg-muted" htmlFor="keys">
        Public keys (kid:key, comma or one per line). Public keys only, never the private key.
      </label>
      <textarea
        id="keys"
        rows={2}
        value={keyText}
        onChange={(event) => setKeyText(event.target.value)}
        className={field}
        spellCheck={false}
      />

      <label className="text-sm text-fg-muted" htmlFor="event">
        Selected event id (optional: leave empty to accept any event)
      </label>
      <input
        id="event"
        value={eventText}
        onChange={(event) => setEventText(event.target.value)}
        className={field}
        spellCheck={false}
      />

      <button
        type="button"
        onClick={onVerify}
        className="rounded-xl bg-accent px-4 py-3 font-semibold text-white"
      >
        Verify
      </button>

      {problem !== null && <p className="text-sm text-warning">{problem}</p>}

      {outcome !== null && (
        <section
          aria-live="polite"
          className={`rounded-xl p-4 ${outcome.result.ok ? "bg-scan-ok text-scan-ok-on" : "bg-scan-fail text-scan-fail-on"}`}
        >
          {outcome.result.ok ? (
            <>
              <p className="text-xl font-bold">VALID signature</p>
              <p className="mt-2 text-sm">
                {outcome.result.claims.entries === 1
                  ? "1 entry"
                  : `${outcome.result.claims.entries} entries`}{" "}
                · key {outcome.result.kid}
              </p>
              <p className="break-all text-xs">
                ticket {outcome.result.claims.ticketId}
              </p>
              <p className="break-all text-xs">
                event {outcome.result.claims.eventId}
              </p>
            </>
          ) : (
            <p className="text-xl font-bold">{FAILURE_LABEL[outcome.result.reason]}</p>
          )}
          <p className="mt-2 text-xs">checked in {outcome.ms.toFixed(1)} ms</p>
        </section>
      )}
    </main>
  );
}
