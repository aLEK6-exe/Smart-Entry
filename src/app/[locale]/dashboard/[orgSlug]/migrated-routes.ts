// Which pages under /dashboard/[orgSlug] already wear the Daylight look (UI redesign). The
// segments are the ones below the organization's layout: [] is the events list,
// ["events", id] an event's overview, ["events", id, "orders"] its orders page.
//
// TEMPORARY: each rollout step adds its pages here. When every page is migrated this file and
// migrated-scope.tsx are deleted and the scope moves to :root.

export function isMigratedRoute(segments: readonly string[]): boolean {
  if (segments.length === 0) return true;
  return segments.length === 2 && segments[0] === "events" && segments[1] !== "new";
}
