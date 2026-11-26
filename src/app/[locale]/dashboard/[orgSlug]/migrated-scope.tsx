"use client";

// MigratedScope is a client component because only the browser knows which page is showing
// below a layout: a layout does not re-render on navigation.
//
// It wraps the content area of the dashboard shell. A migrated page gets the Daylight scope
// (.theme-app, the page background, the body font); a page that is not migrated yet gets
// nothing, so it keeps the legacy dark values it was written for. TEMPORARY, like
// migrated-routes.ts.

import { useSelectedLayoutSegments } from "next/navigation";
import { isMigratedRoute } from "./migrated-routes";

export function MigratedScope({ children }: { children: React.ReactNode }) {
  const segments = useSelectedLayoutSegments();
  return (
    <div
      className={
        isMigratedRoute(segments)
          ? "theme-app flex min-h-full flex-1 flex-col bg-page font-body text-fg"
          : "flex flex-1 flex-col"
      }
    >
      {children}
    </div>
  );
}
