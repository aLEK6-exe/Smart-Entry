# Daylight UI redesign — where the last session stopped

Date: 2026-11-26

> **Resumed (2026-11-27).** The owner asked to continue the redesign. Rollout steps 3 (the organization-wide pages), 4 (the organizer pages), 5 (the buyer pages) and 6 (the public pages, and the deletion of the retired look) are built and checked. The next step is **rollout step 7: platform admin**.

Read this before writing any more UI. The specs and the foundation plan are still the source of truth for how to build; this file only says what is already on `main` and what to do next.

## Saved state

- Repo that has the work: https://github.com/aLEK6-exe/Smart-Entry (`smart-entry` remote).
- `main` contains the redesign: `cbba331` ("Merge remote main into the Daylight redesign") is in its history, with later product commits on top. The feature commit under the merge is `e91573f`.
- Branch `ui-redesign` is at `e91573f` and was pushed. It does not contain the merge commit; the content is the same.
- `origin` (`xinfLive/smartentry`) and `codex` (`aLEK6-exe/smartentry`) were not updated. Do not push to them unless the owner asks.
- Do not force-push.
- Scratch files at the repo root are untracked on purpose (`.playwright-cli/`, `Proyecto.zip`, `public.zip`, `*.yaml` snapshots, `bridge-test.txt`, `local-bridge-test.txt`, `opencode.jsonc`). Stage with `git add -- src messages docs requirements.md supabase`. Never `git add -A` or `git add .`.
- This machine is Windows PowerShell. `git commit -m "message"` works. A bash heredoc does not.

## What is done

Rollout steps 1 to 6 of `docs/superpowers/specs/2026-11-26-ui-redesign-daylight-design.md` are implemented. Tasks 1–12 of `2026-11-26-ui-redesign-foundation-and-reference-page.md` are done, and so is `docs/superpowers/specs/2026-11-26-org-wide-pages-design.md`. Do not rebuild them.

On disk that means:

