// The design page (UI redesign): the Daylight tokens of both themes and the shared components,
// on one page. Dev-only (needs SPIKE_PAGES=1, like the other spike pages) and in plain strings
// on purpose (no messages).
//
// Every color and every contrast ratio is read here, on the server, from src/app/globals.css,
// so the page cannot drift from the tokens: the light values are the defaults (the first
// declaration of each token), the dark ones are the `[data-theme="dark"]` rule, and the values
// every theme shares (the accent pair, the scanner's result colors) are declared once. The two token tables show both
// themes side by side whatever the toggle says; the components under them follow the toggle.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SiteShell } from "@/components/site-shell";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Banner } from "@/components/ui/banner";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/ui/stat-card";
import { Surface } from "@/components/ui/surface";
import { textLinkClasses } from "@/components/ui/text-link";
import {
  AA_LARGE,
  AA_TEXT,
  WHITE,
  contrastRatio,
  parseHex,
  readBlockHexTokens,
  readHexTokens,
  type Rgb,
} from "@/lib/design-tokens";
import { ReplayDemo } from "./replay";

export const dynamic = "force-dynamic";

// `selector: null` is the default theme: what a token is worth where no rule overrides it.
const THEMES = [
  { name: "Light", selector: null },
  { name: "Dark", selector: '[data-theme="dark"]' },
] as const;

const SURFACES = ["page", "surface-1", "surface-2", "surface-3"] as const;
const TEXTS = ["fg", "fg-muted", "accent-text", "success", "warning", "danger", "info"] as const;
const STATUSES = ["success", "warning", "danger", "info"] as const;
const THEME_SWATCHES = [
  ...SURFACES,
  "fg",
  "fg-muted",
  "line",
  "line-strong",
  "accent-text",
  "accent-soft",
  ...STATUSES.flatMap((status) => [status, `${status}-soft`]),
] as const;
const BADGE_TONES: readonly BadgeTone[] = ["neutral", "accent", "soft", "success", "warning", "danger", "info"];

type Pair = { label: string; fg: string; bg: string; min: number };

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="font-display text-2xl font-bold tracking-tight text-fg">{children}</h2>;
}

function SubTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="font-display text-lg font-semibold text-fg">{children}</h3>;
}

