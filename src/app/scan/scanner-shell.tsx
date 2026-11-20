"use client";

// Scanner shell: Scan tab (B2: camera) and Setup tab (B1: install and offline readiness).
// Keep CACHE_NAME in sync with public/scan-sw.js.
//
// Setup tab (3.2 Part 2, SCN-03/SCN-19): the account row, the event select and gate name
// (remembered on the device — a preference, not data), and Prepare, which downloads the event
// pack ON TOP of caching the shell files. The pack rests in IndexedDB as raw text and is read
// back through the skeptical readEventPack on every refresh, so the "Event pack saved" row
// also answers an OFFLINE reload — no fetch needed to prove the phone is ready.
//
// 3.3 Part 2, DECISION 4: the SCAN CONTEXT — account e-mail, selected event, gate name, the
// parsed pack and the device id — is ONE lifted state this shell owns. Setup mutates it
// through the update callback, Scan reads it; there is no second reader of storage and no
// drift between the tabs. The Setup tab's own behavior is unchanged (3.2's tick stands):
// only the state's home moved.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { readEventPack, type EventPack } from "@/lib/event-pack";
import { readPack, savePack, type StoredPack } from "@/lib/scan-db";
import { SCAN_GUIDE, installSteps, type GuideLang } from "@/lib/scan-guide";
import type { ScanEvent, ScanEventsResponse } from "@/app/api/scan/events/route";
import { GuideSections, GuideText } from "@/components/scan-guide-view";
import { ScanView } from "./scan-view";

const CACHE_NAME = "scan-shell-v1";
const MB = 1024 * 1024;

// The selected event and the gate live in localStorage: a device preference, not data
// (3.2's DECISION 6). The gate is remembered PER EVENT — a staff member's "Puerta A" on one
// event says nothing about the next. The DEVICE ID (3.3, DECISION 8) is minted once and kept
// forever: 3.4's sync and 3.5's multi-device view name this phone by it.
const EVENT_KEY = "scan.event";
const DEVICE_KEY = "scan.device";
const gateKey = (eventId: string) => `scan.gate.${eventId}`;

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A preference that cannot be saved costs nothing: the next visit just asks again.
  }
}

type AccountState =
  | { kind: "loading" }
  | { kind: "signed_out" }
  /** The fetch failed: whatever this phone has saved still shows (the pack row reads IndexedDB). */
  | { kind: "offline" }
  | { kind: "error" }
  | { kind: "ok"; email: string; events: ScanEvent[] };

type PackState =
  | { kind: "none" }
  /** A stored pack that readEventPack cannot vouch for: reads as "no pack", never half a pack. */
  | { kind: "corrupt" }
  | { kind: "ok"; savedAt: number; tickets: number; version: number; eventTitle: string; parsed: EventPack };

/** The stored pack as the whole scanner sees it: the Setup row's facts plus the PARSED pack the
 * Scan tab's decision runs on — one state, one truth (3.3, DECISION 4). */
function packStateOf(stored: StoredPack | null): PackState {
  if (stored === null) return { kind: "none" };
  const parsed = readEventPack(stored.text);
  if (parsed === null) return { kind: "corrupt" };
  return {
    kind: "ok",
    savedAt: stored.savedAt,
    tickets: parsed.tickets.length,
    version: parsed.version,
    eventTitle: parsed.event.title,
    parsed,
  };
}

/** The scan context both tabs share (3.3, DECISION 4). The pack is the Scan tab's whole world:
 * the event, the keys and the revocation list in one parsed object. */
export type ScanCtx = {
  /** The local device id, minted on first load; "" for one frame before the effect runs. */
  deviceId: string;
  /** The account's e-mail when known; null signed out or offline (scanning is not blocked on it). */
  email: string | null;
  eventId: string | null;
  gate: string;
  pack: PackState;
};

type SetupProps = {
  ctx: ScanCtx;
  update: (patch: Partial<ScanCtx>) => void;
  /** Re-reads the selected event's pack from IndexedDB into the context. */
  refreshPack: (eventId: string) => Promise<void>;
};

/** The events route's answer, checked row by row: any row that is not the shape fails the
 * whole list (the all-or-nothing rule), and the tab says it could not load. */
