"use client";

// Scanner shell: Scan tab (B2: camera) and Setup tab (B1: install and offline readiness).
// Keep CACHE_NAME in sync with public/scan-sw.js.

import { useEffect, useState, useSyncExternalStore } from "react";
import { ScanView } from "./scan-view";

const CACHE_NAME = "scan-shell-v1";
const MB = 1024 * 1024;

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

function SetupPanel() {
  const standalone = useSyncExternalStore(subscribeStandalone, isStandalone, () => false);
  const secure = useSyncExternalStore(
    subscribeNothing,
    () => window.isSecureContext,
    () => true,
  );

  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
      setMessage(
        failed === 0
          ? `Cached ${urls.length} files.`
          : `Cached ${urls.length - failed} of ${urls.length} files. ${failed} failed: check your connection and try again.`,
      );
    } catch (error) {
      setMessage(`Prepare failed: ${error instanceof Error ? error.message : "unknown"}`);
    } finally {
      setStatus(await readStatus());
      setBusy(false);
    }
  }

  const filesOk = status !== null && status.shellCached && status.cachedFiles >= 3 && status.missingFiles === 0;
  const ready = status !== null && status.swControlling && filesOk;

  return (
    <div className="flex flex-col gap-4">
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
      </ul>

      <button
        type="button"
        onClick={() => void prepare()}
        disabled={busy}
        className="rounded-xl bg-violet-600 px-4 py-4 text-lg font-semibold disabled:opacity-50"
      >
        {busy ? "Preparing…" : "Prepare for offline"}
      </button>

      {message !== null && <p className="text-sm text-amber-300">{message}</p>}

      <p
        className={`rounded-xl p-4 text-center text-lg font-bold ${ready ? "bg-green-700" : "bg-white/10"}`}
        aria-live="polite"
      >
        {ready ? "Ready to work offline" : "Not ready for offline yet"}
      </p>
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
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? "bg-violet-600" : "bg-white/10"}`}
          >
            {id === "setup" ? "Setup" : "Scan"}
          </button>
        ))}
      </div>

      {/* Both stay mounted so the camera and the checklist keep their state when switching. */}
      <div hidden={tab !== "setup"}>
        <SetupPanel />
      </div>
      <div hidden={tab !== "scan"}>
        <ScanView />
      </div>
    </main>
  );
}
