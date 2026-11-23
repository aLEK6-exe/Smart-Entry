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
import { addScan, clearScans, countScans, recentScans, scansForTicket, unsyncedScans } from "@/lib/scan-db";
import {
  admitFromSheet,
  decideLookupTicket,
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

function cameraError(error: unknown): string {
  const name = errorName(error);
  if (name === "NotAllowedError") return "Camera permission denied. Allow it in the phone's settings and try again.";
  if (name === "NotFoundError") return "No camera found on this device.";
  if (name === "NotReadableError") return "The camera is busy (another app is using it).";
  if (name === "OverconstrainedError") return "This camera does not support the requested settings.";
  const message = error instanceof Error ? error.message : "unknown";
  return `Camera error (${name || "no name"}): ${message}`;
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

const OUTCOME_LABEL: Record<ScanRecord["outcome"], string> = {
  admitted: "Admitted",
  manual_admitted: "Manual admission",
  cancelled: "Cancelled sheet",
  all_used: "All used",
  voided: "Voided",
  forged: "Forged",
  invalid: "Invalid",
  wrong_event: "Wrong event",
};

export function ScanView({ ctx }: { ctx: ScanCtx }) {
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

  // The manual lookup (3.5, SCN-09): the Scan tab's second mode, over the pack, offline. The
  // camera STOPS while it is open (the lookup's world is the pack, not the lens) and restarts
  // on Close if staff had it running — the QR that will not read is why anyone opens this.
  const [lookup, setLookup] = useState(false);
  const [lookupRows, setLookupRows] = useState<LookupRow[]>([]);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const lookupResumeRef = useRef(false);

  // The counters strip's belief (3.5, DECISION 4): the pack's scans + this device's unsynced
  // rows, the ladder's own truth. Null before the first read or without a pack.
  const [counters, setCounters] = useState<Counters | null>(null);

  // False on the server, the real answer on the phone (no hydration mismatch).
  const nativeAvailable = useSyncExternalStore(subscribeNothing, nativeDecoderAvailable, () => false);

  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const refreshLog = useCallback(async () => {
    try {
      const [count, rows, unsynced] = await Promise.all([countScans(), recentScans(6), unsyncedScans()]);
      setTotal(count);
      setRecent(rows);
      applyCounters(unsynced);
    } catch {
      setTotal(null);
    }
  }, [applyCounters]);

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

  function showResult(outcome: Shown) {
    setShown(outcome);
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setShown(null), RESULT_VISIBLE_MS);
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
      await addScan(
        toScanRecord(outcome, {
          id: crypto.randomUUID(),
          scannedAt: Date.now(),
          gate: current.gate.trim() !== "" ? current.gate : null,
          staff: current.email,
          deviceId: current.deviceId !== "" ? current.deviceId : null,
          manual,
        }),
      );
      if (times !== null) {
        const storedAt = performance.now();
        setTiming({ verifyMs: times.verifiedAt - times.decodedAt, storeMs: storedAt - times.verifiedAt, totalMs: storedAt - times.decodedAt });
      }
      showResult(outcome);
    } catch {
      showResult({ kind: "storage_error" });
    }
    void refreshLog();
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
      await handleRaw(code, performance.now());
      return;
    }
    const matches = lookupMatches(pack, query);
    if (matches.length === 0) {
      setLookupRows([]);
      setLookupNote("No matches — try the holder's full name, or the order reference from the buyer's e-mail.");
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
      typeName: pack.types.find((type) => type.id === ticket.type)?.name ?? "Unknown type",
      used: usedBelief(pack, ticket.id, unsynced.filter((row) => row.ticketId === ticket.id)),
      entries: ticket.entries,
      voided: ticket.voided,
    }));
    setLookupRows(rows);
    setLookupNote(
      matches.length === MAX_LOOKUP_MATCHES
        ? `${MAX_LOOKUP_MATCHES} matches — keep typing to narrow the list.`
        : null,
    );
  }

  /** A picked match (SCN-09): the ladder over the pack's own ticket — the sheet opens for
   *  every admission (a 1-left match admits on the sheet's own tap), a voided or fully-used
   *  match answers its own red. */
  async function handleLookupPick(ticketId: string) {
    if (ctxRef.current.pack.kind !== "ok") return;
    const pack = ctxRef.current.pack.parsed;
    const own = await scansForTicket(ticketId).catch(() => [] as ScanRecord[]);
    const outcome = decideLookupTicket(pack, ticketId, own);
    if (outcome.kind === "entry_sheet") {
      openSheet(outcome, true);
      return;
    }
    await resolveScan(outcome, null);
  }

  function openLookup() {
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
    if (open === null) return;
    sheetRef.current = null;
    setSheet(null);
    await resolveScan(admitFromSheet(open.outcome, count), null, open.manual);
  }

  /** The sheet's Cancel tap: nobody was admitted, and the cancelled read is still logged
   * (SCN-25 — the scan history stays complete). */
  async function cancelTap() {
    const open = sheetRef.current;
    if (open === null) return;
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
  }

  const loop = useCallback(async (runId: number) => {
    const video = videoRef.current;
    const decoder = decoderRef.current;
    if (video === null || decoder === null) return;

    while (runRef.current === runId) {
      await nextFrame();
      if (document.hidden || video.readyState < 2 || busyRef.current) continue;

      const startedAt = performance.now();
      let raw: string | null;
      try {
        raw = await decoder.decode(video);
      } catch (decodeError) {
        setError(`Decoder failed: ${decodeError instanceof Error ? decodeError.message : "unknown"}`);
        stopCamera();
        return;
      }
      const decodedAt = performance.now();
      frameStatsRef.current.frames += 1;
      frameStatsRef.current.decodeMs += decodedAt - startedAt;
      if (raw === null) continue;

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
          setCameras(devices.map((device, index) => ({ id: device.deviceId, label: device.label || `Camera ${index + 1}` }))),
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
    // SCN-20: warn while rows are pending — deleting an unsynced row loses it forever,
    // because the server never held it. The synced rows are (test) history either way.
    const pending = ctx.sync.pending ?? 0;
    const warning =
      pending > 0
        ? `${pending} scan${pending === 1 ? "" : "s"} not synced yet — deleting loses them forever. Delete anyway?`
        : "Delete all scans stored on this phone? (test data only)";
    if (!window.confirm(warning)) return;
    await clearScans();
    await refreshLog();
  }

  const pack = ctx.pack.kind === "ok" ? ctx.pack.parsed : null;
  const view = shown === null ? null : resultView(shown);
  const timingTone = timing === null ? "" : timing.totalMs < 1000 ? "text-green-400" : "text-red-400";

  return (
    <div className="flex flex-col gap-4">
      {pack === null ? (
        /* DECISION 5: no readable pack — the camera stays off and the tab says why. A
           corrupt pack is the same as none; the Setup tab already says so. */
        <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm">
          Prepare first: no readable event pack on this phone. Open the <strong>Setup</strong> tab,
          choose the event and tap <strong>Prepare for offline</strong> — the pack is the event,
          its keys and its revocation list.
        </p>
      ) : (
        <>
          {/* The pack's own event and the Setup tab's gate — the context a scan runs in. */}
          <p className="text-sm opacity-70">
            Event: {pack.event.title}
            {ctx.gate.trim() !== "" && <> · Gate: {ctx.gate}</>}
          </p>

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
              <div className="relative aspect-square overflow-hidden rounded-2xl bg-black">
                <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
                {!scanning && (
                  <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm opacity-60">
                    Camera is off
                  </p>
                )}
                <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/40" />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => (scanning ? stop() : void start())}
                  className={`flex-1 rounded-xl px-4 py-4 text-lg font-semibold ${scanning ? "bg-white/15" : "bg-violet-600"}`}
                >
                  {scanning ? "Stop camera" : "Start scanning"}
                </button>
                {/* SCN-09 (3.5): the Lookup affordance beside the camera — when the QR will
                   not read, the pack is the other way in. */}
                <button
                  type="button"
                  onClick={openLookup}
                  className="rounded-xl bg-white/15 px-4 py-4 font-semibold"
                >
                  Lookup
                </button>
                {scanning && cameras.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void switchCamera()}
                    className="rounded-xl bg-white/15 px-4 py-4 font-semibold"
                  >
                    Switch camera
                  </button>
                )}
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void toggleTorch()}
                    className={`rounded-xl px-4 py-4 font-semibold ${torchOn ? "bg-amber-500 text-black" : "bg-white/15"}`}
                  >
                    Torch
                  </button>
                )}
              </div>

              {cameras.length > 0 && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span className="opacity-70">Camera</span>
                  <select
                    value={selectedCamera}
                    onChange={(event) => void changeCamera(event.target.value)}
                    className="min-w-0 flex-1 rounded-lg bg-white/10 px-3 py-2 text-sm"
                  >
                    <option value="auto">Automatic (back camera)</option>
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

      {error !== null && <p className="text-sm text-amber-300">{error}</p>}

      {pack !== null && (
        <section className="rounded-xl border border-white/15 p-4 text-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Speed</h2>
            <select
              value={choice}
              onChange={(event) => changeDecoder(event.target.value as DecoderChoice)}
              className="rounded-lg bg-white/10 px-2 py-1 text-xs"
              aria-label="Decoder"
            >
              <option value="auto">Auto{nativeAvailable ? " (native available)" : ""}</option>
              <option value="native" disabled={!nativeAvailable}>
                Native BarcodeDetector
              </option>
              <option value="jsqr">jsQR (JavaScript)</option>
            </select>
          </div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="opacity-60">Decoder</dt>
            <dd>{decoderName ?? "—"}</dd>
            <dt className="opacity-60">Camera</dt>
            <dd className="break-all">{cameraInfo ?? "—"}</dd>
            <dt className="opacity-60">Frames per second</dt>
            <dd>{stats === null ? "—" : stats.fps.toFixed(0)}</dd>
            <dt className="opacity-60">Decode per frame</dt>
            <dd>{stats === null ? "—" : `${stats.avgDecodeMs.toFixed(1)} ms`}</dd>
            <dt className="opacity-60">Last scan: code read → saved</dt>
            <dd className={timingTone}>
              {timing === null
                ? "—"
                : `${timing.totalMs.toFixed(0)} ms (verify ${timing.verifyMs.toFixed(1)}, save ${timing.storeMs.toFixed(0)})`}
            </dd>
          </dl>
          <p className="mt-2 text-xs opacity-60">
            Target: under 1000 ms on the slowest phone. To scan the same code again, take it out of view for 2 s.
          </p>
        </section>
      )}

      <section className="rounded-xl border border-white/15 p-4 text-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Scans stored on this phone: {total ?? "?"}</h2>
          <button type="button" onClick={() => void clearLog()} className="text-xs underline opacity-70">
            Clear
          </button>
        </div>
        <p className="mt-1 text-xs opacity-60">After force-closing the app, this number must not go back to 0.</p>
        <ul className="mt-2 divide-y divide-white/10">
          {recent.map((row) => (
            <li key={row.id} className="flex justify-between gap-3 py-1">
              <span>{OUTCOME_LABEL[row.outcome]}</span>
              <span className="opacity-60">
                {row.ticketId == null ? "—" : row.ticketId.slice(0, 8)} · {new Date(row.scannedAt).toLocaleTimeString()}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* The entry sheet (DECISIONS 6-7): mounted while a sheet outcome waits for its tap. */}
      {sheet !== null && <EntrySheet outcome={sheet.outcome} onAdmit={(count) => void admitTap(count)} onCancel={() => void cancelTap()} />}

      {/* The result screens (DECISION 9): full-screen colour, tap to dismiss. */}
      {view !== null && (
        <button
          type="button"
          onClick={() => setShown(null)}
          className={`fixed inset-0 z-50 flex items-center justify-center p-6 ${TONE_BG[view.tone]}`}
          aria-live="assertive"
        >
          <ScanResultCard view={view} />
        </button>
      )}
    </div>
  );
}
