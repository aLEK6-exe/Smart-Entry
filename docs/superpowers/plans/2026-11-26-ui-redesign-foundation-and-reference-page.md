# UI Redesign: Foundation and Reference Page Implementation Plan

> **Status (2026-11-26):** Tasks 1–12 are done and on `main` (`cbba331`). Do not re-implement this plan. The rollout is paused; when it resumes, continue from `2026-11-26-ui-redesign-where-we-left-off.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Daylight theme system and shared components, then the dashboard shell, the events list and the event overview, and stop for the owner's review in the browser.

**Architecture:** Theme colors stay CSS variables in `src/app/globals.css`. Today's dark values remain on `:root`; a `.theme-app` class redeclares every color for light and for dark, so migrated areas opt in and unmigrated pages keep working. Shared components in `src/components/ui/` read only those tokens. Two new Next.js layouts provide the sidebar shell and the per-event header with tabs; a small client component decides per route whether the content area is migrated.

**Tech Stack:** Next.js 16.4 (App Router), React 19.3, Tailwind CSS 4, next-intl 4, Supabase, Vitest 5 (node environment, `.test.ts` only, components rendered with `react-dom/server`).

**Spec:** `docs/superpowers/specs/2026-11-26-ui-redesign-daylight-design.md`, rollout steps 1 and 2.

## Global Constraints

- **Read the Next.js docs first.** `AGENTS.md` requires reading the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code. For this plan: `01-app/03-api-reference/03-file-conventions/layout.md` and `01-app/03-api-reference/04-functions/use-selected-layout-segments.md`.
- **No new dependencies.** No icon, chart, theme or class-merging package.
- **`globals.css` is the only file with a color value.** Components use token classes only. `text-white` is the one allowed non-token color.
- **Rules that `src/components/ui/ui.test.ts` enforces on every file in `src/components/ui/`:**
  - no hex, `rgb(`, `hsl(`, `oklch(` or similar color function;
  - no Tailwind palette class (`bg-amber-400`, `text-red-200`, and so on);
  - no `ring-*` and no `shadow-*` utility, and **no identifier or word `ring` or `shadow` standing alone** (the test's pattern matches it). Use `elevation-card` / `elevation-raised` for shadows and names such as `dial` for variables;
  - no import from `@/app` or `next/font`;
  - every client component carries a comment `// <Name> is a client component because …`.
- **No opacity modifier on a themed token in new code** (`bg-fg/10`, `bg-accent/20`). Old browsers fall back to the legacy color. Use `bg-surface-2`, the `-soft` tokens, or `bg-accent/90` only where a test covers it.
- **Contrast:** every text color reaches 4.5:1 and every control border and focus ring 3:1, in light, dark and legacy. `src/lib/design-tokens.test.ts` is the authority; fix the value, never the check.
- **Motion:** transform and opacity only, at most 300 ms, nothing under `prefers-reduced-motion`. No color transitions.
- **Touch targets** are at least 44 px (`min-h-11`).
- **Text:** every new visible string goes into both `messages/es.app.json` and `messages/en.app.json` in the same commit. Spanish uses voseo. `src/i18n/messages.test.ts` fails if the keys differ.
- **Permissions:** layouts only show or hide links. Every page keeps its own sign-in and permission checks and its 404s.
- **Out of bounds for this plan:** anything under `src/app/scan/`, any database migration, emails, buyer and public pages.
- **Staging:** stage with `git add -- src messages docs requirements.md`. Never `git add -A` or `git add .`: the repository root holds untracked scratch files that must stay out.
- **Shell:** commands are written for PowerShell on Windows.

## Deliberate differences from the spec

1. **Token names.** The spec's table writes `--surface-1`; in `globals.css` each token keeps Tailwind's prefix (`--color-surface-1`), as the existing tokens do. `--accent` and `--accent-2` stay unprefixed.
2. **Mechanism.** The existing `@theme static` block keeps the legacy values and `.theme-app` redeclares them, instead of moving tokens to `@theme inline`. The effect the spec asks for is the same: a utility follows the active theme with no `dark:` prefix.
3. **Theme script in the locale layout only.** The scanner layout gets it in the scanner step, when the scanner has something to theme.
4. **`theme-color` meta** is set in the final rollout step, when every page is migrated. Until then most pages are still dark.
5. **Payments preview** uses a small five-row query of `orders` under the same row-level security, not `loadReviewOrders`, which loads every order with its lines and proofs and would run on each 20-second refresh.
6. **No "More" item** in the bottom tab bar yet: this plan has at most three items. The organization-wide pages plan adds it.
7. **The event overview keeps the "by ticket type" and "by promoter" lists** below the four sections the spec names, because RPT-01 requires them on the event dashboard.
8. **`Skeleton` is unchanged.** It already reads a token and needs no edit.

## File Map

Created:

| File | Responsibility |
|---|---|
| `src/lib/theme.ts` | Theme choice type, parsing, cycling, and the inline script text |
| `src/lib/nav-match.ts` | Decides whether a navigation item is active for a pathname |
| `src/lib/chart-geometry.ts` | Turns numbers into SVG points, paths and dial dashes |
| `src/lib/event-status-tone.ts` | Maps an event status to a badge tone |
| `src/components/ui/icon.tsx` | Inline SVG icons |
| `src/components/ui/theme-toggle.tsx` | Client: cycles system, light, dark |
| `src/components/ui/page-header.tsx` | Title, subtitle, badge, actions |
| `src/components/ui/stat-card.tsx` | A labeled number |
| `src/components/ui/empty-state.tsx` | Title, sentence, optional action |
| `src/components/ui/banner.tsx` | Info, success, warning, danger notices |
| `src/components/ui/data-table.tsx` | Table on desktop, stacked rows on phone |
| `src/components/ui/sales-chart.tsx` | SVG area chart |
| `src/components/ui/progress-ring.tsx` | SVG dial with a percentage |
| `src/components/ui/nav-link.tsx` | Client: one navigation item with active state |
| `src/components/ui/tabs.tsx` | A row of link tabs |
| `src/components/ui/app-shell.tsx` | Sidebar, phone header, bottom tab bar |
| `src/components/ui/locale-switch.tsx` | Client: link to the same page in the other language |
| `src/components/ui/daylight.test.ts` | Tests for every new component |
| `src/app/[locale]/dashboard/[orgSlug]/org-context.ts` | Cached read of user, organization and role |
| `src/app/[locale]/dashboard/[orgSlug]/shell-nav.ts` | Organization navigation items by role |
| `src/app/[locale]/dashboard/[orgSlug]/migrated-routes.ts` | Which routes under the shell are migrated |
| `src/app/[locale]/dashboard/[orgSlug]/migrated-scope.tsx` | Client: applies `.theme-app` to migrated routes |
| `src/app/[locale]/dashboard/[orgSlug]/layout.tsx` | The dashboard shell |
| `src/app/[locale]/dashboard/[orgSlug]/org-event-card.tsx` | One event card in the list |
| `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/event-tabs.ts` | Event tabs by role |
| `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/layout.tsx` | Event header and tabs |
| `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/load-awaiting-preview.ts` | The next five payments to review |

Modified: `src/app/globals.css`, `src/lib/design-tokens.ts`, `src/lib/design-tokens.test.ts`, `src/components/ui/{button,surface,badge,field}.tsx`, `src/components/ui/ui.test.ts`, `src/components/ui/motion.test.ts`, `src/app/[locale]/layout.tsx`, `messages/{es,en}.app.json`, `requirements.md`, and in the dashboard: `org-events.ts`, `page.tsx` (events list), and under `events/[eventId]/`: `page.tsx`, `devices-panel.tsx`, `devices-panel.test.ts`, `alert-banner.tsx`, `alert-banner.test.ts`, `sales-analytics.tsx`, `sales-analytics.test.ts`, `sales-analytics-data.ts`, `report/door-highlights.tsx`.

---

### Task 1: Read color tokens per theme block

The contrast tests must read the light and the dark values separately. `readHexTokens` returns only the first declaration of each name, which is the legacy value.

**Files:**
- Modify: `src/lib/design-tokens.ts`
- Test: `src/lib/design-tokens.test.ts`

**Interfaces:**
- Produces: `readBlockHexTokens(css: string, selector: string): Map<string, string>`; names keep their two dashes, values are lowercase `#rrggbb`. An unknown selector gives an empty map.

- [ ] **Step 1: Write the failing test**

In `src/lib/design-tokens.test.ts`, add `readBlockHexTokens` to the import from `./design-tokens`, and add this block after the `describe("contrast helpers", …)` block:

```ts
describe("readBlockHexTokens", () => {
  const css = `@import "x";
:root { --a: #111111; }
.theme-app { --a: #AAAAAA; --b: #bbbbbb; /* --c: #cccccc; */ }
[data-theme="dark"]   .theme-app { --a: #222222; }
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .theme-app { --a: #333333; }
}`;

  it("reads only the block of the selector it is asked for", () => {
    const light = readBlockHexTokens(css, ".theme-app");
    expect(light.get("--a")).toBe("#aaaaaa");
    expect(light.get("--b")).toBe("#bbbbbb");
    expect(light.has("--c")).toBe(false);
    expect(readBlockHexTokens(css, '[data-theme="dark"] .theme-app').get("--a")).toBe("#222222");
  });

  it("reads a block nested in a media query, and the rule that follows an at-rule statement", () => {
    expect(readBlockHexTokens(css, ':root:not([data-theme="light"]) .theme-app').get("--a")).toBe("#333333");
    expect(readBlockHexTokens(css, ":root").get("--a")).toBe("#111111");
  });

  it("gives an empty map for a selector the CSS does not have", () => {
    expect(readBlockHexTokens(css, ".nope").size).toBe(0);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/lib/design-tokens.test.ts`
Expected: FAIL, `readBlockHexTokens` is not exported.

- [ ] **Step 3: Implement**

In `src/lib/design-tokens.ts`, add after `readHexTokens`:

```ts
function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, " ").trim();
}

/**
 * The `--name: #rrggbb;` declarations inside the FIRST rule whose selector is exactly `selector`
 * (spacing does not matter). This is how the tests read one theme at a time: the legacy values
 * sit on :root, the light ones on `.theme-app` and the dark ones on
 * `[data-theme="dark"] .theme-app`. A rule nested in a media query is found by its own selector.
 * A selector the CSS does not have gives an empty map.
 */
export function readBlockHexTokens(css: string, selector: string): Map<string, string> {
  const wanted = normalizeSelector(selector);
  const tokens = new Map<string, string>();
  for (const rule of withoutComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const prelude = rule[1] ?? "";
    // Drop an at-rule statement that sits before the selector (`@import "x";`).
    const found = normalizeSelector(prelude.slice(prelude.lastIndexOf(";") + 1));
    if (found !== wanted) continue;
    for (const match of (rule[2] ?? "").matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
      const name = match[1];
      const value = match[2];
      if (name !== undefined && value !== undefined && !tokens.has(name)) {
        tokens.set(name, value.toLowerCase());
      }
    }
    return tokens;
  }
  return tokens;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/lib/design-tokens.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add -- src
git commit -m "feat: read design tokens per theme block"
```

---

### Task 2: Daylight tokens for light, dark and legacy

**Files:**
- Modify: `src/app/globals.css`
- Modify: `requirements.md`
- Test: `src/lib/design-tokens.test.ts`

**Interfaces:**
- Consumes: `readBlockHexTokens` from Task 1.
- Produces, as Tailwind utilities usable from any component: colors `page`, `surface-1/2/3`, `fg`, `fg-muted`, `line`, `line-strong`, `accent`, `accent-2`, `accent-text`, `accent-soft`, `success`, `success-soft`, `warning`, `warning-soft`, `danger`, `danger-soft`, `info`, `info-soft` (for example `bg-success-soft`, `text-accent-text`, `border-line`); the utilities `elevation-card` and `elevation-raised`; and the scope class `theme-app`.

- [ ] **Step 1: Write the failing tests**

In `src/lib/design-tokens.test.ts`, add `relativeLuminance` to the import from `./design-tokens`, and add this block after `describe("design tokens (globals.css)", …)`:

```ts
describe("Daylight themes (.theme-app)", () => {
  const THEME_TOKENS = [
    "--color-page",
    "--color-surface-1",
    "--color-surface-2",
    "--color-surface-3",
    "--color-fg",
    "--color-fg-muted",
    "--color-line",
    "--color-line-strong",
    "--color-accent-text",
    "--color-accent-soft",
    "--color-success",
    "--color-success-soft",
    "--color-warning",
    "--color-warning-soft",
    "--color-danger",
    "--color-danger-soft",
    "--color-info",
    "--color-info-soft",
  ];
  const SURFACES = ["--color-page", "--color-surface-1", "--color-surface-2", "--color-surface-3"];
  const STATUSES = ["success", "warning", "danger", "info"];
  const light = readBlockHexTokens(CSS, ".theme-app");
  const dark = readBlockHexTokens(CSS, '[data-theme="dark"] .theme-app');
  const scopes = [
    { name: "light", tokens: light },
    { name: "dark", tokens: dark },
    { name: "legacy", tokens: HEX_TOKENS },
  ];

  it("every scope declares every theme token", () => {
    for (const { name, tokens } of scopes) {
      for (const token of THEME_TOKENS) {
        expect(tokens.has(token), `${name} ${token}`).toBe(true);
      }
    }
  });

  it("the system-dark block is the same as the explicit dark block", () => {
    const system = readBlockHexTokens(CSS, ':root:not([data-theme="light"]) .theme-app');
    expect(system.size).toBeGreaterThan(0);
    expect([...system.entries()].sort()).toEqual([...dark.entries()].sort());
  });

  it("light is light and dark is dark", () => {
    expect(relativeLuminance(tokenColor(light, "--color-page"))).toBeGreaterThan(0.8);
    expect(relativeLuminance(tokenColor(dark, "--color-page"))).toBeLessThan(0.05);
  });

  for (const { name, tokens } of scopes) {
    const c = (token: string) => tokenColor(tokens, token);

    it(`${name}: text, accent text and status colors pass AA on every surface`, () => {
      const texts = ["--color-fg", "--color-fg-muted", "--color-accent-text", ...STATUSES.map((s) => `--color-${s}`)];
      for (const text of texts) {
        for (const surface of SURFACES) {
          expect(contrastRatio(c(text), c(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(AA_TEXT);
        }
      }
    });

    it(`${name}: each status color, and the accent text, pass AA on their own tinted fill`, () => {
      for (const status of STATUSES) {
        expect(
          contrastRatio(c(`--color-${status}`), c(`--color-${status}-soft`)),
          status,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(contrastRatio(c("--color-accent-text"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(c("--color-fg"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: control borders and the focus ring reach 3 to 1 on every surface`, () => {
      for (const surface of SURFACES) {
        expect(contrastRatio(c("--color-line-strong"), c(surface)), surface).toBeGreaterThanOrEqual(AA_LARGE);
        expect(contrastRatio(c("--color-accent-text"), c(surface)), surface).toBeGreaterThanOrEqual(AA_LARGE);
      }
    });
  }

  it("the theme blocks leave the accent pair and the scanner colors alone", () => {
    for (const tokens of [light, dark]) {
      expect(tokens.has("--accent")).toBe(false);
      expect(tokens.has("--accent-2")).toBe(false);
      expect([...tokens.keys()].some((token) => token.startsWith("--color-scan-"))).toBe(false);
    }
  });

  it("each scope sets color-scheme, and only light has card elevation", () => {
    expect(CSS).toMatch(/\n\.theme-app\s*\{[^}]*color-scheme:\s*light;/);
    expect(CSS).toMatch(/\[data-theme="dark"\] \.theme-app\s*\{[^}]*color-scheme:\s*dark;/);
    expect(CSS).toMatch(/\[data-theme="dark"\] \.theme-app\s*\{[^}]*--elevation-card:\s*none;/);
    expect(CSS).toMatch(/:root\s*\{[^}]*--elevation-card:\s*none;/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/design-tokens.test.ts`
Expected: FAIL in "every scope declares every theme token" (the blocks do not exist yet).

- [ ] **Step 3: Add the tokens to `src/app/globals.css`**

3a. In the first `:root { … }` block, after the `--motion-ambient: 9s;` line, add:

```css

  /* Elevation (UI redesign). None here: the legacy pages are dark and separate surfaces by border. */
  --elevation-card: none;
  --elevation-raised: none;
```

3b. In the `@theme static { … }` block, directly after the line `--color-danger: #f87171;`, add:

```css

  /*
    Daylight tokens (UI redesign, 2026-11-26). The values written HERE are dark ones, so a shared
    component still reads correctly on a page that has not been migrated yet. A migrated area
    carries .theme-app (further down), which redeclares every color for light and for dark.
  */
  --color-page: #0a0a0a;
  --color-accent-text: #a78bfa;
  --color-accent-soft: #2a2140;
  --color-success: #4ade80;
  --color-success-soft: #12301f;
  --color-warning: #fbbf24;
  --color-warning-soft: #33270d;
  --color-danger-soft: #3a1618;
  --color-info: #60a5fa;
  --color-info-soft: #14243f;
```

3c. Directly after the closing brace of the `@theme inline { … }` block, add:

```css

/*
  DAYLIGHT (UI redesign, 2026-11-26). .theme-app is the scope a migrated area opts in to: it
  redeclares every color token, light by default and dark when <html data-theme="dark"> is set or
  when no choice is stored and the device prefers dark. The two dark blocks must stay identical
  (design-tokens.test.ts compares them). The accent pair and the scanner colors are not
  redeclared: they are the same in every theme. When the last page is migrated these blocks move
  to :root and the class goes away.
*/
.theme-app {
  color-scheme: light;
  --color-page: #faf8f5;
  --color-surface-1: #ffffff;
  --color-surface-2: #f4f1ec;
  --color-surface-3: #ffffff;
  --color-fg: #1c1523;
  --color-fg-muted: #5f566b;
  --color-line: #e7e2dc;
  --color-line-strong: #8a8194;
  --color-accent-text: #6d28d9;
  --color-accent-soft: #ede9fe;
  --color-success: #166534;
  --color-success-soft: #dcfce7;
  --color-warning: #92400e;
  --color-warning-soft: #fef3c7;
  --color-danger: #b91c1c;
  --color-danger-soft: #fee2e2;
  --color-info: #1d4ed8;
  --color-info-soft: #dbeafe;
  --elevation-card: 0 1px 2px rgb(28 21 35 / 0.06), 0 4px 16px rgb(28 21 35 / 0.06);
  --elevation-raised: 0 2px 6px rgb(28 21 35 / 0.08), 0 12px 32px rgb(28 21 35 / 0.12);
}

[data-theme="dark"] .theme-app {
  color-scheme: dark;
  --color-page: #121214;
  --color-surface-1: #1a1a1e;
  --color-surface-2: #232328;
  --color-surface-3: #2d2d33;
  --color-fg: #f2f2f4;
  --color-fg-muted: #a6a6b0;
  --color-line: #2e2e35;
  --color-line-strong: #7a7a86;
  --color-accent-text: #a78bfa;
  --color-accent-soft: #2a2140;
  --color-success: #4ade80;
  --color-success-soft: #12301f;
  --color-warning: #fbbf24;
  --color-warning-soft: #33270d;
  --color-danger: #f87171;
  --color-danger-soft: #3a1618;
  --color-info: #60a5fa;
  --color-info-soft: #14243f;
  --elevation-card: none;
  --elevation-raised: none;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .theme-app {
    color-scheme: dark;
    --color-page: #121214;
    --color-surface-1: #1a1a1e;
    --color-surface-2: #232328;
    --color-surface-3: #2d2d33;
    --color-fg: #f2f2f4;
    --color-fg-muted: #a6a6b0;
    --color-line: #2e2e35;
    --color-line-strong: #7a7a86;
    --color-accent-text: #a78bfa;
    --color-accent-soft: #2a2140;
    --color-success: #4ade80;
    --color-success-soft: #12301f;
    --color-warning: #fbbf24;
    --color-warning-soft: #33270d;
    --color-danger: #f87171;
    --color-danger-soft: #3a1618;
    --color-info: #60a5fa;
    --color-info-soft: #14243f;
    --elevation-card: none;
    --elevation-raised: none;
  }
}

/* Card and menu elevation. Named "elevation", not "shadow": see the rules in ui.test.ts. */
@utility elevation-card {
  box-shadow: var(--elevation-card);
}

@utility elevation-raised {
  box-shadow: var(--elevation-raised);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/lib/design-tokens.test.ts src/components/ui`
Expected: PASS, including every test that existed before (the legacy values are untouched).

- [ ] **Step 5: Update `requirements.md`**

Replace these lines in full. Each is identified by how it starts.

The line starting `9. The product feels like a night out`:

```markdown
9. The product feels bright, fast and friendly, in a light theme with an optional dark one, without ever slowing down the scanner.
```

The table row starting `| D14 |`:

```markdown
| D14 | **UI direction is the "Daylight" look**: a light, airy theme with a neutral dark mode, motion and micro-interactions, with performance and scanner legibility as hard limits (§5.11). | Requested |
```

The table row starting `| UX-01 |`:

```markdown
| UX-01 | **Light and dark themes** across buyer pages, ticket page, organizer dashboard, and scanner. The product follows the device's setting by default; a toggle overrides it and is remembered on that device. | M |
```

The table row starting `| UX-02 |`:

```markdown
| UX-02 | **Design tokens**: a warm off-white page with white cards and soft shadows in light, neutral charcoal surfaces in dark; one vivid primary accent (violet) plus one secondary (pink); status colors for success, warning, danger and info; rounded shapes; bold display type with a very legible body face. Every text and control color meets WCAG AA in both themes. Organizations can override the accent color (feeds AGD-04). **Scanner result colors (green/red/amber) are fixed and not brandable.** | M |
```

The table row starting `| UX-11 |`:

```markdown
| UX-11 | **Emails** use a branded violet header and stay legible in both light and dark mail clients. | S |
```

In the table row starting `| UX-04 |`, insert this sentence at the end of the description, directly before the final ` | M |`:

```markdown
 The scanner follows the light or dark theme; its full-screen result colors are identical in both.
```

- [ ] **Step 6: Commit**

```powershell
git add -- src requirements.md
git commit -m "feat: Daylight color tokens for light, dark and legacy scopes"
```

---

### Task 3: Base components and icons

Updates `Button`, `Surface`, `Badge` and `Field` to the Daylight look and adds `Icon`. These components are used on unmigrated pages too, where they render with the legacy dark values.

**Files:**
- Modify: `src/components/ui/button.tsx`, `src/components/ui/surface.tsx`, `src/components/ui/badge.tsx`, `src/components/ui/field.tsx`
- Create: `src/components/ui/icon.tsx`, `src/components/ui/daylight.test.ts`
- Test: `src/components/ui/ui.test.ts`, `src/components/ui/daylight.test.ts`

**Interfaces:**
- Produces:
  - `Button` / `buttonClasses(variant, className?)`: same API; `primary` is a solid accent fill.
  - `Surface`: same API; every surface carries `elevation-card`.
  - `Badge` with `BadgeTone = "neutral" | "accent" | "soft" | "success" | "warning" | "danger" | "info" | "cyan"`. `cyan` is for unmigrated pages only.
  - `Icon({ name, className? })`, `IconName`, `ICON_NAMES: IconName[]`.
  - In `daylight.test.ts`: helpers `h`, `html(element)`, `missingClasses(markup): Promise<string[]>` that later tasks reuse.

- [ ] **Step 1: Update the existing tests in `src/components/ui/ui.test.ts`**

1a. Add `readBlockHexTokens` to the import from `@/lib/design-tokens`.

1b. In `describe("Button")`, in the test `"disabled disables, and each variant has its own look"`, replace the two lines about the gradient:

```ts
    expect(looks[0]).toContain("bg-accent");
    expect(looks[0]).not.toContain("gradient-accent");
    expect(looks[0]).not.toContain("glow-accent");
```

1c. In `describe("Surface, Badge, Skeleton")`, add to the Surface test:

```ts
    expect(html(h(Surface))).toContain("elevation-card");
```

and replace the Badge test with:

```ts
  it("Badge: eight tones, none of them a scanner color", () => {
    const tones = (["neutral", "accent", "soft", "success", "warning", "danger", "info", "cyan"] as const).map(
      (tone) => html(h(Badge, { tone }, "x")),
    );
    expect(new Set(tones).size).toBe(8);
    for (const markup of tones) {
      expect(markup).not.toContain("scan-");
    }
  });
```

1d. In `describe("rules of step 1.13 Part 2, read from the source")`, replace the tests `"there are components to check"` and `"server components: only animated-number.tsx and reveal.tsx are client components …"` with:

```ts
  it("there are components to check", () => {
    expect(files.map((file) => file.name)).toEqual(
      expect.arrayContaining(["badge.tsx", "button.tsx", "cx.ts", "field.tsx", "icon.tsx", "skeleton.tsx", "surface.tsx"]),
    );
  });

  it("every client component says why it is one (motion.test.ts holds the list of them)", () => {
    for (const { name, text } of files) {
      if (/^\s*["']use client["']/m.test(text)) {
        expect(text, name).toMatch(/\/\/[^\n]*client component because/);
      }
    }
  });
```

1e. In the test `"every control has a 44 px target and a visible focus ring"`, change `focus-visible:outline-neon-cyan` to `focus-visible:outline-accent-text`.

1f. Replace the whole `describe("contrast of what the components put together (NFR-11)", …)` block with:

```ts
describe("contrast of what the components put together (NFR-11)", () => {
  const scopes = [
    { name: "light", tokens: readBlockHexTokens(CSS, ".theme-app") },
    { name: "dark", tokens: readBlockHexTokens(CSS, '[data-theme="dark"] .theme-app') },
    { name: "legacy", tokens: HEX },
  ];
  const surfaces = ["--color-page", "--color-surface-1", "--color-surface-2", "--color-surface-3"];
  const accent = tokenColor(HEX, "--accent");

  // A "/90" fill is a straight mix here; the browser mixes in oklab, which is close for these
  // values. The margins are wide enough to absorb the difference.
  for (const { name, tokens } of scopes) {
    const c = (token: string) => tokenColor(tokens, token);

    it(`${name}: neutral badge and secondary or ghost hover (text on surface-2)`, () => {
      expect(contrastRatio(c("--color-fg"), c("--color-surface-2"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: status and soft badges read on their own tinted fill`, () => {
      for (const status of ["success", "warning", "danger", "info"]) {
        expect(
          contrastRatio(c(`--color-${status}`), c(`--color-${status}-soft`)),
          status,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
      expect(contrastRatio(c("--color-accent-text"), c("--color-accent-soft"))).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it(`${name}: primary button and accent badge, at rest and on hover (accent/90)`, () => {
      expect(contrastRatio(WHITE, accent)).toBeGreaterThanOrEqual(AA_TEXT);
      for (const surface of surfaces) {
        expect(contrastRatio(WHITE, mixRgb(accent, c(surface), 0.1)), surface).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it(`${name}: danger button, at rest and on hover (danger/90)`, () => {
      expect(contrastRatio(c("--color-surface-1"), c("--color-danger"))).toBeGreaterThanOrEqual(AA_TEXT);
      for (const surface of surfaces) {
        expect(
          contrastRatio(c("--color-surface-1"), mixRgb(c("--color-danger"), c(surface), 0.1)),
          surface,
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it(`${name}: hint text and placeholders (muted) on the field fill and the inset fill`, () => {
      for (const surface of ["--color-surface-2", "--color-surface-3"]) {
        expect(contrastRatio(c("--color-fg-muted"), c(surface))).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });
  }

  it("the cyan badge is for unmigrated pages only: it reads on the legacy surface", () => {
    expect(html(h(Badge, { tone: "cyan" }, "x"))).toContain("bg-surface-1");
    expect(
      contrastRatio(tokenColor(HEX, "--color-neon-cyan"), tokenColor(HEX, "--color-surface-1")),
    ).toBeGreaterThanOrEqual(AA_TEXT);
  });
});
```

1g. In `describe("Tailwind compiles every class the components render")`, replace the tone list `(["neutral", "accent", "cyan", "danger"] as const)` with `(["neutral", "accent", "soft", "success", "warning", "danger", "info", "cyan"] as const)`.

- [ ] **Step 2: Create `src/components/ui/daylight.test.ts` with the Icon tests**

```ts
// UI redesign (2026-11-26): tests of the Daylight components in src/components/ui. Same style as
// ui.test.ts: no JSX (Vitest only picks up .test.ts), elements built with createElement and
// rendered to a string with react-dom/server. The last test of each block compiles globals.css
// with Tailwind and checks that every class the components render produces a rule.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { Icon, ICON_NAMES } from "./icon";

type Make = (
  type: React.ElementType,
  props?: Record<string, unknown> | null,
  ...children: unknown[]
) => React.ReactElement;
const h = createElement as unknown as Make;

const ROOT = process.cwd();
const CSS_PATH = join(ROOT, "src/app/globals.css");
const CSS = readFileSync(CSS_PATH, "utf8");

function html(element: React.ReactElement): string {
  return renderToStaticMarkup(element);
}

function classesOf(markup: string): string[] {
  return [...markup.matchAll(/class="([^"]*)"/g)].flatMap((match) =>
    (match[1] ?? "").split(/\s+/).filter(Boolean),
  );
}

/** The classes of the markup that Tailwind does not turn into a rule. Empty means all are known. */
async function missingClasses(markup: string): Promise<string[]> {
  const candidates = [...new Set(classesOf(markup.replaceAll("&amp;", "&")))];
  const require = createRequire(join(ROOT, "package.json"));
  const compiler = await compile(CSS, {
    base: dirname(CSS_PATH),
    loadStylesheet: async (id: string, base: string) => {
      const path = id === "tailwindcss" ? require.resolve("tailwindcss/index.css") : join(base, id);
      return { path, base: dirname(path), content: readFileSync(path, "utf8") };
    },
  });
  const css = compiler.build(candidates);
  const escape = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, (char) => `\\${char}`);
  return candidates.filter((name) => !css.includes(`.${escape(name)}`));
}

describe("Icon", () => {
  it("is decorative: hidden from assistive tech, drawn in the current text color", () => {
    const markup = html(h(Icon, { name: "calendar" }));
    expect(markup).toMatch(/^<svg /);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toContain('stroke="currentColor"');
    expect(markup).toContain("size-5");
  });

  it("every name draws at least one path, and a className is added", () => {
    expect(ICON_NAMES.length).toBeGreaterThan(15);
    for (const name of ICON_NAMES) {
      expect(html(h(Icon, { name })), name).toContain("<path");
    }
    expect(html(h(Icon, { name: "plus", className: "size-10" }))).toContain("size-10");
  });

  it("Tailwind compiles its classes", async () => {
    expect(await missingClasses(html(h(Icon, { name: "plus", className: "size-10 mt-0.5" })))).toEqual([]);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run src/components/ui`
Expected: FAIL: `./icon` cannot be resolved, and the Button, Surface, Badge and focus-ring expectations fail.

- [ ] **Step 4: Update `src/components/ui/button.tsx`**

Replace the header comment lines about the focus ring and the `BASE` and `VARIANTS` constants:

```tsx
const BASE =
  "relative inline-flex min-h-11 min-w-11 select-none items-center justify-center gap-2 rounded-ui-md px-5 py-2.5 font-body text-base font-semibold transition-transform duration-(--motion-press) ease-ui active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text disabled:cursor-not-allowed disabled:opacity-50";

const VARIANTS: Record<ButtonVariant, string> = {
  // A solid accent fill (UI redesign): white on the accent, and on its hover mix, is checked in
  // ui.test.ts for the light, dark and legacy scopes.
  primary: "bg-accent text-white enabled:hover:bg-accent/90",
  secondary: "border border-line-strong text-fg enabled:hover:bg-surface-2",
  ghost: "text-fg enabled:hover:bg-surface-2",
  // surface-1 text on the danger fill passes AA in every scope (white on red in light, dark on
  // light red in dark).
  danger: "bg-danger text-surface-1 enabled:hover:bg-danger/90",
};
```

In the header comment, change the line `// - The focus ring is an outline, never ring-*: the primary glow is a box-shadow.` to `// - The focus ring is an outline in the accent text color, never ring-*.`

- [ ] **Step 5: Update `src/components/ui/surface.tsx`**

In the `className={cx(…)}` call, change the first string:

```tsx
        "border border-line text-fg elevation-card",
```

- [ ] **Step 6: Update `src/components/ui/badge.tsx`**

Replace the header comment's tone description, the `BadgeTone` type and the `TONES` map:

```tsx
// Badge (UX-02): a small non-interactive label (a chip, small radius). Server component, text
// comes in as children. Tones use only the tokens: none uses the scanner colors (those mean
// "admitted / denied / warning" at the door and nowhere else).
//   neutral: quiet. accent: the solid accent fill (follows an overridden --accent). soft: the
//   tinted accent. success, warning, danger, info: status text on its own tinted fill.
//   cyan: unmigrated pages only; it is removed with the buyer pages.

import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

export type BadgeTone = "neutral" | "accent" | "soft" | "success" | "warning" | "danger" | "info" | "cyan";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line bg-surface-2 text-fg",
  accent: "border-transparent bg-accent text-white",
  soft: "border-transparent bg-accent-soft text-accent-text",
  // Solid tinted fills, so the text contrast never depends on what is behind the badge.
  success: "border-transparent bg-success-soft text-success",
  warning: "border-transparent bg-warning-soft text-warning",
  danger: "border-transparent bg-danger-soft text-danger",
  info: "border-transparent bg-info-soft text-info",
  cyan: "border-neon-cyan bg-surface-1 text-neon-cyan",
};
```

- [ ] **Step 7: Update `src/components/ui/field.tsx`**

In the `CONTROL` constant, change `focus-visible:outline-neon-cyan` to `focus-visible:outline-accent-text`. Nothing else changes.

- [ ] **Step 8: Create `src/components/ui/icon.tsx`**

```tsx
// Icon (UI redesign): the product's icons as inline SVG, one file, no dependency. Server
// component. Every icon is a 24 by 24 line drawing in the current text color, and decorative:
// the control it sits in carries the label.

import { cx } from "./cx";

const PATHS = {
  alert: ["M12 4l9 16H3l9-16z", "M12 10v4", "M12 17h.01"],
  "arrow-left": ["M19 12H5", "M11 6l-6 6 6 6"],
  calendar: [
    "M7 3v4",
    "M17 3v4",
    "M4 9h16",
    "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  ],
  chart: ["M4 20V10", "M10 20V4", "M16 20v-7", "M22 20H2"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"],
  coins: [
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.8 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5",
    "M12 6v2",
    "M12 16v2",
  ],
  external: ["M14 4h6v6", "M20 4l-9 9", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  globe: [
    "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
    "M3 12h18",
    "M12 3c2.5 2.7 2.5 15.3 0 18",
    "M12 3c-2.5 2.7-2.5 15.3 0 18",
  ],
  home: ["M3 11l9-8 9 8", "M5 10v10h14V10"],
  info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5", "M12 8h.01"],
  logout: ["M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5", "M15 8l4 4-4 4", "M19 12H9"],
  monitor: [
    "M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
    "M8 20h8",
    "M12 16v4",
  ],
  moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  plus: ["M12 5v14", "M5 12h14"],
  receipt: ["M6 3h12v18l-3-2-3 2-3-2-3 2V3z", "M9 8h6", "M9 12h6"],
  settings: [
    "M4 6h10",
    "M18 6h2",
    "M4 12h2",
    "M10 12h10",
    "M4 18h10",
    "M18 18h2",
    "M16 4v4",
    "M8 10v4",
    "M16 16v4",
  ],
  shield: ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6l8-3z"],
  sun: [
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    "M12 2v2",
    "M12 20v2",
    "M2 12h2",
    "M20 12h2",
    "M4.9 4.9l1.4 1.4",
    "M17.7 17.7l1.4 1.4",
    "M4.9 19.1l1.4-1.4",
    "M17.7 6.3l1.4-1.4",
  ],
  ticket: [
    "M3 9V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2a3 3 0 0 0 0 6v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a3 3 0 0 0 0-6z",
    "M14 6v2",
    "M14 11v2",
    "M14 16v2",
  ],
  users: [
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    "M2 21v-1a7 7 0 0 1 14 0v1",
    "M16 3.5a4 4 0 0 1 0 7",
    "M22 21v-1a7 7 0 0 0-4-6.3",
  ],
} satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof PATHS;

export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("size-5 shrink-0", className)}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
```

- [ ] **Step 9: Run the tests to verify they pass**

Run: `npx vitest run src/components/ui src/lib/design-tokens.test.ts`
Expected: PASS.

If a contrast test fails, adjust the token value in `globals.css` (both dark blocks together) until it passes. Do not lower a threshold.

- [ ] **Step 10: Run the full check and commit**

Run: `npm run check`
Expected: lint, typecheck and all tests pass.

```powershell
git add -- src
git commit -m "feat: Daylight look for the base components, and inline icons"
```

---

### Task 4: Theme choice, the no-flash script and the toggle

**Files:**
- Create: `src/lib/theme.ts`, `src/lib/theme.test.ts`, `src/components/ui/theme-toggle.tsx`
- Modify: `src/app/[locale]/layout.tsx`, `src/components/ui/motion.test.ts`
- Test: `src/lib/theme.test.ts`, `src/components/ui/daylight.test.ts`

**Interfaces:**
- Consumes: `Icon` from Task 3.
- Produces:
  - `src/lib/theme.ts`: `THEME_STORAGE_KEY = "se-theme"`, `type ThemeChoice = "system" | "light" | "dark"`, `parseThemeChoice(value: unknown): ThemeChoice`, `nextThemeChoice(current: ThemeChoice): ThemeChoice`, `THEME_SCRIPT: string`.
  - `ThemeToggle({ label, names }: { label: string; names: Record<ThemeChoice, string> })`.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/theme.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT, THEME_STORAGE_KEY, nextThemeChoice, parseThemeChoice } from "./theme";

function runScript(stored: string | null | Error) {
  const setAttribute = vi.fn();
  const localStorage = {
    getItem: (key: string) => {
      if (stored instanceof Error) throw stored;
      return key === THEME_STORAGE_KEY ? stored : null;
    },
  };
  const document = { documentElement: { setAttribute } };
  new Function("localStorage", "document", THEME_SCRIPT)(localStorage, document);
  return setAttribute;
}

describe("theme choice", () => {
  it("parses the two explicit choices and treats everything else as system", () => {
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("dark")).toBe("dark");
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("blue")).toBe("system");
    expect(parseThemeChoice(undefined)).toBe("system");
  });

  it("cycles system, light, dark and back", () => {
    expect(nextThemeChoice("system")).toBe("light");
    expect(nextThemeChoice("light")).toBe("dark");
    expect(nextThemeChoice("dark")).toBe("system");
  });
});

describe("the no-flash script", () => {
  it("sets data-theme from a stored explicit choice", () => {
    expect(runScript("dark")).toHaveBeenCalledWith("data-theme", "dark");
    expect(runScript("light")).toHaveBeenCalledWith("data-theme", "light");
  });

  it("sets nothing for no choice or an unknown one, so the device setting decides", () => {
    expect(runScript(null)).not.toHaveBeenCalled();
    expect(runScript("blue")).not.toHaveBeenCalled();
  });

  it("survives a browser that refuses localStorage", () => {
    expect(() => runScript(new Error("blocked"))).not.toThrow();
  });

  it("is in the locale layout, which lets React keep the attribute the script sets", () => {
    const layout = readFileSync(join(process.cwd(), "src/app/[locale]/layout.tsx"), "utf8");
    expect(layout).toContain("THEME_SCRIPT");
    expect(layout).toContain("suppressHydrationWarning");
  });
});
```

In `src/components/ui/daylight.test.ts`, add the import `import { ThemeToggle } from "./theme-toggle";` and append:

```ts
describe("ThemeToggle", () => {
  const names = { system: "Auto", light: "Light", dark: "Dark" };

  it("renders the system choice on the server, as a real button with a 44 px target", () => {
    const markup = html(h(ThemeToggle, { label: "Theme", names }));
    expect(markup).toMatch(/^<button /);
    expect(markup).toContain('type="button"');
    expect(markup).toContain('aria-label="Theme: Auto"');
    expect(markup).toContain(">Auto<");
    expect(markup).toContain("min-h-11");
    expect(markup).toContain("focus-visible:outline-accent-text");
  });

  it("Tailwind compiles its classes", async () => {
    expect(await missingClasses(html(h(ThemeToggle, { label: "Theme", names })))).toEqual([]);
  });
});
```

In `src/components/ui/motion.test.ts`, in the test `"AnimatedNumber and Reveal are the only client components of the folder, and both say why"`, change the title to `"the client components of the folder are exactly these, and each says why"` and the expected list to:

```ts
    expect(clients).toEqual(["animated-number.tsx", "reveal.tsx", "theme-toggle.tsx"]);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/theme.test.ts src/components/ui`
Expected: FAIL: `./theme` and `./theme-toggle` cannot be resolved.

- [ ] **Step 3: Create `src/lib/theme.ts`**

```ts
// Theme choice (UI redesign, UX-01). Three states: "system" follows the device and stores
// nothing; "light" and "dark" are stored in localStorage and written to <html data-theme>, which
// is what globals.css reads. Pure: no DOM access here, so it is easy to unit test.

export const THEME_STORAGE_KEY = "se-theme";

export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

/** Anything that is not an explicit choice means "follow the device". */
export function parseThemeChoice(value: unknown): ThemeChoice {
  return value === "light" || value === "dark" ? value : "system";
}

/** The toggle's cycle: system, light, dark, and back to system. */
export function nextThemeChoice(current: ThemeChoice): ThemeChoice {
  if (current === "system") return "light";
  if (current === "light") return "dark";
  return "system";
}

/**
 * Runs in <head> before the first paint, so a stored choice never flashes the other theme. It
 * only ever sets the attribute for an explicit choice; with no choice the CSS media query
 * decides. A browser that refuses localStorage keeps following the device.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}})()`;
```

- [ ] **Step 4: Wire the script into `src/app/[locale]/layout.tsx`**

Add the import:

```tsx
import { THEME_SCRIPT } from "@/lib/theme";
```

Replace the returned `<html>` element with:

```tsx
    // suppressHydrationWarning: the script below sets data-theme on this element before React
    // hydrates, which React would otherwise report as a mismatch.
    <html
      lang={locale}
      className={`${displayFont.variable} ${bodyFont.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Applies a stored theme choice before the first paint (UX-01). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
```

- [ ] **Step 5: Create `src/components/ui/theme-toggle.tsx`**

```tsx
"use client";

// ThemeToggle is a client component because it writes the choice to localStorage and to
// <html data-theme>, and re-renders when the choice changes.
//
// The attribute on <html> is the one source of truth on the page: the script in the layout sets
// it from localStorage before the first paint, and this component reads and writes it. Every
// toggle on the page (the sidebar has one, the phone menu another) hears the same event.

import { useSyncExternalStore } from "react";
import { THEME_STORAGE_KEY, nextThemeChoice, parseThemeChoice, type ThemeChoice } from "@/lib/theme";
import { Icon, type IconName } from "./icon";

const CHANGE_EVENT = "se-theme-change";

const ICONS: Record<ThemeChoice, IconName> = { system: "monitor", light: "sun", dark: "moon" };

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

function getSnapshot(): ThemeChoice {
  return parseThemeChoice(document.documentElement.getAttribute("data-theme"));
}

function getServerSnapshot(): ThemeChoice {
  return "system";
}

function store(choice: ThemeChoice): void {
  try {
    if (choice === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // localStorage refused (private mode): the choice still applies to this page.
  }
  if (choice === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", choice);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export type ThemeToggleProps = {
  /** The word for "Theme", read before the current choice by a screen reader. */
  label: string;
  /** The name of each choice, already translated. */
  names: Record<ThemeChoice, string>;
};

export function ThemeToggle({ label, names }: ThemeToggleProps) {
  const choice = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return (
    <button
      type="button"
      onClick={() => store(nextThemeChoice(choice))}
      aria-label={`${label}: ${names[choice]}`}
      className="inline-flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <Icon name={ICONS[choice]} />
      <span>{names[choice]}</span>
    </button>
  );
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/lib/theme.test.ts src/components/ui`
Expected: PASS.

- [ ] **Step 7: Run the full check and commit**

Run: `npm run check`
Expected: PASS.

```powershell
git add -- src
git commit -m "feat: theme choice, no-flash script and theme toggle"
```

---

### Task 5: Page header, stat card, empty state, banner and data table

**Files:**
- Create: `src/components/ui/page-header.tsx`, `src/components/ui/stat-card.tsx`, `src/components/ui/empty-state.tsx`, `src/components/ui/banner.tsx`, `src/components/ui/data-table.tsx`
- Test: `src/components/ui/daylight.test.ts`

**Interfaces:**
- Consumes: `Surface`, `Icon`, `IconName`, `cx`.
- Produces:
  - `PageHeader({ title, subtitle?, badge?, actions?, className? })`; `title` and `subtitle` are strings, `badge` and `actions` are nodes. Renders the page's `<h1>`.
  - `StatCard({ label, value, hint?, icon?, tone?, action? })`; `tone: "accent" | "success" | "warning" | "info"` (default `"accent"`), `value` and `action` are nodes.
  - `EmptyState({ title, body?, action?, headingLevel?, className? })`; `headingLevel: 2 | 3` (default 2).
  - `Banner({ tone?, role?, href?, className?, children })`; `BannerTone = "info" | "success" | "warning" | "danger"` (default `"info"`), `role: "alert" | "status"`. With `href` it renders an `<a>`.
  - `DataTable({ caption, columns, rows, className? })` with `DataTableColumn = { key: string; header: string; align?: "start" | "end" }` and `DataTableRow = { key: string; cells: Record<string, React.ReactNode>; tone?: "warning" }`. A cell that is `null`, `undefined` or `""` is hidden on phone.

- [ ] **Step 1: Write the failing tests**

In `src/components/ui/daylight.test.ts`, add the imports:

```ts
import { Banner } from "./banner";
import { DataTable } from "./data-table";
import { EmptyState } from "./empty-state";
import { PageHeader } from "./page-header";
import { StatCard } from "./stat-card";
```

and append:

```ts
describe("PageHeader, StatCard, EmptyState", () => {
  it("PageHeader: the page's h1, with the optional subtitle, badge and actions", () => {
    const full = html(
      h(PageHeader, {
        title: "Neon Nights",
        subtitle: "Sat, Dec 12",
        badge: h("span", { id: "badge" }, "Published"),
        actions: h("a", { href: "/x" }, "New"),
      }),
    );
    expect(full).toMatch(/^<header /);
    expect(full).toMatch(/<h1[^>]*>Neon Nights<\/h1>/);
    expect(full).toContain("Sat, Dec 12");
    expect(full).toContain('id="badge"');
    expect(full).toContain('href="/x"');
    const bare = html(h(PageHeader, { title: "Team" }));
    expect(bare).not.toContain("<p");
    expect(bare.match(/<div/g)?.length).toBe(2);
  });

  it("StatCard: label, value, and the optional hint, icon and action", () => {
    const full = html(
      h(StatCard, {
        label: "Revenue",
        value: "PYG 150.000",
        hint: "3 approved orders",
        icon: "coins",
        tone: "success",
        action: h("a", { href: "/orders" }, "Review"),
      }),
    );
    expect(full).toContain("Revenue");
    expect(full).toContain("PYG 150.000");
    expect(full).toContain("3 approved orders");
    expect(full).toContain("bg-success-soft");
    expect(full).toContain("<svg");
    expect(full).toContain('href="/orders"');
    expect(full).toContain("elevation-card");
    const bare = html(h(StatCard, { label: "Check-ins", value: "0" }));
    expect(bare).not.toContain("<svg");
    expect(bare).toContain("tabular-nums");
  });

  it("EmptyState: a title at the level asked for, an optional sentence and action", () => {
    const markup = html(h(EmptyState, { title: "No events yet", body: "They show up here." }));
    expect(markup).toMatch(/<h2[^>]*>No events yet<\/h2>/);
    expect(markup).toContain("They show up here.");
    expect(html(h(EmptyState, { title: "x", headingLevel: 3 }))).toMatch(/<h3[^>]*>x<\/h3>/);
    expect(html(h(EmptyState, { title: "x", action: h("a", { href: "/new" }, "New") }))).toContain('href="/new"');
  });
});

describe("Banner", () => {
  it("each tone has its own look, and none borrows another's color", () => {
    const tones = (["info", "success", "warning", "danger"] as const).map((tone) =>
      html(h(Banner, { tone }, "x")),
    );
    expect(new Set(tones).size).toBe(4);
    expect(tones[2]).toContain("bg-warning-soft");
    expect(tones[2]).not.toContain("danger");
    expect(tones[3]).toContain("bg-danger-soft");
    expect(tones[3]).toContain("text-danger");
    expect(tones[3]).not.toContain("warning");
  });

  it("carries the role it is given, and none by default", () => {
    expect(html(h(Banner, { role: "alert" }, "x"))).toContain('role="alert"');
    expect(html(h(Banner, null, "x"))).not.toContain("role=");
  });

  it("is a link when it has an href, with a visible focus ring", () => {
    const markup = html(h(Banner, { tone: "danger", role: "alert", href: "/report#alerts" }, "2 alerts"));
    expect(markup).toMatch(/^<a /);
    expect(markup).toContain('href="/report#alerts"');
    expect(markup).toContain("2 alerts");
    expect(markup).toContain("focus-visible:outline-2");
    expect(html(h(Banner, null, "x"))).toMatch(/^<div /);
  });
});

describe("DataTable", () => {
  const columns = [
    { key: "name", header: "Name" },
    { key: "sync", header: "Last sync" },
    { key: "pending", header: "Pending", align: "end" as const },
  ];
  const rows = [
    { key: "a", cells: { name: "Phone A", sync: "5:59 PM", pending: "0" } },
    { key: "b", cells: { name: "Phone B", sync: null, pending: "3" }, tone: "warning" as const },
  ];
  const markup = html(h(DataTable, { caption: "Devices", columns, rows }));

  it("is a real table with a caption and column headers", () => {
    expect(markup).toMatch(/^<table /);
    expect(markup).toContain("<caption");
    expect(markup).toContain(">Devices</caption>");
    expect(markup.match(/<th /g)?.length).toBe(3);
    expect(markup).toContain('scope="col"');
  });

  it("labels every cell for the stacked phone layout", () => {
    expect(markup.match(/data-label="Name"/g)?.length).toBe(2);
    expect(markup.match(/data-label="Pending"/g)?.length).toBe(2);
    expect(markup).toContain("before:content-[attr(data-label)]");
    expect(markup).toContain("md:table-cell");
  });

  it("an empty cell draws no line on phone", () => {
    expect(markup).toMatch(/data-label="Last sync" class="hidden md:table-cell/);
    expect(markup.match(/class="hidden md:table-cell/g)?.length).toBe(1);
  });

  it("a warning row wears the warning fill, the others do not", () => {
    expect(markup.match(/bg-warning-soft/g)?.length).toBe(1);
  });

  it("Tailwind compiles the classes of this task's components", async () => {
    const all = [
      markup,
      html(h(PageHeader, { title: "a", subtitle: "b", badge: "c", actions: "d" })),
      html(h(StatCard, { label: "a", value: "b", hint: "c", icon: "coins", tone: "warning", action: "d" })),
      html(h(StatCard, { label: "a", value: "b", icon: "chart", tone: "info" })),
      html(h(StatCard, { label: "a", value: "b", icon: "chart" })),
      html(h(EmptyState, { title: "a", body: "b", action: "c" })),
      ...(["info", "success", "warning", "danger"] as const).map((tone) =>
        html(h(Banner, { tone, href: "/x" }, "x")),
      ),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/components/ui/daylight.test.ts`
Expected: FAIL: the five modules cannot be resolved.

- [ ] **Step 3: Create `src/components/ui/page-header.tsx`**

```tsx
// PageHeader (UI redesign): the top of a page, one layout everywhere: the title (the page's
// h1), an optional line under it, an optional badge beside it and the page's actions on the
// right. Server component, no text of its own.

import { cx } from "./cx";

export type PageHeaderProps = {
  title: string;
  subtitle?: string;
  /** Sits beside the title: a status Badge, usually. */
  badge?: React.ReactNode;
  /** Buttons or links, on the right on desktop and under the title on phone. */
  actions?: React.ReactNode;
  className?: string;
};

export function PageHeader({ title, subtitle, badge, actions, className }: PageHeaderProps) {
  return (
    <header className={cx("flex flex-wrap items-start justify-between gap-x-4 gap-y-3", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 font-display text-2xl font-bold tracking-tight break-words text-fg sm:text-3xl">
            {title}
          </h1>
          {badge}
        </div>
        {subtitle ? <p className="mt-1 font-body text-sm text-fg-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
```

Note for the test `bare.match(/<div/g)?.length).toBe(2)`: without `actions` the header holds exactly two `<div>`s (the text column and the title row).

- [ ] **Step 4: Create `src/components/ui/stat-card.tsx`**

```tsx
// StatCard (UI redesign): one labeled number on a card, with an optional icon, a line of
// context under the number and one action. Server component. The value is a node so a page can
// pass an AnimatedNumber.

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";
import { Surface } from "./surface";

export type StatCardTone = "accent" | "success" | "warning" | "info";

const TONES: Record<StatCardTone, string> = {
  accent: "bg-accent-soft text-accent-text",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
};

export type StatCardProps = {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: IconName;
  /** The color of the icon's disc. Default accent. */
  tone?: StatCardTone;
  /** One link or button under the number. */
  action?: React.ReactNode;
};

export function StatCard({ label, value, hint, icon, tone = "accent", action }: StatCardProps) {
  return (
    <Surface className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-3">
        {icon ? (
          <span className={cx("inline-flex size-10 shrink-0 items-center justify-center rounded-full", TONES[tone])}>
            <Icon name={icon} />
          </span>
        ) : null}
        <p className="min-w-0 font-body text-sm font-medium text-fg-muted">{label}</p>
      </div>
      <p className="font-display text-2xl font-bold tabular-nums wrap-anywhere text-fg">{value}</p>
      {hint ? <p className="font-body text-sm text-fg-muted">{hint}</p> : null}
      {action}
    </Surface>
  );
}
```

- [ ] **Step 5: Create `src/components/ui/empty-state.tsx`**

```tsx
// EmptyState (UI redesign, UX-10): what a list shows when it has nothing: a title, an optional
// sentence and an optional action. Server component, no text of its own.

import { cx } from "./cx";
import { Surface } from "./surface";

export type EmptyStateProps = {
  title: string;
  body?: string;
  action?: React.ReactNode;
  /** The heading level of the title, to fit the page's outline. Default 2. */
  headingLevel?: 2 | 3;
  className?: string;
};

export function EmptyState({ title, body, action, headingLevel = 2, className }: EmptyStateProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  return (
    <Surface as="section" className={cx("flex flex-col items-center gap-2 text-center", className)}>
      <Heading className="font-display text-lg font-semibold text-fg">{title}</Heading>
      {body ? <p className="max-w-prose font-body text-sm text-fg-muted">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </Surface>
  );
}
```

- [ ] **Step 6: Create `src/components/ui/banner.tsx`**

```tsx
// Banner (UI redesign): a notice across the top of a section, in one of four tones. Each tone is
// its own status color on its own tinted fill, and the tones never swap: warning is the
// freshness and "could not load" color, danger is the over-admission color (RPT-09, RPT-10).
// Server component. The caller decides the role: "alert" for something to act on now.
// With an href the whole banner is a link (a plain anchor, so it stays pure markup).

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type BannerTone = "info" | "success" | "warning" | "danger";

const TONES: Record<BannerTone, { look: string; icon: IconName }> = {
  info: { look: "border-info bg-info-soft text-info", icon: "info" },
  success: { look: "border-success bg-success-soft text-success", icon: "check" },
  warning: { look: "border-warning bg-warning-soft text-warning", icon: "alert" },
  danger: { look: "border-danger bg-danger-soft text-danger", icon: "alert" },
};

export type BannerProps = {
  tone?: BannerTone;
  role?: "alert" | "status";
  href?: string;
  className?: string;
  children: React.ReactNode;
};

export function Banner({ tone = "info", role, href, className, children }: BannerProps) {
  const { look, icon } = TONES[tone];
  const classes = cx("flex items-start gap-3 rounded-ui-md border p-4 font-body text-sm font-medium", look, className);
  const content = (
    <>
      <Icon name={icon} className="mt-0.5" />
      <span className="min-w-0">{children}</span>
    </>
  );
  if (href !== undefined) {
    return (
      <a
        href={href}
        role={role}
        className={cx(classes, "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text")}
      >
        {content}
      </a>
    );
  }
  return (
    <div role={role} className={classes}>
      {content}
    </div>
  );
}
```

- [ ] **Step 7: Create `src/components/ui/data-table.tsx`**

```tsx
// DataTable (UI redesign, UX-09): one table that is a table on desktop and a stack of labeled
// rows on phone, from the same markup (so a control inside a cell exists once). On phone each
// cell shows its column's header before its value, taken from data-label. A cell with nothing
// in it is hidden on phone: a line that has nothing to say is not drawn.
// Server component, no text of its own.

import { cx } from "./cx";

export type DataTableColumn = {
  key: string;
  header: string;
  /** "end" right-aligns the column on desktop (numbers, money). Default "start". */
  align?: "start" | "end";
};

export type DataTableRow = {
  key: string;
  /** The cell of each column, by the column's key. */
  cells: Record<string, React.ReactNode>;
  /** "warning" tints the row (a stale device, a row tied to an alert). */
  tone?: "warning";
};

export type DataTableProps = {
  /** Names the table for assistive tech; not shown. */
  caption: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  className?: string;
};

const PHONE_CELL =
  "flex items-baseline justify-between gap-4 py-1 text-right before:shrink-0 before:text-left before:text-fg-muted before:content-[attr(data-label)] md:table-cell md:before:content-none";

export function DataTable({ caption, columns, rows, className }: DataTableProps) {
  return (
    <table className={cx("w-full border-collapse font-body text-sm text-fg", className)}>
      <caption className="sr-only">{caption}</caption>
      <thead className="hidden md:table-header-group">
        <tr className="border-b border-line bg-surface-2">
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className={cx(
                "px-4 py-3 text-xs font-semibold tracking-wide text-fg-muted uppercase",
                column.align === "end" ? "text-right" : "text-left",
              )}
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="block md:table-row-group">
        {rows.map((row) => (
          <tr
            key={row.key}
            className={cx(
              "block border-b border-line px-4 py-3 last:border-b-0 md:table-row md:p-0",
              row.tone === "warning" && "bg-warning-soft",
            )}
          >
            {columns.map((column) => {
              const value = row.cells[column.key];
              const empty = value === null || value === undefined || value === "";
              return (
                <td
                  key={column.key}
                  data-label={column.header}
                  className={cx(
                    empty ? "hidden md:table-cell" : PHONE_CELL,
                    "md:px-4 md:py-3",
                    column.align === "end" ? "md:text-right" : "md:text-left",
                  )}
                >
                  <span className="min-w-0 wrap-anywhere">{value}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

- [ ] **Step 8: Run the tests to verify they pass**

Run: `npx vitest run src/components/ui`
Expected: PASS. If "Tailwind compiles the classes" lists a class, that class name is wrong for Tailwind 4: fix the class in the component, not the test.

- [ ] **Step 9: Commit**

```powershell
git add -- src
git commit -m "feat: page header, stat card, empty state, banner and data table"
```

---

### Task 6: Sales chart and progress dial

**Files:**
- Create: `src/lib/chart-geometry.ts`, `src/lib/chart-geometry.test.ts`, `src/components/ui/sales-chart.tsx`, `src/components/ui/progress-ring.tsx`
- Test: `src/lib/chart-geometry.test.ts`, `src/components/ui/daylight.test.ts`

**Interfaces:**
- Produces:
  - `src/lib/chart-geometry.ts`: `type ChartPoint = { x: number; y: number }`; `chartPoints(values: readonly number[], width: number, height: number, padding: number): ChartPoint[]`; `linePath(points): string`; `areaPath(points, baseline: number): string`; `clampFraction(value: number): number`; `dialDash(fraction: number, radius: number): { circumference: number; filled: number }`.
  - `SalesChart({ summary, points, emptyText, className? })` with `SalesChartPoint = { label: string; value: number }`. `summary` is the chart's accessible description.
  - `ProgressRing({ fraction, valueText, label, className? })`; `fraction` is 0 to 1, `valueText` the already formatted percentage, `label` the accessible description.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/chart-geometry.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { areaPath, chartPoints, clampFraction, dialDash, linePath } from "./chart-geometry";

describe("chartPoints", () => {
  it("spreads the values across the width and puts the largest at the top", () => {
    expect(chartPoints([0, 5, 10], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 50, y: 25 },
      { x: 100, y: 0 },
    ]);
  });

  it("keeps the padding on every side", () => {
    expect(chartPoints([0, 10], 100, 50, 10)).toEqual([
      { x: 10, y: 40 },
      { x: 90, y: 10 },
    ]);
  });

  it("centers a single value, and returns nothing for no values", () => {
    expect(chartPoints([7], 100, 50, 0)).toEqual([{ x: 50, y: 0 }]);
    expect(chartPoints([], 100, 50, 0)).toEqual([]);
  });

  it("draws all zeros on the baseline instead of dividing by zero", () => {
    expect(chartPoints([0, 0], 100, 50, 0)).toEqual([
      { x: 0, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe("paths", () => {
  const points = [
    { x: 0, y: 50 },
    { x: 50, y: 25 },
    { x: 100, y: 0 },
  ];

  it("linePath moves to the first point and draws to the rest", () => {
    expect(linePath(points)).toBe("M0 50 L50 25 L100 0");
    expect(linePath([])).toBe("");
  });

  it("areaPath closes the line down to the baseline", () => {
    expect(areaPath(points, 50)).toBe("M0 50 L50 25 L100 0 L100 50 L0 50 Z");
    expect(areaPath([], 50)).toBe("");
  });
});

describe("the dial", () => {
  it("clampFraction keeps a value between 0 and 1 and turns nonsense into 0", () => {
    expect(clampFraction(0.5)).toBe(0.5);
    expect(clampFraction(-1)).toBe(0);
    expect(clampFraction(7)).toBe(1);
    expect(clampFraction(Number.NaN)).toBe(0);
  });

  it("dialDash gives the circle's length and the filled part of it", () => {
    expect(dialDash(0.5, 50)).toEqual({ circumference: 314.16, filled: 157.08 });
    expect(dialDash(0, 50).filled).toBe(0);
    expect(dialDash(2, 50).filled).toBe(314.16);
  });
});
```

In `src/components/ui/daylight.test.ts`, add the imports:

```ts
import { ProgressRing } from "./progress-ring";
import { SalesChart } from "./sales-chart";
```

and append:

```ts
describe("SalesChart", () => {
  const points = [
    { label: "Dec 12", value: 4 },
    { label: "Dec 13", value: 9 },
    { label: "Dec 14", value: 2 },
  ];
  const markup = html(h(SalesChart, { summary: "15 entries sold across 3 days", points, emptyText: "No sales yet." }));

  it("is an image with a text description, in the accent color", () => {
    expect(markup).toMatch(/^<figure /);
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="15 entries sold across 3 days"');
    expect(markup).toContain("text-accent");
    expect(markup).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it("draws the area, the line and one dot per day, and names the first and last day", () => {
    expect(markup.match(/<path /g)?.length).toBe(2);
    expect(markup.match(/<circle /g)?.length).toBe(3);
    expect(markup).toContain("Dec 12");
    expect(markup).toContain("Dec 14");
    expect(markup).not.toContain("Dec 13");
  });

  it("drops the dots when there are many days", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ label: `d${index}`, value: index }));
    const long = html(h(SalesChart, { summary: "s", points: many, emptyText: "e" }));
    expect(long).not.toContain("<circle");
  });

  it("says so in words when there is nothing to draw", () => {
    const empty = html(h(SalesChart, { summary: "s", points: [], emptyText: "No sales yet." }));
    expect(empty).toMatch(/^<p /);
    expect(empty).toContain("No sales yet.");
    expect(empty).not.toContain("<svg");
  });
});

describe("ProgressRing", () => {
  it("is an image with a text description and shows the formatted value", () => {
    const markup = html(h(ProgressRing, { fraction: 0.68, valueText: "68%", label: "852 of 1,248 entries admitted" }));
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="852 of 1,248 entries admitted"');
    expect(markup).toContain(">68%<");
    expect(markup.match(/<circle /g)?.length).toBe(2);
    expect(markup).toContain("stroke-dasharray");
  });

  it("draws only the track at zero, so no dot shows", () => {
    const markup = html(h(ProgressRing, { fraction: 0, valueText: "0%", label: "x" }));
    expect(markup.match(/<circle /g)?.length).toBe(1);
  });

  it("Tailwind compiles the classes of both charts", async () => {
    const all = [
      html(h(SalesChart, { summary: "s", points: [{ label: "a", value: 1 }, { label: "b", value: 2 }], emptyText: "e" })),
      html(h(SalesChart, { summary: "s", points: [], emptyText: "e" })),
      html(h(ProgressRing, { fraction: 0.5, valueText: "50%", label: "x" })),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/chart-geometry.test.ts src/components/ui/daylight.test.ts`
Expected: FAIL: the three modules cannot be resolved.

- [ ] **Step 3: Create `src/lib/chart-geometry.ts`**

```ts
// The arithmetic of the two charts (UI redesign): numbers in, SVG coordinates out. Pure, so the
// components stay markup and the numbers are easy to test. Coordinates are rounded to two
// decimals to keep the markup short and stable.

export type ChartPoint = { x: number; y: number };

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * One point per value, left to right across a width by height box with `padding` on every side.
 * The largest value touches the top of the inner box and 0 sits on its bottom. A single value is
 * centered. All zeros stay on the bottom (the scale never divides by zero).
 */
export function chartPoints(
  values: readonly number[],
  width: number,
  height: number,
  padding: number,
): ChartPoint[] {
  const peak = Math.max(1, ...values);
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  return values.map((value, index) => ({
    x: round(values.length === 1 ? width / 2 : padding + (innerWidth * index) / (values.length - 1)),
    y: round(height - padding - (Math.max(0, value) / peak) * innerHeight),
  }));
}

/** An SVG path through the points: "M0 50 L50 25 L100 0". Empty for no points. */
export function linePath(points: readonly ChartPoint[]): string {
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
}

/** The line, closed down to `baseline`: the filled area under it. Empty for no points. */
export function areaPath(points: readonly ChartPoint[], baseline: number): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return "";
  return `${linePath(points)} L${last.x} ${baseline} L${first.x} ${baseline} Z`;
}

/** A fraction kept between 0 and 1. Anything that is not a finite number is 0. */
export function clampFraction(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** For a dial of `radius`: the length of the whole circle and of the part to fill. */
export function dialDash(fraction: number, radius: number): { circumference: number; filled: number } {
  const circumference = round(2 * Math.PI * radius);
  return { circumference, filled: round(circumference * clampFraction(fraction)) };
}
```

- [ ] **Step 4: Create `src/components/ui/sales-chart.tsx`**

```tsx
// SalesChart (UI redesign, RPT-05): entries sold per day as an area chart, hand-written SVG, no
// charting dependency. Server component: no script, no animation. The picture is described in
// words (summary) for assistive tech, and the caption names the first and last day. With no
// points it says so instead of drawing an empty box. The color is the accent, through
// currentColor, so no color value is written here.

import { areaPath, chartPoints, linePath } from "@/lib/chart-geometry";
import { cx } from "./cx";

const WIDTH = 600;
const HEIGHT = 200;
const PADDING = 12;
/** More days than this and the dots crowd the line, so only the line is drawn. */
const MAX_DOTS = 14;

export type SalesChartPoint = { label: string; value: number };

export type SalesChartProps = {
  /** What the chart shows, in a sentence, for assistive tech. */
  summary: string;
  points: readonly SalesChartPoint[];
  emptyText: string;
  className?: string;
};

export function SalesChart({ summary, points, emptyText, className }: SalesChartProps) {
  if (points.length === 0) {
    return <p className={cx("font-body text-sm text-fg-muted", className)}>{emptyText}</p>;
  }
  const coords = chartPoints(
    points.map((point) => point.value),
    WIDTH,
    HEIGHT,
    PADDING,
  );
  const baseline = HEIGHT - PADDING;
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure className={cx("flex flex-col gap-2", className)}>
      <svg role="img" aria-label={summary} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full text-accent">
        <path d={areaPath(coords, baseline)} fill="currentColor" fillOpacity="0.15" />
        <path
          d={linePath(coords)}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {coords.length <= MAX_DOTS
          ? coords.map((point) => (
              <circle key={`${point.x}-${point.y}`} cx={point.x} cy={point.y} r="5" fill="currentColor" />
            ))
          : null}
      </svg>
      <figcaption className="flex justify-between gap-4 font-body text-xs text-fg-muted">
        <span>{first?.label}</span>
        {points.length > 1 ? <span>{last?.label}</span> : null}
      </figcaption>
    </figure>
  );
}
```

- [ ] **Step 5: Create `src/components/ui/progress-ring.tsx`**

Mind the constraint: no identifier named `ring` in this file.

```tsx
// ProgressRing (UI redesign, RPT-08): a dial that fills with a fraction, with the formatted
// value in its middle. Hand-written SVG, server component, no animation. The caller formats the
// value (a percentage reads differently per language) and describes the dial in words (label).
// Colors come through currentColor from token classes.

import { dialDash } from "@/lib/chart-geometry";
import { cx } from "./cx";

const SIZE = 120;
const RADIUS = 52;
const STROKE = 10;

export type ProgressRingProps = {
  /** 0 to 1. Anything outside is clamped. */
  fraction: number;
  /** The value as text, already formatted: "68%". */
  valueText: string;
  /** What the dial shows, in a sentence, for assistive tech. */
  label: string;
  className?: string;
};

export function ProgressRing({ fraction, valueText, label, className }: ProgressRingProps) {
  const { circumference, filled } = dialDash(fraction, RADIUS);
  const center = SIZE / 2;
  return (
    <div role="img" aria-label={label} className={cx("relative size-28 shrink-0", className)}>
      <svg aria-hidden="true" viewBox={`0 0 ${SIZE} ${SIZE}`} className="size-full -rotate-90">
        <circle cx={center} cy={center} r={RADIUS} fill="none" stroke="currentColor" strokeWidth={STROKE} className="text-line" />
        {filled > 0 ? (
          <circle
            cx={center}
            cy={center}
            r={RADIUS}
            fill="none"
            stroke="currentColor"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
            className="text-accent"
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center font-display text-xl font-bold tabular-nums text-fg">
        {valueText}
      </span>
    </div>
  );
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/lib/chart-geometry.test.ts src/components/ui`
Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add -- src
git commit -m "feat: sales chart and progress dial as hand-written SVG"
```

---

### Task 7: Navigation components

**Files:**
- Create: `src/lib/nav-match.ts`, `src/lib/nav-match.test.ts`, `src/components/ui/nav-link.tsx`, `src/components/ui/tabs.tsx`, `src/components/ui/app-shell.tsx`, `src/components/ui/locale-switch.tsx`
- Modify: `src/components/ui/motion.test.ts`
- Test: `src/lib/nav-match.test.ts`, `src/components/ui/daylight.test.ts`

**Interfaces:**
- Consumes: `Icon`, `IconName`, `cx`; `Link` and `usePathname` from `@/i18n/navigation` (`usePathname` returns the path without the locale prefix); `routing` from `@/i18n/routing`.
- Produces:
  - `isActivePath(pathname: string, item: { href: string; exact?: boolean; also?: readonly string[] }): boolean`.
  - `NavLink(props: NavLinkProps)` with `NavLinkProps = { href: string; label: string; icon?: IconName; count?: number | null; exact?: boolean; also?: readonly string[]; active?: boolean; variant?: "side" | "bottom" | "tab"; prefetch?: boolean }`. `active`, when given, overrides the pathname match.
  - `Tabs({ label, items, className? })` with `TabItem = Pick<NavLinkProps, "href" | "label" | "count" | "exact" | "also" | "active" | "prefetch">`.
  - `AppShell({ navLabel, menuLabel, brand, items, footer, children })` with `ShellNavItem = { href: string; label: string; icon: IconName; count?: number | null; exact?: boolean; also?: readonly string[] }`. The shell's chrome (sidebar, phone header, bottom bar) carries `theme-app`; the content area does not, so the caller decides its scope.
  - `LocaleSwitch({ label }: { label: string })`.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/nav-match.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isActivePath } from "./nav-match";

describe("isActivePath", () => {
  it("matches the item's own address and everything under it", () => {
    expect(isActivePath("/dashboard/acme/team", { href: "/dashboard/acme/team" })).toBe(true);
    expect(isActivePath("/dashboard/acme/team/invite", { href: "/dashboard/acme/team" })).toBe(true);
    expect(isActivePath("/dashboard/acme/teams", { href: "/dashboard/acme/team" })).toBe(false);
    expect(isActivePath("/dashboard/acme", { href: "/dashboard/acme/team" })).toBe(false);
  });

  it("exact matches only the address itself", () => {
    const item = { href: "/dashboard/acme", exact: true };
    expect(isActivePath("/dashboard/acme", item)).toBe(true);
    expect(isActivePath("/dashboard/acme/team", item)).toBe(false);
  });

  it("also adds other sections that count as this item", () => {
    const events = { href: "/dashboard/acme", exact: true, also: ["/dashboard/acme/events"] };
    expect(isActivePath("/dashboard/acme/events/123/orders", events)).toBe(true);
    expect(isActivePath("/dashboard/acme/team", events)).toBe(false);
  });

  it("ignores a trailing slash", () => {
    expect(isActivePath("/dashboard/acme/", { href: "/dashboard/acme", exact: true })).toBe(true);
  });
});
```

In `src/components/ui/daylight.test.ts`:

Change the vitest import to `import { describe, expect, it, vi } from "vitest";`.

Directly after the imports, add the mocks (Vitest hoists them above the imports):

```ts
// NavLink and LocaleSwitch read the pathname and the locale from next-intl, which needs a running
// app. Here the pathname comes from this object and the Link is a plain anchor.
const nav = vi.hoisted(() => ({ pathname: "/dashboard/acme" }));

vi.mock("@/i18n/navigation", async () => {
  const { createElement } = await import("react");
  return {
    usePathname: () => nav.pathname,
    Link: ({ href, locale, prefetch, ...rest }: Record<string, unknown>) => {
      void prefetch;
      return createElement("a", { href: `${typeof locale === "string" ? `/${locale}` : ""}${String(href)}`, ...rest });
    },
  };
});

vi.mock("next-intl", () => ({ useLocale: () => "es" }));
```

Add the imports:

```ts
import { AppShell } from "./app-shell";
import { LocaleSwitch } from "./locale-switch";
import { NavLink } from "./nav-link";
import { Tabs } from "./tabs";
```

and append:

```ts
describe("NavLink", () => {
  it("marks the item of the current page, and only that one", () => {
    nav.pathname = "/dashboard/acme/team";
    const team = html(h(NavLink, { href: "/dashboard/acme/team", label: "Team", icon: "users" }));
    const settings = html(h(NavLink, { href: "/dashboard/acme/settings", label: "Settings", icon: "settings" }));
    expect(team).toContain('aria-current="page"');
    expect(team).toContain("bg-accent-soft");
    expect(settings).not.toContain("aria-current");
    expect(settings).not.toContain("bg-accent-soft");
  });

  it("an explicit active wins over the pathname", () => {
    nav.pathname = "/dashboard/acme";
    expect(html(h(NavLink, { href: "/dashboard/acme?when=past", label: "Past", active: true, variant: "tab" }))).toContain(
      'aria-current="page"',
    );
    expect(html(h(NavLink, { href: "/dashboard/acme", label: "Upcoming", active: false, variant: "tab" }))).not.toContain(
      "aria-current",
    );
  });

  it("shows a count above zero and nothing for zero or none", () => {
    const base = { href: "/x", label: "Orders" };
    expect(html(h(NavLink, { ...base, count: 3 }))).toContain(">3<");
    expect(html(h(NavLink, { ...base, count: 0 }))).not.toContain(">0<");
    expect(html(h(NavLink, { ...base, count: null }))).not.toContain("rounded-full");
  });

  it("every variant is a 44 px target with a visible focus ring", () => {
    for (const variant of ["side", "bottom", "tab"] as const) {
      const markup = html(h(NavLink, { href: "/x", label: "X", variant }));
      expect(markup, variant).toMatch(/min-h-1[14]/);
      expect(markup, variant).toContain("focus-visible:outline-accent-text");
    }
  });
});

describe("Tabs", () => {
  it("is a labeled navigation with one link per item", () => {
    nav.pathname = "/dashboard/acme/events/1/orders";
    const markup = html(
      h(Tabs, {
        label: "Event sections",
        items: [
          { href: "/dashboard/acme/events/1", label: "Overview", exact: true },
          { href: "/dashboard/acme/events/1/orders", label: "Orders", count: 2 },
        ],
      }),
    );
    expect(markup).toMatch(/^<nav /);
    expect(markup).toContain('aria-label="Event sections"');
    expect(markup.match(/<a /g)?.length).toBe(2);
    expect(markup.match(/aria-current="page"/g)?.length).toBe(1);
    expect(markup).toContain(">2<");
    expect(markup).toContain("overflow-x-auto");
  });
});

describe("AppShell", () => {
  const items = [
    { href: "/dashboard/acme", label: "Events", icon: "calendar" as const, exact: true },
    { href: "/dashboard/acme/team", label: "Team", icon: "users" as const },
  ];
  const shell = () =>
    html(
      h(
        AppShell,
        {
          navLabel: "Main navigation",
          menuLabel: "Menu",
          brand: h("span", { id: "brand" }, "Acme"),
          items,
          footer: h("span", { id: "footer" }, "Sign out"),
        },
        h("p", { id: "content" }, "Page"),
      ),
    );

  it("renders the sidebar, the phone header and the bottom bar around the content", () => {
    nav.pathname = "/dashboard/acme";
    const markup = shell();
    expect(markup).toContain("<aside");
    expect(markup.match(/aria-label="Main navigation"/g)?.length).toBe(2);
    expect(markup.match(/id="content"/g)?.length).toBe(1);
    // The brand and the footer are in the sidebar and again in the phone header.
    expect(markup.match(/id="brand"/g)?.length).toBe(2);
    expect(markup.match(/id="footer"/g)?.length).toBe(2);
    expect(markup).toContain('aria-label="Menu"');
  });

  it("its chrome opts in to the Daylight scope; the content area does not", () => {
    const markup = shell();
    expect(markup.match(/theme-app/g)?.length).toBe(3);
    expect(/<div class="[^"]*theme-app[^"]*">\s*<p id="content"/.test(markup)).toBe(false);
  });

  it("each item is in the sidebar and in the bottom bar", () => {
    const markup = shell();
    expect(markup.match(/>Events</g)?.length).toBe(2);
    expect(markup.match(/>Team</g)?.length).toBe(2);
  });
});

describe("LocaleSwitch", () => {
  it("links to the same page in the other language", () => {
    nav.pathname = "/dashboard/acme/team";
    const markup = html(h(LocaleSwitch, { label: "Change language" }));
    expect(markup).toContain('href="/en/dashboard/acme/team"');
    expect(markup).toContain(">English<");
    expect(markup).toContain('aria-label="Change language: English"');
    expect(markup).toContain("min-h-11");
  });

  it("Tailwind compiles the classes of the navigation components", async () => {
    nav.pathname = "/x";
    const all = [
      ...(["side", "bottom", "tab"] as const).flatMap((variant) => [
        html(h(NavLink, { href: "/x", label: "X", icon: "home", count: 2, variant })),
        html(h(NavLink, { href: "/y", label: "Y", variant })),
      ]),
      html(h(Tabs, { label: "t", items: [{ href: "/x", label: "X" }] })),
      html(h(AppShell, { navLabel: "n", menuLabel: "m", brand: "b", items: [], footer: "f" }, "c")),
      html(h(LocaleSwitch, { label: "l" })),
    ].join("");
    expect(await missingClasses(all)).toEqual([]);
  });
});
```

In `src/components/ui/motion.test.ts`, change the expected client list to:

```ts
    expect(clients).toEqual([
      "animated-number.tsx",
      "locale-switch.tsx",
      "nav-link.tsx",
      "reveal.tsx",
      "theme-toggle.tsx",
    ]);
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/nav-match.test.ts src/components/ui`
Expected: FAIL: the new modules cannot be resolved.

- [ ] **Step 3: Create `src/lib/nav-match.ts`**

```ts
// Which navigation item is the current one (UI redesign). Pure, so the rule is tested without a
// browser. Addresses are the ones next-intl's usePathname returns: without the locale prefix.

export type NavMatch = {
  href: string;
  /** Only the address itself counts, not what is under it. */
  exact?: boolean;
  /** Other sections that also count as this item (the events list owns /events/...). */
  also?: readonly string[];
};

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function isActivePath(pathname: string, item: NavMatch): boolean {
  const path = trimSlash(pathname);
  const under = (base: string) => path === base || path.startsWith(`${base}/`);
  if (item.exact === true ? path === item.href : under(item.href)) return true;
  return (item.also ?? []).some(under);
}
```

- [ ] **Step 4: Create `src/components/ui/nav-link.tsx`**

```tsx
"use client";

// NavLink is a client component because it reads the current pathname to mark the active item:
// a layout does not re-render on navigation, so it cannot know which page is showing.
//
// One item of navigation in three looks: "side" (the desktop sidebar), "bottom" (the phone tab
// bar) and "tab" (a row of tabs). The active item gets aria-current="page". A server component
// that already knows which tab is active (one driven by a search param) passes `active`.

import { Link, usePathname } from "@/i18n/navigation";
import { isActivePath } from "@/lib/nav-match";
import { cx } from "./cx";
import { Icon, type IconName } from "./icon";

export type NavLinkVariant = "side" | "bottom" | "tab";

export type NavLinkProps = {
  href: string;
  label: string;
  icon?: IconName;
  /** A number beside the label (orders awaiting review). Shown only above zero. */
  count?: number | null;
  exact?: boolean;
  also?: readonly string[];
  /** Overrides the pathname match. */
  active?: boolean;
  variant?: NavLinkVariant;
  prefetch?: boolean;
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

const LOOKS: Record<NavLinkVariant, { base: string; on: string; off: string }> = {
  side: {
    base: "flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium",
    on: "bg-accent-soft text-accent-text",
    off: "text-fg-muted hover:bg-surface-2 hover:text-fg",
  },
  bottom: {
    base: "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 font-body text-xs font-medium",
    on: "text-accent-text",
    off: "text-fg-muted",
  },
  tab: {
    base: "-mb-px inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 font-body text-sm font-medium whitespace-nowrap",
    on: "border-accent text-fg",
    off: "border-transparent text-fg-muted hover:text-fg",
  },
};

export function NavLink({
  href,
  label,
  icon,
  count,
  exact,
  also,
  active,
  variant = "side",
  prefetch,
}: NavLinkProps) {
  const pathname = usePathname();
  const current = active ?? isActivePath(pathname, { href, exact, also });
  const look = LOOKS[variant];
  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-current={current ? "page" : undefined}
      className={cx(look.base, FOCUS, current ? look.on : look.off)}
    >
      {icon ? <Icon name={icon} /> : null}
      <span className="max-w-full min-w-0 truncate">{label}</span>
      {typeof count === "number" && count > 0 ? (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-white tabular-nums">
          {count}
        </span>
      ) : null}
    </Link>
  );
}
```

- [ ] **Step 5: Create `src/components/ui/tabs.tsx`**

```tsx
// Tabs (UI redesign): a row of link tabs, each a real page. It scrolls sideways on a phone
// instead of wrapping. Server component: the active state lives in NavLink.

import { cx } from "./cx";
import { NavLink, type NavLinkProps } from "./nav-link";

export type TabItem = Pick<NavLinkProps, "href" | "label" | "count" | "exact" | "also" | "active" | "prefetch">;

export type TabsProps = {
  /** Names the navigation for assistive tech. */
  label: string;
  items: readonly TabItem[];
  className?: string;
};

export function Tabs({ label, items, className }: TabsProps) {
  return (
    <nav aria-label={label} className={cx("overflow-x-auto border-b border-line", className)}>
      <ul className="flex min-w-max gap-1">
        {items.map((item) => (
          <li key={item.href}>
            <NavLink {...item} variant="tab" />
          </li>
        ))}
      </ul>
    </nav>
  );
}
```

- [ ] **Step 6: Create `src/components/ui/app-shell.tsx`**

```tsx
// AppShell (UI redesign, UX-09): the frame of a dashboard. On desktop a sidebar on the left; on
// phone a slim header on top and a tab bar at the bottom. Server component: the active item is
// NavLink's job.
//
// The chrome (sidebar, phone header, bottom bar) opts in to the Daylight scope with .theme-app.
// The content area does NOT: while pages are being migrated the caller decides, per route,
// whether the content is Daylight or still legacy. When the last page is migrated the scope
// moves to :root and these classes go away.
//
// The footer (account, language, theme, sign out) is rendered twice: at the bottom of the
// sidebar, and inside the phone header's menu, which is a plain <details> and needs no script.

import { cx } from "./cx";
import { Icon, type IconName } from "./icon";
import { NavLink } from "./nav-link";

export type ShellNavItem = {
  href: string;
  label: string;
  icon: IconName;
  count?: number | null;
  exact?: boolean;
  also?: readonly string[];
};

export type AppShellProps = {
  /** Names the main navigation for assistive tech. */
  navLabel: string;
  /** Names the phone menu's button. */
  menuLabel: string;
  /** The top of the sidebar: who this dashboard belongs to. */
  brand: React.ReactNode;
  items: readonly ShellNavItem[];
  footer: React.ReactNode;
  children: React.ReactNode;
};

const CHROME = "theme-app bg-surface-1 font-body text-fg";

export function AppShell({ navLabel, menuLabel, brand, items, footer, children }: AppShellProps) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <aside
        className={cx(
          CHROME,
          "hidden w-64 shrink-0 flex-col gap-6 border-r border-line p-4 lg:sticky lg:top-0 lg:flex lg:h-dvh",
        )}
      >
        {brand}
        <nav aria-label={navLabel} className="flex flex-1 flex-col gap-1 overflow-y-auto">
          {items.map((item) => (
            <NavLink key={item.href} {...item} variant="side" />
          ))}
        </nav>
        <div className="flex flex-col gap-1 border-t border-line pt-4">{footer}</div>
      </aside>

      <header className={cx(CHROME, "flex items-center justify-between gap-3 border-b border-line px-4 py-2 lg:hidden")}>
        <div className="min-w-0 flex-1">{brand}</div>
        <details className="relative">
          <summary
            aria-label={menuLabel}
            className="flex size-11 cursor-pointer list-none items-center justify-center rounded-ui-sm text-fg-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text [&::-webkit-details-marker]:hidden"
          >
            <Icon name="more" />
          </summary>
          <div className="absolute right-0 z-20 mt-2 flex w-60 flex-col gap-1 rounded-ui-md border border-line bg-surface-3 p-2 elevation-raised">
            {footer}
          </div>
        </details>
      </header>

      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">{children}</div>

      <nav
        aria-label={navLabel}
        className={cx(
          CHROME,
          "fixed inset-x-0 bottom-0 z-10 flex border-t border-line pb-[env(safe-area-inset-bottom)] lg:hidden",
        )}
      >
        {items.map((item) => (
          <NavLink key={item.href} {...item} variant="bottom" />
        ))}
      </nav>
    </div>
  );
}
```

- [ ] **Step 7: Create `src/components/ui/locale-switch.tsx`**

```tsx
"use client";

// LocaleSwitch is a client component because it reads the current pathname, to link to the same
// page in the other language.
//
// The product has two languages, so the switch is one link that names the other one. A
// language's name is written in that language and is not translated.

import { useLocale } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { Icon } from "./icon";

const NAMES: Record<string, string> = { es: "Español", en: "English" };

export function LocaleSwitch({ label }: { label: string }) {
  const locale = useLocale();
  const pathname = usePathname();
  const other = routing.locales.find((candidate) => candidate !== locale) ?? routing.defaultLocale;
  const name = NAMES[other] ?? other;
  return (
    <Link
      href={pathname}
      locale={other}
      aria-label={`${label}: ${name}`}
      className="inline-flex min-h-11 items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <Icon name="globe" />
      <span>{name}</span>
    </Link>
  );
}
```

- [ ] **Step 8: Run the tests to verify they pass**

Run: `npx vitest run src/lib/nav-match.test.ts src/components/ui`
Expected: PASS.

- [ ] **Step 9: Run the full check and commit**

Run: `npm run check`
Expected: PASS.

```powershell
git add -- src
git commit -m "feat: navigation link, tabs, app shell and language switch"
```

---

### Task 8: The dashboard shell layout

**Files:**
- Create: `src/app/[locale]/dashboard/[orgSlug]/org-context.ts`, `org-context.test.ts`, `shell-nav.ts`, `shell-nav.test.ts`, `migrated-routes.ts`, `migrated-routes.test.ts`, `migrated-scope.tsx`, `layout.tsx` (all in that folder)
- Modify: `messages/en.app.json`, `messages/es.app.json`

**Interfaces:**
- Consumes: `AppShell`, `ShellNavItem`, `ThemeToggle`, `LocaleSwitch`, `Icon`; `can`, `ORG_ROLES`, `OrgRole` from `@/lib/permissions`; `readRrppCode` from `@/lib/rrpp`; `createClient` from `@/lib/supabase/server`; `signOut` from `src/app/[locale]/dashboard/actions.ts`.
- Produces:
  - `loadOrgContext(orgSlug: string): Promise<OrgContextResult>`, cached per request, where `OrgContextResult = { status: "signed_out" } | { status: "no_org" } | { status: "ok"; context: OrgContext }` and `OrgContext = { user: { id: string; email: string }; org: { id: string; name: string; slug: string }; role: OrgRole | null; rrppCode: string | null }`. `role` is `null` for a signed-in person who is not an active member (a platform admin, for example).
  - `orgNavItems(orgSlug: string, role: OrgRole, labels: { events: string; team: string; settings: string }): ShellNavItem[]`.
  - `isMigratedRoute(segments: readonly string[]): boolean`; segments are the ones below `/dashboard/[orgSlug]`.
  - Message namespace `Shell` (keys listed in Step 1).

- [ ] **Step 1: Add the `Shell` messages**

In `messages/en.app.json`, add this top-level key (before the final closing brace; add a comma after the previous entry):

```json
  "Shell": {
    "nav": "Main navigation",
    "menu": "Menu",
    "events": "Events",
    "team": "Team",
    "settings": "Settings",
    "allOrganizations": "All organizations",
    "signOut": "Sign out",
    "switchLanguage": "Change language",
    "viewPublicPage": "View public page",
    "awaitingCount": "{count, plural, one {# to review} other {# to review}}",
    "theme": {
      "label": "Theme",
      "system": "Auto",
      "light": "Light",
      "dark": "Dark"
    },
    "eventTabs": {
      "label": "Event sections",
      "overview": "Overview",
      "orders": "Orders",
      "tickets": "Tickets",
      "mySales": "My sales",
      "analytics": "Analytics",
      "commissions": "Commissions",
      "audit": "Activity",
      "settings": "Settings"
    }
  }
```

In `messages/es.app.json`, add the same key:

```json
  "Shell": {
    "nav": "Navegación principal",
    "menu": "Menú",
    "events": "Eventos",
    "team": "Equipo",
    "settings": "Ajustes",
    "allOrganizations": "Todas las organizaciones",
    "signOut": "Salir",
    "switchLanguage": "Cambiar idioma",
    "viewPublicPage": "Ver página pública",
    "awaitingCount": "{count, plural, one {# por revisar} other {# por revisar}}",
    "theme": {
      "label": "Tema",
      "system": "Automático",
      "light": "Claro",
      "dark": "Oscuro"
    },
    "eventTabs": {
      "label": "Secciones del evento",
      "overview": "Resumen",
      "orders": "Pedidos",
      "tickets": "Entradas",
      "mySales": "Mis ventas",
      "analytics": "Analítica",
      "commissions": "Comisiones",
      "audit": "Actividad",
      "settings": "Ajustes"
    }
  }
```

Run: `npx vitest run src/i18n/messages.test.ts`
Expected: PASS (both files have the same keys).

- [ ] **Step 2: Write the failing tests**

Create `src/app/[locale]/dashboard/[orgSlug]/org-context.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrgContext } from "./org-context";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  user: null as { id: string; email?: string } | null,
  org: null as { id: string; name: string; slug: string } | null,
  membership: null as { role: unknown; rrpp_code: unknown } | null,
  filters: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          state.filters.push(`${table}.${column}=${String(value)}`);
          return builder;
        },
        maybeSingle: async () => ({ data: table === "organizations" ? state.org : state.membership, error: null }),
      };
      return builder;
    },
  }),
}));

const ORG = { id: "org-1", name: "Acme", slug: "acme" };

beforeEach(() => {
  state.user = { id: "user-1", email: "ana@example.test" };
  state.org = ORG;
  state.membership = { role: "manager", rrpp_code: null };
  state.filters = [];
});

describe("loadOrgContext", () => {
  it("says signed_out without a session, before asking for anything else", async () => {
    state.user = null;
    expect(await loadOrgContext("acme")).toEqual({ status: "signed_out" });
    expect(state.filters).toEqual([]);
  });

  it("says no_org when row-level security shows no such organization", async () => {
    state.org = null;
    expect(await loadOrgContext("acme")).toEqual({ status: "no_org" });
  });

  it("returns the user, the organization and the role of an active member", async () => {
    expect(await loadOrgContext("acme")).toEqual({
      status: "ok",
      context: { user: { id: "user-1", email: "ana@example.test" }, org: ORG, role: "manager", rrppCode: null },
    });
    expect(state.filters).toEqual([
      "organizations.slug=acme",
      "memberships.org_id=org-1",
      "memberships.user_id=user-1",
      "memberships.active=true",
    ]);
  });

  it("gives a null role to a person who is not an active member, or whose role it does not know", async () => {
    state.membership = null;
    const none = await loadOrgContext("acme");
    expect(none.status === "ok" && none.context.role).toBeNull();
    state.membership = { role: "emperor", rrpp_code: null };
    const unknown = await loadOrgContext("acme");
    expect(unknown.status === "ok" && unknown.context.role).toBeNull();
  });

  it("reads the promoter code only for a promoter", async () => {
    state.membership = { role: "rrpp", rrpp_code: "ana2026" };
    const promoter = await loadOrgContext("acme");
    expect(promoter.status === "ok" && promoter.context.rrppCode).toBe("ANA2026");
    state.membership = { role: "manager", rrpp_code: "ana2026" };
    const manager = await loadOrgContext("acme");
    expect(manager.status === "ok" && manager.context.rrppCode).toBeNull();
  });
});
```

Create `src/app/[locale]/dashboard/[orgSlug]/shell-nav.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { orgNavItems } from "./shell-nav";

const labels = { events: "Events", team: "Team", settings: "Settings" };
const names = (role: Parameters<typeof orgNavItems>[1]) => orgNavItems("acme", role, labels).map((item) => item.label);

describe("orgNavItems", () => {
  it("shows each role only the sections it can open", () => {
    expect(names("owner")).toEqual(["Events", "Team", "Settings"]);
    expect(names("manager")).toEqual(["Events", "Team"]);
    expect(names("payment_reviewer")).toEqual(["Events"]);
    expect(names("door_staff")).toEqual(["Events"]);
    expect(names("rrpp")).toEqual(["Events"]);
  });

  it("the events item is the organization's root and also owns everything under /events", () => {
    const [events, team] = orgNavItems("acme", "owner", labels);
    expect(events).toEqual({
      href: "/dashboard/acme",
      label: "Events",
      icon: "calendar",
      exact: true,
      also: ["/dashboard/acme/events"],
    });
    expect(team?.href).toBe("/dashboard/acme/team");
  });
});
```

Create `src/app/[locale]/dashboard/[orgSlug]/migrated-routes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isMigratedRoute } from "./migrated-routes";

describe("isMigratedRoute", () => {
  it("the events list and an event's overview are migrated", () => {
    expect(isMigratedRoute([])).toBe(true);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd"])).toBe(true);
  });

  it("every other page still shows its legacy look", () => {
    expect(isMigratedRoute(["team"])).toBe(false);
    expect(isMigratedRoute(["settings"])).toBe(false);
    expect(isMigratedRoute(["events", "new"])).toBe(false);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd", "orders"])).toBe(false);
    expect(isMigratedRoute(["events", "7e4005b0-5bc2-4d42-8f2a-8329586bccbd", "orders", "new"])).toBe(false);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run "src/app/[locale]/dashboard/[orgSlug]/org-context.test.ts" "src/app/[locale]/dashboard/[orgSlug]/shell-nav.test.ts" "src/app/[locale]/dashboard/[orgSlug]/migrated-routes.test.ts"`
Expected: FAIL: the three modules cannot be resolved.

If Vitest finds no files because of the brackets in the path, run `npx vitest run org-context shell-nav migrated-routes` instead (it filters by file name).

- [ ] **Step 4: Create `org-context.ts`**

```ts
import "server-only";

import { cache } from "react";
import { can, ORG_ROLES, type OrgRole } from "@/lib/permissions";
import { readRrppCode } from "@/lib/rrpp";
import { createClient } from "@/lib/supabase/server";

// Who is asking, about which organization, as what (UI redesign). The dashboard's layouts and
// its migrated pages all need the same three reads, so they share this one. It is wrapped in
// React's cache: within one request the layout and the page pay for it once.
//
// It decides nothing. Row-level security hides organizations the user does not belong to, and
// the membership read is filtered to the signed-in user's own ACTIVE row. A page still makes
// its own decision from the result: redirect when signed out, 404 when there is no organization
// or the role does not allow the page.

export type OrgContext = {
  user: { id: string; email: string };
  org: { id: string; name: string; slug: string };
  /** null when the signed-in person is not an active member (a platform admin, for example). */
  role: OrgRole | null;
  /** The promoter's own code, read only for the role that sells with one. */
  rrppCode: string | null;
};

export type OrgContextResult =
  | { status: "signed_out" }
  | { status: "no_org" }
  | { status: "ok"; context: OrgContext };

function readRole(value: unknown): OrgRole | null {
  return typeof value === "string" && (ORG_ROLES as readonly string[]).includes(value)
    ? (value as OrgRole)
    : null;
}

export const loadOrgContext = cache(async (orgSlug: string): Promise<OrgContextResult> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "signed_out" };

  const { data: org } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) return { status: "no_org" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role, rrpp_code")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = readRole(membership?.role);

  return {
    status: "ok",
    context: {
      user: { id: user.id, email: user.email ?? "" },
      org: { id: org.id, name: org.name, slug: org.slug },
      role,
      rrppCode: can({ role }, "view_own_sales") ? readRrppCode(membership?.rrpp_code) : null,
    },
  };
});
```

- [ ] **Step 5: Create `shell-nav.ts`**

```ts
import type { ShellNavItem } from "@/components/ui/app-shell";
import { can, type OrgRole } from "@/lib/permissions";

// The organization-level navigation (UI redesign): which sections the sidebar and the phone tab
// bar show to a role. It mirrors the checks the pages themselves make (Team: manage_team,
// Settings: manage_organization); a hidden item is a courtesy, the page's own 404 is the rule.

export function orgNavItems(
  orgSlug: string,
  role: OrgRole,
  labels: { events: string; team: string; settings: string },
): ShellNavItem[] {
  const base = `/dashboard/${orgSlug}`;
  const items: ShellNavItem[] = [
    // The events list is the organization's root address, and it owns every event page.
    { href: base, label: labels.events, icon: "calendar", exact: true, also: [`${base}/events`] },
  ];
  if (can({ role }, "manage_team")) {
    items.push({ href: `${base}/team`, label: labels.team, icon: "users" });
  }
  if (can({ role }, "manage_organization")) {
    items.push({ href: `${base}/settings`, label: labels.settings, icon: "settings" });
  }
  return items;
}
```

- [ ] **Step 6: Create `migrated-routes.ts` and `migrated-scope.tsx`**

`migrated-routes.ts`:

```ts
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
```

`migrated-scope.tsx`:

```tsx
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
```

- [ ] **Step 7: Create `layout.tsx`**

Read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/layout.md` first (`AGENTS.md`).

```tsx
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AppShell } from "@/components/ui/app-shell";
import { Icon } from "@/components/ui/icon";
import { LocaleSwitch } from "@/components/ui/locale-switch";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Link } from "@/i18n/navigation";
import { signOut } from "../actions";
import { MigratedScope } from "./migrated-scope";
import { loadOrgContext } from "./org-context";
import { orgNavItems } from "./shell-nav";

// The dashboard shell (UI redesign): the sidebar on desktop, the header and tab bar on phone,
// around every page of one organization.
//
// PRESENTATION ONLY. A layout does not re-render on navigation, so it never stands in for a
// page's own checks: every page below still redirects a signed-out visitor and answers 404 to
// whoever may not open it. When this layout cannot tell who is asking (signed out, no such
// organization, not an active member) it draws nothing of its own and lets the page speak.

const FOOTER_ITEM =
  "inline-flex min-h-11 w-full items-center gap-3 rounded-ui-sm px-3 font-body text-sm font-medium text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; orgSlug: string }>;
}) {
  const { locale, orgSlug } = await params;
  setRequestLocale(locale);

  const result = await loadOrgContext(orgSlug);
  if (result.status !== "ok") return children;
  const { org, user } = result.context;
  const role = result.context.role;
  if (role === null) return children;

  const [t, tRoles] = await Promise.all([getTranslations("Shell"), getTranslations("Dashboard.roles")]);

  const brand = (
    <Link
      href="/dashboard"
      aria-label={`${org.name}. ${t("allOrganizations")}`}
      className="flex min-h-11 min-w-0 items-center gap-3 rounded-ui-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-ui-sm bg-accent font-display text-base font-bold text-white">
        {org.name.trim().charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-display text-base font-bold text-fg">{org.name}</span>
        <span className="block truncate font-body text-xs text-fg-muted">{tRoles(role)}</span>
      </span>
    </Link>
  );

  const footer = (
    <>
      <p className="truncate px-3 font-body text-xs text-fg-muted">{user.email}</p>
      <ThemeToggle
        label={t("theme.label")}
        names={{ system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
      />
      <LocaleSwitch label={t("switchLanguage")} />
      <form action={signOut}>
        <button type="submit" className={FOOTER_ITEM}>
          <Icon name="logout" />
          <span>{t("signOut")}</span>
        </button>
      </form>
    </>
  );

  return (
    <AppShell
      navLabel={t("nav")}
      menuLabel={t("menu")}
      brand={brand}
      items={orgNavItems(org.slug, role, { events: t("events"), team: t("team"), settings: t("settings") })}
      footer={footer}
    >
      <MigratedScope>{children}</MigratedScope>
    </AppShell>
  );
}
```

- [ ] **Step 8: Run the tests and the full check**

Run: `npm run check`
Expected: PASS, including the three new test files. (`next typegen` in the typecheck step validates the layout's `params` type against the route.)

- [ ] **Step 9: Look at it in the browser**

Start the app: `npm run dev` (the local Supabase stack must be running: `npm run db:start`). Sign in as an organization owner and open `/dashboard/<org-slug>`.

Expected at this point: the Daylight sidebar on desktop (organization name, Events, Team, Settings, e-mail, theme, language, sign out); on a phone-width window a header with the menu and a bottom tab bar. The page content is still the old events list, now on a light background: its migration is the next task. Open Team: the content area is the old dark page, framed by the light shell.

Check: the theme toggle cycles Auto, Light, Dark and the sidebar follows; reloading keeps the choice with no flash; the browser console shows no hydration warning; the language link opens the same page under `/en`.

- [ ] **Step 10: Commit**

```powershell
git add -- src messages
git commit -m "feat: dashboard shell layout with sidebar, phone navigation and theme scope"
```

---

### Task 9: The events list

Rebuilds `/dashboard/[orgSlug]` as a grid of event cards with Upcoming and Past tabs. Same data, same permission rules, same links as today.

**Files:**
- Create: `src/lib/event-status-tone.ts`, `src/lib/event-status-tone.test.ts`, `src/app/[locale]/dashboard/[orgSlug]/org-event-card.tsx`, `src/app/[locale]/dashboard/[orgSlug]/org-event-card.test.ts`
- Modify: `src/app/[locale]/dashboard/[orgSlug]/org-events.ts`, `src/app/[locale]/dashboard/[orgSlug]/page.tsx`, `messages/en.app.json`, `messages/es.app.json`

**Interfaces:**
- Consumes: `loadOrgContext` (Task 8); `PageHeader`, `Tabs`, `EmptyState`, `Banner`, `Badge`, `BadgeTone`, `Surface`, `Icon`, `buttonClasses`; `coverPublicUrl` from `@/lib/event-cover`; `supabaseEnv` from `@/lib/supabase/env`; message key `Shell.awaitingCount`.
- Produces:
  - `eventStatusTone(status: unknown): BadgeTone`.
  - `OrgEvent` gains `coverPath: string | null`.
  - `OrgEventCard(props: OrgEventCardProps)` with `OrgEventCardAction = { href: string; label: string; prefetch?: boolean }` and `OrgEventCardProps = { title: string; href: string | null; coverUrl: string | null; status: { label: string; tone: BadgeTone }; when: string; timeZone: string; awaiting: string | null; actions: readonly OrgEventCardAction[]; children?: React.ReactNode }`. Renders an `<li>`.
  - Message key `Events.noPast`.

- [ ] **Step 1: Add the message**

In the `Events` namespace of `messages/en.app.json`, after `"noUpcoming"`:

```json
    "noPast": "No past events yet.",
```

In `messages/es.app.json`, same place:

```json
    "noPast": "Todavía no hay eventos pasados.",
```

- [ ] **Step 2: Write the failing tests**

Create `src/lib/event-status-tone.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { eventStatusTone } from "./event-status-tone";

describe("eventStatusTone", () => {
  it("gives each status its own meaning in color", () => {
    expect(eventStatusTone("draft")).toBe("neutral");
    expect(eventStatusTone("published")).toBe("success");
    expect(eventStatusTone("sales_closed")).toBe("warning");
    expect(eventStatusTone("ended")).toBe("neutral");
    expect(eventStatusTone("cancelled")).toBe("danger");
  });

  it("a status it does not know is neutral, never a crash", () => {
    expect(eventStatusTone("postponed")).toBe("neutral");
    expect(eventStatusTone(null)).toBe("neutral");
  });
});
```

Create `src/app/[locale]/dashboard/[orgSlug]/org-event-card.test.ts`:

```ts
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OrgEventCard, type OrgEventCardProps } from "./org-event-card";

vi.mock("@/i18n/navigation", async () => {
  const { createElement: create } = await import("react");
  return {
    Link: ({ href, prefetch, ...rest }: Record<string, unknown>) => {
      void prefetch;
      return create("a", { href: String(href), ...rest });
    },
  };
});

const BASE: OrgEventCardProps = {
  title: "Neon Nights",
  href: "/dashboard/acme/events/1",
  coverUrl: null,
  status: { label: "Published", tone: "success" },
  when: "Sat, Dec 12, 2026, 10:00 PM GMT-3",
  timeZone: "America/Asuncion",
  awaiting: null,
  actions: [],
};

function card(overrides: Partial<OrgEventCardProps> = {}): string {
  return renderToStaticMarkup(createElement(OrgEventCard, { ...BASE, ...overrides }));
}

describe("OrgEventCard", () => {
  it("is a list item with the title, the status, the date and the timezone", () => {
    const markup = card();
    expect(markup).toMatch(/^<li /);
    expect(markup).toContain("Neon Nights");
    expect(markup).toContain("Published");
    expect(markup).toContain("bg-success-soft");
    expect(markup).toContain("Sat, Dec 12, 2026, 10:00 PM GMT-3");
    expect(markup).toContain("America/Asuncion");
  });

  it("the title is a link only for someone who may open the event", () => {
    expect(card()).toContain('<a href="/dashboard/acme/events/1"');
    const plain = card({ href: null });
    expect(plain).not.toContain("<a ");
    expect(plain).toContain("Neon Nights");
  });

  it("shows the cover when there is one and a placeholder when there is not", () => {
    const withCover = card({ coverUrl: "https://files.example.test/cover.jpg" });
    expect(withCover).toContain('<img src="https://files.example.test/cover.jpg"');
    expect(withCover).toContain('alt=""');
    expect(card()).not.toContain("<img");
    expect(card()).toContain("bg-accent-soft");
  });

  it("shows the awaiting count only when there is one", () => {
    expect(card({ awaiting: "3 to review" })).toContain("3 to review");
    expect(card()).not.toContain("bg-warning-soft");
  });

  it("each action is a 44 px link, and the children follow them", () => {
    const markup = card({
      actions: [
        { href: "/dashboard/acme/events/1/orders", label: "Review payments" },
        { href: "/dashboard/acme/events/1/edit", label: "Edit" },
      ],
      children: createElement("p", { id: "rrpp" }, "Your link"),
    });
    expect(markup).toContain('href="/dashboard/acme/events/1/orders"');
    expect(markup).toContain(">Review payments<");
    expect(markup).toContain(">Edit<");
    expect(markup.match(/min-h-11/g)?.length).toBe(2);
    expect(markup).toContain('id="rrpp"');
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run event-status-tone org-event-card`
Expected: FAIL: the two modules cannot be resolved.

- [ ] **Step 4: Create `src/lib/event-status-tone.ts`**

```ts
// The color an event's status badge wears (UI redesign), in one place so the events list and
// the event header agree. Published is the good state, sales closed asks for attention,
// cancelled is the bad one; a draft and an ended event are quiet.

import type { BadgeTone } from "@/components/ui/badge";
import { isEventStatus, type EventStatus } from "./event-list";

const TONES: Record<EventStatus, BadgeTone> = {
  draft: "neutral",
  published: "success",
  sales_closed: "warning",
  ended: "neutral",
  cancelled: "danger",
};

/** A status the product does not know (one added to the enum later) is neutral. */
export function eventStatusTone(status: unknown): BadgeTone {
  return isEventStatus(status) ? TONES[status] : "neutral";
}
```

- [ ] **Step 5: Create `org-event-card.tsx`**

```tsx
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { Surface } from "@/components/ui/surface";
import { Link } from "@/i18n/navigation";

// One event of the organization's list (UI redesign), as a card: the cover (or a placeholder),
// the title, the status, when it is, how many payments wait, and the links this person may use.
// Pure markup: the page decides every link from the permission matrix and passes the finished
// words, so the card holds no rule.

export type OrgEventCardAction = { href: string; label: string; prefetch?: boolean };

export type OrgEventCardProps = {
  title: string;
  /** The event's own page, or null when this person may not open it: the title is then text. */
  href: string | null;
  /** The cover's public address, or null: a placeholder is drawn. */
  coverUrl: string | null;
  status: { label: string; tone: BadgeTone };
  when: string;
  timeZone: string;
  /** "3 to review", already worded, or null when nothing waits (or the count is unknown). */
  awaiting: string | null;
  actions: readonly OrgEventCardAction[];
  /** The promoter's own link, under the actions. */
  children?: React.ReactNode;
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";
const TITLE = "min-w-0 font-display text-lg font-bold break-words text-fg";

export function OrgEventCard({
  title,
  href,
  coverUrl,
  status,
  when,
  timeZone,
  awaiting,
  actions,
  children,
}: OrgEventCardProps) {
  return (
    <Surface as="li" padded={false} className="flex min-w-0 flex-col overflow-hidden">
      {coverUrl !== null ? (
        // eslint-disable-next-line @next/next/no-img-element -- the Supabase host differs between local and hosted, and there is no image optimizer
        <img src={coverUrl} alt="" loading="lazy" className="aspect-video w-full object-cover" />
      ) : (
        <div
          aria-hidden="true"
          className="flex aspect-video w-full items-center justify-center bg-accent-soft text-accent-text"
        >
          <Icon name="calendar" className="size-10" />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          {href !== null ? (
            <Link href={href} className={cx(TITLE, "rounded-ui-sm hover:underline", FOCUS)}>
              {title}
            </Link>
          ) : (
            <p className={TITLE}>{title}</p>
          )}
          <Badge tone={status.tone} className="shrink-0">
            {status.label}
          </Badge>
        </div>
        <div>
          <p className="font-body text-sm text-fg">{when}</p>
          <p className="font-body text-xs text-fg-muted">{timeZone}</p>
        </div>
        {awaiting !== null ? (
          <Badge tone="warning" className="self-start">
            {awaiting}
          </Badge>
        ) : null}
        {actions.length > 0 ? (
          <div className="mt-auto flex flex-wrap gap-x-4">
            {actions.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                prefetch={action.prefetch}
                className={cx(
                  "inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline",
                  FOCUS,
                )}
              >
                {action.label}
              </Link>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </Surface>
  );
}
```

- [ ] **Step 6: Read the cover in `org-events.ts`**

In `src/app/[locale]/dashboard/[orgSlug]/org-events.ts`:

Add to the `OrgEvent` type, after `status: string;`:

```ts
  /** events.cover_image_path as stored, or null. The page turns it into a public address. */
  coverPath: string | null;
```

Add to the `EventRow` type, after `status: string;`:

```ts
  cover_image_path: string | null;
```

Change the select to:

```ts
    .select("id, title, slug, starts_at, ends_at, timezone, status, cover_image_path")
```

Add to the mapped object, after `status: row.status,`:

```ts
    coverPath: typeof row.cover_image_path === "string" ? row.cover_image_path : null,
```

- [ ] **Step 7: Rewrite `src/app/[locale]/dashboard/[orgSlug]/page.tsx`**

Replace the whole file:

```tsx
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { Link, redirect } from "@/i18n/navigation";
import { coverPublicUrl } from "@/lib/event-cover";
import { isEventEditable } from "@/lib/event-edit";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { supabaseEnv } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { loadOrgContext } from "./org-context";
import { OrgEventCard, type OrgEventCardAction } from "./org-event-card";
import { loadAwaitingCounts, loadOrgEvents, type OrgEvent } from "./org-events";
import { RrppEventLink } from "./rrpp-event-link";

// The organization's events (UI redesign): a grid of cards, upcoming or past. The rules are the
// ones the list always had:
//  - any ACTIVE member may open it, whatever the role; everyone else gets the same 404 as a
//    wrong address (a removed member, or a platform admin who is not on the team);
//  - the events are exactly what row-level security returns for this person;
//  - each link on a card follows the permission matrix, the same checks the pages themselves
//    make. Review payments does NOT follow isEventEditable: a closed event still owes its
//    buyers a review.

export default async function OrganizationHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; orgSlug: string }>;
  searchParams: Promise<{ when?: string | string[] }>;
}) {
  const [{ locale, orgSlug }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  const result = await loadOrgContext(orgSlug);
  if (result.status === "signed_out") {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see the rest.
    return null;
  }
  if (result.status === "no_org") notFound();
  const { org, rrppCode } = result.context;
  const role = result.context.role;
  if (role === null) notFound();

  const [t, tShell, tTickets, tOrders, format] = await Promise.all([
    getTranslations("Events"),
    getTranslations("Shell"),
    getTranslations("Tickets"),
    getTranslations("Orders"),
    getFormatter(),
  ]);

  const canCreateEvent = can({ role }, "manage_events");
  const canViewOrders = can({ role }, "view_orders");
  const canViewEventDashboard = can({ role }, "view_event_dashboard");
  const canViewOwnSales = can({ role }, "view_own_sales");

  const supabase = await createClient();
  const events = await loadOrgEvents(supabase, org.id);

  const base = `/dashboard/${org.slug}`;
  const showPast = query.when === "past";
  const shown = events === null ? [] : showPast ? events.past : events.upcoming;

  // ORD-14's counts for the cards on screen (one query), only when the link can show. A failed
  // read (null) leaves the cards without numbers, never without their links.
  const awaitingCounts =
    canViewOrders && shown.length > 0
      ? await loadAwaitingCounts(
          supabase,
          shown.map((event) => event.id),
        )
      : null;

  const coverBase = supabaseEnv().url;
  const emptyBody =
    role === "door_staff" ? t("emptyBodyDoor") : role === "rrpp" ? t("emptyBodyRrpp") : t("emptyBody");

  const newEventLink = () => (
    <Link href={`${base}/events/new`} className={buttonClasses("primary")}>
      <Icon name="plus" />
      {t("newEvent")}
    </Link>
  );

  const renderCard = (event: OrgEvent) => {
    const eventBase = `${base}/events/${event.id}`;
    const timeZone = eventTimeZone(event.timezone);
    const when = format.dateTime(new Date(event.startsAt), {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    });
    const awaiting = awaitingCounts?.get(event.id) ?? 0;

    const actions: OrgEventCardAction[] = [];
    if (canViewOrders) actions.push({ href: `${eventBase}/orders`, label: tOrders("link") });
    if (canCreateEvent && isEventEditable(event.status)) {
      actions.push(
        { href: `${eventBase}/edit`, label: t("editEvent") },
        { href: `${eventBase}/tickets`, label: tTickets("link") },
      );
    }
    if (canViewOwnSales && event.status !== "draft") {
      actions.push({ href: `${eventBase}/sales`, label: t("rrppSales"), prefetch: false });
    }

    return (
      <OrgEventCard
        key={event.id}
        title={event.title}
        href={canViewEventDashboard ? eventBase : null}
        coverUrl={coverPublicUrl(coverBase, event.coverPath)}
        status={{
          label: isEventStatus(event.status) ? t(`status.${event.status}`) : event.status,
          tone: eventStatusTone(event.status),
        }}
        when={when}
        timeZone={timeZone}
        awaiting={awaiting > 0 ? tShell("awaitingCount", { count: awaiting }) : null}
        actions={actions}
      >
        {rrppCode !== null && <RrppEventLink code={rrppCode} event={event} locale={locale} />}
      </OrgEventCard>
    );
  };

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={tShell("events")}
        subtitle={org.name}
        actions={canCreateEvent ? newEventLink() : undefined}
      />

      {events === null ? (
        <Banner tone="warning" role="alert">
          {t("loadFailed")}
        </Banner>
      ) : events.upcoming.length === 0 && events.past.length === 0 ? (
        <EmptyState
          title={t("emptyTitle")}
          body={emptyBody}
          action={canCreateEvent ? newEventLink() : undefined}
        />
      ) : (
        <>
          <Tabs
            label={tShell("events")}
            items={[
              { href: base, label: t("upcomingTitle"), active: !showPast },
              { href: `${base}?when=past`, label: t("pastTitle"), active: showPast },
            ]}
          />
          {shown.length === 0 ? (
            <EmptyState title={showPast ? t("noPast") : t("noUpcoming")} />
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{shown.map(renderCard)}</ul>
          )}
        </>
      )}
    </main>
  );
}
```

- [ ] **Step 8: Run the tests and the full check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 9: Look at it in the browser**

With `npm run dev` running, open `/dashboard/<org-slug>` as an owner, in light and in dark, at 360 px and 1280 px wide.

Expected: the page title "Events" with the organization's name under it and a "New event" button; Upcoming and Past tabs that switch the list (`?when=past` in the address); cards in one column on phone and three on desktop, each with its cover or the placeholder, status badge, date, links, and "N to review" when payments wait. The title opens the event. As a promoter: the personal link and WhatsApp button appear on events that are on sale.

- [ ] **Step 10: Commit**

```powershell
git add -- src messages
git commit -m "feat: events list as a card grid with upcoming and past tabs"
```

---

### Task 10: The event header and tabs

**Files:**
- Create: `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/event-tabs.ts`, `event-tabs.test.ts`, `layout.tsx` (all in that folder)

**Interfaces:**
- Consumes: `loadOrgContext`; `TabItem` from `@/components/ui/tabs`; `PageHeader`, `Tabs`, `Badge`, `Icon`, `buttonClasses`; `eventStatusTone`; `countAwaitingReview` from `./orders/load-review-orders`; `isUuid` from `@/lib/encoding`; message keys `Shell.eventTabs.*` and `Shell.viewPublicPage`.
- Produces: `eventTabs(input: EventTabsInput): TabItem[]` with `EventTabsInput = { base: string; role: OrgRole | null; status: string; canReadAnalytics: boolean; awaiting: number | null; labels: Record<"overview" | "orders" | "tickets" | "mySales" | "analytics" | "commissions" | "audit" | "settings", string> }`.

The gates below are the pages' own, read from the code on 2026-11-26:

| Tab | Page | The page's gate |
|---|---|---|
| Overview | `page.tsx` | `view_event_dashboard`, or the database's `can_read_event_analytics` |
| Orders | `orders/page.tsx` | `view_orders` |
| Tickets | `tickets/page.tsx` | `manage_events` |
| My sales | `sales/page.tsx` | `view_own_sales` (the event must not be a draft) |
| Analytics | `report/page.tsx` | `view_analytics`, or `can_read_event_analytics` |
| Commissions | `commissions/access.ts` | `view_event_dashboard`, or `view_own_sales` on a non-draft event |
| Activity | `audit/page.tsx` | `view_audit_log` |
| Settings | `edit/page.tsx` | `manage_events` |

Before writing, re-read each page's gate and correct the function if one has changed.

- [ ] **Step 1: Write the failing test**

Create `event-tabs.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { eventTabs, type EventTabsInput } from "./event-tabs";

const BASE = "/dashboard/acme/events/1";
const labels = {
  overview: "Overview",
  orders: "Orders",
  tickets: "Tickets",
  mySales: "My sales",
  analytics: "Analytics",
  commissions: "Commissions",
  audit: "Activity",
  settings: "Settings",
};

function tabs(overrides: Partial<EventTabsInput>) {
  return eventTabs({
    base: BASE,
    role: "owner",
    status: "published",
    canReadAnalytics: true,
    awaiting: null,
    labels,
    ...overrides,
  });
}
const names = (overrides: Partial<EventTabsInput>) => tabs(overrides).map((tab) => tab.label);

describe("eventTabs", () => {
  it("an owner and a manager see every section but My sales", () => {
    const all = ["Overview", "Orders", "Tickets", "Analytics", "Commissions", "Activity", "Settings"];
    expect(names({ role: "owner" })).toEqual(all);
    expect(names({ role: "manager" })).toEqual(all);
  });

  it("a payment reviewer sees only the orders", () => {
    expect(names({ role: "payment_reviewer", canReadAnalytics: false })).toEqual(["Orders"]);
  });

  it("door staff see no tab", () => {
    expect(names({ role: "door_staff", canReadAnalytics: false })).toEqual([]);
  });

  it("a promoter sees their sales and commissions, and nothing of a draft", () => {
    expect(names({ role: "rrpp", canReadAnalytics: false })).toEqual(["My sales", "Commissions"]);
    expect(names({ role: "rrpp", canReadAnalytics: false, status: "draft" })).toEqual([]);
  });

  it("a platform admin the database vouched for sees the two read-only sections", () => {
    expect(names({ role: null, canReadAnalytics: true })).toEqual(["Overview", "Analytics"]);
    expect(names({ role: null, canReadAnalytics: false })).toEqual([]);
  });

  it("the overview is the event's own address, exactly; the others are under it", () => {
    const [overview, orders] = tabs({ awaiting: 4 });
    expect(overview).toEqual({ href: BASE, label: "Overview", exact: true });
    expect(orders).toEqual({ href: `${BASE}/orders`, label: "Orders", count: 4 });
  });

  it("the promoter's pages are not prefetched, as their links never were", () => {
    const [sales, commissions] = tabs({ role: "rrpp", canReadAnalytics: false });
    expect(sales?.prefetch).toBe(false);
    expect(commissions?.prefetch).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run event-tabs`
Expected: FAIL: `./event-tabs` cannot be resolved.

- [ ] **Step 3: Create `event-tabs.ts`**

```ts
import type { TabItem } from "@/components/ui/tabs";
import { can, type OrgRole } from "@/lib/permissions";

// The tabs of one event (UI redesign): which sections this person may open. Each line repeats
// the gate of the page it points at; a hidden tab is a courtesy, the page's own 404 is the
// rule. Pure, so the matrix is tested without a database.

export type EventTabLabels = Record<
  "overview" | "orders" | "tickets" | "mySales" | "analytics" | "commissions" | "audit" | "settings",
  string
>;

export type EventTabsInput = {
  /** /dashboard/{org}/events/{id} */
  base: string;
  /** null for a signed-in person who is not an active member (a platform admin). */
  role: OrgRole | null;
  status: string;
  /** Owner or manager, or a platform admin the database vouched for (can_read_event_analytics). */
  canReadAnalytics: boolean;
  /** Orders awaiting review, beside the Orders tab. null = unknown. */
  awaiting: number | null;
  labels: EventTabLabels;
};

export function eventTabs({ base, role, status, canReadAnalytics, awaiting, labels }: EventTabsInput): TabItem[] {
  const actor = { role };
  const ownSales = can(actor, "view_own_sales") && status !== "draft";
  const tabs: TabItem[] = [];

  if (canReadAnalytics) tabs.push({ href: base, label: labels.overview, exact: true });
  if (can(actor, "view_orders")) tabs.push({ href: `${base}/orders`, label: labels.orders, count: awaiting });
  if (can(actor, "manage_events")) tabs.push({ href: `${base}/tickets`, label: labels.tickets });
  if (ownSales) tabs.push({ href: `${base}/sales`, label: labels.mySales, prefetch: false });
  if (canReadAnalytics) tabs.push({ href: `${base}/report`, label: labels.analytics });
  if (can(actor, "view_event_dashboard")) {
    tabs.push({ href: `${base}/commissions`, label: labels.commissions });
  } else if (ownSales) {
    tabs.push({ href: `${base}/commissions`, label: labels.commissions, prefetch: false });
  }
  if (can(actor, "view_audit_log")) tabs.push({ href: `${base}/audit`, label: labels.audit });
  if (can(actor, "manage_events")) tabs.push({ href: `${base}/edit`, label: labels.settings });

  return tabs;
}
```

Note for the test `"the overview is … exactly"`: with `awaiting: null` the Orders tab carries `count: null`; the test passes `awaiting: 4`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run event-tabs`
Expected: PASS.

- [ ] **Step 5: Create `layout.tsx`**

```tsx
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { PageHeader } from "@/components/ui/page-header";
import { Tabs } from "@/components/ui/tabs";
import { isUuid } from "@/lib/encoding";
import { eventTimeZone, isEventStatus } from "@/lib/event-list";
import { eventStatusTone } from "@/lib/event-status-tone";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadOrgContext } from "../../org-context";
import { eventTabs } from "./event-tabs";
import { countAwaitingReview } from "./orders/load-review-orders";

// The top of every page of one event (UI redesign): the event's title, status and date, a link
// to its public page, and the tabs this person may open.
//
// PRESENTATION ONLY, like the organization's layout above it: every page below keeps its own
// sign-in check and its own 404. When this layout cannot place the visitor (signed out, a wrong
// address, an event of another organization, nobody with a tab to show) it draws nothing and
// lets the page speak.
//
// It reads with the signed-in client, so row-level security decides what it sees, and filters
// the event by the organization of the address.

export default async function EventLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);
  if (!isUuid(eventId)) return children;

  const result = await loadOrgContext(orgSlug);
  if (result.status !== "ok") return children;
  const { org, role } = result.context;

  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("id, title, slug, status, starts_at, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) return children;

  // Owner and manager by role; a platform admin who is not on the team only if the database
  // vouches for it, with the same function the overview and the analytics pages ask.
  let canReadAnalytics = can({ role }, "view_event_dashboard");
  if (!canReadAnalytics && role === null) {
    const { data: allowed } = await supabase.rpc("can_read_event_analytics", { p_event: event.id });
    canReadAnalytics = allowed === true;
  }

  // ORD-14's count beside the Orders tab. null (the read failed) shows the tab without a number.
  const awaiting = can({ role }, "view_orders") ? await countAwaitingReview(supabase, event.id) : null;

  const [t, tEvents, format] = await Promise.all([
    getTranslations("Shell"),
    getTranslations("Events"),
    getFormatter(),
  ]);

  const tabs = eventTabs({
    base: `/dashboard/${org.slug}/events/${event.id}`,
    role,
    status: String(event.status),
    canReadAnalytics,
    awaiting,
    labels: {
      overview: t("eventTabs.overview"),
      orders: t("eventTabs.orders"),
      tickets: t("eventTabs.tickets"),
      mySales: t("eventTabs.mySales"),
      analytics: t("eventTabs.analytics"),
      commissions: t("eventTabs.commissions"),
      audit: t("eventTabs.audit"),
      settings: t("eventTabs.settings"),
    },
  });
  if (tabs.length === 0) return children;

  const timeZone = eventTimeZone(event.timezone);
  const when = format.dateTime(new Date(event.starts_at), {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });

  // A draft has no public page yet. A plain anchor in a new tab: the public page is another
  // part of the product, and the organizer comes back to this one.
  const publicLink =
    event.status === "draft" || typeof event.slug !== "string" ? undefined : (
      <a
        href={`${locale === "es" ? "" : `/${locale}`}/e/${event.slug}`}
        target="_blank"
        rel="noreferrer"
        className={buttonClasses("secondary")}
      >
        <Icon name="external" />
        {t("viewPublicPage")}
      </a>
    );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={String(event.title)}
        subtitle={when}
        badge={
          <Badge tone={eventStatusTone(event.status)}>
            {isEventStatus(event.status) ? tEvents(`status.${event.status}`) : String(event.status)}
          </Badge>
        }
        actions={publicLink}
      />
      <Tabs label={t("eventTabs.label")} items={tabs} />
      {children}
    </div>
  );
}
```

The public link builds its own address because Spanish lives at `/` and English under `/en` (`src/i18n/routing.ts`, `localePrefix: "as-needed"`). If `getPathname` from `@/i18n/navigation` is preferred, `getPathname({ href: `/e/${event.slug}`, locale })` gives the same string; use it instead of the manual prefix.

- [ ] **Step 6: Run the full check**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 7: Look at it in the browser**

Open an event as an owner.

Expected: above the old page content, the event's title with its status badge, its date, "View public page" (not on a draft), and the tabs Overview, Orders (with the count when payments wait), Tickets, Analytics, Commissions, Activity, Settings. The active tab is underlined. Opening Orders shows the header and tabs in dark above the old dark orders page: that page is migrated later. Each page still shows its own old heading and back link under the tabs for now.

As a payment reviewer: only the Orders tab. As a promoter: My sales and Commissions.

- [ ] **Step 8: Commit**

```powershell
git add -- src
git commit -m "feat: event header with status, date and role-based tabs"
```

---

### Task 11: The event overview

The reference page. Top to bottom: banners, four stat cards, the sales chart beside the check-in dial, the next payments beside the devices, then the sales by ticket type and by promoter.

**Files:**
- Create: `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/load-awaiting-preview.ts`, `load-awaiting-preview.test.ts`
- Modify (same folder): `page.tsx`, `devices-panel.tsx`, `devices-panel.test.ts`, `alert-banner.tsx`, `alert-banner.test.ts`, `sales-analytics.tsx`, `sales-analytics.test.ts`, `sales-analytics-data.ts`, `report/door-highlights.tsx`
- Modify: `messages/en.app.json`, `messages/es.app.json`

**Interfaces:**
- Consumes: `loadOrgContext`; `StatCard`, `SalesChart`, `ProgressRing`, `DataTable`, `Banner`, `EmptyState`, `Surface`; `formatPriceMinor` from `@/lib/ticket-types`; `formatSaleInstant` from `@/lib/ticket-type-options`.
- Produces:
  - `loadAwaitingPreview(supabase: SupabaseClient, eventId: string): Promise<AwaitingPreviewOrder[] | null>` and `readAwaitingPreview(data: unknown): AwaitingPreviewOrder[] | null`, with `AwaitingPreviewOrder = { id: string; reference: string; buyerName: string; totalMinor: number; currency: string; placedAt: string }`. Up to five orders, longest waiting first. `null` when the read failed.
  - `formatMinorTotal(minor: string, currency: string, locale: string): string` in `sales-analytics-data.ts`; `loadSalesAnalytics` becomes request-cached.
  - `DevicesPanelTexts` gains `deviceLabel: string`.
  - Message namespace `EventOverview` and key `EventDashboard.deviceLabel`.

- [ ] **Step 1: Add the messages**

In `messages/en.app.json`, in the `EventDashboard` namespace after `"devicesEmptyBody"`:

```json
    "deviceLabel": "Device",
```

and as a new top-level key:

```json
  "EventOverview": {
    "approvedOrders": "{count, plural, one {# approved order} other {# approved orders}}",
    "ofCapacity": "of {capacity} capacity",
    "awaitingTitle": "Payments to review",
    "awaitingHint": "{pending} waiting for payment · {rejected} rejected",
    "review": "Review",
    "admittedTitle": "Entries admitted",
    "chartSummary": "{entries, plural, one {# entry} other {# entries}} sold across {days, plural, one {# day} other {# days}} with approved orders",
    "nextPayments": "Next payments to review",
    "noPayments": "Nothing waiting. Enjoy the calm.",
    "paymentsFailed": "We couldn't load the payments to review. Refresh the page to try again.",
    "viewAll": "View all",
    "reference": "Order",
    "placed": "Placed"
  }
```

In `messages/es.app.json`, in `EventDashboard`:

```json
    "deviceLabel": "Dispositivo",
```

and as a new top-level key:

```json
  "EventOverview": {
    "approvedOrders": "{count, plural, one {# pedido aprobado} other {# pedidos aprobados}}",
    "ofCapacity": "de {capacity} de capacidad",
    "awaitingTitle": "Pagos por revisar",
    "awaitingHint": "{pending} esperando pago · {rejected} rechazados",
    "review": "Revisar",
    "admittedTitle": "Entradas admitidas",
    "chartSummary": "{entries, plural, one {# entrada vendida} other {# entradas vendidas}} en {days, plural, one {# día} other {# días}} con pedidos aprobados",
    "nextPayments": "Próximos pagos por revisar",
    "noPayments": "No hay nada esperando. Disfrutá la calma.",
    "paymentsFailed": "No pudimos cargar los pagos por revisar. Actualizá la página para volver a intentar.",
    "viewAll": "Ver todos",
    "reference": "Pedido",
    "placed": "Hecho"
  }
```

Run: `npx vitest run src/i18n/messages.test.ts`
Expected: PASS.

- [ ] **Step 2: Write the failing tests**

2a. Create `load-awaiting-preview.test.ts`:

```ts
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { loadAwaitingPreview, readAwaitingPreview } from "./load-awaiting-preview";

vi.mock("server-only", () => ({}));

const eventId = "7e4005b0-5bc2-4d42-8f2a-8329586bccbd";
const row = {
  id: "0b0c1f0e-6f0a-4f2f-9a53-0d7c5f6b1a01",
  reference: "TKT-0001",
  buyer_name: "Andrea Vera",
  total_minor: 150000,
  currency: "PYG",
  created_at: "2026-11-20T12:00:00Z",
};

function supabaseFor(serve: (url: URL) => Response) {
  return createClient("https://supabase.example.test", "local-key", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input) => serve(new URL(input instanceof Request ? input.url : input)) },
  });
}

describe("readAwaitingPreview", () => {
  it("reads the rows it is given", () => {
    expect(readAwaitingPreview([row])).toEqual([
      {
        id: row.id,
        reference: "TKT-0001",
        buyerName: "Andrea Vera",
        totalMinor: 150000,
        currency: "PYG",
        placedAt: "2026-11-20T12:00:00Z",
      },
    ]);
    expect(readAwaitingPreview([])).toEqual([]);
  });

  it("refuses the whole list when one row cannot be read: a queue never quietly drops an order", () => {
    expect(readAwaitingPreview(null)).toBeNull();
    expect(readAwaitingPreview([row, { ...row, total_minor: "150000" }])).toBeNull();
    expect(readAwaitingPreview([{ ...row, total_minor: -1 }])).toBeNull();
    expect(readAwaitingPreview([{ ...row, reference: "" }])).toBeNull();
    expect(readAwaitingPreview(["nope"])).toBeNull();
  });
});

describe("loadAwaitingPreview", () => {
  it("asks for this event's five longest-waiting proofs, and nothing wider", async () => {
    let asked: URL | null = null;
    const supabase = supabaseFor((url) => {
      asked = url;
      return Response.json([row]);
    });
    const orders = await loadAwaitingPreview(supabase, eventId);
    expect(orders).toHaveLength(1);
    const url = asked as URL | null;
    expect(url?.pathname).toBe("/rest/v1/orders");
    expect(url?.searchParams.get("select")).toBe("id,reference,buyer_name,total_minor,currency,created_at");
    expect(url?.searchParams.get("event_id")).toBe(`eq.${eventId}`);
    expect(url?.searchParams.get("status")).toBe("eq.proof_submitted");
    expect(url?.searchParams.get("order")).toBe("created_at.asc");
    expect(url?.searchParams.get("limit")).toBe("5");
  });

  it("is null when the read fails", async () => {
    const supabase = supabaseFor(() => Response.json({ message: "boom" }, { status: 500 }));
    expect(await loadAwaitingPreview(supabase, eventId)).toBeNull();
  });
});
```

2b. Replace the whole body of `devices-panel.test.ts` after its imports and the `D1`, `D2` and `markup` definitions (keep those) with:

```ts
const TEXTS: DevicesPanelTexts = {
  title: "Devices",
  banner: null,
  emptyTitle: "No devices yet",
  emptyBody: "Phones appear here after their first sync.",
  deviceLabel: "Device",
  operatorLabel: "Operator",
  gateLabel: "Gate",
  lastSyncLabel: "Last sync",
  pendingLabel: "Pending",
};

function row(overrides: Partial<DeviceRowView> = {}): DeviceRowView {
  return {
    key: D1,
    shortId: "00000000…",
    operator: "staff@hand.test",
    gate: "Puerta A",
    lastSync: "Thu, Dec 3, 2026, 5:59 PM GMT-4",
    pending: "0",
    stale: false,
    ...overrides,
  };
}

describe("DevicesPanel (RPT-10's list)", () => {
  it("shows the five facts DECISION 6 lists, on every row, under their labels", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row(), row({ key: D2, shortId: "11111111…" })] }),
    );
    expect(text).toContain(">Devices</h2>");
    for (const header of ["Device", "Operator", "Gate", "Last sync", "Pending"]) {
      expect(text.match(new RegExp(`data-label="${header}"`, "g"))?.length, header).toBe(2);
    }
    expect(text).toContain("00000000…");
    expect(text).toContain("11111111…");
    expect(text).toContain("staff@hand.test");
    expect(text).toContain("Puerta A");
    expect(text).toContain("Thu, Dec 3, 2026, 5:59 PM GMT-4");
  });

  it("a fresh row is plain, a stale one wears the warning fill the banner owns", () => {
    const fresh = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(fresh).not.toContain("bg-warning-soft");

    const stale = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row({ stale: true, pending: "3" })] }),
    );
    expect(stale.match(/bg-warning-soft/g)?.length).toBe(1);
    expect(stale).toMatch(/data-label="Pending"[^>]*><span[^>]*>3<\/span>/);
  });

  it("the empty state says when the list starts, not that it is broken", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [] }));
    expect(text).toContain("No devices yet");
    expect(text).toContain("Phones appear here after their first sync.");
    expect(text).not.toContain("<table");
  });

  it("a row whose e-mail or clock the page could not resolve says so in words, never in blanks", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: TEXTS,
        devices: [row({ operator: "Unknown operator", gate: "No gate", lastSync: "Never synced" })],
      }),
    );
    expect(text).toContain("Unknown operator");
    expect(text).toContain("No gate");
    expect(text).toContain("Never synced");
  });

  it("a sync time that cannot be shown draws no line on phone rather than a wrong one", () => {
    const text = markup(
      createElement(DevicesPanel, { texts: TEXTS, devices: [row({ lastSync: null })] }),
    );
    expect(text).toMatch(/data-label="Last sync" class="hidden md:table-cell/);
  });
});

describe("DevicesPanel's banner (RPT-10's own words)", () => {
  it("carries the sentence with the count, in the warning color", () => {
    const text = markup(
      createElement(DevicesPanel, {
        texts: { ...TEXTS, banner: "2 devices haven't synced: totals and over-admission checks are incomplete" },
        devices: [row({ stale: true }), row({ key: D2, stale: true })],
      }),
    );
    expect(text).toContain("2 devices haven&#x27;t synced: totals and over-admission checks are incomplete");
    expect(text).toContain("border-warning");
    expect(text).toContain('role="alert"');
    expect(text).not.toContain("danger");
  });

  it("a null banner is no banner at all, never a lying zero", () => {
    const text = markup(createElement(DevicesPanel, { texts: TEXTS, devices: [row()] }));
    expect(text).not.toContain('role="alert"');
    expect(text).not.toContain("haven&#x27;t synced");
  });
});
```

2c. In `alert-banner.test.ts`, replace the three color expectations and the amber one in the first test:

```ts
    // The danger color, never the freshness banner's warning: the two colors never swap.
    expect(text).toContain("border-danger");
    expect(text).toContain("bg-danger-soft");
    expect(text).toContain("text-danger");
    expect(text).toContain('role="alert"');
    expect(text).not.toContain("warning");
```

2d. In `sales-analytics.test.ts`, change the import to `import { formatMinorTotal, readSalesAnalytics } from "./sales-analytics-data";`, replace the test `"shows pending orders and the ticket and promoter breakdowns on the dashboard"` with:

```ts
it("the overview shows only the ticket and promoter breakdowns: the page above draws the totals", async () => {
  const { supabase } = reportClient(sales);
  const html = renderToStaticMarkup(await SalesAnalytics({ supabase, eventId, overview: true }));

  expect(html).toContain('id="sales-overview"');
  expect(html).toContain("General");
  expect(html).toContain("Unattributed");
  expect(html).not.toContain("Pending orders");
  expect(html).not.toContain("Approved revenue");
  expect(html).not.toContain("QR tickets issued");
  expect(html).not.toContain("Sales over time");
});

it("formats a minor-unit total as money without losing cents above the safe integer range", () => {
  const text = formatMinorTotal("9007199254740993", "USD", "en");
  expect(text).toContain("USD");
  expect(text).toContain("90,071,992,547,409.93");
  expect(formatMinorTotal("150000", "PYG", "en")).toContain("150,000");
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run load-awaiting-preview devices-panel alert-banner sales-analytics`
Expected: FAIL: the new module and `formatMinorTotal` do not exist, and the old markup still uses the old colors.

- [ ] **Step 4: Create `load-awaiting-preview.ts`**

```ts
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

// The event overview's "next payments to review" (UI redesign): the few orders that have waited
// longest for a decision. A small read of its own, not the review queue's loader: that one
// loads every order of the event with its lines and proofs, and the overview refreshes every
// 20 seconds.
//
// Read with the signed-in organizer's client, so row-level security applies (owner, manager and
// payment reviewer read orders; nobody else gets a row), and filtered by the event, so another
// event's orders cannot arrive.
//
// All or nothing, like the queue: null when the read failed OR any row could not be read. The
// page then says it could not load them; it never shows a list that quietly lost an order.

export type AwaitingPreviewOrder = {
  id: string;
  reference: string;
  buyerName: string;
  totalMinor: number;
  currency: string;
  placedAt: string;
};

const PREVIEW_LIMIT = 5;

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

export function readAwaitingPreview(data: unknown): AwaitingPreviewOrder[] | null {
  if (!Array.isArray(data)) return null;
  const orders: AwaitingPreviewOrder[] = [];
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null) return null;
    const { id, reference, buyer_name, total_minor, currency, created_at } = raw as Record<string, unknown>;
    if (
      !isText(id) ||
      !isText(reference) ||
      typeof buyer_name !== "string" ||
      typeof total_minor !== "number" ||
      !Number.isSafeInteger(total_minor) ||
      total_minor < 0 ||
      !isText(currency) ||
      !isText(created_at)
    ) {
      return null;
    }
    orders.push({
      id,
      reference,
      buyerName: buyer_name,
      totalMinor: total_minor,
      currency,
      placedAt: created_at,
    });
  }
  return orders;
}

/** Up to five orders with a proof awaiting review, the longest-waiting first. */
export async function loadAwaitingPreview(
  supabase: SupabaseClient,
  eventId: string,
): Promise<AwaitingPreviewOrder[] | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("id, reference, buyer_name, total_minor, currency, created_at")
    .eq("event_id", eventId)
    .eq("status", "proof_submitted")
    .order("created_at", { ascending: true })
    .limit(PREVIEW_LIMIT);
  if (error) return null;
  return readAwaitingPreview(data);
}
```

- [ ] **Step 5: Update `sales-analytics-data.ts`**

Add `import { cache } from "react";` at the top. Replace `loadSalesAnalytics` and add `formatMinorTotal`:

```ts
/**
 * A minor-unit total as money text ("USD 1,250.00"). The amount stays an exact decimal string
 * all the way into Intl, so a total above Number.MAX_SAFE_INTEGER keeps its cents.
 */
export function formatMinorTotal(minor: string, currency: string, locale: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === null) return `${minor} ${currency}`;
  const decimal = `${minor}e-${exponent}` as `${number}`;
  return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code" }).format(decimal);
}

// Wrapped in React's cache: the overview page reads the sales for its cards and its chart, and
// the SalesAnalytics section below it reads them again. Within one request, with the same
// client, that is one call to the database.
export const loadSalesAnalytics = cache(async (supabase: SupabaseClient, eventId: string) => {
  const { data, error } = await supabase.rpc("get_event_sales_analytics", { p_event: eventId });
  return error ? null : readSalesAnalytics(data);
});
```

- [ ] **Step 6: Update `sales-analytics.tsx`**

Change the imports: remove `import { currencyExponent } from "@/lib/ticket-types";` and change the last import to:

```tsx
import { formatMinorTotal, loadSalesAnalytics } from "./sales-analytics-data";
```

Replace the five lines that build `exponent`, `currency` and `money` with:

```tsx
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  // A decimal string preserves minor units even when the total exceeds Number.MAX_SAFE_INTEGER.
  const money = (minor: string) => formatMinorTotal(minor, sales.currency, formatLocale);
```

Replace the whole `<dl className="grid grid-cols-2 gap-2 md:grid-cols-4"> … </dl>` block with:

```tsx
      {/* The overview page draws the totals itself, as stat cards; here they belong to the report. */}
      {!overview && (
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Metric label={t("entriesSold")} value={num(totals.entries_sold)} />
          <Metric label={t("qrIssued")} value={num(totals.qr_issued)} />
          <Metric label={t("groupPasses")} value={num(totals.group_passes)} />
          <Metric label={t("revenue")} value={money(totals.revenue_minor)} />
        </dl>
      )}
```

In the same file, in the daily-sales bar, change `bg-neon-cyan` to `bg-accent`.

- [ ] **Step 7: Update `alert-banner.tsx`**

Keep the header comment, changing "in the red the alerts own (the freshness banner's amber is the other half…)" to "in the danger color the alerts own (the freshness banner's warning color is the other half…)". Replace the component:

```tsx
import { Banner } from "@/components/ui/banner";

/** The banner's whole input: the sentence (count and excess already in it) and the report page
 *  it points at. Null sentence = no banner, decided by the page. */
export function AlertBanner({ sentence, href }: { sentence: string; href: string }) {
  return (
    <Banner tone="danger" role="alert" href={href}>
      {sentence}
    </Banner>
  );
}
```

- [ ] **Step 8: Update `devices-panel.tsx`**

Keep the header comment and the `DeviceRowView` type. In the header comment replace "amber" with "the warning color". Add `deviceLabel: string;` to `DevicesPanelTexts` after `emptyBody`. Add the imports and replace the component:

```tsx
import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Surface } from "@/components/ui/surface";
```

```tsx
export function DevicesPanel({
  texts,
  devices,
}: {
  texts: DevicesPanelTexts;
  devices: readonly DeviceRowView[];
}) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="devices-heading">
      <h2 id="devices-heading" className="font-display text-lg font-semibold text-fg">
        {texts.title}
      </h2>

      {/* The staleness banner (RPT-10): the count is the stale devices, nothing else. */}
      {texts.banner !== null && (
        <Banner tone="warning" role="alert">
          {texts.banner}
        </Banner>
      )}

      {devices.length === 0 ? (
        /* No phone has synced yet — the devices rows are born at the first sync (the door's
            own upsert), so the empty state says when the list starts, not that it is broken. */
        <EmptyState title={texts.emptyTitle} body={texts.emptyBody} headingLevel={3} />
      ) : (
        <Surface padded={false} className="overflow-hidden">
          <DataTable
            caption={texts.title}
            columns={[
              { key: "device", header: texts.deviceLabel },
              { key: "operator", header: texts.operatorLabel },
              { key: "gate", header: texts.gateLabel },
              { key: "lastSync", header: texts.lastSyncLabel },
              { key: "pending", header: texts.pendingLabel, align: "end" },
            ]}
            rows={devices.map((device) => ({
              key: device.key,
              // A stale row carries the warning fill the banner owns, so the eye finds the
              // phones the banner counted.
              tone: device.stale ? ("warning" as const) : undefined,
              cells: {
                device: <span className="font-mono">{device.shortId}</span>,
                operator: device.operator,
                gate: device.gate,
                // A time that cannot be shown (null) draws no line rather than a wrong one. The
                // never-synced word is a fact, not a fallback.
                lastSync: device.lastSync,
                pending: device.pending,
              },
            }))}
          />
        </Surface>
      )}
    </section>
  );
}
```

- [ ] **Step 9: Update `CheckInProgress` in `report/door-highlights.tsx`**

Add the import `import { ProgressRing } from "@/components/ui/progress-ring";` and replace the `CheckInProgress` function (leave `DoorFlow` as it is):

```tsx
export async function CheckInProgress({ progress }: { progress: DoorProgress }) {
  const [t, format] = await Promise.all([getTranslations("EventAnalytics"), getFormatter()]);
  const fraction = progress.allowed > 0 ? Math.min(1, progress.admitted / progress.allowed) : 0;
  const count = t("progressCount", {
    admitted: format.number(progress.admitted),
    allowed: format.number(progress.allowed),
  });
  return (
    <Surface as="section" aria-labelledby="check-in-progress" className="flex flex-col gap-4">
      <h3 id="check-in-progress" className="font-display text-base font-semibold">
        {t("progress")}
      </h3>
      <div className="flex flex-wrap items-center gap-5">
        <ProgressRing
          fraction={fraction}
          valueText={format.number(fraction, { style: "percent", maximumFractionDigits: 0 })}
          label={count}
        />
        <div className="min-w-0">
          <p className="font-body text-base font-semibold tabular-nums">{count}</p>
          <p className="font-body text-sm text-fg-muted">{t("unused", { count: progress.unused })}</p>
        </div>
      </div>
    </Surface>
  );
}
```

- [ ] **Step 10: Run the component tests to verify they pass**

Run: `npx vitest run load-awaiting-preview devices-panel alert-banner sales-analytics`
Expected: PASS.

- [ ] **Step 11: Rewrite the overview `page.tsx`**

Replace the whole file `src/app/[locale]/dashboard/[orgSlug]/events/[eventId]/page.tsx`:

```tsx
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { Banner } from "@/components/ui/banner";
import { DataTable } from "@/components/ui/data-table";
import { SalesChart } from "@/components/ui/sales-chart";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { getPathname, Link, redirect } from "@/i18n/navigation";
import { DEFAULT_FORMAT_LOCALE } from "@/lib/constants";
import { isStaleDevice, shortDeviceId, staleDeviceCount } from "@/lib/event-devices";
import { can } from "@/lib/permissions";
import { readAlertBanner, readDoorProgress } from "@/lib/scan-report";
import { createClient } from "@/lib/supabase/server";
import { formatSaleInstant } from "@/lib/ticket-type-options";
import { formatPriceMinor } from "@/lib/ticket-types";
import { loadOrgContext } from "../../org-context";
import { AlertBanner } from "./alert-banner";
import { DevicesPanel, type DeviceRowView } from "./devices-panel";
import { loadAwaitingPreview } from "./load-awaiting-preview";
import { loadEventDevices } from "./load-devices";
import { CheckInProgress } from "./report/door-highlights";
import { doorArgs, readReportFilters } from "./report/filters";
import { LiveRefresh } from "./report/live-refresh";
import { SalesAnalytics } from "./sales-analytics";
import { formatMinorTotal, loadSalesAnalytics } from "./sales-analytics-data";

// The event overview (UI redesign; RPT-01, RPT-08, RPT-09, RPT-10): what an organizer needs at a
// glance. The event's title, status and tabs are the layout's; this page is the content.

// A value that is not a UUID makes Postgres throw when it is compared with a uuid column, so it
// is turned away here, before any query, with the same 404 as an event that does not exist.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// RPT-10's default: a device that has not synced for 30 minutes counts as stale. A constant
// HERE, not a setting (3.5 DECISION 6) — the banner's rule is the product's, not the
// organizer's to tune, and event-devices-sql.test.ts pins this number against drift.
const DEVICE_STALE_MINUTES = 30;

const TEXT_LINK =
  "inline-flex min-h-11 items-center rounded-ui-sm font-body text-sm font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";

export default async function EventDashboardPage({
  params,
}: {
  params: Promise<{ locale: string; orgSlug: string; eventId: string }>;
}) {
  const { locale, orgSlug, eventId } = await params;
  setRequestLocale(locale);

  // Row-level security hides organizations the user does not belong to, so a wrong or foreign
  // address is a plain 404 and does not reveal whether the organization exists.
  const result = await loadOrgContext(orgSlug);
  if (result.status === "signed_out") {
    redirect({ href: "/login", locale });
    // redirect() throws and never returns; this line only lets TypeScript see the rest.
    return null;
  }
  if (result.status === "no_org") notFound();
  const { org, role } = result.context;

  // Owner and manager only (view_event_dashboard). The devices read below rides the table's
  // OWN read policy — the same set — so the page gate and RLS can never disagree by more than
  // an accident of deployment.
  const canManageDashboard = can({ role }, "view_event_dashboard");

  if (!UUID_PATTERN.test(eventId)) notFound();

  // Read with the signed-in client, never the service role, and filtered by the organization
  // of the address: an event of another organization is a 404 here even if the person can
  // read it. No event-status gate — the door's freshness is the organizer's business whatever
  // the event's lifecycle says today.
  const supabase = await createClient();
  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title, status, timezone")
    .eq("id", eventId)
    .eq("org_id", org.id)
    .maybeSingle();
  if (!event) notFound();
  if (!canManageDashboard) {
    const { data: allowed } = await supabase.rpc("can_read_event_analytics", { p_event: event.id });
    if (allowed !== true) notFound();
  }

  const canViewOrders = can({ role }, "view_orders");

  const [t, tOverview, tSales, tAnalytics, tOrders, format] = await Promise.all([
    getTranslations("EventDashboard"),
    getTranslations("EventOverview"),
    getTranslations("SalesAnalytics"),
    getTranslations("EventAnalytics"),
    getTranslations("Orders"),
    getFormatter(),
  ]);

  const { filters } = readReportFilters({}, event.timezone);
  const [sales, loaded, progressRead, alertRead, preview] = await Promise.all([
    loadSalesAnalytics(supabase, event.id),
    loadEventDevices(supabase, event.id, org.id),
    supabase.rpc("get_event_door_analytics", doorArgs(event.id, filters)),
    // RPT-09's red banner (3.6 DECISION 2): the live-alert count and the total excess, read
    // under the ALERTS TABLE'S OWN RLS — no new door for a count a policy already vouches for.
    supabase.from("over_admission_alerts").select("status, excess").eq("event_id", event.id),
    // The payments preview, only for the people who may see orders.
    canViewOrders ? loadAwaitingPreview(supabase, event.id) : Promise.resolve(null),
  ]);
  const progress = progressRead.error === null ? readDoorProgress(progressRead.data) : null;
  const devices = loaded === null ? null : loaded.devices;
  // A read that fails or will not vouch draws no banner: the alert's durable surfaces are the
  // report page and the e-mail, and a banner that guessed would cry wolf.
  const alertBanner = readAlertBanner(alertRead.data);

  // The page's language for clocks and money: the event's own timezone, the same rule every
  // organizer page follows. Spanish uses the Paraguayan format (D16), English its own.
  const formatLocale = locale === "es" ? DEFAULT_FORMAT_LOCALE : locale;
  const timezone = typeof event.timezone === "string" ? event.timezone : "";

  // THE BANNER'S ARITHMETIC (RPT-10): the stale devices are the ones with scans pending or a
  // last sync older than the page's own constant. The clock came with the data, so every
  // device is judged against one now.
  const now = loaded === null ? 0 : loaded.nowMs;
  const staleCount = devices === null ? 0 : staleDeviceCount(devices, now, DEVICE_STALE_MINUTES);

  const deviceRows: DeviceRowView[] = (devices ?? []).map((device) => ({
    key: device.deviceId,
    shortId: shortDeviceId(device.deviceId),
    operator: device.operatorEmail ?? t("unknownOperator"),
    gate: device.gate ?? t("noGate"),
    // A sync time that cannot be shown draws no line rather than a wrong one; a device that
    // never synced says so, in words.
    lastSync:
      device.lastSyncAt === null
        ? t("neverSynced")
        : formatSaleInstant(device.lastSyncAt, timezone, formatLocale),
    pending: String(device.pendingScans),
    stale: isStaleDevice(device, now, DEVICE_STALE_MINUTES),
  }));

  const eventBase = `/dashboard/${org.slug}/events/${event.id}`;
  const ordersHref = `${eventBase}/orders`;
  const capacity = sales === null ? 0 : sales.by_type.reduce((sum, type) => sum + type.capacity, 0);

  return (
    <main className="flex flex-col gap-6">
      <h2 className="sr-only">{t("title")}</h2>

      {/* RPT-09's banner: the live alerts and their excess, one link to where the presses live.
          Nothing while nothing is live — a quiet banner is no banner. */}
      {alertBanner !== null && alertBanner.count > 0 && (
        <AlertBanner
          sentence={t("alertBanner", { count: alertBanner.count, excess: alertBanner.excess })}
          href={getPathname({ href: `${eventBase}/report`, locale }) + "#alerts"}
        />
      )}

      <LiveRefresh pause={tAnalytics("pause")} resume={tAnalytics("resume")} active={tAnalytics("live")} />

      {sales === null && (
        <Banner tone="warning" role="alert">
          {tSales("loadFailed")}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {sales !== null && (
          <>
            <StatCard
              label={tSales("revenue")}
              value={formatMinorTotal(sales.totals.revenue_minor, sales.currency, formatLocale)}
              hint={tOverview("approvedOrders", { count: sales.orders_by_status.approved })}
              icon="coins"
              tone="success"
            />
            <StatCard
              label={tSales("entriesSold")}
              value={format.number(sales.totals.entries_sold)}
              hint={tOverview("ofCapacity", { capacity: format.number(capacity) })}
              icon="ticket"
            />
            <StatCard
              label={tOverview("awaitingTitle")}
              value={format.number(sales.orders_by_status.proof_submitted)}
              hint={tOverview("awaitingHint", {
                pending: format.number(sales.orders_by_status.pending_payment),
                rejected: format.number(sales.orders_by_status.rejected),
              })}
              icon="receipt"
              tone="warning"
              action={
                canViewOrders ? (
                  <Link href={ordersHref} className={TEXT_LINK}>
                    {tOverview("review")}
                  </Link>
                ) : undefined
              }
            />
          </>
        )}
        {progress !== null && (
          <StatCard
            label={tOverview("admittedTitle")}
            value={format.number(progress.admitted)}
            hint={tAnalytics("unused", { count: progress.unused })}
            icon="check"
            tone="info"
          />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {sales !== null && (
          <Surface as="section" aria-labelledby="sales-chart-heading" className="flex flex-col gap-4 lg:col-span-2">
            <div>
              <h2 id="sales-chart-heading" className="font-display text-lg font-semibold">
                {tSales("overTime")}
              </h2>
              <p className="font-body text-sm text-fg-muted">{tSales("dayTimezone", { timezone: sales.timezone })}</p>
            </div>
            <SalesChart
              summary={tOverview("chartSummary", {
                entries: sales.totals.entries_sold,
                days: sales.by_day.length,
              })}
              points={sales.by_day.map((day) => ({
                label: format.dateTime(new Date(`${day.day}T00:00:00.000Z`), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
                value: day.entries_sold,
              }))}
              emptyText={tSales("noSales")}
            />
          </Surface>
        )}
        {progress === null ? (
          <Banner tone="warning" role="alert" className="self-start">
            {tAnalytics("progressFailed")}
          </Banner>
        ) : (
          <CheckInProgress progress={progress} />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {canViewOrders && (
          <Surface
            as="section"
            aria-labelledby="next-payments-heading"
            padded={false}
            className="flex flex-col overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 pt-3 sm:px-6">
              <h2 id="next-payments-heading" className="font-display text-lg font-semibold">
                {tOverview("nextPayments")}
              </h2>
              <Link href={ordersHref} className={TEXT_LINK}>
                {tOverview("viewAll")}
              </Link>
            </div>
            {preview === null ? (
              <div className="p-4 sm:px-6">
                <Banner tone="warning" role="alert">
                  {tOverview("paymentsFailed")}
                </Banner>
              </div>
            ) : preview.length === 0 ? (
              <p className="p-4 font-body text-sm text-fg-muted sm:px-6">{tOverview("noPayments")}</p>
            ) : (
              <DataTable
                caption={tOverview("nextPayments")}
                columns={[
                  { key: "reference", header: tOverview("reference") },
                  { key: "buyer", header: tOrders("buyer") },
                  { key: "placed", header: tOverview("placed") },
                  { key: "total", header: tOrders("total"), align: "end" },
                ]}
                rows={preview.map((order) => ({
                  key: order.id,
                  cells: {
                    reference: <span className="font-mono">{order.reference}</span>,
                    buyer: order.buyerName,
                    placed: formatSaleInstant(order.placedAt, timezone, formatLocale),
                    total:
                      formatPriceMinor(order.totalMinor, order.currency, formatLocale) ??
                      tOrders("priceUnavailable"),
                  },
                }))}
              />
            )}
          </Surface>
        )}

        {devices === null ? (
          <Banner tone="warning" role="alert" className="self-start">
            {t("loadFailed")}
          </Banner>
        ) : (
          <DevicesPanel
            texts={{
              title: t("devicesTitle"),
              // RPT-10's own words, with the stale count in them; null while nothing is stale.
              banner: staleCount > 0 ? t("banner", { count: staleCount }) : null,
              emptyTitle: t("devicesEmptyTitle"),
              emptyBody: t("devicesEmptyBody"),
              deviceLabel: t("deviceLabel"),
              operatorLabel: t("operatorLabel"),
              gateLabel: t("gateLabel"),
              lastSyncLabel: t("lastSyncLabel"),
              pendingLabel: t("pendingLabel"),
            }}
            devices={deviceRows}
          />
        )}
      </div>

      {/* RPT-01: tickets sold per type and sales by promoter. */}
      <SalesAnalytics supabase={supabase} eventId={event.id} overview />
    </main>
  );
}
```

- [ ] **Step 12: Run the full check**

Run: `npm run check`
Expected: PASS.

If typecheck reports that a Supabase query builder is not assignable inside `Promise.all`, wrap that entry as `Promise.resolve(…)` of the awaited builder: `(async () => await supabase.rpc(…))()`.

- [ ] **Step 13: Look at it in the browser**

Open an event's overview as an owner, in light and in dark, at 360 px and 1280 px wide.

Expected, top to bottom: the header and tabs; the live-updates control; four cards (approved revenue, entries sold of capacity, payments to review with a Review link, entries admitted); the sales chart beside the check-in dial; the next payments beside the devices table; then sales by ticket type and by promoter. On phone everything stacks in one column and the two tables become labeled rows.

With an event that has an open over-admission alert: the red banner on top, linking to the report's alerts. With a stale device: the amber banner above the devices and that row tinted.

As a payment reviewer the overview is a 404, as before. As a platform admin who is not on the team, the page opens without the sidebar, in the dark look.

- [ ] **Step 14: Commit**

```powershell
git add -- src messages
git commit -m "feat: event overview with stat cards, sales chart, check-in dial and payments preview"
```

---

### Task 12: Verify, push, and stop for review

- [ ] **Step 1: Run every automated check**

Run: `npm run check`
Expected: lint, typecheck and all unit tests pass.

Run: `npm run e2e`
Expected: the smoke test and the scanner offline test pass. The scanner was not touched; this confirms it.

- [ ] **Step 2: Check the rules of the rollout by hand**

With `npm run dev` running and signed in as an owner:

1. Events list and event overview: Daylight in light; neutral charcoal in dark; no element with dark text on a dark fill or light text on a light fill in either.
2. With the device set to dark and the toggle on Auto: the migrated pages are dark. Set the toggle to Light: they turn light and stay light after a reload, with no flash of dark.
3. Team, Settings, Orders, Tickets, Analytics, Commissions, Activity: each still shows its old dark content and still works (open one form, save nothing).
4. The buyer pages (`/e/<slug>`) and the scanner (`/scan`) look exactly as before.
5. Keyboard: Tab reaches every sidebar item, tab, card link and the toggle, each with a visible focus outline.
6. Sign in as a payment reviewer, a promoter and a door staff member in turn: each sees only the navigation and tabs their role allows, and addresses they may not open are still a 404.

- [ ] **Step 3: Push**

```powershell
git push
```

- [ ] **Step 4: Stop**

Report to the owner what was built, what was verified, and anything that could not be verified. Ask them to review the events list and the event overview in the browser, in both themes, on a phone and a desktop width. Do not start the organization-wide pages or migrate further pages until they answer: changes they ask for here are cheap, and expensive after the look has spread.

