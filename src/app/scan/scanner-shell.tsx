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

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { readEventPack, type EventPack } from "@/lib/event-pack";
import { readUndoAnswer, UNDO_WINDOW_MS } from "@/lib/scan-undo";
import type { ScanRecord } from "@/lib/scan-decision";
import { markSynced, prepareUpload, readPack, savePack, unsyncedScans, type StoredPack } from "@/lib/scan-db";
import { mergeConflicts, resolveConflicts, runSyncCycle, SYNC_INTERVAL_MS, type ConflictTicket } from "@/lib/scan-sync";
import { SCAN_GUIDE, installSteps, type GuideLang } from "@/lib/scan-guide";
import type { ScanEvent, ScanEventsResponse } from "@/app/api/scan/events/route";
import { GuideSections, GuideText } from "@/components/scan-guide-view";
import { ScanView } from "./scan-view";
import { LastSyncLine, PendingBadge } from "./sync-ui";
import { ScanThemeToggle } from "./theme-toggle";

const CACHE_NAME = "scan-shell-v1";
const MB = 1024 * 1024;

// The selected event and the gate live in localStorage: a device preference, not data
// (3.2's DECISION 6). The gate is remembered PER EVENT — a staff member's "Puerta A" on one
// event says nothing about the next. The DEVICE ID (3.3, DECISION 8) is minted once and kept
// forever: 3.4's sync and 3.5's multi-device view name this phone by it. The LAST SYNC clock
// (3.4) is kept the same way, so a phone that reloads offline still says when it last
// reached the server. The ACCOUNT E-MAIL (3.5 Part 4's catch) is kept too: a signed-in phone
// that reloads OFFLINE keeps writing rows with its staff attribution (the cookie session is
// the truth when the network answers; the stored word is the phone's belief when it cannot,
// and a 401 clears it — a signed-out phone claims nobody).
const EVENT_KEY = "scan.event";
const DEVICE_KEY = "scan.device";
const LAST_SYNC_KEY = "scan.lastsync";
const ACCOUNT_KEY = "scan.account";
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

function storageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // The word was never saved; there is nothing to forget.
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

/** The sync surface (3.4 Part 2): the pending badge's count (SCN-20), the last successful
 * cycle's clock, this phone's own conflicts (DECISION 8's banner), and the two control
 * flags the Sync now press needs. ONE state, owned by the shell like the rest of the
 * context — the Scan tab reads the badge count, the conflicts and the Clear warning's
 * number; the Setup tab reads them all plus busy and error. */
export type SyncState = {
  /** Rows waiting for the server; null before the first read. */
  pending: number | null;
  /** The door's clock of the last successful cycle, ISO; null when this visit has none. */
  lastSync: string | null;
  /** This phone's own over-limit tickets — the amber banner, never auto-cleared. */
  conflicts: ConflictTicket[];
  /** A cycle is running (the Sync now press waits it out). */
  busy: boolean;
  /** One honest line when the last cycle failed; the retry is automatic. */
  error: string | null;
};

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
  /** 3.4's sync surface — see SyncState. Scan reads it; the shell writes it. */
  sync: SyncState;
  /** SCN-14: server-confirmed supervisor event IDs for this session only. Missing means denied. */
  undoEventIds?: readonly string[];
};

type SetupProps = {
  ctx: ScanCtx;
  update: (patch: Partial<ScanCtx>) => void;
  /** Re-reads the selected event's pack from IndexedDB into the context. */
  refreshPack: (eventId: string) => Promise<void>;
  /** Runs one sync cycle now (the Sync now press; also fired after a successful Prepare). */
  syncNow: () => void;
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
      canUndo: item.canUndo === true,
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
  const color = tone === "ok" ? "text-success" : tone === "bad" ? "text-danger" : "text-warning";
  return (
    <li className="flex gap-3 py-2">
      <span className={`w-5 text-lg font-bold ${color}`} aria-hidden>
        {mark}
      </span>
      <span>
        <span className="block">{label}</span>
        {detail !== undefined && <span className="block text-xs text-fg-muted">{detail}</span>}
      </span>
    </li>
  );
}

