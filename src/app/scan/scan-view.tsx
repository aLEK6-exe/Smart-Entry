"use client";

// Spike B2: camera -> decode -> verify (public key only) -> local log -> result.
// Spike limits: no event pack (every ticket is "not in pack"), one entry per scan,
// no entry sheet, no sync. Those arrive in Phase 3.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { parsePublicKeyRing } from "@/lib/keys";
import { createDecoder, nativeDecoderAvailable, type Decoder, type DecoderChoice } from "@/lib/qr-decode";
import { addScan, clearScans, countScans, recentScans, scansForTicket } from "@/lib/scan-db";
import { admitFromSheet, decideScan, toScanRecord, type ScanOutcome, type ScanRecord } from "@/lib/scan-decision";
import { SPIKE_EVENT_A, SPIKE_EVENT_B } from "@/lib/spike-events";
import { verifyTicketToken } from "@/lib/ticket-token";
import type { EventPack } from "@/lib/event-pack";

// Inlined at build time: the scanner only ever holds PUBLIC keys.
const KEY_RING = parsePublicKeyRing(process.env.NEXT_PUBLIC_SIGNING_PUBLIC_KEYS ?? "");

// Interim stand-in (3.3 Part 1): an empty pack, so the NEW decision engine runs its whole
// ladder while the spike's own inputs (the build ring, the selector's event) still feed it —
// every valid ticket reads "not in pack" against an empty pack, which is the spike's own
// documented limit. Part 2 replaces this with the downloaded pack, the amber tap and the
// entry sheet; the stand-in and the interim mapping in handleRaw die with it.
const STAND_IN_PACK: EventPack = {
  version: 1,
  createdAt: "",
  event: { id: "", org: "", orgName: "", title: "", startsAt: "", endsAt: "", timezone: "" },
  keys: [],
  types: [],
  tickets: [],
  scans: [],
};

const subscribeNothing = () => () => undefined;

const SAME_CODE_COOLDOWN_MS = 2000;
const RESULT_VISIBLE_MS = 2200;

type Shown = ScanOutcome | { kind: "storage_error" };
type EventChoice = "any" | "a" | "b";
type Timing = { verifyMs: number; storeMs: number; totalMs: number };
type Stats = { fps: number; avgDecodeMs: number };

const EVENT_IDS: Record<EventChoice, string | undefined> = {
  any: undefined,
  a: SPIKE_EVENT_A,
  b: SPIKE_EVENT_B,
};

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

function beep(context: AudioContext | null, good: boolean) {
  if (context === null) return;
  try {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = good ? 880 : 220;
    gain.gain.value = 0.2;
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + (good ? 0.12 : 0.4));
  } catch {
    // Sound is a nice-to-have; the screen colour is the primary signal.
  }
}

function headline(shown: Shown): { title: string; detail: string; tone: "good" | "bad" } {
  switch (shown.kind) {
    case "admitted":
      return {
        title: "ADMITTED",
        detail:
          shown.allowance === 1
            ? "Last entry"
            : `Entry ${shown.used} of ${shown.allowance} · ${shown.allowance - shown.used} left`,
        tone: "good",
      };
    case "all_used":
      return { title: "ALL ENTRIES USED", detail: `${shown.used} of ${shown.allowance} already admitted`, tone: "bad" };
    case "forged":
      return { title: "FORGED", detail: "Not a genuine ticket", tone: "bad" };
    case "invalid":
      return { title: "INVALID CODE", detail: "Not a Smart Entry ticket", tone: "bad" };
    case "wrong_event":
      return { title: "WRONG EVENT", detail: "Genuine ticket for another event", tone: "bad" };
    case "voided":
      return { title: "VOIDED", detail: "This ticket was voided", tone: "bad" };
    // Both are interim-unreachable (handleRaw resolves them before showing) and get their
    // real screens — the amber tap, the entry sheet — in 3.3 Part 2.
    case "not_in_pack":
      return { title: "NOT IN PACK", detail: "Valid signature, not in the downloaded pack", tone: "bad" };
    case "entry_sheet":
      return { title: "ENTRIES", detail: "Choose how many to admit", tone: "good" };
    case "storage_error":
      return { title: "NOT SAVED", detail: "Could not write to this phone. Do not admit.", tone: "bad" };
  }
}

const OUTCOME_LABEL: Record<ScanRecord["outcome"], string> = {
  admitted: "Admitted",
  cancelled: "Cancelled sheet",
  all_used: "All used",
  voided: "Voided",
  forged: "Forged",
  invalid: "Invalid",
  wrong_event: "Wrong event",
};

