// usePrefersReducedMotion (UX-03), step 1.13 Part 3.1.1: the one small hook the motion pieces
// share. It holds nothing about numbers or groups: it only answers "has the visitor asked for
// reduced motion?". It listens to changes while the page is open (the visitor can flip the
// system setting at any time).
//
// The SERVER snapshot is true (reduced). So the server render and the first client render both
// show the FINAL state (the real number, the group in place): nothing flashes and nothing
// mismatches on hydration. The motion starts only after hydration, and only if the real answer
// turns out to be "no preference". It needs no directive of its own: it is only ever called from
// a client component, and it touches the browser only inside the two functions React calls
// there (never during a server render).

import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(onChange: () => void): () => void {
  const list = window.matchMedia(QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

function getSnapshot(): boolean {
  return window.matchMedia(QUERY).matches;
}

function getServerSnapshot(): boolean {
  return true;
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