function readScanEventsBody(body: unknown): ScanEventsResponse | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const account = record.account;
  if (typeof account !== "object" || account === null) return null;
  const email = (account as Record<string, unknown>).email;
  if (typeof email !== "string") return null;
  if (!Array.isArray(record.events)) return null;
  const events: ScanEvent[] = [];
  for (const row of record.events) {
    if (typeof row !== "object" || row === null) return null;
    const item = row as Record<string, unknown>;
    if (
      typeof item.id !== "string" ||
      typeof item.title !== "string" ||
      typeof item.startsAt !== "string" ||
      Number.isNaN(Date.parse(item.startsAt)) ||
      typeof item.timezone !== "string" ||
      (typeof item.orgName !== "string" && item.orgName !== null) ||
      (typeof item.gate !== "string" && item.gate !== null)
    ) {
      return null;
    }
    events.push({
      id: item.id,
      title: item.title,
      startsAt: item.startsAt,
      timezone: item.timezone,
      orgName: item.orgName,
      gate: item.gate,
    });
  }
  return { account: { email }, events };
}

type Status = {
  swSupported: boolean;
  swScope: string | null;
  swControlling: boolean;
  persisted: boolean | null;
  usageMb: number | null;
  quotaMb: number | null;
  cachedFiles: number;
  shellCached: boolean;
  /** Files this page loaded from /_next/static that are NOT in the offline cache. */
  missingFiles: number;
};

/** Everything this page has loaded from /_next/static (JS, CSS, fonts), as paths. */
function loadedStaticPaths(): string[] {
  const paths = performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/"))
    .map((url) => url.pathname + url.search);
  return [...new Set(paths)];
}