- Design tokens, light/dark/legacy theme, no-flash script, and the theme toggle.
- Shared Daylight components (button, badge, field, surface, page header, stat card, empty state, banner, data table, sales chart, progress dial, nav link, tabs, app shell, locale switch, icons).
- Organization shell: sidebar on desktop, bottom tabs on phone. Every page under it is Daylight: the organization's layout puts `.theme-app` on the content area, once.
- Events list at `/dashboard/[orgSlug]/events` (moved there in step 3) and the event overview at `/dashboard/[orgSlug]/events/[eventId]`, including the event tab bar.
- Step 3, the organization-wide pages: Overview at `/dashboard/[orgSlug]`, and cross-event Orders (`/orders`), Tickets (`/tickets`) and Analytics (`/analytics`). Overview, Tickets and Analytics read `get_org_analytics` through `org-analytics.ts`; Orders reads `orders` under row-level security through `org-orders.ts`. All four are read-only.
- The organization root redirects a member without `view_analytics`: a payment reviewer to Orders, a promoter or door staff member to Events (`org-home.ts`).
- Phone bar: Overview, Events, Orders and "More" (`src/components/ui/more-menu.tsx` holds the rest).
- Two scroll cues for phones, asked for by the owner after step 5. On the event page and the one-type page the Buy button sticks to the bottom of the screen until the buyer scrolls to its own place under the tickets, and carries the price ("Buy · From $25.00"); it is one button and plain CSS (`e/[slug]/buy-bar.tsx`). In the dashboard, what scrolls under the phone's tab bar fades out instead of being cut (`AppShell`). `AppShell` now takes the content's scope through `contentClassName`, so the room it leaves above the tab bar wears the page's color: before, the end of every dashboard page on a phone showed a strip of the old black background there.
- `requirements.md`: the §1.3 non-goal is removed, RPT-11 to RPT-14 are in §5.10, and §3.1 has the new row and note.
- Step 4, the organizer pages, all rebuilt on the shared components with no change to what they do: new event, team, organization settings, the organization picker at `/dashboard` (it sits above the shell, so its own `<main>` carries `.theme-app`), and every tab of an event: Orders with its review controls, the comp/cash order form, Tickets, Analytics (the report), Commissions, Activity, My sales and Settings. The per-page back links, headings and link rows are gone; the event layout's header and tabs replace them.
- `migrated-routes.ts`, its test and `migrated-scope.tsx` are deleted: nothing under the shell is unmigrated. The tokens still move to `:root` only when the last area of the product is migrated.
- New shared pieces from step 4: `textLinkClasses` (`src/components/ui/text-link.ts`) and `Badge`'s `outlined` prop.
- Step 5, the buyer pages: the event page, the one-type page, the checkout and its confirmation, the order page, "recover your orders" and the ticket. They share one frame (`BuyerShell` then; step 6 widened it into `SiteShell`, `src/components/site-shell.tsx`): a slim bar with the product's name and the theme toggle, one `max-w-xl` column, and the Daylight scope. The cover is the hero (edge to edge on a phone, a rounded card from `sm` up; a tinted tile with the calendar icon when the event has none). Cards are white `Surface`s, the sale notices are one component (`e/[slug]/sale-notice.tsx`), the order's status badge uses `orderStatusTone` like the organizer's lists (`orderBadgeTone` is deleted), and nothing on these pages uses cyan, the gradient, the atmosphere or `AmbientGlow` any more. The QR keeps its solid white tile in both themes.
- The 41 message keys step 4 left without a reader (the removed back links, and the "Saving…" labels the button's spinner replaced) are deleted from both message files.
- Step 6, the public pages: home, agenda, sign in and the team invitation. All four, and the six buyer pages, now sit in `SiteShell` (`src/components/site-shell.tsx`), which replaces `BuyerShell`: the Daylight scope and page background on the outermost element, a slim bar with the theme toggle, and one column whose width (`md`, `xl`, `6xl`) and layout (`centered`, `middle`, `flush`) the page picks. The home page is a landing section: the product's name, the tagline and the link to the agenda. The agenda keeps its brand override (`AGENDA_BRAND*`, passed as `--accent` and `--accent-2` on the shell and as the bar's brand), its filter is a card, and an event without a cover gets the tinted calendar tile. Sign in and the invitation are one narrow card in the middle of the screen, built on `Field`, `Input`, `Button` and `Banner`. Three more "…ing" labels the button's spinner replaced are deleted (`Auth.sending`, `Auth.verifying`, `Invite.accepting`).
- Step 6 also deleted the retired look, as section 1.3 of the spec asks: `gradient-accent`, `glow-accent`, `.atmosphere`, `.ambient-drift` and its keyframes, `--color-neon-cyan`, the `AmbientGlow` component and the `Badge`'s `cyan` tone, with their tests. Nothing in `src` names them any more. `--motion-ambient` stays as a token; only `design-tokens.test.ts` reads it now.
- `/spike/design` (dev only, `SPIKE_PAGES=1`) is rewritten for Daylight: the tokens of both themes side by side, 79 contrast pairs worked out from `globals.css` (all pass), and every shared component. It follows the theme toggle.
- `Icon` no longer adds its default `size-5` when the caller's class names a size, so an icon never carries two sizes.

Verified for steps 1 and 2 before their commit: `npm run check` (0 errors, 4 pre-existing warnings, 2281 tests) and `npm run e2e` (7 passed). That visual pass used a local-only draft event with no sales, so charts with real rows, covers, the alert banner, and non-owner roles were covered by unit tests, not by the browser.

Verified for step 3 on 2026-11-27: `npm run db:test` (42 files, 2301 tests, including `org_analytics.test.sql`), `npm run check` (0 errors, the same 4 warnings, 2323 tests), and a browser pass of the five organization pages in both themes at 360 px and 1280 px as owner, payment reviewer and promoter, with seeded sales in two currencies (see "Local test data"). That pass also proved the orders paging (50, then the remaining 46), both filters, the role redirects and the 404s against the real local stack. `npm run e2e` was not run for step 3.

Verified for step 4 on 2026-11-27: `npm run check` (0 errors, the same 4 warnings, 2342 tests), and a browser pass of every organizer page in both themes at 360 px and 1280 px: 24 pages as owner (four of them in Spanish), the Orders tab as payment reviewer, My sales and Commissions as promoter, and the 404s each role must get. No page scrolls sideways and none has a class of the old look left. Form names, hidden inputs, actions, permission checks and data reads were compared file by file with the committed version and are unchanged, except the awaiting-review count on the Settings tab and the audit-permission check on the Orders tab, which only fed links that were removed. `npm run db:test` and `npm run e2e` were not run for step 4 (no database change).

