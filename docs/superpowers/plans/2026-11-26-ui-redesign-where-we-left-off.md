# Daylight UI redesign — where the last session stopped

Date: 2026-11-26

> **Paused (2026-11-26).** The owner stopped the redesign. Do not start rollout step 3 or any later visual step until they ask to resume. Product work continues from `requirements.md` section 0, at step 6.1.

Read this before writing any more UI. The specs and the foundation plan are still the source of truth for how to build; this file only says what is already on `main` and what to do next.

## Saved state

- Repo that has the work: https://github.com/aLEK6-exe/Smart-Entry (`smart-entry` remote).
- `main` is `cbba331` ("Merge remote main into the Daylight redesign"). That commit's tree is the redesign. The feature commit under it is `e91573f`.
- Branch `ui-redesign` is at `e91573f` and was pushed. It does not contain the merge commit; the content is the same.
- `origin` (`xinfLive/smartentry`) and `codex` (`aLEK6-exe/smartentry`) were not updated. Do not push to them unless the owner asks.
- Do not force-push.
- Scratch files at the repo root are untracked on purpose (`.playwright-cli/`, `Proyecto.zip`, `public.zip`, `*.yaml` snapshots, `bridge-test.txt`, `local-bridge-test.txt`, `opencode.jsonc`). Stage with `git add -- src messages docs requirements.md supabase`. Never `git add -A` or `git add .`.
- This machine is Windows PowerShell. `git commit -m "message"` works. A bash heredoc does not.

## What is done

Rollout steps 1 and 2 of `docs/superpowers/specs/2026-11-26-ui-redesign-daylight-design.md` are implemented. Tasks 1–12 of `2026-11-26-ui-redesign-foundation-and-reference-page.md` are done. Do not rebuild them.

On disk that means:

- Design tokens, light/dark/legacy theme, no-flash script, and the theme toggle.
- Shared Daylight components (button, badge, field, surface, page header, stat card, empty state, banner, data table, sales chart, progress dial, nav link, tabs, app shell, locale switch, icons).
- Organization shell: sidebar on desktop, bottom tabs on phone. Content opts into Daylight only through `MigratedScope`.
- Events list at `/dashboard/[orgSlug]` and the event overview at `/dashboard/[orgSlug]/events/[eventId]`, including the event tab bar.
- `isMigratedRoute` in `src/app/[locale]/dashboard/[orgSlug]/migrated-routes.ts` returns true only for the organization root and an event overview (not `/events/new`, not an event's subpages). Unmigrated pages still render the old dark look inside the new shell. That is temporary. When every page is migrated, delete `migrated-routes.ts` and `migrated-scope.tsx` and move the tokens to `:root`.

Verified on this tree before the commit: `npm run check` (0 errors, 4 pre-existing warnings, 2281 tests) and `npm run e2e` (7 passed). The visual pass used a local-only draft event with no sales, so charts with real rows, covers, the alert banner, and non-owner roles were covered by unit tests, not by the browser.

The owner approved the specs ("looks good"), then asked to merge before a separate review of the built pages because they ran out of credits. Task 12's "stop and wait for review" already happened as a merge. Do not revert `main` to wait for that review.

## What to do next

Paused. When the owner asks to resume, start at **rollout step 3**: `docs/superpowers/specs/2026-11-26-org-wide-pages-design.md`.

Already landed from that spec, and nothing else:

- `supabase/migrations/20261215120000_org_analytics.sql` (`public.get_org_analytics`)
- `supabase/tests/database/org_analytics.test.sql`

`npm run db:test` was **not** run after those files appeared. Run it on the local Supabase stack before building the pages. If it fails, fix the function before any UI depends on it.

Not built yet, all in that spec:

- Move the events list from `/dashboard/[orgSlug]` to `/dashboard/[orgSlug]/events`, and point the shell's Events link there.
- Overview at the organization root, plus cross-event Orders, Tickets, and Analytics.
- Phone bar: Overview, Events, Orders, and "More".
- Redirects for roles that cannot see Overview (payment reviewer to Orders, promoter and door staff to Events).
- Remove the `requirements.md` §1.3 non-goal "cross-event and organization-level analytics", and add the §3.1 rows the spec names. That edit was intentionally not done in the visual plan.

Then continue the visual spec in order: organizer pages, buyer pages (delete `gradient-accent`, `glow-accent`, atmosphere, and `AmbientGlow` only once nothing uses them), public pages (this is why `http://localhost:3000/` is still the old UI), platform admin, scanner (result colors stay the fixed green/red/amber), emails.

Each step ends with `npm run check` and a visual check in both themes at 360 px and 1280 px. Add the new routes to `isMigratedRoute` as they migrate.

## Left as-is on the reference screens

- The phone header menu can sit on top of the event title. It stays inside a 390 px viewport.
- An empty events list shows "New event" twice: once in the header and once in the empty state.
- Event subpages still show their old heading and back link under the new tabs, until those pages are migrated.
- A hydration warning in the Cursor browser overlay comes from `data-cursor-ref` attributes the browser tool injects. It is not an app bug.

## Local test data

Only in the local database, safe to delete if the owner asks: user `redesign-check@example.test`, organization "Redesign Check" (`redesign-check`), draft event "Neon Nights" (`370f57f0-151e-4c74-bd12-3dff67d9ec4b`). Sign-in is email OTP; the code arrives in Mailpit at `http://127.0.0.1:54324`. Do not query membership emails from the database.