async function readStatus(): Promise<Status> {
  const swSupported = "serviceWorker" in navigator;
  let swScope: string | null = null;
  let swControlling = false;
  if (swSupported) {
    const registration = await navigator.serviceWorker.getRegistration("/scan");
    swScope = registration?.scope ?? null;
    swControlling = navigator.serviceWorker.controller !== null;
  }

  let persisted: boolean | null = null;
  let usageMb: number | null = null;
  let quotaMb: number | null = null;
  if (navigator.storage !== undefined) {
    persisted = (await navigator.storage.persisted?.()) ?? null;
    const estimate = await navigator.storage.estimate?.();
    if (estimate?.usage !== undefined) usageMb = estimate.usage / MB;
    if (estimate?.quota !== undefined) quotaMb = estimate.quota / MB;
  }

  let cachedFiles = 0;
  let shellCached = false;
  let missingFiles = loadedStaticPaths().length;
  if ("caches" in window && (await caches.keys()).includes(CACHE_NAME)) {
    const cache = await caches.open(CACHE_NAME);
    cachedFiles = (await cache.keys()).length;
    shellCached = (await cache.match("/scan")) !== undefined;
    const checks = await Promise.all(loadedStaticPaths().map((path) => cache.match(path)));
    missingFiles = checks.filter((hit) => hit === undefined).length;
  }

  return { swSupported, swScope, swControlling, persisted, usageMb, quotaMb, cachedFiles, shellCached, missingFiles };
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

const subscribeNothing = () => () => undefined;

function subscribeStandalone(onChange: () => void) {
  const query = window.matchMedia("(display-mode: standalone)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  return window.matchMedia("(display-mode: standalone)").matches || iosStandalone === true;
}

type Tone = "ok" | "bad" | "wait";

function Row({ tone, label, detail }: { tone: Tone; label: string; detail?: string }) {
  const mark = tone === "ok" ? "✓" : tone === "bad" ? "✗" : "…";
  const color = tone === "ok" ? "text-green-400" : tone === "bad" ? "text-red-400" : "text-amber-400";
  return (
    <li className="flex gap-3 py-2">
      <span className={`w-5 text-lg font-bold ${color}`} aria-hidden>
        {mark}
      </span>
      <span>
        <span className="block">{label}</span>
        {detail !== undefined && <span className="block text-xs opacity-60">{detail}</span>}
      </span>
    </li>
  );
}

function SetupPanel({ ctx, update, refreshPack }: SetupProps) {
  const standalone = useSyncExternalStore(subscribeStandalone, isStandalone, () => false);
  const secure = useSyncExternalStore(
    subscribeNothing,
    () => window.isSecureContext,
    () => true,
  );

  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // SCN-17: the guide's language, Spanish first (Paraguay); the switch changes the guide only —
  // the shell's own strings are translated in a later step.
  const [guide, setGuide] = useState<GuideLang>("es");
  // SCN-18: the in-a-tab hint is dismissible for this visit; it returns on the next load.
  const [tabHintDismissed, setTabHintDismissed] = useState(false);
  // The account and the events it may scan stay local: only the Scan tab's context is lifted.
  const [account, setAccount] = useState<AccountState>({ kind: "loading" });
  // 3.3: the event id, the gate and the pack moved into the shell's ScanCtx (props here).
  const { eventId, gate, pack } = ctx;

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void readStatus().then((next) => {
        if (active) setStatus(next);
      });
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/scan-sw.js", { scope: "/scan" }).then(refresh, (error) => {
        if (active) {
          setMessage(`Service worker failed: ${error instanceof Error ? error.message : "unknown"}`);
        }
        refresh();
      });
      navigator.serviceWorker.addEventListener("controllerchange", refresh);
    } else {
      refresh();
    }

    return () => {
      active = false;
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", refresh);
      }
    };
  }, []);

  // The account and the scannable events (the remembered event/gate/pack half moved to the
  // shell, which owns the context). State is only set inside the promise callbacks, which is
  // what the react-hooks lint rule requires.
  useEffect(() => {
    let active = true;
    fetch("/api/scan/events")
      .then(async (response) => {
        if (!active) return;
        if (response.status === 401) {
          setAccount({ kind: "signed_out" });
          return;
        }
        if (!response.ok) {
          setAccount({ kind: "error" });
          return;
        }
        const parsed = readScanEventsBody(await response.json());
        if (parsed === null) {
          setAccount({ kind: "error" });
          return;
        }
        setAccount({ kind: "ok", email: parsed.account.email, events: parsed.events });
        update({ email: parsed.account.email });
        // The assignment's gate prefills ONLY a gate the staff member never typed. The
        // remembered event is read from storage (this effect's closure is older than the
        // context it fills — storage is the same source the shell read).
        const remembered = storageGet(EVENT_KEY);
        if (remembered !== null && storageGet(gateKey(remembered)) === null) {
          const match = parsed.events.find((event) => event.id === remembered);
          if (match !== undefined && match.gate !== null) update({ gate: match.gate });
        }
      })
      .catch(() => {
        if (active) setAccount({ kind: "offline" });
      });

    return () => {
      active = false;
    };
    // update is a stable useCallback in the shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectEvent(id: string) {
    if (id === "") return;
    storageSet(EVENT_KEY, id);
    const remembered = storageGet(gateKey(id));
    const events = account.kind === "ok" ? account.events : [];
    update({ eventId: id, gate: remembered ?? events.find((event) => event.id === id)?.gate ?? "" });
    void refreshPack(id);
  }

  function changeGate(value: string) {
    update({ gate: value });
    if (eventId !== null) storageSet(gateKey(eventId), value);
  }

  async function prepare() {
    setBusy(true);
    setMessage(null);
    try {
      // Must run inside the tap: some browsers only grant this on a user gesture.
      await navigator.storage?.persist?.();

      const urls = [...new Set(["/scan", "/scan.webmanifest", ...loadedStaticPaths()])];
      const cache = await caches.open(CACHE_NAME);
      const results = await Promise.allSettled(urls.map((url) => cache.add(url)));
      const failed = results.filter((item) => item.status === "rejected").length;

      // The event pack, ON TOP of the shell cache: a partial file cache must not eat the pack.
      let packNote = "";
      if (eventId !== null) {
        const response = await fetch(`/api/scan/pack?event=${encodeURIComponent(eventId)}`);
        if (response.status === 401) throw new Error("Signed out. Sign in and prepare again.");
        if (response.status === 403) throw new Error("This account cannot prepare that event.");
        if (!response.ok) throw new Error(`Pack download failed (${response.status}).`);
        const text = await response.text();
        const parsed = readEventPack(text);
        if (parsed === null) throw new Error("The pack arrived unreadable. Not saved.");
        await savePack(eventId, text);
        await refreshPack(eventId);
        packNote = ` Event pack saved: ${parsed.tickets.length} tickets.`;
      }
      setMessage(
        failed === 0
          ? `Cached ${urls.length} files.${packNote}`
          : `Cached ${urls.length - failed} of ${urls.length} files. ${failed} failed: check your connection and try again.${packNote}`,
      );
    } catch (error) {
      setMessage(`Prepare failed: ${error instanceof Error ? error.message : "unknown"}`);
    } finally {
      setStatus(await readStatus());
      setBusy(false);
    }
  }

  const filesOk = status !== null && status.shellCached && status.cachedFiles >= 3 && status.missingFiles === 0;
  const packOk = pack.kind === "ok";
  const ready = status !== null && status.swControlling && filesOk && packOk;
  const events = account.kind === "ok" ? account.events : [];
  const canPrepare = !busy && eventId !== null && gate.trim() !== "";

  return (
    <div className="flex flex-col gap-4">
      {/* The account row: who this phone will scan as, or the way to sign in. */}
      {account.kind === "ok" ? (
        <p className="text-sm opacity-70">Signed in as {account.email}</p>
      ) : account.kind === "signed_out" ? (
        <p className="rounded-xl border border-red-400/40 bg-red-400/10 p-4 text-sm">
          Not signed in.{" "}
          <Link href="/login" className="font-semibold underline">
            Sign in
          </Link>{" "}
          to choose an event and download its pack.
        </p>
      ) : account.kind === "offline" ? (
        <p className="text-sm opacity-70">No connection — showing what this phone has saved.</p>
      ) : account.kind === "error" ? (
        <p className="text-sm text-amber-300">Could not load your events. Check the connection and reload.</p>
      ) : null}

      {/* The event select, sorted by date. Offline, the saved pack answers instead. */}
      {account.kind === "ok" ? (
        events.length > 0 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="opacity-70">Event</span>
            <select
              value={eventId ?? ""}
              onChange={(change) => selectEvent(change.target.value)}
              className="rounded-lg bg-white/10 px-3 py-3 text-sm"
            >
              <option value="" disabled>
                Choose an event…
              </option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title} · {new Date(event.startsAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="rounded-xl border border-white/15 p-4 text-sm opacity-80">
            No events to scan. Ask your organizer for an assignment.
          </p>
        )
      ) : packOk ? (
        <p className="text-sm">
          <span className="opacity-70">Event: </span>
          {pack.eventTitle}
        </p>
      ) : null}

      {/* The gate name (SCN-03): prefilled from the assignment, editable, remembered per event. */}
      {eventId !== null && account.kind !== "signed_out" && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="opacity-70">Gate name</span>
          <input
            value={gate}
            onChange={(change) => changeGate(change.target.value)}
            placeholder="Puerta A"
            className="rounded-lg bg-white/10 px-3 py-3 text-sm"
          />
        </label>
      )}

      <ul className="divide-y divide-white/10 rounded-xl border border-white/15 px-4">
        <Row
          tone={secure ? "ok" : "bad"}
          label="Secure connection (HTTPS)"
          detail={secure ? undefined : "Camera and offline need https://"}
        />
        <Row tone={status === null ? "wait" : status.swSupported ? "ok" : "bad"} label="Service worker supported" />
        <Row
          tone={status === null ? "wait" : status.swControlling ? "ok" : "wait"}
          label="Service worker controlling this page"
          detail={
            status?.swControlling === false
              ? "First visit: reload once and this turns green."
              : (status?.swScope ?? undefined)
          }
        />
        <Row
          tone={standalone ? "ok" : "bad"}
          label="Added to the home screen"
          detail={standalone ? undefined : "Open this page from the home-screen icon."}
        />
        <Row
          tone={status === null ? "wait" : status.persisted ? "ok" : "bad"}
          label="Storage protected from clean-up"
          detail={
            status?.quotaMb != null && status.usageMb != null
              ? `${status.usageMb.toFixed(1)} MB used of ${Math.round(status.quotaMb)} MB`
              : "Tap Prepare to request it."
          }
        />
        <Row
          tone={status === null ? "wait" : filesOk ? "ok" : "bad"}
          label="Scanner files saved on this phone"
          detail={
            status === null
              ? undefined
              : status.missingFiles > 0
                ? `${status.cachedFiles} cached, ${status.missingFiles} still missing: tap Prepare`
                : `${status.cachedFiles} files cached`
          }
        />
        {/* SCN-03/19: the pack half of readiness — ticket count · format version · when. The
            lifted state has no "not read yet" variant: the shell sets event, gate and pack in
            one update, so "wait" is simply "no event chosen yet". */}
        <Row
          tone={packOk ? "ok" : eventId === null ? "wait" : "bad"}
          label="Event pack saved"
          detail={
            pack.kind === "ok"
              ? `${pack.tickets} tickets · format v${pack.version} · ${new Date(pack.savedAt).toLocaleString()}`
              : pack.kind === "corrupt"
                ? "The saved pack is unreadable — tap Prepare again."
                : eventId === null
                  ? "Choose an event, then tap Prepare."
                  : "Tap Prepare to download it."
          }
        />
      </ul>

      {/* SCN-18: in a tab (not installed), the install steps sit BEFORE "Prepare for offline".
          Dismissible for this visit only — an event can still run from a tab, but the panel
          returns on the next load instead of being forgotten. */}
      {!standalone && !tabHintDismissed && (
        <section className="flex flex-col gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold">{SCAN_GUIDE[guide].tabWarning.title}</p>
            <button
              type="button"
              onClick={() => setTabHintDismissed(true)}
              className="shrink-0 text-xs underline opacity-70"
            >
              {guide === "es" ? "Ocultar" : "Hide"}
            </button>
          </div>
          <p className="opacity-80">{SCAN_GUIDE[guide].tabWarning.body}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5 opacity-80">
            {installSteps(guide).map((item) => (
              <li key={item}>
                <GuideText text={item} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        onClick={() => void prepare()}
        disabled={!canPrepare}
        className="rounded-xl bg-violet-600 px-4 py-4 text-lg font-semibold disabled:opacity-50"
      >
        {busy ? "Preparing…" : "Prepare for offline"}
      </button>
      {eventId === null && account.kind === "ok" && events.length > 0 && (
        <p className="-mt-2 text-xs opacity-60">Choose an event and name your gate first.</p>
      )}

      {message !== null && <p className="text-sm text-amber-300">{message}</p>}

      <p
        className={`rounded-xl p-4 text-center text-lg font-bold ${ready ? "bg-green-700" : "bg-white/10"}`}
        aria-live="polite"
      >
        {ready ? "Ready to work offline" : "Not ready for offline yet"}
      </p>

      {/* SCN-17's in-scanner half: the same guide the invite page shows, from the same source
          (`src/lib/scan-guide.ts`), closed by default and switchable ES/EN. */}
      <details className="rounded-xl border border-white/15 p-4">
        <summary className="cursor-pointer text-sm font-semibold">{SCAN_GUIDE[guide].title}</summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex gap-2" role="group" aria-label="Language / Idioma">
            {(["es", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setGuide(lang)}
                aria-pressed={guide === lang}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${guide === lang ? "bg-violet-600" : "bg-white/10"}`}
              >
                {lang.toUpperCase()}
              </button>
            ))}
          </div>
          <GuideSections guide={SCAN_GUIDE[guide]} />
        </div>
      </details>
    </div>
  );
}

export function ScannerShell() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const [tab, setTab] = useState<"setup" | "scan">("setup");

  // 3.3, DECISION 4: the scan context both tabs share — ONE state, owned here. Setup writes
  // through `update`, Scan reads `ctx`; neither reads storage or IndexedDB on its own.
  const [ctx, setCtx] = useState<ScanCtx>({
    deviceId: "",
    email: null,
    eventId: null,
    gate: "",
    pack: { kind: "none" },
  });
  const update = useCallback((patch: Partial<ScanCtx>) => {
    setCtx((current) => ({ ...current, ...patch }));
  }, []);

  // The pack row reads IndexedDB (never the network), so an offline reload proves readiness.
  const refreshPack = useCallback((eventId: string): Promise<void> => {
    return readPack(eventId).then(
      (stored) => update({ pack: packStateOf(stored) }),
      () => update({ pack: { kind: "none" } }),
    );
  }, [update]);

  // The device id: minted once, kept forever (3.3, DECISION 8 — 3.4's sync and 3.5's
  // multi-device view name this phone by it). The set rides a microtask: state only moves
  // inside a callback, the house rule the account effect below follows too.
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const existing = storageGet(DEVICE_KEY);
      if (existing !== null) {
        update({ deviceId: existing });
        return;
      }
      const id = crypto.randomUUID();
      storageSet(DEVICE_KEY, id);
      update({ deviceId: id });
    });
    return () => {
      active = false;
    };
  }, [update]);

  // The remembered event, its gate and its pack — read as ONE update, so the pack row never
  // flashes a state the phone does not have. Nothing to restore means exactly that: the
  // initial context already says "no event, no pack", and no state moves.
  useEffect(() => {
    const remembered = storageGet(EVENT_KEY);
    if (remembered === null) return;
    let active = true;
    void readPack(remembered).then((stored) => {
      if (!active) return;
      update({
        eventId: remembered,
        gate: storageGet(gateKey(remembered)) ?? "",
        pack: packStateOf(stored),
      });
    });
    return () => {
      active = false;
    };
  }, [update]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Scanner</h1>
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${online ? "bg-green-700" : "bg-amber-600"}`}
        >
          {online ? "Online" : "Offline"}
        </span>
      </header>

      <div className="flex gap-2" role="tablist">
        {(["setup", "scan"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold ${tab === id ? "bg-violet-600" : "bg-white/10"}`}
          >
            {id === "setup" ? "Setup" : "Scan"}
          </button>
        ))}
      </div>

      {/* Both stay mounted so the camera and the checklist keep their state when switching. */}
      <div hidden={tab !== "setup"}>
        <SetupPanel ctx={ctx} update={update} refreshPack={refreshPack} />
      </div>
      <div hidden={tab !== "scan"}>
        <ScanView ctx={ctx} />
      </div>
    </main>
  );
}
