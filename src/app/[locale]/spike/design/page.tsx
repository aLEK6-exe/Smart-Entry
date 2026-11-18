// Step 1.13 Parts 1 and 2: the design tokens, the fonts and the base components on one page.
// Dev-only (needs SPIKE_PAGES=1, like the other spike pages) and in plain strings on purpose (no
// messages). Every contrast ratio is worked out here, on the server, from the colors written in
// src/app/globals.css, so the page cannot drift from the tokens. The last section shows every
// component of src/components/ui in every state (Part 2). The motion pieces come in Part 3.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import type { CSSProperties } from "react";
import { AmbientGlow } from "@/components/ui/ambient-glow";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Surface } from "@/components/ui/surface";
import {
  AA_LARGE,
  AA_TEXT,
  WHITE,
  contrastRatio,
  mixRgb,
  readHexTokens,
  readTimeTokens,
  tokenColor,
  type Rgb,
} from "@/lib/design-tokens";
import { ReplayDemo } from "./replay";

export const dynamic = "force-dynamic";

type Row = {
  label: string;
  fg: string; // a CSS color (var(...) or a keyword) for the sample text
  bg: string; // a CSS background for the sample
  ratio: number;
  min: number;
  note?: string;
};

const SAMPLES = ["Noche Neón", "150.000 Gs.", "¿Cuántas entradas?"];

// The accent override of the demo: orange to red, both with white text at 5:1 or better.
const OVERRIDE = { "--accent": "#c2410c", "--accent-2": "#b91c1c" } as CSSProperties;

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="font-display text-2xl font-bold tracking-tight">{children}</h2>;
}

