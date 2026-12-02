"use client";

// The Scan tab (3.3 Part 2; SCN-04/05/06 and §6.3 steps 1-7 are this view's law). The camera,
// the decoder ladder, the torch, the wake lock and the speed panel are the spike's own proven
// product and are NOT reworked; what changed is the DECISION FLOW around them:
//
//   · The pack is the whole world (DECISION 5): verifyWithPack checks the signature against
//     the PACK's key ring and event id, decideScan runs the full §6.3 ladder over the parsed
//     pack plus this device's own unsynced log. The spike's build-time key ring and its
//     A/B/any event selector are gone — no pack, no scanning, and the tab says so.
//   · The sheet outcomes (2+ left, or amber not-in-pack) open the ENTRY SHEET (DECISIONS 6-7):
//     nothing is admitted until staff tap, and the tap resolves the outcome before anything
//     is logged or shown. Cancel logs a cancelled read (SCN-25).
//   · Every resolved scan is written to the local log BEFORE its result shows (SCN-07), with
//     the gate, the account's e-mail and the device id from the lifted context (DECISION 8).
//   · The result screens (DECISION 9) are resultView/ScanResultCard: full-screen green, red,
//     amber; 880 Hz good, 220 Hz long bad, a double 660 amber; amber vibrates like bad.
//   · 3.5 (SCN-09/10): the Lookup button beside the camera opens the Scan tab's SECOND mode,
//     over the pack, offline — the three handles (holder name, order reference, ticket code
//     typed verbatim or the buyer's link pasted, which runs the camera's own ladder). A
//     lookup's admission resolves as `manual_admitted` (schema v0's own word); a typed code
//     answers exactly what the camera would have said and writes the camera's words. The
//     counters strip shows the phone's honest belief in entries (the ladder's own truth).

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createDecoder, nativeDecoderAvailable, type Decoder, type DecoderChoice } from "@/lib/qr-decode";
import { addScan, addScans, clearScans, countScans, recentScans, scansForTicket, scansSince, undoLocalAdmission, unsyncedScans } from "@/lib/scan-db";
import { canUndoOffline, decideUndo, UNDO_WINDOW_MS } from "@/lib/scan-undo";
import {
  admitFromSheet,
  decideLookupTicket,
  decideOrderAdmissions,
  decideScan,
  toScanRecord,
  usedBelief,
  verifyWithPack,
  type CancelledScan,
  type ResolvedScan,
  type ScanRecord,
} from "@/lib/scan-decision";
import { isTokenShaped, lookupMatches, MAX_LOOKUP_MATCHES, ticketCodeOf } from "@/lib/scan-lookup";
import { countersOf, type Counters } from "@/lib/scan-counters";
import { ScanResultCard, TONE_BG, resultView } from "./scan-result";
import { EntrySheet, type SheetOutcome } from "./entry-sheet";
import { ConflictBanner } from "./sync-ui";
import { CountersStrip } from "./counters";
import { LookupPanel, type LookupRow } from "./lookup";
import { useScannerLanguage, type ScannerMessage } from "./language";
import type { ScanCtx } from "./scanner-shell";

const subscribeNothing = () => () => undefined;

const SAME_CODE_COOLDOWN_MS = 2000;
const RESULT_VISIBLE_MS = 2200;

type Shown = ResolvedScan | { kind: "storage_error" };
type Timing = { verifyMs: number; storeMs: number; totalMs: number };
type Stats = { fps: number; avgDecodeMs: number };

const BASE_VIDEO = { width: { ideal: 1280 }, height: { ideal: 720 } };
const BACK_CAMERA_LABEL = /back|rear|environment|trasera|posterior|traseira/i;
const FRONT_CAMERA_LABEL = /front|frontal|user|facetime|selfie/i;

type CameraOption = { id: string; label: string };

function requestCamera(video: MediaTrackConstraints | true): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ video, audio: false });
}

/**
 * Safari's OverconstrainedError is not a DOMException, so `instanceof DOMException` is false
 * there. Read the name from any error-like object instead.
 */
