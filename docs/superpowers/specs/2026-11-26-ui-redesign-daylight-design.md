# UI redesign: Daylight theme and dashboard shell

Date: 2026-11-26

> **Status (2026-11-27):** All nine steps are built and checked, and the tokens are on the root as section 1.1 describes (the temporary `.theme-app` scope of the rollout is gone). Step 6 also deleted the retired look of section 1.3 (the agenda still wore it, so step 5 could not). The owner then asked for a real 404 page; that is the next task. See `docs/superpowers/plans/2026-11-26-ui-redesign-where-we-left-off.md`.
Branch: `ui-redesign` (starts from checkpoint commit `908f086` on `main`)
Companion spec: `2026-11-26-org-wide-pages-design.md` (the four organization-level pages)

## Goal

Replace the current look of the whole product with the "Daylight" direction the owner chose from
twelve mockups, and reorganize the organizer dashboards around a shared navigation shell so they
are easy to scan and to move through.

The reference mockup is `theme-12-daylight-light-mode.jpg`: a warm off-white page, white cards
with soft shadows, a violet primary accent, a left sidebar on desktop and a bottom tab bar on
phone.

## Decisions taken with the owner

| Topic | Decision |
|---|---|
| Theme | Daylight (light). A dark mode exists as a neutral charcoal version of the same layout. |
| Default theme | Follows the device's setting. A toggle overrides it and is remembered on that device. |
| Navigation | Sidebar on desktop, bottom tab bar on phone, tabs inside each event. |
| Scope | Organizer dashboards, buyer pages, home, agenda, login, invite, platform admin, scanner, emails. |
| Event overview | Balanced: sales, payments awaiting review and check-ins side by side. |
| Density | Balanced: cards for summaries, tables for lists. |
| Scanner | Follows the toggle. Result colors stay fixed. |
| Charts | Hand-written SVG components. No charting library. |
| Rollout | Foundation, then one reference page for the owner's review, then area by area. |

## What does not change

- No database, permission or business-rule change in this spec. Every page keeps its own
  authentication and permission checks exactly as they are today.
- No URL changes. (The companion spec moves the events list; this one does not.)
- The scanner's result colors (`--color-scan-ok`, `--color-scan-fail`, `--color-scan-warn` and
  their `-on` pairs) are identical in both themes and are never derived from the accent.
- The QR code stays on a solid white card with a quiet zone, never tinted or inverted (UX-07).
- Event pages keep taking the organizer's accent color through the `--accent` override (UX-06),
  and the agenda keeps its brand override (`AGENDA_BRAND*`).
- The scanner keeps loading no web fonts.

## 1. Theme system

### 1.1 Mechanism

- `globals.css` stays the only file where a color, radius, shadow or duration is written.
- Every color token has a light value and a dark value. Light values live on `:root`. Dark values
  apply when `<html data-theme="dark">` is set, or when no `data-theme` is set and the device
  prefers dark (`prefers-color-scheme: dark`).
- `@theme inline` maps the Tailwind color utilities (`bg-surface-1`, `text-fg`, and so on) to the
  CSS variables, so a utility follows the active theme with no `dark:` prefix in components.
- `color-scheme` is set to match the active theme so native controls and scrollbars follow.
- The user's choice has three states: system (default, nothing stored), light, dark. It is stored
  in `localStorage`. A small inline script in the `<head>` of both root layouts
  (`src/app/[locale]/layout.tsx` and `src/app/scan/layout.tsx`) sets `data-theme` before first
  paint, so there is no flash and public pages stay statically renderable. The project has no
  Content Security Policy today, so an inline script is allowed.
- `ThemeToggle` is a small client component: it cycles system, light, dark, writes
  `localStorage`, and sets `data-theme`. It lives in the sidebar's account area on dashboards, in
  the header on public and buyer pages, and in the scanner's existing chrome, never on the scan
  result screen.
- The `theme-color` meta has one value per `prefers-color-scheme`, and the script and the toggle
  update it when the stored choice overrides the device.

### 1.1.1 Scope during the rollout

Pages are migrated over several steps, and an unmigrated page uses dark-only classes that are
unreadable on a light background. So until the last page is migrated:

- `:root` keeps today's dark values (the "legacy scope"), and also defines every new token name
  with its dark value, so an updated shared component still renders correctly on an unmigrated
  page.
- The new light and dark values are declared on a `.theme-app` class. A migrated area puts that
  class on its outermost element (the dashboard shell's layout, a migrated page's `<main>`),
  together with the page background.
- When the last page is migrated, the `.theme-app` declarations move to `:root`, the legacy
  values are deleted, and the class is removed. Sections 1.1 and 1.2 describe that final state.

### 1.2 Tokens