function SetupPanel({ ctx, update, refreshPack, syncNow }: SetupProps) {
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
          update({ email: null, undoEventIds: [] });
          // The stored identity belongs to a session that is gone: forget it, so an offline
          // reload of THIS phone claims nobody (the row's honest "no e-mail", SCN-02's world).
          storageRemove(ACCOUNT_KEY);
          return;
        }
        if (!response.ok) {
          setAccount({ kind: "error" });
          update({ undoEventIds: [] });
          return;
        }
        const parsed = readScanEventsBody(await response.json());
        if (parsed === null) {
          setAccount({ kind: "error" });
          update({ undoEventIds: [] });
          return;
        }
        setAccount({ kind: "ok", email: parsed.account.email, events: parsed.events });
        update({
          email: parsed.account.email,
          undoEventIds: parsed.events.filter((event) => event.canUndo === true).map((event) => event.id),
        });
        storageSet(ACCOUNT_KEY, parsed.account.email);
        // The assignment's gate prefills ONLY a gate the staff member never typed. The
        // remembered event is read from storage (this effect's closure is older than the
        // context it fills — storage is the same source the shell read). The prefill is
        // REMEMBERED (3.5 Part 4's catch): a phone that reloads offline before the doors
        // open keeps the assignment's gate — the working gate is the phone's, not the
        // network's, and rows written offline carry it.
        const remembered = storageGet(EVENT_KEY);
        if (remembered !== null && storageGet(gateKey(remembered)) === null) {
          const match = parsed.events.find((event) => event.id === remembered);
          if (match !== undefined && match.gate !== null) {
            storageSet(gateKey(remembered), match.gate);
            update({ gate: match.gate });
          }
        }
      })
      .catch(() => {
        if (!active) return;
        setAccount({ kind: "offline" });
        // The phone's own identity survives the offline reload: rows written now keep their
        // staff attribution (the door's e-mail resolution and the counters' own count both
        // read it), and the next online fetch re-states or corrects it.
        const believed = storageGet(ACCOUNT_KEY);
        update({ email: believed, undoEventIds: [] });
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
    const prefill = remembered ?? events.find((event) => event.id === id)?.gate ?? "";
    // The assignment's prefill is remembered here too (the account effect's own rule): the
    // gate is the phone's working gate the moment the event is chosen.
    if (remembered === null && prefill !== "") storageSet(gateKey(id), prefill);
    update({ eventId: id, gate: prefill });
    void refreshPack(id);
  }

  function changeGate(value: string) {
    update({ gate: value });
    if (eventId !== null) storageSet(gateKey(eventId), value);
  }

  /** SCN-20: warn before logout while scans are pending. The rows stay in IndexedDB either
   *  way — the warn is honest about the wait, not about loss: they upload after the next
   *  sign-in. The route ends the cookie session; a reload re-reads the account row. */
  async function signOutTap() {
    const pending = ctx.sync.pending ?? 0;
    if (
      pending > 0 &&
      !window.confirm(
        `${pending} scan${pending === 1 ? "" : "s"} still waiting to sync. Sign out anyway? They stay on this phone and upload after you sign in again.`,
      )
    ) {
      return;
    }
    try {
      const response = await fetch("/api/scan/signout", { method: "POST" });
      if (response.ok) {
        window.location.reload();
        return;
      }
      setMessage("Sign out failed — check the connection and try again.");
    } catch {
      setMessage("Sign out failed — check the connection and try again.");
    }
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
        // The fresh pack IS the server's truth (it ships every admission it holds), so the
        // cycle that follows reconciles the phone's own queue against it: rows the door
        // already held get their marks, and the pack, the queue and the ladder agree again.
        syncNow();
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
      {/* The account row: who this phone will scan as, or the way to sign in. Sign-out warns
          while rows are pending (SCN-20) — the rows stay on this phone either way. */}
      {account.kind === "ok" ? (
        <p className="flex items-center justify-between gap-2 text-sm text-fg-muted">
          <span>Signed in as {account.email}</span>
          <button type="button" onClick={() => void signOutTap()} className="shrink-0 text-xs underline">
            Sign out
          </button>
        </p>
      ) : account.kind === "signed_out" ? (
        <p className="rounded-xl border border-danger bg-danger-soft p-4 text-sm text-fg">
          Not signed in.{" "}
          <Link href="/login" className="font-semibold underline">
            Sign in
          </Link>{" "}
          to choose an event and download its pack.
        </p>
      ) : account.kind === "offline" ? (
        <p className="text-sm text-fg-muted">No connection — showing what this phone has saved.</p>
      ) : account.kind === "error" ? (
        <p className="text-sm text-warning">Could not load your events. Check the connection and reload.</p>
      ) : null}

      {/* The sync controls (DECISION 7): one press, the last clock, and the honest failure
          line. The retry is automatic (~15 s while online), so the press is a convenience,
          not a lifeline. */}
      {account.kind === "ok" && (
        <section className="flex flex-col gap-1 rounded-xl border border-line bg-surface-1 p-4 text-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Sync</h2>
            <button
              type="button"
              onClick={syncNow}
              disabled={ctx.sync.busy}
              className="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
            >
              {ctx.sync.busy ? "Syncing…" : "Sync now"}
            </button>
          </div>
          <LastSyncLine lastSync={ctx.sync.lastSync} />
          {ctx.sync.error !== null && <p className="text-xs text-warning">{ctx.sync.error}</p>}
          {ctx.sync.pending !== null && ctx.sync.pending > 0 && (
            <p className="text-xs text-warning">{ctx.sync.pending} scans pending sync</p>
          )}
        </section>
      )}

      {/* The event select, sorted by date. Offline, the saved pack answers instead. */}
      {account.kind === "ok" ? (
        events.length > 0 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-fg-muted">Event</span>
            <select
              value={eventId ?? ""}
              onChange={(change) => selectEvent(change.target.value)}
              className="rounded-lg border border-line-strong bg-surface-3 px-3 py-3 text-sm text-fg placeholder:text-fg-muted"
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
          <p className="rounded-xl border border-line bg-surface-1 p-4 text-sm text-fg-muted">
            No events to scan. Ask your organizer for an assignment.
          </p>
        )
      ) : packOk ? (
        <p className="text-sm">
          <span className="text-fg-muted">Event: </span>
          {pack.eventTitle}
        </p>
      ) : null}

      {/* The gate name (SCN-03): prefilled from the assignment, editable, remembered per event. */}
      {eventId !== null && account.kind !== "signed_out" && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-fg-muted">Gate name</span>
          <input
            value={gate}
            onChange={(change) => changeGate(change.target.value)}
            placeholder="Puerta A"
            className="rounded-lg border border-line-strong bg-surface-3 px-3 py-3 text-sm text-fg placeholder:text-fg-muted"
          />
        </label>
      )}

      <ul className="divide-y divide-line rounded-xl border border-line bg-surface-1 px-4">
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
        <section className="flex flex-col gap-2 rounded-xl border border-warning bg-warning-soft p-4 text-sm text-fg">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold">{SCAN_GUIDE[guide].tabWarning.title}</p>
            <button
              type="button"
              onClick={() => setTabHintDismissed(true)}
              className="shrink-0 text-xs underline"
            >
              {guide === "es" ? "Ocultar" : "Hide"}
            </button>
          </div>
          <p>{SCAN_GUIDE[guide].tabWarning.body}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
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
        className="rounded-xl bg-accent px-4 py-4 text-lg font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Preparing…" : "Prepare for offline"}
      </button>
      {eventId === null && account.kind === "ok" && events.length > 0 && (
        <p className="-mt-2 text-xs text-fg-muted">Choose an event and name your gate first.</p>
      )}

      {message !== null && <p className="text-sm text-warning">{message}</p>}

      <p
        className={`rounded-xl border p-4 text-center text-lg font-bold ${ready ? "border-success bg-success-soft text-success" : "border-line bg-surface-2 text-fg-muted"}`}
        aria-live="polite"
      >
        {ready ? "Ready to work offline" : "Not ready for offline yet"}
      </p>

      {/* SCN-17's in-scanner half: the same guide the invite page shows, from the same source
          (`src/lib/scan-guide.ts`), closed by default and switchable ES/EN. */}
      <details className="rounded-xl border border-line bg-surface-1 p-4">
        <summary className="cursor-pointer text-sm font-semibold">{SCAN_GUIDE[guide].title}</summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex gap-2" role="group" aria-label="Language / Idioma">
            {(["es", "en"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setGuide(lang)}
                aria-pressed={guide === lang}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${guide === lang ? "bg-accent text-white" : "bg-surface-2 text-fg"}`}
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
  // 3.4 adds the sync surface (SyncState) to the same context: one home, no drift.
  const [ctx, setCtx] = useState<ScanCtx>({
    deviceId: "",
    email: null,
    eventId: null,
    gate: "",
    pack: { kind: "none" },
    sync: { pending: null, lastSync: null, conflicts: [], busy: false, error: null },
  });
  const update = useCallback((patch: Partial<ScanCtx>) => {
    setCtx((current) => ({ ...current, ...patch }));
  }, []);
  /** Merges a patch into ctx.sync without touching the rest of the context. */
  const updateSync = useCallback((patch: Partial<SyncState>) => {
    setCtx((current) => ({ ...current, sync: { ...current.sync, ...patch } }));
  }, []);

  // The lifted context as the sync cycle sees it: the cycle's ports are built once (stable
  // useCallback below), so they read the context through this ref, the ctxRef pattern the
  // Scan tab's camera loop already uses.
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  }, [ctx]);

  // The pack row reads IndexedDB (never the network), so an offline reload proves readiness.
  const refreshPack = useCallback((eventId: string): Promise<void> => {
    return readPack(eventId).then(
      (stored) => update({ pack: packStateOf(stored) }),
      () => update({ pack: { kind: "none" } }),
    );
  }, [update]);

  // One cycle at a time: the timer, the open sync, the Sync now press and the post-Prepare
  // kick all funnel through here, and a second entry while one runs would race the marks.
  const syncBusyRef = useRef(false);

  // SCN-14: undo owns synchronization exclusively until reconciliation finishes.
  const undoBusyRef = useRef(false);
  const [undoBusy, setUndoBusy] = useState(false);

  /** One sync cycle (DECISION 7): upload first, then the delta, then the merge, through the
   * engine's injected ports. The fetches reject on any HTTP failure (the door's 401/403/500
   * words included), and the engine leaves the queue untouched on every one of them. */
  const runSync = useCallback(async (forUndo = false): Promise<void> => {
    const current = ctxRef.current;
    if (syncBusyRef.current || (undoBusyRef.current && !forUndo)) return;
    // Nothing to send without an identity: the door would only answer not authenticated,
    // every 15 s, for nothing. The pending badge still counts what waits.
    if (current.deviceId === "" || current.email === null) return;
    syncBusyRef.current = true;
    updateSync({ busy: true, error: null });
    try {
      const report = await runSyncCycle({
        device: current.deviceId,
        currentEvent: current.eventId,
        gateOf: (event) =>
          event === ctxRef.current.eventId ? ctxRef.current.gate : storageGet(gateKey(event)) ?? "",
        unsynced: () => unsyncedScans(),
        prepareUpload: (ids) => prepareUpload(ids),
        upload: async (event, gate, rows, pending) => {
          const response = await fetch("/api/scan/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            // 3.5: the phone states its pending count for THIS event — the server never
            // guesses it (RPT-10 reads the report back on the dashboard's devices panel).
            body: JSON.stringify({ event, device: ctxRef.current.deviceId, gate, scans: rows, pending }),
          });
          if (!response.ok) throw new Error(`sync failed (${response.status})`);
          return response.text();
        },
        delta: async (event, since) => {
          const params = new URLSearchParams({ event });
          if (since !== null) params.set("since", since);
          const response = await fetch(`/api/scan/delta?${params.toString()}`);
          if (!response.ok) throw new Error(`delta failed (${response.status})`);
          return response.text();
        },
        packText: async (event) => (await readPack(event))?.text ?? null,
        refreshPack: async (event) => {
          const response = await fetch(`/api/scan/pack?event=${encodeURIComponent(event)}`, { cache: "no-store" });
          if (!response.ok) throw new Error("event pack refresh failed");
          return response.text();
        },
        savePack: (event, text) => savePack(event, text),
        markSynced: (ids, at) => markSynced(ids, at),
      });
      const previous = ctxRef.current;
      updateSync({
        pending: report.pending,
        lastSync: report.lastSync ?? previous.sync.lastSync,
        // Conflicts accumulate for the visit: the door's alert stays open until a human
        // resolves it, and the banner must not blink away on a quiet tick.
        conflicts: mergeConflicts(
          previous.sync.conflicts,
          resolveConflicts(report.conflicts, previous.pack.kind === "ok" ? previous.pack.parsed : null),
        ),
        error: report.failed > 0 ? "Sync failed. Retrying automatically." : null,
      });
      if (report.lastSync !== null) storageSet(LAST_SYNC_KEY, report.lastSync);
      // The Scan tab's ladder must SEE the merged pack: refresh the context's pack for the
      // event the phone is working, so the phone's own just-marked rows are counted from
      // the pack and not from a stale world.
      if (ctxRef.current.eventId !== null && report.merged.includes(ctxRef.current.eventId)) {
        await refreshPack(ctxRef.current.eventId);
      }
    } catch {
      updateSync({ error: "Sync failed. Retrying automatically." });
    } finally {
      syncBusyRef.current = false;
      updateSync({ busy: false });
    }
  }, [updateSync, refreshPack]);

  // SCN-14: synchronize the original admission before requesting its reversal.
  // The server owns authorization and timing; the client never restores entries
  // optimistically or edits the original scan record.
  const undoAdmission = useCallback(async (row: ScanRecord): Promise<EventPack> => {
    const current = ctxRef.current;
    const event = current.eventId;
    const device = current.deviceId;
    const age = Date.now() - row.scannedAt;
    if (!navigator.onLine || event === null || device === "" || current.email === null || !current.undoEventIds?.includes(event)) {
      throw new Error("Undo requires an online supervisor session.");
    }
    if (row.eventId !== event || row.deviceId !== device || row.ticketId === null || row.entries <= 0 || (row.outcome !== "admitted" && row.outcome !== "manual_admitted") || !Number.isSafeInteger(age) || age < 0 || age >= UNDO_WINDOW_MS) {
      throw new Error("This admission is no longer eligible for undo.");
    }
    if (undoBusyRef.current || syncBusyRef.current) {
      throw new Error("Synchronization is busy. Try again before the undo window closes.");
    }
    undoBusyRef.current = true;
    setUndoBusy(true);
    let requested = false;
    try {
      await runSync(true);
      const stored = await readPack(event);
      const before = stored === null || stored === undefined ? null : readEventPack(stored.text);
      if (before === null || before.version !== 2 || before.event.id !== event || !before.scans.some((scan) => scan.id === row.id && scan.ticket === row.ticketId && scan.entries === row.entries)) {
        throw new Error("The admission has not been confirmed by synchronization.");
      }
      if (ctxRef.current.eventId !== event || ctxRef.current.deviceId !== device || Date.now() - row.scannedAt >= UNDO_WINDOW_MS) {
        throw new Error("The undo window closed or the scanner context changed.");
      }
      requested = true;
      const response = await fetch("/api/scan/undo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ event, device, scan: row.id }),
      });
      if (!response.ok) throw new Error(`Undo was not confirmed (${response.status}).`);
      const answer = readUndoAnswer(await response.json(), row.id, row.entries);
      if (answer === null) throw new Error("Invalid undo response.");
      const packResponse = await fetch(`/api/scan/pack?event=${encodeURIComponent(event)}`, { cache: "no-store" });
      if (!packResponse.ok) throw new Error("Undo reconciliation failed.");
      const text = await packResponse.text();
      const after = readEventPack(text);
      if (after === null || after.version !== 2 || after.event.id !== event || Date.parse(after.createdAt) < Date.parse(before.createdAt) || !after.reversals?.some((reversal) => reversal.id === answer.id && reversal.scanId === row.id && Date.parse(reversal.at) === Date.parse(answer.at)) || !after.scans.some((scan) => scan.id === row.id && scan.ticket === row.ticketId && scan.entries === row.entries)) {
        throw new Error("The reversal is missing from the authoritative event pack.");
      }
      await savePack(event, text);
      if (ctxRef.current.eventId !== event) throw new Error("Scanner event changed during undo.");
      await refreshPack(event);
      return after;
    } catch (error) {
      // A network failure after POST is ambiguous: the server may have committed.
      // Reconcile instead of inventing a local reversal or claiming success.
      if (requested) await runSync(true);
      throw error;
    } finally {
      undoBusyRef.current = false;
      setUndoBusy(false);
    }
  }, [runSync, refreshPack]);

  const syncRef = useRef(runSync);
  useEffect(() => {
    syncRef.current = runSync;
  }, [runSync]);
  const syncNow = useCallback(() => {
    void syncRef.current();
  }, []);

  // §6.4's poll: while online and the tab is open, one cycle every ~15 s — idempotency makes
  // every tick free, and connectivity returning is caught by the next tick at worst.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (navigator.onLine) void syncRef.current();
    }, SYNC_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  // A sync on open (DECISION 7), once the identity is known: the device id from its microtask,
  // the e-mail from the account fetch. Also the pending badge's opening read (SCN-20 — the
  // badge counts even signed out) and the remembered last-sync clock.
  const openedRef = useRef(false);
  useEffect(() => {
    void unsyncedScans().then(
      (rows) => updateSync({ pending: rows.length }),
      () => undefined,
    );
  }, [updateSync]);
  useEffect(() => {
    if (openedRef.current) return;
    if (ctx.email === null || ctx.deviceId === "") return;
    openedRef.current = true;
    void syncRef.current();
  }, [ctx.email, ctx.deviceId]);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const remembered = storageGet(LAST_SYNC_KEY);
      if (remembered !== null) updateSync({ lastSync: remembered });
    });
    return () => {
      active = false;
    };
  }, [updateSync]);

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

  function switchTab(id: "setup" | "scan") {
    if (undoBusyRef.current) return;
    setTab(id);
    // The badge's cheap refresh on the switch: scans written on the other tab are counted
    // the moment staff look. State moves inside the promise callback, the house rule.
    void unsyncedScans().then(
      (rows) => updateSync({ pending: rows.length }),
      () => undefined,
    );
  }

  const pendingBadge = ctx.sync.pending !== null && ctx.sync.pending > 0 ? ctx.sync.pending : null;

  return (
    // The Daylight scope and the page color (UI redesign, rollout step 8) sit on a wrapper as
    // wide and as tall as the screen: <main> is a narrow column, and the page behind it must be
    // the theme's too. TEMPORARY like the class itself: when the last area of the product is
    // migrated the scope moves to :root. No font class: the scanner keeps the system font.
    <div className="theme-app min-h-dvh bg-page text-fg">
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Scanner</h1>
        {/* The theme toggle lives here, in the chrome, and never on a result screen. */}
        <div className="flex items-center gap-1">
        <ScanThemeToggle />
        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${online ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
        >
          {online ? "Online" : "Offline"}
        </span>
        </div>
      </header>

      <div className="flex gap-2" role="tablist">
        {(["setup", "scan"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            disabled={undoBusy}
            onClick={() => switchTab(id)}
            className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold ${tab === id ? "bg-accent text-white" : "bg-surface-2 text-fg"}`}
          >
            {id === "setup" ? "Setup" : "Scan"}
            {pendingBadge !== null && <PendingBadge pending={pendingBadge} />}
          </button>
        ))}
      </div>

      {/* Both stay mounted so the camera and the checklist keep their state when switching. */}
      <div hidden={tab !== "setup"}>
        <SetupPanel ctx={ctx} update={update} refreshPack={refreshPack} syncNow={syncNow} />
      </div>
      <div hidden={tab !== "scan"}>
        <ScanView ctx={ctx} undoAdmission={undoAdmission} undoBusy={undoBusy} />
      </div>
    </main>
    </div>
  );
}
