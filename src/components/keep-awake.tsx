"use client";

import { useEffect } from "react";

// The ticket page's screen keeper (step 2.7, DLV-02, UX-07's "raises screen brightness where the
// browser allows"): while this component is mounted the screen does not sleep, so the QR is still
// glowing when the buyer reaches the door. The Wake Lock API is the only door browsers open for
// this (no brightness control exists on the web), and it is not everywhere — where it is missing
// the component is a no-op and the page is exactly the same: the lock is a courtesy, never a
// promise, so no message tells anybody and no error is surfaced. The browser itself releases the
// lock when the page is hidden, so the visibilitychange handler re-requests it on the way back —
// the scanner page taught the pattern.
export function KeepAwake() {
  useEffect(() => {
    const wakeLock = (
      navigator as unknown as {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    if (wakeLock === undefined) return;

    let lock: { release: () => Promise<void> } | null = null;
    const request = (): void => {
      void wakeLock.request("screen").then(
        (held) => {
          lock = held;
        },
        () => undefined, // refused (low battery, iframe, unsupported): the page stands
      );
    };
    request();
    const onVisibility = (): void => {
      if (document.hidden) {
        void lock?.release().catch(() => undefined);
        lock = null;
      } else {
        request();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      void lock?.release().catch(() => undefined);
      lock = null;
    };
  }, []);
  return null;
}