export function ScanView() {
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
  const eventRef = useRef<string | undefined>(undefined);
  const wantedRef = useRef(false);
  const frameStatsRef = useRef({ frames: 0, decodeMs: 0 });
  const chosenCameraRef = useRef<string | null>(null);
  const activeCameraRef = useRef<string | null>(null);

  // False on the server, the real answer on the phone (no hydration mismatch).
  const nativeAvailable = useSyncExternalStore(subscribeNothing, nativeDecoderAvailable, () => false);

  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [timing, setTiming] = useState<Timing | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [decoderName, setDecoderName] = useState<string | null>(null);
  const [choice, setChoice] = useState<DecoderChoice>("auto");
  const [eventChoice, setEventChoice] = useState<EventChoice>("any");
  const [cameras, setCameras] = useState<CameraOption[]>([]);
  const [selectedCamera, setSelectedCamera] = useState("auto");
  const [cameraInfo, setCameraInfo] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [recent, setRecent] = useState<ScanRecord[]>([]);

  const refreshLog = useCallback(async () => {
    try {
      const [count, rows] = await Promise.all([countScans(), recentScans(6)]);
      setTotal(count);
      setRecent(rows);
    } catch {
      setTotal(null);
    }
  }, []);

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
    const good = outcome.kind === "admitted";
    beep(audioRef.current, good);
    navigator.vibrate?.(good ? 60 : [120, 60, 120]);
  }

  async function handleRaw(raw: string, decodedAt: number) {
    // Interim (3.3 Part 1): the spike's verifier feeds the new engine; a valid ticket is
    // "not in pack" against the stand-in, and the mapping below admits ONE entry per scan —
    // exactly what the spike did. Part 2 swaps in the real pack, the amber tap and the sheet.
    const verified = verifyTicketToken(raw.trim(), { keys: KEY_RING.keys, eventId: eventRef.current });
    const verifiedAt = performance.now();
    const own = verified.ok ? await scansForTicket(verified.claims.ticketId) : [];
    let outcome: ScanOutcome = decideScan(verified, STAND_IN_PACK, own);
    if (outcome.kind === "entry_sheet" || outcome.kind === "not_in_pack") {
      outcome = admitFromSheet(outcome, 1);
    }
    try {
      // SCN-07: the scan is stored BEFORE any result is shown.
      await addScan(
        toScanRecord(outcome, {
          id: crypto.randomUUID(),
          scannedAt: Date.now(),
          gate: null,
          staff: null,
          deviceId: null,
        }),
      );
      const storedAt = performance.now();
      showResult(outcome);
      setTiming({ verifyMs: verifiedAt - decodedAt, storeMs: storedAt - verifiedAt, totalMs: storedAt - decodedAt });
    } catch {
      showResult({ kind: "storage_error" });
    }
    void refreshLog();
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
      } else if (wantedRef.current && streamRef.current === null) {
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

  function changeEvent(next: EventChoice) {
    setEventChoice(next);
    eventRef.current = EVENT_IDS[next];
  }

  function changeDecoder(next: DecoderChoice) {
    setChoice(next);
    if (scanning) {
      decoderRef.current = createDecoder(next);
      setDecoderName(decoderRef.current.name);
    }
  }

  async function clearLog() {
    if (!window.confirm("Delete all scans stored on this phone? (test data only)")) return;
    await clearScans();
    await refreshLog();
  }

  const view = shown === null ? null : headline(shown);
  const timingTone = timing === null ? "" : timing.totalMs < 1000 ? "text-green-400" : "text-red-400";

  return (
    <div className="flex flex-col gap-4">
      {KEY_RING.keys.size === 0 && (
        <p className="rounded-xl bg-red-900/60 p-3 text-sm">
          This build has no public key (NEXT_PUBLIC_SIGNING_PUBLIC_KEYS). Run <code>npm run keys:gen</code>, then
          rebuild.
        </p>
      )}

      <div className="flex gap-2" role="group" aria-label="Selected event">
        {(["any", "a", "b"] as const).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => changeEvent(id)}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${
              eventChoice === id ? "bg-violet-600" : "bg-white/10"
            }`}
          >
            {id === "any" ? "Any event" : id === "a" ? "Event A" : "Event B"}
          </button>
        ))}
      </div>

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

      {error !== null && <p className="text-sm text-amber-300">{error}</p>}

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
                {row.ticketId === null ? "—" : row.ticketId.slice(0, 8)} · {new Date(row.scannedAt).toLocaleTimeString()}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {view !== null && (
        <button
          type="button"
          onClick={() => setShown(null)}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-6 text-center ${
            view.tone === "good" ? "bg-green-700" : "bg-red-700"
          }`}
          aria-live="assertive"
        >
          <span className="text-4xl font-extrabold">{view.title}</span>
          <span className="text-xl">{view.detail}</span>
        </button>
      )}
    </div>
  );
}