export default async function SpikeDesignPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (process.env.SPIKE_PAGES !== "1") {
    notFound();
  }

  const css = await readFile(join(process.cwd(), "src/app/globals.css"), "utf8");
  const shared = readHexTokens(css);
  const accent = shared.get("--accent") ?? "";

  // One theme's colors, by the name a utility uses ("surface-1", "fg-muted").
  const themes = THEMES.map(({ name, selector }) => {
    const tokens = selector === null ? shared : readBlockHexTokens(css, selector);
    const value = (token: string) => tokens.get(`--color-${token}`) ?? "";
    const pairs: Pair[] = [
      ...TEXTS.flatMap((text) =>
        SURFACES.map((surface) => ({ label: `${text} on ${surface}`, fg: value(text), bg: value(surface), min: AA_TEXT })),
      ),
      ...STATUSES.map((status) => ({
        label: `${status} on its soft fill`,
        fg: value(status),
        bg: value(`${status}-soft`),
        min: AA_TEXT,
      })),
      { label: "accent-text on accent-soft", fg: value("accent-text"), bg: value("accent-soft"), min: AA_TEXT },
      { label: "white on accent", fg: "#ffffff", bg: accent, min: AA_TEXT },
      ...SURFACES.map((surface) => ({
        label: `line-strong on ${surface} (control border)`,
        fg: value("line-strong"),
        bg: value(surface),
        min: AA_LARGE,
      })),
    ];
    return { name, value, pairs };
  });

  const scanPairs: Pair[] = (["ok", "fail", "warn"] as const).map((result) => ({
    label: `scanner ${result}: its text on its fill`,
    fg: shared.get(`--color-scan-${result}-on`) ?? "",
    bg: shared.get(`--color-scan-${result}`) ?? "",
    min: AA_TEXT,
  }));

  const ratio = (pair: Pair): number => {
    const fg: Rgb | null = pair.fg === "#ffffff" ? WHITE : parseHex(pair.fg);
    const bg = parseHex(pair.bg);
    return fg === null || bg === null ? 0 : contrastRatio(fg, bg);
  };
  const allPairs = [...themes.flatMap((theme) => theme.pairs), ...scanPairs];
  const failing = allPairs.filter((pair) => ratio(pair) < pair.min).length;

  const pairRows = (pairs: readonly Pair[]) =>
    pairs.map((pair) => {
      const value = ratio(pair);
      return {
        key: pair.label,
        cells: {
          pair: pair.label,
          sample: (
            <span
              className="inline-block rounded-ui-sm px-3 py-1 font-semibold"
              style={{ color: pair.fg, background: pair.bg }}
            >
              Aa 150.000
            </span>
          ),
          ratio: <span className="tabular-nums">{value.toFixed(2)} : 1</span>,
          needs: <span className="tabular-nums">{pair.min} : 1</span>,
          result: <Badge tone={value >= pair.min ? "success" : "danger"}>{value >= pair.min ? "Pass" : "FAIL"}</Badge>,
        },
      };
    });
  const PAIR_COLUMNS = [
    { key: "pair", header: "Pair" },
    { key: "sample", header: "Sample" },
    { key: "ratio", header: "Ratio", align: "end" as const },
    { key: "needs", header: "Needs", align: "end" as const },
    { key: "result", header: "Result" },
  ];

  return (
    <SiteShell width="6xl" gap={8}>
      <header className="flex flex-col gap-2">
        <p className="font-body text-sm font-semibold tracking-widest text-accent-text uppercase">Dev only</p>
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">Daylight design</h1>
        <p className="max-w-2xl font-body text-base text-fg-muted">
          The tokens of both themes, then the shared components. Every color and ratio below is read from{" "}
          <code className="text-fg">globals.css</code>, not typed here. The tables show light and dark side by side;
          the components follow the theme toggle in the bar.
        </p>
      </header>

      <section className="flex flex-col gap-4">
        <SectionTitle>Tokens</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-2">
          {themes.map((theme) => (
            <Surface key={theme.name} className="flex flex-col gap-4">
              <SubTitle>{theme.name}</SubTitle>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {THEME_SWATCHES.map((token) => (
                  <li key={token} className="flex flex-col gap-1">
                    <div
                      className="h-12 rounded-ui-sm border border-line-strong"
                      style={{ background: theme.value(token) }}
                    />
                    <p className="font-body text-sm font-medium text-fg">{token}</p>
                    <p className="font-mono text-xs text-fg-muted">{theme.value(token)}</p>
                  </li>
                ))}
              </ul>
            </Surface>
          ))}
        </div>
        <Surface className="flex flex-col gap-4">
          <SubTitle>The same in every theme</SubTitle>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {["--accent", "--accent-2", "--color-scan-ok", "--color-scan-ok-on", "--color-scan-fail", "--color-scan-fail-on", "--color-scan-warn", "--color-scan-warn-on"].map(
              (token) => (
                <li key={token} className="flex flex-col gap-1">
                  <div className="h-12 rounded-ui-sm border border-line-strong" style={{ background: shared.get(token) }} />
                  <p className="font-body text-sm font-medium text-fg">{token.replace(/^--(color-)?/, "")}</p>
                  <p className="font-mono text-xs text-fg-muted">{shared.get(token)}</p>
                </li>
              ),
            )}
          </ul>
        </Surface>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle>Contrast (WCAG AA, NFR-11)</SectionTitle>
        <Banner tone={failing === 0 ? "success" : "danger"} role="status">
          {failing === 0
            ? `All ${allPairs.length} pairs meet their minimum.`
            : `${failing} of ${allPairs.length} pairs are BELOW their minimum.`}
        </Banner>
        {themes.map((theme) => (
          <details key={theme.name} className="group">
            <summary className="min-h-11 cursor-pointer content-center rounded-ui-sm font-display text-lg font-semibold text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text">
              {theme.name}: {theme.pairs.length} pairs
            </summary>
            <Surface padded={false} className="mt-2 overflow-hidden">
              <DataTable caption={`Contrast, ${theme.name}`} columns={PAIR_COLUMNS} rows={pairRows(theme.pairs)} />
            </Surface>
          </details>
        ))}
        <Surface padded={false} className="overflow-hidden">
          <DataTable caption="Contrast, scanner" columns={PAIR_COLUMNS} rows={pairRows(scanPairs)} />
        </Surface>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle>Type: Bricolage Grotesque and Inter</SectionTitle>
        <div className="grid gap-4 md:grid-cols-2">
          <Surface className="flex flex-col gap-3">
            <p className="font-body text-sm text-fg-muted">font-display · Bricolage Grotesque</p>
            <p className="font-display text-4xl font-extrabold tracking-tight">Noche Neón</p>
            <p className="font-display text-2xl font-bold">150.000 Gs.</p>
            <p className="font-display text-lg font-semibold">¿Cuántas entradas? ¡Nos vemos!</p>
          </Surface>
          <Surface className="flex flex-col gap-3">
            <p className="font-body text-sm text-fg-muted">font-body · Inter</p>
            <p className="font-body text-lg">Noche Neón · 150.000 Gs.</p>
            <p className="font-body text-base">¿Cuántas entradas? ¡Nos vemos!</p>
            <p className="font-body text-sm text-fg-muted">ñ á é í ó ú ü Ñ Á É Í Ó Ú Ü ¿ ¡ 0123456789</p>
            <p className="font-body text-lg tabular-nums">1.111.111 · 8.888.888</p>
          </Surface>
        </div>
      </section>

      <section className="flex flex-col gap-6">
        <SectionTitle>Components</SectionTitle>

        <Surface className="flex flex-col gap-4">
          <SubTitle>Button and links</SubTitle>
          <div className="flex flex-wrap items-center gap-3">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button loading>Loading</Button>
            <Button disabled>Disabled</Button>
            <a href="#" className={buttonClasses("secondary")}>
              A link as a button
            </a>
          </div>
          <p className="font-body text-sm text-fg">
            <a href="#" className={textLinkClasses()}>
              A standalone link
            </a>{" "}
            and, in a sentence,{" "}
            <a href="#" className={textLinkClasses("inline")}>
              an inline link
            </a>
            .
          </p>
        </Surface>

        <Surface className="flex flex-col gap-4">
          <SubTitle>Badge</SubTitle>
          <div className="flex flex-wrap items-center gap-2">
            {BADGE_TONES.map((tone) => (
              <Badge key={tone} tone={tone}>
                {tone}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {BADGE_TONES.map((tone) => (
              <Badge key={tone} tone={tone} outlined>
                {tone}, outlined
              </Badge>
            ))}
          </div>
        </Surface>

        <Surface className="grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-5">
            <SubTitle>Field</SubTitle>
            <Field label="Nombre" hint="Como figura en tu documento.">
              {(control) => <Input {...control} name="demo-name" defaultValue="Ana Benítez" />}
            </Field>
            <Field label="Email" error="Ese email no parece válido.">
              {(control) => <Input {...control} name="demo-email" defaultValue="ana@" />}
            </Field>
            <Field label="Teléfono" labelSuffix="(opcional)">
              {(control) => <Input {...control} name="demo-phone" disabled placeholder="0981 555 000" />}
            </Field>
          </div>
          <div className="flex flex-col gap-5">
            <SubTitle>Select and Textarea</SubTitle>
            <Field label="Ciudad">
              {(control) => (
                <Select {...control} name="demo-city" defaultValue="asu">
                  <option value="asu">Asunción</option>
                  <option value="cde">Ciudad del Este</option>
                </Select>
              )}
            </Field>
            <Field label="Notas" hint="Opcional.">
              {(control) => <Textarea {...control} name="demo-notes" rows={3} />}
            </Field>
          </div>
        </Surface>

        <div className="grid gap-4 md:grid-cols-3">
          <Surface>
            <p className="font-body text-sm text-fg-muted">Surface 1 · a card</p>
          </Surface>
          <Surface level={2}>
            <p className="font-body text-sm text-fg-muted">Surface 2 · an inset</p>
          </Surface>
          <Surface level={3}>
            <p className="font-body text-sm text-fg-muted">Surface 3 · raised</p>
          </Surface>
        </div>

        <div className="flex flex-col gap-3">
          <Banner tone="info">Info: a neutral notice.</Banner>
          <Banner tone="success">Success: saved.</Banner>
          <Banner tone="warning">Warning: could not load, or something is stale.</Banner>
          <Banner tone="danger">Danger: an error, or a destructive action.</Banner>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Approved revenue" value="PYG 7,480,000" hint="Across 5 events" icon="coins" tone="success" />
          <StatCard label="Entries sold" value="122" hint="of 870 capacity" icon="ticket" />
          <StatCard label="Payments to review" value="16" icon="receipt" tone="warning" />
          <StatCard label="Entries admitted" value="46" hint="38% of entries sold" icon="check" tone="info" />
        </div>

        <Surface padded={false} className="overflow-hidden">
          <DataTable
            caption="A table"
            columns={[
              { key: "event", header: "Event" },
              { key: "sold", header: "Entries sold", align: "end" },
              { key: "revenue", header: "Revenue", align: "end" },
            ]}
            rows={[
              { key: "a", cells: { event: "Neon Nights", sold: "56", revenue: "PYG 4,480,000" } },
              { key: "b", cells: { event: "Warehouse 001", sold: "60", revenue: "PYG 3,000,000" }, tone: "warning" },
              { key: "t", cells: { event: "Total PYG", sold: "116", revenue: "PYG 7,480,000" }, tone: "total" },
            ]}
          />
        </Surface>

        <EmptyState title="Nothing here yet" body="An empty list says so, and offers the next step." action={<Button>New event</Button>} />

        <Surface className="flex flex-col gap-4">
          <SubTitle>Skeleton</SubTitle>
          <div className="flex items-center gap-4">
            <Skeleton className="size-16 shrink-0" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </div>
        </Surface>
      </section>

      <section className="flex flex-col gap-4">
        <SectionTitle>Motion</SectionTitle>
        <Surface className="flex flex-col gap-4">
          <SubTitle>AnimatedNumber</SubTitle>
          <p>
            <AnimatedNumber value={12345} locale="es" className="font-display text-4xl font-bold" />
          </p>
        </Surface>
        <Surface>
          <ReplayDemo />
        </Surface>
      </section>
    </SiteShell>
  );
}