Verified for step 5 on 2026-11-27: `npm run check` (0 errors, the same 4 warnings, 2349 tests), `npm run build` (the production build compiles; "recover your orders" is still prerendered), and the whole buyer flow in the browser on the local stack, in both themes at 360 px and 1280 px: the event page with and without a cover, a cancelled and an ended event, a draft's 404, the one-type page, the checkout with a refused and an accepted order, the confirmation, the order page while pending, with a proof sent, approved, rejected and voided, the ticket valid and voided, and "recover your orders". No page scrolls sideways and none has a class of the old look left. That flow also exercised, for real this time, the organizer's approve, reject and void on the Orders tab, and the cover upload on the Settings tab. `npm run e2e` was not run: its two specs cover the home page and the scanner, which step 5 does not touch.

Verified for step 6 on 2026-11-27: `npm run check` (0 errors, the same 4 warnings, 2340 tests; fewer than step 5 because the tests of the deleted look went with it), `npm run build`, `npm run e2e` (7 passed, on Playwright's own Chromium), and a browser pass in both themes at 360 px and 1280 px of: the home page in Spanish and English, the agenda in both languages and with a filter that matches nothing, sign in at the email step, the code step and after a wrong code, the invitation signed out (it sends to sign in and keeps where to come back), signed in, and with the scanner guide open, and `/spike/design`. Each has one `h1` and the theme toggle, and none scrolls sideways. A full sign-in through the new form (email, code from Mailpit, landing on the dashboard) was done as the test promoter with no saved session. Not checked in the browser: accepting an invitation. After the dev server was restarted for the end-to-end run, Team and New event were reloaded; the event tabs were not, and rest on the type-check and the build.

Not seen in the browser in step 4, because seeing them means changing the shared test data: the success state of approve, reject, void, extend, reopen, resend and reassign on the Orders tab; publish, close sales and cancel on the Settings tab; acknowledge and resolve on an alert. Their confirm steps and validation errors were opened and cancelled.

The owner approved the specs ("looks good"), then asked to merge before a separate review of the built pages because they ran out of credits. Task 12's "stop and wait for review" already happened as a merge. Do not revert `main` to wait for that review.

## What to do next

Start **rollout step 7: platform admin** (section 7 of the Daylight spec): the pages under `src/app/[locale]/admin`. Then the scanner (step 8; result colors stay the fixed green/red/amber, and it includes the end-to-end offline test), then emails (step 9).

When the last area is migrated, the `.theme-app` blocks of `globals.css` move to `:root` and the old dark values at the top go. Two things read those old values on purpose and must be dealt with then: the share preview image (`src/lib/og-card.ts`, whose test compares six of its colors with them) and the scanner guide's `opacity-80` text (`src/components/scan-guide-view.tsx`, shared by the invitation page and the scanner, left for step 8).

`npm run e2e` covers the home page and the scanner, so run it for steps 7 to 9 too. It builds and serves on port 3000, so stop `npm run dev` first. Playwright's own Chromium is installed since step 6; the visual checks use the installed Edge.
Each step ends with `npm run check` and a visual check in both themes at 360 px and 1280 px. A migrated area outside the organization's shell puts `.theme-app` and the page background on its own outermost element, as `/dashboard` does.

## Found during step 4, fixed right after it

- **A select or checkbox snapped back after a form answered.** In a form wired with `<form action>`, React resets the form once the server action answers, and a controlled `<select>`, checkbox or radio went back to its default (what the page loaded with, or the first option) while the component's state kept what the person chose. The next save then sent what the control showed. The wiring was the same before the redesign, so it was not new.
- **The fix** is `useKeepChoicesOnReset` (`src/components/ui/use-keep-choices-on-reset.ts`): a ref for the `<form>` that writes down what its selects, checkboxes and radios show when the reset is announced and puts them back right after it. It is on the eight forms that needed it: new event, event details, sale settings, ticket type options, invite, member role, commission rule and order promoter. The checkout and the comp order form already had their own guard (hidden inputs plus a remount) and were left as they are. **Any new form with a controlled select, checkbox or radio and a server action needs this ref.**
- Checked in the browser: after a refused save on six of those forms each control still shows the choice; after a real save on the sale settings a second, untouched save stores the same values.
## Left as-is on the reference screens

- The phone header menu can sit on top of the event title. It stays inside a 390 px viewport.
- An empty events list shows "New event" twice: once in the header and once in the empty state.
- Event subpages still show their old heading and back link under the new tabs, until those pages are migrated.
- A hydration warning in the Cursor browser overlay comes from `data-cursor-ref` attributes the browser tool injects. It is not an app bug.
- On the organization Orders page at 1280 px the seven columns are tight: a long buyer email wraps inside its cell. References and totals never break.
- Totals use the currency code ("USD 150.00") and single prices the locale's symbol ("$50.00"), as on the per-event pages. Both can appear on the Overview.
- In a full-page screenshot the area under the sticky sidebar is black. It is the screenshot, not the page: the sidebar is as tall as the viewport and stays in place while scrolling.
- On an event's Settings tab the short cards (status, public link, agenda, cover) come first in the page's order and sit in the right column on desktop, so keyboard focus walks the right column before the forms on the left. On phone the order is the natural one.
- On the Orders tab the proof opens on a press ("View proof"), as before: the list downloads no proof file by itself.
- A 404 page logs a development-only console warning about a script tag (the no-flash theme script of the root layout). It predates step 4.
- The buyer pages have no per-event accent: the spec says event pages "keep" the organizer's accent color, but no page ever set one and an event has no such field. They wear the product's violet.
- The share preview image (`/api/og`, `src/lib/og-card.ts`) still has the old violet look. It is a picture for WhatsApp, not a page, and no rollout step names it. Since step 6 it owns the three colors of the retired page background (`CARD_OWN_COLORS`), which are no longer in `globals.css`. Whether to redesign it is the owner's call.
- The scanner guide on the invitation page keeps five `opacity-80` texts: the component is shared with the scanner and goes with step 8.
- The home page's bar has only the theme toggle (the name is the page's heading), and the public pages have no language switch, like the buyer pages.
- The bar on a buyer page shows the product's name as plain text and no language switch: the spec asks for the theme toggle there and nothing else.