Starting values. `design-tokens.test.ts` is the authority: a value that fails a contrast check is
adjusted, the check is not relaxed.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--page` | `#faf8f5` | `#121214` | Page background |
| `--surface-1` | `#ffffff` | `#1a1a1e` | Cards and panels |
| `--surface-2` | `#f4f1ec` | `#232328` | Inset areas: table headers, tiles inside a card |
| `--surface-3` | `#ffffff` | `#2d2d33` | Raised: fields, menus, popovers |
| `--fg` | `#1c1523` | `#f2f2f4` | Text |
| `--fg-muted` | `#5f566b` | `#a6a6b0` | Secondary text |
| `--line` | `#e7e2dc` | `#2e2e35` | Decorative dividers |
| `--line-strong` | `#8a8194` | `#7a7a86` | Control borders (3:1) |
| `--accent` | `#7c3aed` | `#7c3aed` | Primary fill, white text on it |
| `--accent-2` | `#db2777` | `#db2777` | Secondary highlight |
| `--accent-text` | `#6d28d9` | `#a78bfa` | Accent-colored text, links, focus ring |
| `--accent-soft` | `#ede9fe` | `#2a2140` | Active navigation item, tinted badges |
| `--success` / `--success-soft` | `#166534` / `#dcfce7` | `#4ade80` / `#12301f` | Status text and its tinted fill |
| `--warning` / `--warning-soft` | `#92400e` / `#fef3c7` | `#fbbf24` / `#33270d` | Status text and its tinted fill |
| `--danger` / `--danger-soft` | `#b91c1c` / `#fee2e2` | `#f87171` / `#3a1618` | Status text and its tinted fill |
| `--info` / `--info-soft` | `#1d4ed8` / `#dbeafe` | `#60a5fa` / `#14243f` | Status text and its tinted fill |

Other tokens:

- Shadows: `--shadow-card` and `--shadow-raised`. Soft and layered in light; none in dark, where a
  `--line` border separates surfaces instead.
- Radii (`ui-sm`, `ui-md`, `ui-lg`), the easing and the three motion durations are unchanged.
- Scanner result colors are unchanged and declared once, outside both theme blocks.
- The legacy `--background` and `--foreground` variables and the `body` rule are replaced by
  `--page` and `--fg`, and the body uses `font-body`.

### 1.3 Retired

- `.atmosphere`, the `AmbientGlow` component and the `ambient-drift` keyframes.
- `gradient-accent` and `glow-accent`. The primary button becomes a solid `--accent` fill with
  white text.
- `--color-neon-cyan`. The focus ring uses `--accent-text`; the small progress bars that used
  cyan use `--accent`.

Each is deleted only when no file uses it any more, which the rollout below reached at the end of
the public pages (step 6): the agenda was the last page wearing them.

### 1.4 Fonts

Bricolage Grotesque (display) and Inter (body) stay, loaded in the locale layout as today. They
are applied to every page under `/[locale]` instead of only where a component opts in.

### 1.5 Contrast tests

`design-tokens.ts` learns to read the light and the dark token set separately. The test asserts,
for both themes:

- `--fg`, `--fg-muted`, `--accent-text` and the four status colors reach 4.5:1 on `--page`,
  `--surface-1`, `--surface-2` and `--surface-3`.
- Each status color reaches 4.5:1 on its own `-soft` fill.
- White reaches 4.5:1 on `--accent`.
- `--line-strong` and `--accent-text` (as focus ring) reach 3:1 on every surface.
- The scanner result colors are the same hex values in both themes and each `-on` color reaches
  4.5:1 on its fill.

## 2. Shared components

All in `src/components/ui/`, server components unless noted, each with one job.

Updated: `Button` (solid primary, same sizes and loading behavior), `Surface` (adds the card
shadow), `Badge` (status variants read the status tokens), `Field`, `Skeleton`.

New:

| Component | Job |
|---|---|
| `Icon` | One file of inline SVG icons used by navigation and cards. No icon dependency. |
| `AppShell` | The dashboard frame: sidebar on `lg` and up, bottom tab bar below. Takes the navigation items as props. |
| `NavLink` | One navigation item with icon, label, optional count badge and active state (client: reads the pathname). |
| `Tabs` | A row of link tabs with an active state and optional count; scrolls horizontally on phone (client: reads the pathname). |
| `PageHeader` | Title, optional subtitle, status badge and action buttons, one layout for every page. |
| `StatCard` | A labeled number with optional hint and action link. |
| `DataTable` | A table on desktop that becomes stacked cards on phone. |
| `EmptyState` | Title, sentence and optional action. |
| `Banner` | Info, warning and danger notices; replaces the ad hoc `text-amber-300` alerts. |
| `ThemeToggle` | Client component described in 1.1. |
| `SalesChart` | SVG area chart of entries sold per day, with an accessible text summary. |
| `ProgressRing` | SVG ring with a percentage, for check-in progress. |

Chart motion is CSS only, at most 300 ms, and absent under `prefers-reduced-motion`.

## 3. Dashboard structure

### 3.1 Shell

- `src/app/[locale]/dashboard/[orgSlug]/layout.tsx` renders `AppShell`. It reads the organization
  and the signed-in person's role to decide which navigation items to show. It is presentation
  only: it never replaces a page's own permission check, because a layout does not re-run on
  every navigation.
- Organization-level navigation in this spec: **Events**, **Team** (`manage_team`), **Settings**
  (`manage_organization`). The companion spec adds Overview, Orders, Tickets and Analytics.
