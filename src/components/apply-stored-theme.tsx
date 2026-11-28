"use client";

// Applies a stored theme choice on a page whose document is built in the browser.
//
// The layout's small script does this before the first paint on every ordinary page. But when a
// page calls notFound(), Next answers with an empty document (<html id="__next_error__">) and
// React draws the layout and the not-found page in the browser, where a <script> written by a
// component is never run. Without this, a person who chose the dark theme would get the 404 in
// their device's theme, with the toggle saying "Auto".
//
// A layout effect runs after React has written the page and before the browser paints it, so
// the other theme is never shown. It draws nothing.

import { useLayoutEffect } from "react";
import { applyStoredTheme } from "@/lib/theme-store";

export function ApplyStoredTheme() {
  useLayoutEffect(applyStoredTheme, []);
  return null;
}