## Local test data

Only in the local database, safe to delete if the owner asks. The database was restored empty on 2026-11-27, so the earlier `redesign-check@example.test` user and its draft event no longer exist.

- Organization "Redesign Check" (`redesign-check`) with five events: Neon Nights (PYG, published), Sunset Rooftop Sessions (USD, published), Warehouse 001 (PYG, ended, with scans), Cancelled Fest (cancelled) and Draft Party (draft, no ticket types); 96 orders in a mix of statuses.
- Users: `redesign-owner@example.test` (owner), `redesign-reviewer@example.test` (payment reviewer), `redesign-promoter@example.test` (promoter).
- Added for step 4: a proof image (a made-up bank receipt, in the local `payment-proofs` bucket) on each of the 16 orders awaiting review; reviews, hold deadlines and reject reasons; a 10% commission rule for the promoter, with 17 Neon Nights orders credited to them and 6 commissions; a comp, a cash, a voided and an expired order on Neon Nights; on Warehouse 001 two devices, 24 scans of every result and two over-admission alerts (one open, one acknowledged); 17 audit entries; two pending invitations; three e-mail log rows.
- Made through the app while checking step 4: one comp order on Sunset Rooftop Sessions (reference `1FDZ2XD9`), and audit entries on Draft Party from ticket types and a cover that were created and removed again.
- Made through the app while checking step 5: bank details on the test organization; a cover image (a made-up poster) on Sunset Rooftop Sessions; and two orders on that event by "Step Five Buyer A" (reference `KRHDVSJV`: approved, then voided) and "Step Five Buyer B" (`PTX55899`: rejected), each with a proof.
- Made through the app while checking step 6: Neon Nights and Sunset Rooftop Sessions are listed in the public agenda; one more pending invitation link on the test organization (nobody accepted it); and two sign-in codes requested for `step6-visitor@example.test`, which never signed in.

Sign-in is email OTP; the code arrives in Mailpit at `http://127.0.0.1:54324`. Do not query membership emails from the database.