function errorName(error: unknown): string {
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = (error as { name: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

// Errors where trying looser settings cannot help: stop and tell the user.
const FATAL_CAMERA_ERRORS = new Set(["NotAllowedError", "SecurityError", "NotReadableError"]);

async function listCameras(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((device) => device.kind === "videoinput");
}

/**
 * Opens a camera, insisting on the BACK one. A soft "ideal" request can lose against the
 * resolution request on some phones and open the selfie camera, so ask strictly first.
 * A camera the staff member picked with "Switch camera" wins over everything.
 */
async function openCamera(preferredId: string | null): Promise<MediaStream> {
  // From strictest to loosest. A rejected request falls to the next one; only a denied or
  // busy camera stops the ladder (looser settings cannot fix those).
  const attempts: Array<MediaTrackConstraints | true> = [];
  if (preferredId !== null) attempts.push({ ...BASE_VIDEO, deviceId: { exact: preferredId } });
  attempts.push(
    { ...BASE_VIDEO, facingMode: { exact: "environment" } },
    { ...BASE_VIDEO, facingMode: { ideal: "environment" } },
    { facingMode: { ideal: "environment" } },
    true,
  );

  let stream: MediaStream | null = null;
  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      stream = await requestCamera(attempt);
      break;
    } catch (error) {
      if (FATAL_CAMERA_ERRORS.has(errorName(error))) throw error;
      lastError = error;
    }
  }
  if (stream === null) throw lastError ?? new Error("No camera request worked");

  // Last resort: the phone still gave a front camera. Camera names are readable now.
  const firstTrack = stream.getVideoTracks()[0];
  const looksFront =
    firstTrack?.getSettings().facingMode === "user" || FRONT_CAMERA_LABEL.test(firstTrack?.label ?? "");
  if (looksFront) {
    const back = (await listCameras()).find((device) => BACK_CAMERA_LABEL.test(device.label));
    if (back !== undefined) {
      stream.getTracks().forEach((track) => track.stop());
      try {
        return await requestCamera({ ...BASE_VIDEO, deviceId: { exact: back.deviceId } });
      } catch {
        return requestCamera(true);
      }
    }
  }
  return stream;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function cameraError(error: unknown): ScannerMessage {
  const name = errorName(error);
  if (name === "NotAllowedError") return "Camera permission denied. Allow it in the phone's settings and try again.";
  if (name === "NotFoundError") return "No camera found on this device.";
  if (name === "NotReadableError") return "The camera is busy (another app is using it).";
  if (name === "OverconstrainedError") return "This camera does not support the requested settings.";
  return "Could not start the camera. Try again or use lookup.";
}

/** DECISION 9: 880 Hz good, 220 Hz long bad (the spike's own pair), a double 660 amber. */
function beep(context: AudioContext | null, tone: "good" | "bad" | "amber") {
  if (context === null) return;
  try {
    const play = (frequency: number, at: number, duration: number) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.value = 0.2;
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(context.currentTime + at);
      oscillator.stop(context.currentTime + at + duration);
    };
    if (tone === "good") play(880, 0, 0.12);
    else if (tone === "bad") play(220, 0, 0.4);
    else {
      play(660, 0, 0.12);
      play(660, 0.18, 0.12);
    }
  } catch {
    // Sound is a nice-to-have; the screen colour is the primary signal.
  }
}

const OUTCOME_LABEL: Record<ScanRecord["outcome"], ScannerMessage> = {
  admitted: "Admitted",
  manual_admitted: "Manual admission",
  cancelled: "Cancelled sheet",
  all_used: "All used",
  voided: "Voided",
  forged: "Forged",
  invalid: "Invalid",
  wrong_event: "Wrong event",
};

export function ScanView({ ctx, undoAdmission, undoBusy }: { ctx: ScanCtx; undoAdmission: (row: ScanRecord) => Promise<import("@/lib/event-pack").EventPack>; undoBusy: boolean }) {
  const { t, lang } = useScannerLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decoderRef = useRef<Decoder | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const runRef = useRef(0);
  const runCounterRef = useRef(0);
  const busyRef = useRef(false);
  const lastSeenRef = useRef<{ raw: string; at: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const wantedRef = useRef(false);
  const frameStatsRef = useRef({ frames: 0, decodeMs: 0 });
  const chosenCameraRef = useRef<string | null>(null);
  const activeCameraRef = useRef<string | null>(null);

  // The lifted context as the camera loop sees it: the loop closure outlives renders, so it
  // reads the context through a ref the way the spike read its chosen event through one.
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);

  // The open sheet, in state for the render and in a ref for the loop (codes are not
  // processed behind a sheet; the sheet resolves first). `manual` is 3.5's flag: a sheet the
  // MANUAL LOOKUP opened (a picked match) resolves its admission as `manual_admitted`; a sheet
  // the camera or a typed code opened keeps the camera's own words.
  type OpenSheet = { outcome: SheetOutcome; manual: boolean };
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const sheetRef = useRef<OpenSheet | null>(null);

  // SCN-26: the green result owns one explicit, event-bound order admission offer.
  type OrderOffer = { source: ScanRecord; ticketIds: string[] };
  const [orderOffer, setOrderOffer] = useState<OrderOffer | null>(null);
  const orderOfferRef = useRef<OrderOffer | null>(null);
  const orderResultActiveRef = useRef(false);
  const [orderRunning, setOrderRunning] = useState(false);
  const [orderNote, setOrderNote] = useState<string | null>(null);

  function updateOrderOffer(offer: OrderOffer | null) {
    if (offer !== null) orderResultActiveRef.current = true;
    orderOfferRef.current = offer;
    setOrderOffer(offer);
  }

  // The manual lookup (3.5, SCN-09): the Scan tab's second mode, over the pack, offline. The
  // camera STOPS while it is open (the lookup's world is the pack, not the lens) and restarts
  // on Close if staff had it running — the QR that will not read is why anyone opens this.
  const [lookup, setLookup] = useState(false);
  const [lookupRows, setLookupRows] = useState<LookupRow[]>([]);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const lookupResumeRef = useRef(false);

  // SCN-14: eligibility is derived from recent admissions and the reversal ledger.
  const [undoRows, setUndoRows] = useState<ScanRecord[]>([]);
  const [undoNow, setUndoNow] = useState(0);
  const [undoNote, setUndoNote] = useState<string | null>(null);
  const [undoRunning, setUndoRunning] = useState(false);
  const undoHistoryGeneration = useRef(0);

  // The counters strip's belief (3.5, DECISION 4): the pack's scans + this device's unsynced
  // rows, the ladder's own truth. Null before the first read or without a pack.
  const [counters, setCounters] = useState<Counters | null>(null);

  // False on the server, the real answer on the phone (no hydration mismatch).
  const nativeAvailable = useSyncExternalStore(subscribeNothing, nativeDecoderAvailable, () => false);

  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<ScannerMessage | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [timing, setTiming] = useState<Timing | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [decoderName, setDecoderName] = useState<string | null>(null);
  const [choice, setChoice] = useState<DecoderChoice>("auto");
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCamera, setSelectedCamera] = useState("auto");
  const [cameraInfo, setCameraInfo] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [recent, setRecent] = useState<ScanRecord[]>([]);

  /** The counters' one computation: the context's pack and e-mail beside the unsynced rows.
   *  State moves only inside this callback's callers' promises, the house rule. */
  const applyCounters = useCallback((unsynced: readonly ScanRecord[]) => {
    const current = ctxRef.current;
    setCounters(
      current.pack.kind === "ok" ? countersOf(current.pack.parsed, unsynced, current.email) : null,
    );
  }, []);

  const refreshUndoHistory = useCallback(async () => {
    const generation = ++undoHistoryGeneration.current;
    try {
      const rows = await scansSince(Math.max(0, Date.now() - UNDO_WINDOW_MS));
      if (generation !== undoHistoryGeneration.current) return;
      setUndoRows(rows);
      setUndoNow(Date.now());
    } catch {
      if (generation === undoHistoryGeneration.current) setUndoRows([]);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return refreshUndoHistory();
    });
    return () => {
      active = false;
      undoHistoryGeneration.current += 1;
    };
  }, [ctx.eventId, ctx.deviceId, ctx.sync.lastSync, refreshUndoHistory]);

  useEffect(() => {
    const timer = window.setInterval(() => setUndoNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const refreshLog = useCallback(async () => {
    void refreshUndoHistory();
    try {
      const [count, rows, unsynced] = await Promise.all([countScans(), recentScans(6), unsyncedScans()]);
      setTotal(count);
      setRecent(rows);
      applyCounters(unsynced);
    } catch {
      setTotal(null);
    }
  }, [applyCounters, refreshUndoHistory]);

  // Load the stored scans on open. State is only set inside the promise callbacks,
  // which is what the react-hooks lint rule requires.
  useEffect(() => {
    let active = true;
    void Promise.all([countScans(), recentScans(6)]).then(
      ([count, rows]) => {
        if (active) {
          setTotal(count);
          setRecent(rows);
        }
      },
      () => {
        if (active) setTotal(null);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  // DECISION 4 (3.5): the counters refresh after every sync (the pack advanced) and every tab
  // switch (the badge recounted) — the two moments the belief moves without a scan. State
  // only moves inside the promise callback, the house rule.
  useEffect(() => {
    void unsyncedScans().then(
      (rows) => applyCounters(rows),
      () => undefined,
    );
  }, [ctx.pack, ctx.sync.pending, ctx.sync.lastSync, applyCounters]);

  const stopCamera = useCallback(() => {
    runRef.current = 0;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current !== null) videoRef.current.srcObject = null;
    void wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
    setScanning(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  // DECISION 5: no pack, no scanning — an event switched or a pack deleted in Setup turns
  // the camera off here, so a half-prepared phone never verifies against a stale world.
  useEffect(() => {
    if (ctxRef.current.pack.kind !== "ok") stopCamera();
  }, [ctx.pack, stopCamera]);

  // Throughput numbers, refreshed twice a second instead of on every frame.
  useEffect(() => {
    if (!scanning) return;
    frameStatsRef.current = { frames: 0, decodeMs: 0 };
    const id = window.setInterval(() => {
      const { frames, decodeMs } = frameStatsRef.current;
      frameStatsRef.current = { frames: 0, decodeMs: 0 };
      setStats({ fps: frames * 2, avgDecodeMs: frames === 0 ? 0 : decodeMs / frames });
      setDecoderName(decoderRef.current?.name ?? null);
    }, 500);
    return () => window.clearInterval(id);
  }, [scanning]);

  const undoOnline = useSyncExternalStore(
    useCallback((notify: () => void) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => {
        window.removeEventListener("online", notify);
        window.removeEventListener("offline", notify);
      };
    }, []),
    () => navigator.onLine,
    () => false,
  );

  // The server-provided capability is the UI gate, not an authorization grant.
  // The RPC independently checks the actual user's organization role.
  const undoCandidate = ctx.eventId !== null && ctx.deviceId !== "" && ctx.email !== null && ctx.undoEventIds?.includes(ctx.eventId) && ctx.pack.kind === "ok" && ctx.pack.parsed.version === 2
    ? decideUndo(undoRows, {
        actor: { role: "manager" },
        eventId: ctx.eventId,
        deviceId: ctx.deviceId,
        now: undoNow,
        undoneIds: new Set(ctx.pack.parsed.reversals?.map((row) => row.scanId) ?? []),
      })
    : null;
  const undoDecision = undoCandidate?.ok && !undoOnline && (ctx.pack.kind !== "ok" || !canUndoOffline(undoCandidate.admission, ctx.email, ctx.pack.parsed)) ? null : undoCandidate;

  async function undoTap(expectedId: string) {
    const current = ctxRef.current;
    if (busyRef.current || orderResultActiveRef.current || undoBusy || current.sync.busy || sheetRef.current !== null || lookup || current.eventId === null || current.deviceId === "" || current.email === null || !current.undoEventIds?.includes(current.eventId) || current.pack.kind !== "ok" || current.pack.parsed.version !== 2) return;
    busyRef.current = true;
    setUndoRunning(true);
    setUndoNote(null);
    // A QR still held in front of the lens must not immediately re-admit
    // the group after undo. Resuming the camera requires a deliberate tap.
    wantedRef.current = false;
    stopCamera();
    try {
      const rows = await scansSince(Math.max(0, Date.now() - UNDO_WINDOW_MS));
      const latest = ctxRef.current;
      if (latest.eventId !== current.eventId || latest.deviceId !== current.deviceId || latest.email !== current.email || latest.pack.kind !== "ok" || !latest.undoEventIds?.includes(current.eventId)) {
        throw new Error("Scanner context changed. Try again.");
      }
      const decision = decideUndo(rows, {
        actor: { role: "manager" },
        eventId: current.eventId,
        deviceId: current.deviceId,
        now: Date.now(),
        undoneIds: new Set(latest.pack.parsed.reversals?.map((row) => row.scanId) ?? []),
      });
      if (!decision.ok || decision.admission.id !== expectedId) {
        throw new Error("The selected admission is no longer eligible for undo.");
      }
      if (!navigator.onLine) {
        if (!canUndoOffline(decision.admission, current.email, latest.pack.parsed)) throw new Error("Reconnect to undo this admission.");
        await undoLocalAdmission({ scanId: expectedId, eventId: current.eventId, deviceId: current.deviceId, staff: current.email });
        setShown(null);
        setUndoNote(lang === "es" ? `Ingreso anulado en este teléfono. Ingresos recuperados: ${decision.entries}. Pendiente de sincronización.` : `Admission undone offline. ${decision.entries} ${decision.entries === 1 ? "entry" : "entries"} restored locally. Awaiting synchronization.`);
        return;
      }
      const pack = await undoAdmission(decision.admission);
      const reconciled = ctxRef.current;
      if (reconciled.eventId === current.eventId && reconciled.pack.kind === "ok") {
        ctxRef.current = { ...reconciled, pack: { ...reconciled.pack, parsed: pack } };
      }
      setShown(null);
      setUndoNote(lang === "es" ? `Ingreso anulado. Ingresos recuperados: ${decision.entries}.` : `Admission undone. ${decision.entries} ${decision.entries === 1 ? "entry" : "entries"} restored.`);
    } catch (error) {
      setUndoNote(lang === "es" ? "No se confirmó la anulación. Revisá la conexión y la sincronización." : error instanceof Error ? error.message : "Undo could not be confirmed. Check synchronization.");
    } finally {
      await refreshLog();
      busyRef.current = false;
      setUndoRunning(false);
    }
  }

  function dismissResult() {
    if (busyRef.current) return;
    orderResultActiveRef.current = false;
    updateOrderOffer(null);
    setOrderNote(null);
    setShown(null);
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
  }

  function showResult(outcome: Shown, offer: OrderOffer | null = null) {
    updateOrderOffer(offer);
    setOrderNote(null);
    setShown(outcome);
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = offer === null ? window.setTimeout(() => setShown(null), RESULT_VISIBLE_MS) : null;
    const tone = resultView(outcome).tone;
    beep(audioRef.current, tone === "warn" ? "amber" : tone);
    // Amber vibrates like bad (DECISION 9): it is the one colour that asks for attention.
    navigator.vibrate?.(tone === "good" ? 60 : [120, 60, 120]);
  }

  function openSheet(outcome: SheetOutcome, manual: boolean) {
    sheetRef.current = { outcome, manual };
    setSheet({ outcome, manual });
    // The amber cue at the moment attention is needed (SCN-06), not only on the result.
    beep(audioRef.current, "amber");
    navigator.vibrate?.([120, 60, 120]);
  }

  /** Writes the record BEFORE the result shows (SCN-07) — the one road every resolved
   * outcome takes, scan, typed code or sheet tap alike. `manual` is the lookup's flag: the
   * admitted case carries `manual_admitted`, the enum's own word (3.5 decision 2). */
  async function resolveScan(outcome: ResolvedScan, times: { decodedAt: number; verifiedAt: number } | null, manual = false) {
    const current = ctxRef.current;
    try {
      const record = toScanRecord(outcome, {
        id: crypto.randomUUID(),
        scannedAt: Date.now(),
        gate: current.gate.trim() !== "" ? current.gate : null,
        staff: current.email,
        deviceId: current.deviceId !== "" ? current.deviceId : null,
        manual,
      });
      await addScan(record);
      if (times !== null) {
        const storedAt = performance.now();
        setTiming({ verifyMs: times.verifiedAt - times.decodedAt, storeMs: storedAt - times.verifiedAt, totalMs: storedAt - times.decodedAt });
      }
      let offer: OrderOffer | null = null;
      if (!manual && outcome.kind === "admitted" && !outcome.notInPack && outcome.allowance === 1 && current.pack.kind === "ok") {
        const source = current.pack.parsed.tickets.find((ticket) => ticket.id === outcome.ticketId);
        if (source && current.pack.parsed.tickets.some((ticket) => ticket.id !== source.id && ticket.order === source.order && ticket.entries === 1 && !ticket.voided)) {
          try {
            const rows = await unsyncedScans();
            const latest = ctxRef.current;
            if (latest.pack.kind === "ok" && latest.eventId === current.eventId && latest.deviceId === current.deviceId && latest.email === current.email) {
              const admissions = decideOrderAdmissions(latest.pack.parsed, outcome.ticketId, rows);
              if (admissions.length > 0) offer = { source: record, ticketIds: admissions.map((admission) => admission.ticketId) };
            }
          } catch {
            // Optional order eligibility must never turn a saved admission into a storage error.
          }
        }
      }
      showResult(outcome, offer);
    } catch {
      showResult({ kind: "storage_error" });
    }
    void refreshLog();
  }

  async function admitOrderTap() {
    const offer = orderOfferRef.current;
    const current = ctxRef.current;
    if (offer === null || busyRef.current || undoBusy || current.sync.busy || sheetRef.current !== null) return;
    busyRef.current = true;
    setOrderRunning(true);
    setOrderNote(null);
    try {
      const source = offer.source;
      const ticketId = source.ticketId;
      const rows = await unsyncedScans();
      const latest = ctxRef.current;
      if (ticketId === null || latest.pack.kind !== "ok" || latest.eventId !== source.eventId || latest.pack.parsed.event.id !== source.eventId || latest.deviceId !== source.deviceId || latest.email !== source.staff || (latest.gate.trim() !== "" ? latest.gate : null) !== source.gate || latest.sync.busy || orderOfferRef.current !== offer) {
        throw new Error("Scanner context changed. Dismiss this result and check the remaining tickets individually.");
      }
      const pack = latest.pack.parsed;
      if (rows.some((row) => row.id === source.id && row.localUndo !== undefined) || pack.reversals?.some((reversal) => reversal.scanId === source.id)) {
        updateOrderOffer(null);
        setOrderNote(t("The original admission was undone. No additional tickets admitted."));
        return;
      }
      if (pack.version === 2 && !rows.some((row) => row.id === source.id && row.ticketId === ticketId && row.entries === 1) && !pack.scans.some((row) => row.id === source.id && row.ticket === ticketId && row.entries === 1)) {
        throw new Error("The original admission could not be verified. No additional tickets admitted.");
      }
      const admissions = decideOrderAdmissions(pack, ticketId, rows);
      const ids = admissions.map((admission) => admission.ticketId);
      if (ids.length === 0) {
        updateOrderOffer(null);
        setOrderNote(t("No eligible tickets remain in this order."));
        return;
      }
      const expected = new Set(offer.ticketIds);
      if (ids.length !== expected.size || ids.some((id) => !expected.has(id))) {
        updateOrderOffer({ source, ticketIds: ids });
        setOrderNote(t("Ticket availability changed. Confirm the updated count to continue."));
        return;
      }
      const scannedAt = Date.now();
      const records = admissions.map((admission) => toScanRecord(admission, {
        id: crypto.randomUUID(),
        scannedAt,
        gate: source.gate,
        staff: source.staff,
        deviceId: source.deviceId,
        manual: false,
      }));
      await addScans(records);
      updateOrderOffer(null);
      setOrderNote(lang === "es" ? `Ingresos adicionales registrados: ${records.length}.` : `${records.length} additional ${records.length === 1 ? "ticket admitted" : "tickets admitted"}.`);
      beep(audioRef.current, "good");
      navigator.vibrate?.(60);
    } catch {
      setOrderNote(t("Additional admissions could not be confirmed. Check the stored scans before trying again."));
    } finally {
      try {
        await refreshLog();
      } finally {
        busyRef.current = false;
        setOrderRunning(false);
      }
    }
  }

  async function handleRaw(raw: string, decodedAt: number) {
    // No pack, no decision (DECISION 5). The loop normally never gets here without one —
    // the tab keeps the camera off — but the pack can change while the camera is running.
    if (ctxRef.current.pack.kind !== "ok") return;
    const pack = ctxRef.current.pack.parsed;
    const verified = verifyWithPack(raw.trim(), pack);
    const verifiedAt = performance.now();
    const own = verified.ok ? await scansForTicket(verified.claims.ticketId) : [];
    const outcome = decideScan(verified, pack, own);
    if (outcome.kind === "entry_sheet" || outcome.kind === "not_in_pack") {
      openSheet(outcome, false);
      return;
    }
    await resolveScan(outcome, { decodedAt, verifiedAt });
  }

  // The lookup's three handles (3.5, SCN-09). A token-shaped answer walks the CAMERA's road
  // (handleRaw — a typed code answers exactly what the camera would have said, and writes its
  // words too, reds and amber included); anything else walks the pack search.
  async function handleLookupSearch(query: string) {
    if (ctxRef.current.pack.kind !== "ok") return;
    const pack = ctxRef.current.pack.parsed;
    const code = ticketCodeOf(query);
    const verified = verifyWithPack(code, pack);
    if (isTokenShaped(verified)) {
      if (busyRef.current || sheetRef.current !== null || orderOfferRef.current !== null) return;
      busyRef.current = true;
      try {
        await handleRaw(code, performance.now());
      } catch {
        showResult({ kind: "storage_error" });
      } finally {
        busyRef.current = false;
      }
      return;
    }
    const matches = lookupMatches(pack, query);
    if (matches.length === 0) {
      setLookupRows([]);
      setLookupNote(t("No matches — try the holder's full name, or the order reference from the buyer's e-mail."));
      return;
    }
    // The rows show the ladder's own N: one read of the unsynced queue, usedBelief per ticket.
    let unsynced: readonly ScanRecord[] = [];
    try {
      unsynced = await unsyncedScans();
    } catch {
      // The rows still list; their N counts the pack alone — the honest fallback.
    }
    const rows: LookupRow[] = matches.map((ticket) => ({
      ticketId: ticket.id,
      holder: ticket.holder,
      typeName: pack.types.find((type) => type.id === ticket.type)?.name ?? t("Unknown type"),
      used: usedBelief(pack, ticket.id, unsynced.filter((row) => row.ticketId === ticket.id)),
      entries: ticket.entries,
      voided: ticket.voided,
    }));
    setLookupRows(rows);
    setLookupNote(
      matches.length === MAX_LOOKUP_MATCHES
        ? lang === "es" ? `${MAX_LOOKUP_MATCHES} coincidencias. Escribí más para filtrar.` : `${MAX_LOOKUP_MATCHES} matches — keep typing to narrow the list.`
        : null,
    );
  }

  /** A picked match (SCN-09): the ladder over the pack's own ticket — the sheet opens for
   *  every admission (a 1-left match admits on the sheet's own tap), a voided or fully-used
   *  match answers its own red. */
  async function handleLookupPick(ticketId: string) {
    if (busyRef.current || sheetRef.current !== null || orderOfferRef.current !== null || ctxRef.current.pack.kind !== "ok") return;
    busyRef.current = true;
    try {
      const pack = ctxRef.current.pack.parsed;
      const own = await scansForTicket(ticketId);
      const outcome = decideLookupTicket(pack, ticketId, own);
      if (outcome.kind === "entry_sheet") {
        openSheet(outcome, true);
        return;
      }
      await resolveScan(outcome, null);
    } catch {
      showResult({ kind: "storage_error" });
    } finally {
      busyRef.current = false;
    }
  }

  function openLookup() {
    if (busyRef.current || sheetRef.current !== null) return;
    // The QR will not read — that is why anyone opens this. The camera stops (the lookup's
    // world is the pack, not the lens), and Close restarts it if staff had it running.
    lookupResumeRef.current = wantedRef.current;
    stop();
    setLookupRows([]);
    setLookupNote(null);
    setLookup(true);
  }

  function closeLookup() {
    setLookup(false);
    setLookupRows([]);
    setLookupNote(null);
    if (lookupResumeRef.current && ctxRef.current.pack.kind === "ok") void start();
  }

  /** The sheet's Admit tap (SCN-21/22/23): the chosen count resolves the outcome, then the
   * record and the green screen follow — one road, no second writer. A sheet the lookup
   * opened carries the manual word (3.5 decision 2). */
  async function admitTap(count: number) {
    const open = sheetRef.current;
    if (open === null || busyRef.current) return;
    busyRef.current = true;
    try {
      sheetRef.current = null;
      setSheet(null);
      await resolveScan(admitFromSheet(open.outcome, count), null, open.manual);
    } finally {
      busyRef.current = false;
    }
  }

  /** The sheet's Cancel tap: nobody was admitted, and the cancelled read is still logged
   * (SCN-25 — the scan history stays complete). */
  async function cancelTap() {
    const open = sheetRef.current;
    if (open === null || busyRef.current) return;
    busyRef.current = true;
    try {
      const outcome = open.outcome;
      const cancelled: CancelledScan = {
        kind: "cancelled",
        ticketId: outcome.ticketId,
        eventId: outcome.eventId,
        allowance: outcome.allowance,
      };
      sheetRef.current = null;
      setSheet(null);
      await resolveScan(cancelled, null);
    } finally {
      busyRef.current = false;
    }
  }

  const loop = useCallback(async (runId: number) => {
    const video = videoRef.current;
    const decoder = decoderRef.current;
    if (video === null || decoder === null) return;

    while (runRef.current === runId) {
      await nextFrame();
      if (document.hidden || video.readyState < 2 || busyRef.current || orderResultActiveRef.current) continue;

      const startedAt = performance.now();
      let raw: string | null;
      try {
        raw = await decoder.decode(video);
      } catch {
        setError("Could not read the code. Restart the camera or use lookup.");
        stopCamera();
        return;
      }
      const decodedAt = performance.now();
      frameStatsRef.current.frames += 1;
      frameStatsRef.current.decodeMs += decodedAt - startedAt;
      // Recheck after asynchronous decoding: undo or another admission may
      // have acquired the processing lock while the decoder was running.
      if (raw === null || busyRef.current || orderResultActiveRef.current || runRef.current !== runId) continue;

      // Holding the phone on one code must not re-scan it every frame.
      const last = lastSeenRef.current;
      lastSeenRef.current = { raw, at: decodedAt };
      if (last !== null && last.raw === raw && decodedAt - last.at < SAME_CODE_COOLDOWN_MS) continue;

      // The sheet resolves first (DECISION 6): lastSeen keeps refreshing, so the QR that
      // opened the sheet does not re-scan behind it, but nothing new is decided either.
      if (sheetRef.current !== null) continue;

      busyRef.current = true;
      try {
        await handleRaw(raw, decodedAt);
      } finally {
        busyRef.current = false;
      }
    }
    // handleRaw only uses refs and stable setters, so it is safe to leave out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopCamera]);

  async function start() {
    // SCN-14: camera startup must not interrupt an admission reversal.
    if (busyRef.current) return;
    // DECISION 5: the pack IS the event — without one there is nothing to verify against.
    if (ctxRef.current.pack.kind !== "ok") return;
    setError(null);
    wantedRef.current = true;
    try {
      // Created inside the tap so the browser lets it play sound later.
      audioRef.current ??= new AudioContext();
      await audioRef.current.resume().catch(() => undefined);

      const stream = await openCamera(chosenCameraRef.current);
      streamRef.current = stream;
      const video = videoRef.current;
      if (video === null) throw new Error("Video element missing");
      video.srcObject = stream;
      await video.play();

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings();
      activeCameraRef.current = settings?.deviceId ?? null;
      setCameraInfo(`${track?.label || "camera"} (${settings?.facingMode ?? "facing unknown"})`);
      void listCameras().then(
        (devices) =>
          setCameras(devices.map((device, index) => ({ id: device.deviceId, label: device.label || `${t("Camera")} ${index + 1}` }))),
        () => undefined,
      );
      const capabilities = track?.getCapabilities?.() as unknown as { torch?: boolean } | undefined;
      setTorchSupported(capabilities?.torch === true);

      const wakeLock = (
        navigator as unknown as {
          wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
        }
      ).wakeLock;
      wakeLockRef.current = (await wakeLock?.request("screen").catch(() => null)) ?? null;

      decoderRef.current = createDecoder(choice);
      setDecoderName(decoderRef.current.name);
      lastSeenRef.current = null;
      const runId = ++runCounterRef.current;
      runRef.current = runId;
      setScanning(true);
      void loop(runId);
    } catch (startError) {
      setError(cameraError(startError));
      stopCamera();
    }
  }

  function stop() {
    wantedRef.current = false;
    stopCamera();
  }

  // iPhones stop the camera when the app goes to the background: restart it on return.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        if (streamRef.current !== null) stopCamera();
      } else if (wantedRef.current && streamRef.current === null && ctxRef.current.pack.kind === "ok") {
        void start();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
    // start/stopCamera only use refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopCamera]);

  async function switchCamera() {
    const cameras = await listCameras();
    if (cameras.length < 2) return;
    const index = cameras.findIndex((camera) => camera.deviceId === activeCameraRef.current);
    chosenCameraRef.current = cameras[(index + 1) % cameras.length]?.deviceId ?? null;
    setSelectedCamera(chosenCameraRef.current ?? "auto");
    stopCamera();
    await start();
  }

  async function changeCamera(value: string) {
    setSelectedCamera(value);
    chosenCameraRef.current = value === "auto" ? null : value;
    if (scanning) {
      stopCamera();
      await start();
    }
  }

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (track === undefined) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as unknown as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setError("The torch could not be switched.");
    }
  }

  function changeDecoder(next: DecoderChoice) {
    setChoice(next);
    if (scanning) {
      decoderRef.current = createDecoder(next);
      setDecoderName(decoderRef.current.name);
    }
  }

  async function clearLog() {
    if (busyRef.current || undoRunning || undoBusy || ctx.sync.busy || sheetRef.current !== null) return;
    // SCN-20: warn while rows are pending — deleting an unsynced row loses it forever,
    // because the server never held it. The synced rows are (test) history either way.
    const pending = ctx.sync.pending ?? 0;
    const warning =
      pending > 0
        ? lang === "es" ? `Hay ${pending} lecturas pendientes. Si borrás el historial, se perderán para siempre. ¿Borrar?` : `${pending} scan${pending === 1 ? "" : "s"} not synced yet — deleting loses them forever. Delete anyway?`
        : t("Delete all scans stored on this phone?");
    if (!window.confirm(warning) || busyRef.current) return;
    busyRef.current = true;
    try {
      await clearScans();
      await refreshLog();
    } catch {
      setError("Local scan history could not be cleared.");
    } finally {
      busyRef.current = false;
    }
  }

  const pack = ctx.pack.kind === "ok" ? ctx.pack.parsed : null;
  const view = shown === null ? null : resultView(shown, lang);
  const timingTone = timing === null ? "" : timing.totalMs < 1000 ? "text-success" : "text-danger";

  return (
    <div className="flex flex-col gap-4">
      {pack === null ? (
        /* DECISION 5: no readable pack — the camera stays off and the tab says why. A
           corrupt pack is the same as none; the Setup tab already says so. */
        <p className="rounded-xl border border-warning bg-warning-soft p-4 text-sm text-fg">
          {t("Choose an event in Setup and prepare it before scanning.")}
        </p>
      ) : (
        <>
          {/* The pack's own event and the Setup tab's gate — the context a scan runs in. */}
          <p className="text-sm text-fg-muted">
            {t("Event")}: <strong className="text-fg">{pack.event.title}</strong>
            {ctx.gate.trim() !== "" && <> · {t("Gate")}: {ctx.gate}</>}
          </p>

          {/* SCN-14: the undo control survives the transient admission result. */}
          {(undoDecision?.ok || undoRunning || undoBusy) && (
            <section aria-label={t("Undo admission")} className="flex flex-col gap-2 rounded-xl border border-warning bg-warning-soft p-3 text-fg">
              {undoDecision?.ok && (
                <p className="text-sm">{t("Last admission")}: {undoDecision.entries} {t(undoDecision.entries === 1 ? "entry" : "entries")} · {Math.max(0, Math.ceil((undoDecision.expiresAt - undoNow) / 1000))} {t("seconds left")}</p>
              )}
              <button
                type="button"
                disabled={!undoDecision?.ok || undoRunning || undoBusy || ctx.sync.busy || sheet !== null || lookup}
                onClick={() => { if (undoDecision?.ok) void undoTap(undoDecision.admission.id); }}
                className="min-h-12 rounded-lg border border-line-strong bg-surface-1 text-fg px-4 py-3 text-sm font-semibold disabled:opacity-50"
              >
                {undoRunning || undoBusy ? t("Undoing admission…") : undoOnline ? t("Undo last admission") : t("Undo last admission offline")}
              </button>
            </section>
          )}
          {undoNote !== null && (
            <p role="status" className="rounded-lg border border-line-strong bg-surface-1 p-3 text-sm">{undoNote}</p>
          )}

          {/* DECISION 4 (3.5, SCN-10): the phone's honest belief in entries — the same truth
             the ladder uses, refreshed after every scan, sync and tab switch. */}
          {counters !== null && <CountersStrip counters={counters} />}

          {/* DECISION 8: the amber conflict banner — a sync returned over_limit rows
             belonging to THIS phone. Offline cannot see a conflict; sync can, and the
             banner stays until the visit ends (the door's alert is the durable record). */}
          {ctx.sync.conflicts.length > 0 && <ConflictBanner conflicts={ctx.sync.conflicts} />}

          {lookup ? (
            /* SCN-09 (3.5): the Scan tab's second mode, over the pack, offline. The camera is
               off while it is open; Close restarts it if staff had it running. */
            <LookupPanel
              rows={lookupRows}
              note={lookupNote}
              onSearch={(query) => void handleLookupSearch(query)}
              onPick={(ticketId) => void handleLookupPick(ticketId)}
              onClose={closeLookup}
            />
          ) : (
            <>
              <div className="relative isolate aspect-square overflow-hidden rounded-2xl bg-viewfinder text-viewfinder-on">
                <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
                {!scanning && (
                  <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm">
                    {t("Camera is off")}
                  </p>
                )}
                <div aria-hidden className="pointer-events-none absolute inset-[15%]">
                  <span className="absolute top-0 left-0 size-8 rounded-tl-xl border-t-4 border-l-4" />
                  <span className="absolute top-0 right-0 size-8 rounded-tr-xl border-t-4 border-r-4" />
                  <span className="absolute bottom-0 left-0 size-8 rounded-bl-xl border-b-4 border-l-4" />
                  <span className="absolute right-0 bottom-0 size-8 rounded-br-xl border-r-4 border-b-4" />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => (scanning ? stop() : void start())}
                  className={`flex-1 rounded-xl px-4 py-4 text-lg font-semibold ${scanning ? "border border-line-strong bg-surface-1 text-fg" : "bg-accent text-white"}`}
                >
                  {scanning ? t("Stop camera") : t("Start scanning")}
                </button>
                {/* SCN-09 (3.5): the Lookup affordance beside the camera — when the QR will
                   not read, the pack is the other way in. */}
                <button
                  type="button"
                  onClick={openLookup}
                  className="rounded-xl border border-line-strong bg-surface-1 text-fg px-4 py-4 font-semibold"
                >
                  {t("Lookup")}
                </button>
                {scanning && cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void switchCamera()}
                    className="rounded-xl border border-line-strong bg-surface-1 text-fg px-4 py-4 font-semibold"
                  >
                    {t("Switch camera")}
                  </button>
                )}
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void toggleTorch()}
                    className={`rounded-xl px-4 py-4 font-semibold ${torchOn ? "bg-accent text-white" : "border border-line-strong bg-surface-1 text-fg"}`}
                  >
                    {t("Torch")}
                  </button>
                )}
              </div>

              {cameras.length > 0 && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="text-fg-muted">{t("Camera")}</span>
                  <select
                    value={selectedCamera}
                    onChange={(event) => void changeCamera(event.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface-3 px-3 py-2 text-sm text-fg"
                  >
                    <option value="auto">{t("Automatic (back camera)")}</option>
                    {cameras.map((camera) => (
                      <option key={camera.id} value={camera.id}>
                        {camera.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </>
      )}

      {error !== null && <p className="text-sm text-warning">{t(error)}</p>}

      {pack !== null && (
        <details className="rounded-xl border border-line bg-surface-1 p-4 text-sm">
          <summary className="cursor-pointer font-semibold">{t("Scanner diagnostics")}</summary>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">{t("Speed")}</h2>
            <select
              value={choice}
              onChange={(event) => changeDecoder(event.target.value as DecoderChoice)}
              className="rounded-lg border border-line-strong bg-surface-3 px-2 py-1 text-xs text-fg"
              aria-label={t("Decoder")}
            >
              <option value="auto">{t("Auto")}</option>
              <option value="native" disabled={!nativeAvailable}>
                BarcodeDetector
              </option>
              <option value="jsqr">jsQR (JavaScript)</option>
            </select>
          </div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-fg-muted">{t("Decoder")}</dt>
            <dd>{decoderName ?? "—"}</dd>
            <dt className="text-fg-muted">{t("Camera")}</dt>
            <dd className="break-all">{cameraInfo ?? "—"}</dd>
            <dt className="text-fg-muted">{t("Frames per second")}</dt>
            <dd>{stats === null ? "—" : stats.fps.toFixed(0)}</dd>
            <dt className="text-fg-muted">{t("Decode per frame")}</dt>
            <dd>{stats === null ? "—" : `${stats.avgDecodeMs.toFixed(1)} ms`}</dd>
            <dt className="text-fg-muted">{t("Last scan: code read → saved")}</dt>
            <dd className={timingTone}>
              {timing === null
                ? "—"
                : `${timing.totalMs.toFixed(0)} ms (verify ${timing.verifyMs.toFixed(1)}, save ${timing.storeMs.toFixed(0)})`}
            </dd>
          </dl>
        </details>
      )}

      <details className="rounded-xl border border-line bg-surface-1 p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{t("Recent scans")} · {total ?? "—"}</summary>
        <button type="button" onClick={() => void clearLog()} className="min-h-11 text-xs text-fg-muted underline">{t("Clear")}</button>
        <ul className="mt-2 divide-y divide-line">
          {recent.map((row) => (
            <li key={row.id} className="flex justify-between gap-3 py-1">
              <span>
                {t(OUTCOME_LABEL[row.outcome])}
                {row.localUndo !== undefined && row.syncedAt == null && (
                  <span className="ml-2 rounded bg-warning-soft px-2 py-0.5 text-xs text-warning">{t("Undo pending sync")}</span>
                )}
                {((row.localUndo !== undefined && row.syncedAt != null) || (pack?.event.id === row.eventId && pack.reversals?.some((reversal) => reversal.scanId === row.id))) && (
                  <span className="ml-2 rounded bg-warning-soft px-2 py-0.5 text-xs text-warning">{t("Undone")}</span>
                )}
              </span>
              <span className="text-fg-muted">
                {row.ticketId == null ? "—" : row.ticketId.slice(0, 8)} · {new Date(row.scannedAt).toLocaleTimeString(lang)}
              </span>
            </li>
          ))}
        </ul>
      </details>

      {/* The entry sheet (DECISIONS 6-7): mounted while a sheet outcome waits for its tap. */}
      {sheet !== null && <EntrySheet outcome={sheet.outcome} onAdmit={(count) => void admitTap(count)} onCancel={() => void cancelTap()} />}

      {/* The result screens (DECISION 9): full-screen colour, tap to dismiss. */}
      {view !== null && (orderOffer !== null || orderNote !== null ? (
        <div
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 overflow-y-auto p-6 ${TONE_BG[view.tone]}`}
          role="dialog"
          aria-modal="true"
          aria-label={t("Order admission result")}
        >
          <div aria-live="assertive">
            <ScanResultCard view={view} />
          </div>
          {orderNote !== null && (
            <p role="status" className="max-w-sm rounded-xl bg-scan-warn-on/20 p-4 text-center font-semibold">{orderNote}</p>
          )}
          {orderOffer !== null && (
            <button
              type="button"
              disabled={orderRunning || undoBusy || ctx.sync.busy}
              onClick={() => void admitOrderTap()}
              className="w-full max-w-sm rounded-xl bg-scan-ok-on px-5 py-4 text-lg font-bold text-scan-ok disabled:opacity-50"
            >
              {orderRunning ? t("Saving admissions…") : ctx.sync.busy ? t("Synchronizing…") : lang === "es" ? `Autorizar otras entradas del pedido (${orderOffer.ticketIds.length})` : `Admit ${orderOffer.ticketIds.length} other ${orderOffer.ticketIds.length === 1 ? "ticket" : "tickets"} in this order`}
            </button>
          )}
          <button type="button" disabled={orderRunning} onClick={dismissResult} className="w-full max-w-sm rounded-xl border border-current/60 px-5 py-3 font-semibold disabled:opacity-50">
            {orderOffer !== null ? t("Dismiss — scan next ticket") : t("Continue scanning")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={dismissResult}
          className={`fixed inset-0 z-50 flex items-center justify-center p-6 ${TONE_BG[view.tone]}`}
          aria-live="assertive"
        >
          <ScanResultCard view={view} />
        </button>
      ))}
    </div>
  );
}