- The top of the sidebar shows the organization's name and links back to `/dashboard`, where a
  person with several organizations picks one. The bottom shows the account e-mail, a language
  switch, the theme toggle and sign out. The language switch is new: a link that reopens the
  current page in the other locale. The product has no way to change language from the interface
  today.
- On phone the bottom tab bar shows the same items, with a "More" item when there are more than
  four. Touch targets are at least 44 px.

### 3.2 Event pages

- `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/layout.tsx` renders the event header
  (title, status badge, date in the event's timezone, "View public page") and the tabs:
  **Overview**, **Orders** (with the awaiting-review count), **Tickets**, **Analytics** (the
  existing report page), **Commissions**, **Audit**, **Settings** (the existing edit page).
- Each tab shows only for the roles that can open its page, using the same `can()` checks the
  pages use today. A promoter sees **My sales** instead.
- The per-page back links and link rows are removed; the shell and tabs replace them.

### 3.3 Events list (`/dashboard/[orgSlug]`)

A responsive grid of event cards (cover image when there is one, title, status badge, date,
awaiting-review count) with Upcoming and Past tabs and a "New event" button in the page header.
Promoters keep their personal link on each card. `loadOrgEvents` additionally selects
`cover_image_path`; nothing else about the read changes.

### 3.4 Event overview (the reference page)

Top to bottom:

1. Over-admission and stale-device banners, only when there is something to report.
2. Four `StatCard`s: approved revenue, entries sold against capacity, payments awaiting review
   with a Review link, and entries admitted.
3. `SalesChart` (two thirds of the width on desktop) beside `ProgressRing`.
4. The next payments to review (up to five, from the existing `loadReviewOrders`, only for people
   with `view_orders`) beside the devices panel.

It uses only data the page already loads, plus `loadReviewOrders`. Live refresh keeps working as
today.

### 3.5 Organization picker (`/dashboard`)

A centered page of organization cards with the role badge, and the create-organization form.
Behavior is unchanged.

## 4. Other areas

- **Organizer pages**: every remaining page under the shell is rebuilt from the shared
  components: new and edit event, tickets, orders and the comp-order form, my sales, analytics
  report, commissions, audit, team, settings.
- **Buyer pages** (event, ticket type, checkout, order, resend, ticket): Daylight layout, the
  cover image as the hero, the event's accent, the theme toggle in the header. The ticket card
  keeps its QR rules.
- **Public pages** (home, agenda, login, invite): Daylight layout. The home page becomes a real
  landing section with the product name, tagline and the agenda link.
- **Platform admin**: its own small shell (Organizations, Moderation) built from `AppShell`.
- **Scanner**: all hard-coded palette classes move to tokens so it follows the theme. The
  full-screen result, its icon, text and sound are untouched. No blur, shadow stacks or heavy
  effects are added (UX-04). `e2e/scanner-offline.spec.ts` must keep passing.
- **Emails** (`src/lib/mail/email-compose.ts`): the header becomes the Daylight violet with the
  product name, links and the main action become violet buttons, and the body stays light with
  dark text so mail apps that force dark or light colors still render it legibly. The existing
  email tests are updated to the new markup.
- **Spike pages**: `/spike/design` shows the tokens of both themes. The other spike pages only
  receive the token migration.

## 5. Text

New visible strings (navigation labels, tab names, theme toggle, empty states) are added to both
the Spanish and English message files in the same change. Spanish uses voseo, as the rest of the
product does.

## 6. Requirements changes

`requirements.md` is updated in the foundation step:

- UX-01: light and dark themes, following the device by default, with a toggle.
- UX-02: the token table above replaces "near-black surfaces"; gradient and glow are dropped.
- UX-04: the scanner follows the theme; result colors remain fixed.
- UX-11: emails use the violet header.
- Goal 9 and decision D14 are reworded from "dark-first" to the Daylight direction.

## 7. Rollout

Each step ends with `npm run check` passing and a visual check in both themes at 360 px and
1280 px wide.

1. **Foundation**: tokens, theme script and toggle, contrast tests, updated and new shared
   components, requirements update.
2. **Shell and reference page**: the two layouts, the events list and the event overview. Work
   stops here for the owner's review in the browser.
3. **Organization-wide pages**: the companion spec.
4. **Organizer pages**.
5. **Buyer pages**.
6. **Public pages**. The retired utilities and `AmbientGlow` are deleted here.
7. **Platform admin**.
8. **Scanner**, including the end-to-end offline test.
9. **Emails**.

The first implementation plan covers steps 1 and 2. Later steps are planned after the reference
page is approved, so changes requested at the review are cheap.

## 8. Risks

- **Mixed look during the rollout.** Until the last step, migrated pages are Daylight and
  unmigrated pages keep today's dark look (section 1.1.1). The product is usable throughout, but
  it is not consistent until the rollout ends, so the branch should not ship halfway.
- **Layouts and permissions.** The shell shows or hides links, nothing more. Every page keeps
  answering 404 to people who may not open it.
- **Scanner performance.** The scanner gets tokens, not effects, and keeps its system font.