function ratioText(value: number): string {
  return `${value.toFixed(2)} : 1`;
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
  const hex = readHexTokens(css);
  const time = readTimeTokens(css);
  const c = (name: string): Rgb => tokenColor(hex, name);

  const surfaces = ["1", "2", "3"] as const;
  const accent = c("--accent");
  const accent2 = c("--accent-2");
  const rows: Row[] = [];

  for (const text of [
    { name: "Text", token: "fg" },
    { name: "Muted text", token: "fg-muted" },
  ]) {
    for (const s of surfaces) {
      rows.push({
        label: `${text.name} on surface ${s}`,
        fg: `var(--color-${text.token})`,
        bg: `var(--color-surface-${s})`,
        ratio: contrastRatio(c(`--color-${text.token}`), c(`--color-surface-${s}`)),
        min: AA_TEXT,
      });
    }
    for (const end of ["center", "edge"]) {
      rows.push({
        label: `${text.name} on atmosphere ${end}`,
        fg: `var(--color-${text.token})`,
        bg: `var(--atmosphere-${end})`,
        ratio: contrastRatio(c(`--color-${text.token}`), c(`--atmosphere-${end}`)),
        min: AA_TEXT,
      });
    }
  }
  rows.push(
    {
      label: "White on accent",
      fg: "#ffffff",
      bg: "var(--accent)",
      ratio: contrastRatio(WHITE, accent),
      min: AA_TEXT,
    },
    {
      label: "White on accent-2",
      fg: "#ffffff",
      bg: "var(--accent-2)",
      ratio: contrastRatio(WHITE, accent2),
      min: AA_TEXT,
    },
    {
      label: "White on gradient, middle",
      fg: "#ffffff",
      bg: "linear-gradient(135deg, var(--accent), var(--accent-2))",
      ratio: contrastRatio(WHITE, mixRgb(accent, accent2, 0.5)),
      min: AA_TEXT,
      note: "straight sRGB mix of the two ends",
    },
  );
  for (const s of surfaces) {
    rows.push({
      label: `Neon cyan on surface ${s}`,
      fg: "var(--color-neon-cyan)",
      bg: `var(--color-surface-${s})`,
      ratio: contrastRatio(c("--color-neon-cyan"), c(`--color-surface-${s}`)),
      min: AA_TEXT,
    });
  }
  for (const s of surfaces) {
    rows.push({
      label: `Danger on surface ${s}`,
      fg: "var(--color-danger)",
      bg: `var(--color-surface-${s})`,
      ratio: contrastRatio(c("--color-danger"), c(`--color-surface-${s}`)),
      min: AA_TEXT,
    });
  }
  rows.push({
    label: "Surface 1 on danger (dark text on a fill)",
    fg: "var(--color-surface-1)",
    bg: "var(--color-danger)",
    ratio: contrastRatio(c("--color-surface-1"), c("--color-danger")),
    min: AA_TEXT,
  });
  for (const s of surfaces) {
    rows.push({
      label: `Line-strong on surface ${s} (control border)`,
      fg: "var(--color-line-strong)",
      bg: `var(--color-surface-${s})`,
      ratio: contrastRatio(c("--color-line-strong"), c(`--color-surface-${s}`)),
      min: AA_LARGE,
      note: "graphics: 3 : 1",
    });
  }
  for (const s of surfaces) {
    rows.push({
      label: `Accent as text on surface ${s}`,
      fg: "var(--accent)",
      bg: `var(--color-surface-${s})`,
      ratio: contrastRatio(accent, c(`--color-surface-${s}`)),
      min: AA_LARGE,
      note: "large text and icons only, never small text",
    });
  }
  for (const where of ["surface-1", "surface-3", "atmosphere-center"] as const) {
    const behind = c(where.startsWith("surface") ? `--color-${where}` : `--${where}`);
    rows.push({
      label: `Neutral badge and hover tint: text on fg/10 over ${where}`,
      fg: "var(--color-fg)",
      bg: `color-mix(in oklab, var(--color-fg) 10%, ${where.startsWith("surface") ? `var(--color-${where})` : `var(--${where})`})`,
      ratio: contrastRatio(c("--color-fg"), mixRgb(behind, c("--color-fg"), 0.1)),
      min: AA_TEXT,
      note: "straight sRGB mix of the tint",
    });
  }
  for (const result of ["ok", "fail", "warn"] as const) {
    rows.push({
      label: `Scanner ${result}: its text color on its fill`,
      fg: `var(--color-scan-${result}-on)`,
      bg: `var(--color-scan-${result})`,
      ratio: contrastRatio(c(`--color-scan-${result}-on`), c(`--color-scan-${result}`)),
      min: AA_TEXT,
    });
  }

  const swatches = [
    ["surface-1", "--color-surface-1"],
    ["surface-2", "--color-surface-2"],
    ["surface-3", "--color-surface-3"],
    ["fg", "--color-fg"],
    ["fg-muted", "--color-fg-muted"],
    ["line", "--color-line"],
    ["line-strong", "--color-line-strong"],
    ["accent", "--accent"],
    ["accent-2", "--accent-2"],
    ["neon-cyan", "--color-neon-cyan"],
    ["danger", "--color-danger"],
  ] as const;

  const failing = rows.filter((row) => row.ratio < row.min).length;

  return (
    <main className="atmosphere min-h-dvh font-body text-fg">
      <div className="mx-auto max-w-5xl space-y-14 px-4 py-10">
        <header className="space-y-3">
          <p className="text-sm font-medium tracking-widest text-neon-cyan uppercase">
            Dev only · step 1.13 Parts 1 and 2
          </p>
          <h1 className="font-display text-5xl font-extrabold tracking-tight sm:text-6xl">
            Design tokens
          </h1>
          <p className="max-w-2xl text-fg-muted">
            Tokens and fonts, then the base components at the end of the page. This page
            background is the{" "}
            <code className="text-fg">atmosphere</code> class: one class in{" "}
            <code className="text-fg">globals.css</code>, nothing depends on it. Every number below
            is worked out from the CSS file, not typed here.
          </p>
        </header>

        <section className="space-y-4">
          <SectionTitle>Surfaces: three elevation steps</SectionTitle>
          <div className="rounded-ui-lg border border-line bg-surface-1 p-4 sm:p-6">
            <p className="text-sm text-fg-muted">surface-1 · the lowest step</p>
            <div className="mt-4 rounded-ui-md border border-line bg-surface-2 p-4 sm:p-6">
              <p className="text-sm text-fg-muted">surface-2 · cards</p>
              <div className="mt-4 rounded-ui-sm border border-line bg-surface-3 p-4">
                <p className="text-sm text-fg-muted">surface-3 · raised: fields, menus</p>
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle>Swatches</SectionTitle>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {swatches.map(([name, token]) => (
              <li key={name} className="rounded-ui-sm border border-line bg-surface-2 p-3">
                <div
                  className="h-12 rounded-ui-sm border border-line"
                  style={{ background: `var(${token})` }}
                />
                <p className="mt-2 text-sm font-medium">{name}</p>
                <p className="text-xs text-fg-muted tabular-nums">{hex.get(token)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-4">
          <SectionTitle>Contrast (WCAG AA, NFR-11)</SectionTitle>
          <p
            className={failing === 0 ? "text-neon-cyan" : "text-danger"}
            role="status"
          >
            {failing === 0
              ? `All ${rows.length} pairs meet their minimum.`
              : `${failing} of ${rows.length} pairs are BELOW their minimum.`}
          </p>
          <div className="overflow-x-auto rounded-ui-md border border-line bg-surface-2">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-fg-muted">
                <tr>
                  <th className="p-3 font-medium">Pair</th>
                  <th className="p-3 font-medium">Sample</th>
                  <th className="p-3 font-medium">Ratio</th>
                  <th className="p-3 font-medium">Needs</th>
                  <th className="p-3 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const pass = row.ratio >= row.min;
                  return (
                    <tr key={row.label} className="border-t border-line align-top">
                      <td className="p-3">
                        {row.label}
                        {row.note ? (
                          <span className="block text-xs text-fg-muted">{row.note}</span>
                        ) : null}
                      </td>
                      <td className="p-3">
                        <span
                          className="inline-block rounded-ui-sm px-3 py-1 font-semibold"
                          style={{ color: row.fg, background: row.bg }}
                        >
                          Aa 150.000
                        </span>
                      </td>
                      <td className="p-3 tabular-nums">{ratioText(row.ratio)}</td>
                      <td className="p-3 tabular-nums">{row.min} : 1</td>
                      <td className={`p-3 font-semibold ${pass ? "text-neon-cyan" : "text-danger"}`}>
                        {pass ? "Pass" : "FAIL"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle>Type: Bricolage Grotesque and Inter</SectionTitle>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-4 rounded-ui-md border border-line bg-surface-2 p-5">
              <p className="text-sm text-fg-muted">font-display · Bricolage Grotesque</p>
              {SAMPLES.map((sample, index) => (
                <p
                  key={sample}
                  className={`font-display font-extrabold tracking-tight ${
                    ["text-5xl", "text-4xl", "text-3xl"][index]
                  }`}
                >
                  {sample}
                </p>
              ))}
              <p className="font-display text-xl font-semibold">Noche Neón · 150.000 Gs.</p>
              <p className="font-display text-base font-medium">¿Cuántas entradas? ¡Nos vemos!</p>
            </div>
            <div className="space-y-4 rounded-ui-md border border-line bg-surface-2 p-5">
              <p className="text-sm text-fg-muted">font-body · Inter</p>
              {SAMPLES.map((sample, index) => (
                <p key={sample} className={["text-2xl", "text-lg", "text-base"][index]}>
                  {sample}
                </p>
              ))}
              <p className="text-sm">Noche Neón · 150.000 Gs. · ¿Cuántas entradas? ¡Nos vemos!</p>
              <p className="text-xs text-fg-muted">
                Small print: ñ á é í ó ú ü Ñ Á É Í Ó Ú Ü ¿ ¡ 0123456789
              </p>
              <div className="grid grid-cols-2 gap-3 border-t border-line pt-4 text-xl">
                <div>
                  <p className="text-xs text-fg-muted">tabular-nums</p>
                  <p className="tabular-nums">1.111.111</p>
                  <p className="tabular-nums">8.888.888</p>
                </div>
                <div>
                  <p className="text-xs text-fg-muted">proportional-nums</p>
                  <p className="proportional-nums">1.111.111</p>
                  <p className="proportional-nums">8.888.888</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle>Primary action, accent and the cyan</SectionTitle>
          <p className="max-w-2xl text-sm text-fg-muted">
            Same markup twice. The right panel sets <code className="text-fg">--accent</code> and{" "}
            <code className="text-fg">--accent-2</code> on that one element, and its subtree follows.
            The scanner tile does not.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            {[
              { title: "Default accent", style: undefined },
              { title: "Overridden on this element only", style: OVERRIDE },
            ].map((panel) => (
              <div
                key={panel.title}
                className="space-y-4 rounded-ui-md border border-line bg-surface-2 p-5"
                style={panel.style}
              >
                <p className="text-sm text-fg-muted">{panel.title}</p>
                <button
                  type="button"
                  className="gradient-accent glow-accent min-h-11 rounded-ui-md px-6 py-3 font-semibold text-white"
                >
                  Comprar entradas
                </button>
                <div className="flex gap-3">
                  <div className="h-10 flex-1 rounded-ui-sm bg-accent" />
                  <div className="h-10 flex-1 rounded-ui-sm bg-accent-2" />
                </div>
                <div className="rounded-ui-sm bg-scan-ok px-4 py-3 text-center font-bold text-scan-ok-on">
                  Scanner OK: fixed color
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4 rounded-ui-md border border-line bg-surface-2 p-5">
            <span className="rounded-ui-sm border border-neon-cyan px-3 py-1 text-sm font-medium text-neon-cyan">
              Neon cyan chip
            </span>
            <span className="text-neon-cyan">Neon cyan text, used sparingly</span>
            <span className="text-danger">Error text in danger</span>
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle>Scanner result colors (fixed, never branded)</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-ui-md bg-scan-ok p-6 text-center text-2xl font-extrabold text-scan-ok-on">
              OK
            </div>
            <div className="rounded-ui-md bg-scan-fail p-6 text-center text-2xl font-extrabold text-scan-fail-on">
              DENIED
            </div>
            <div className="rounded-ui-md bg-scan-warn p-6 text-center text-2xl font-extrabold text-scan-warn-on">
              WARNING
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <SectionTitle>Radii and motion tokens</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-ui-sm border border-line-strong bg-surface-3 p-5 text-sm">
              rounded-ui-sm · fields, chips
            </div>
            <div className="rounded-ui-md border border-line-strong bg-surface-3 p-5 text-sm">
              rounded-ui-md · buttons, cards
            </div>
            <div className="rounded-ui-lg border border-line-strong bg-surface-3 p-5 text-sm">
              rounded-ui-lg · hero panels
            </div>
          </div>
          <div className="space-y-3 rounded-ui-md border border-line bg-surface-2 p-5 text-sm">
            <ul className="grid gap-1 tabular-nums sm:grid-cols-3">
              <li>press: {time.get("--motion-press")} ms</li>
              <li>interaction: {time.get("--motion-ui")} ms</li>
              <li>ambient: {(time.get("--motion-ambient") ?? 0) / 1000} s</li>
            </ul>
            <p className="text-fg-muted">
              Token check, not a motion piece: this box moves on hover with the interaction
              duration and the one easing. With &quot;reduce motion&quot; on it jumps.
            </p>
            <div className="inline-block rounded-ui-sm bg-surface-3 px-4 py-2 transition-transform duration-(--motion-ui) ease-ui hover:-translate-y-1 active:scale-95">
              Hover or press me
            </div>
          </div>
        </section>

        <section className="space-y-8">
          <div className="space-y-2">
            <SectionTitle>Base components (Part 2)</SectionTitle>
            <p className="max-w-2xl text-sm text-fg-muted">
              Everything from <code className="text-fg">src/components/ui</code>, every state.
              Tab through the page: each control shows a cyan focus outline. Disabled and loading
              buttons are skipped by Tab. Shrink the window to 360 px: nothing may overflow.
            </p>
          </div>

          <div className="space-y-4">
            <h3 className="font-display text-xl font-semibold">Button</h3>
            <Surface level={2} className="space-y-6">
              {(["primary", "secondary", "ghost", "danger"] as const).map((variant) => (
                <div key={variant} className="space-y-2">
                  <p className="text-sm text-fg-muted">{variant}</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant={variant}>Comprar</Button>
                    <Button variant={variant} disabled>
                      Disabled
                    </Button>
                    <Button variant={variant} loading>
                      Loading
                    </Button>
                    <Button variant={variant} aria-label="Cerrar">
                      ✕
                    </Button>
                  </div>
                </div>
              ))}
              <div className="space-y-2">
                <p className="text-sm text-fg-muted">
                  Full width (className), and a link with the same look (buttonClasses)
                </p>
                <Button className="w-full">Confirmar compra · 150.000 Gs.</Button>
                <a href="#base-components-end" className={buttonClasses("secondary", "w-full")}>
                  Link that looks like a button
                </a>
              </div>
            </Surface>
            <p className="text-sm text-fg-muted">
              Loading keeps the label in place (invisible) under the spinner, so the button keeps
              its width. Press a button with the mouse or Enter to see the 150 ms press.
            </p>
          </div>

          <div className="space-y-4">
            <h3 className="font-display text-xl font-semibold">Field, Input, Textarea, Select</h3>
            <Surface level={2} className="grid gap-6 md:grid-cols-2">
              <Field label="Nombre del evento">
                {(control) => <Input name="a" defaultValue="Noche Neón" {...control} />}
              </Field>
              <Field label="Correo" labelSuffix="Obligatorio" required hint="Te enviamos las entradas acá.">
                {(control) => (
                  <Input name="b" type="email" placeholder="vos@ejemplo.com" {...control} />
                )}
              </Field>
              <Field label="Precio" error="¿Cuántas entradas? Poné un número mayor a cero.">
                {(control) => <Input name="c" defaultValue="0" inputMode="numeric" {...control} />}
              </Field>
              <Field label="Slug" hint="Solo letras, números y guiones." error="Ese slug ya existe.">
                {(control) => <Input name="d" defaultValue="noche-neon" {...control} />}
              </Field>
              <Field label="Deshabilitado" hint="No se puede editar.">
                {(control) => <Input name="e" defaultValue="No editable" disabled {...control} />}
              </Field>
              <Field label="Moneda">
                {(control) => (
                  <Select name="f" defaultValue="PYG" {...control}>
                    <option value="PYG">Guaraní (Gs.)</option>
                    <option value="USD">Dólar (US$)</option>
                  </Select>
                )}
              </Field>
              <Field label="Moneda con error" error="Elegí una moneda.">
                {(control) => (
                  <Select name="g" defaultValue="" {...control}>
                    <option value="" disabled>
                      Elegí una
                    </option>
                    <option value="PYG">Guaraní (Gs.)</option>
                  </Select>
                )}
              </Field>
              <Field label="Descripción" hint="Lo que verán los compradores." className="md:col-span-2">
                {(control) => <Textarea name="h" rows={3} {...control} />}
              </Field>
              <Field label="Descripción con error" error="Es demasiado larga." className="md:col-span-2">
                {(control) => <Textarea name="i" rows={2} defaultValue="…" {...control} />}
              </Field>
            </Surface>
            <p className="text-sm text-fg-muted">
              Every field has a visible label; the placeholder in the second one is only an
              example. Hint and error are read with the control (aria-describedby) and the error
              is announced (role=alert) and turns the border red (aria-invalid).
            </p>
          </div>

          <div className="space-y-4">
            <h3 className="font-display text-xl font-semibold">Surface</h3>
            <Surface level={1} radius="lg">
              <p className="text-sm text-fg-muted">level 1, radius lg · hero panel</p>
              <Surface level={2} className="mt-4">
                <p className="text-sm text-fg-muted">level 2, radius md · card</p>
                <Surface level={3} radius="sm" className="mt-4">
                  <p className="text-sm text-fg-muted">level 3, radius sm · raised</p>
                </Surface>
              </Surface>
            </Surface>
            <div className="grid gap-3 sm:grid-cols-3">
              <Surface as="section" level={2} padded={false} className="p-3 text-sm">
                as=&quot;section&quot;, padded=false
              </Surface>
              <Surface as="article" level={2} className="text-sm">
                as=&quot;article&quot;
              </Surface>
              <Surface as="aside" level={3} className="text-sm">
                as=&quot;aside&quot;
              </Surface>
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="font-display text-xl font-semibold">Badge</h3>
            {(["surface-1", "surface-2", "surface-3"] as const).map((level, index) => (
              <Surface key={level} level={(index + 1) as 1 | 2 | 3} className="flex flex-wrap gap-3">
                <Badge>Neutral</Badge>
                <Badge tone="accent">Accent</Badge>
                <Badge tone="cyan">Cyan</Badge>
                <Badge tone="danger">Danger</Badge>
                <span className="self-center text-xs text-fg-muted">on {level}</span>
              </Surface>
            ))}
            <div className="atmosphere flex flex-wrap items-center gap-3 rounded-ui-md p-4">
              <Badge>Neutral</Badge>
              <Badge tone="accent">Accent</Badge>
              <Badge tone="cyan">Cyan</Badge>
              <Badge tone="danger">Danger</Badge>
              <span className="text-xs text-fg-muted">on the atmosphere</span>
            </div>
          </div>

          <div className="space-y-4" id="base-components-end">
            <h3 className="font-display text-xl font-semibold">Skeleton</h3>
            <p className="text-sm text-fg-muted">
              Same box twice: the real card and its skeleton have the same height, so nothing
              moves when the content arrives. Only the opacity pulses; with &quot;reduce
              motion&quot; it is still.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <Surface level={2} className="flex h-44 gap-4">
                <div className="size-24 shrink-0 rounded-ui-sm bg-accent" />
                <div className="min-w-0 flex-1 space-y-3">
                  <p className="font-display text-xl font-bold">Noche Neón</p>
                  <p className="text-sm text-fg-muted">Sáb 12 dic · 22:00</p>
                  <Badge tone="cyan">Quedan 40</Badge>
                </div>
              </Surface>
              <Surface level={2} className="flex h-44 gap-4" aria-busy="true">
                <Skeleton className="size-24 shrink-0" />
                <div className="min-w-0 flex-1 space-y-3">
                  <Skeleton className="h-7 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-6 w-24" />
                </div>
              </Surface>
            </div>
          </div>
        </section>

        {/* Motion (step 1.13 Part 3). Built as a block that later parts add to: Part 3.1.1 holds
            the numbers, Part 3.1.2.2 the Reveal group and the Replay button under them, and
            Part 3.2 the ambient glow under that. */}
        <section className="space-y-8" id="motion">
          <SectionTitle>Motion</SectionTitle>

          <div className="space-y-4" id="motion-numbers">
            <h3 className="font-display text-xl font-semibold">AnimatedNumber</h3>
            <p className="text-sm text-fg-muted">
              The numbers count up from 0 on load, in at most one second, and the digits do not
              jump (Inter, tabular). Reload to see it again. With &quot;reduce motion&quot; on in
              the system settings they appear at once, with no movement. A screen reader reads the
              final value once.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <Surface level={2} className="space-y-2">
                <p className="text-sm text-fg-muted">A price, es-PY</p>
                <p>
                  <AnimatedNumber
                    value={150000}
                    locale="es-PY"
                    options={{ style: "currency", currency: "PYG", maximumFractionDigits: 0 }}
                    className="text-4xl font-bold"
                  />
                </p>
              </Surface>
              <Surface level={2} className="space-y-2">
                <p className="text-sm text-fg-muted">A plain count, es</p>
                <p>
                  <AnimatedNumber value={12345} locale="es" className="text-4xl font-bold" />
                </p>
              </Surface>
            </div>
          </div>

          <ReplayDemo />

          <div className="space-y-4" id="motion-glow">
            <h3 className="font-display text-xl font-semibold">AmbientGlow</h3>
            <p className="text-sm text-fg-muted">
              Three very large radial gradients drift slowly over the atmosphere, moving transform
              only. This box is bounded on purpose: on a real page the layer is fixed and covers the
              viewport, and the content sits above it. With &quot;reduce motion&quot; on, the glow
              stops where it is and stays there: the look remains, the movement goes.
            </p>
            <div className="atmosphere relative h-72 overflow-hidden rounded-ui-lg border border-line">
              <AmbientGlow position="absolute" />
              <div className="relative z-10 flex h-full flex-col justify-center gap-2 p-6">
                <p className="font-display text-2xl font-semibold text-fg">Text on the glow</p>
                <p className="max-w-sm text-sm text-fg-muted">
                  Muted text stays readable at the brightest point: the mixes are 8 to 12 percent,
                  and the contrast is checked in ambient-glow.test.ts.
                </p>
              </div>
            </div>
            <p className="text-sm text-fg-muted">
              To check 60 fps: open DevTools, Performance, record a few seconds, and look at the
              glow layers: composite work only, no Layout and no Paint rows of their own.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
