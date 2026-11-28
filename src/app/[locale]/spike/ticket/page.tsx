// Spike A2: signs a real token on the SERVER and renders it as a QR.
// Dev-only. Needs SPIKE_PAGES=1 and SIGNING_PRIVATE_KEY (both written by
// "npm run keys:gen"). The private key never reaches the browser.

import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { Link } from "@/i18n/navigation";
import { isUuid } from "@/lib/encoding";
import { parseSecretKey } from "@/lib/keys";
import { MAX_ENTRIES, signTicketToken } from "@/lib/ticket-token";

const DEFAULT_EVENT = "0b1f6d54-6c2e-4f4a-9d0e-5a3c1b7e8f01";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SpikeTicketPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (process.env.SPIKE_PAGES !== "1") {
    notFound();
  }

  const query = await searchParams;
  const eventParam = first(query.event);
  const eventId = eventParam !== undefined && isUuid(eventParam) ? eventParam : DEFAULT_EVENT;
  const entriesNumber = Number(first(query.entries) ?? "1");
  const entries =
    Number.isInteger(entriesNumber) && entriesNumber >= 1 && entriesNumber <= MAX_ENTRIES
      ? entriesNumber
      : 1;
  const sizeNumber = Number(first(query.size) ?? "240");
  // QR width in CSS pixels. Default 240 (about 6 cm on a laptop); 120 to 560 allowed.
  const size = Number.isInteger(sizeNumber) && sizeNumber >= 120 && sizeNumber <= 560 ? sizeNumber : 240;
  const link = (overrides: Record<string, string>) =>
    `?${new URLSearchParams({ entries: String(entries), event: eventId, size: String(size), ...overrides }).toString()}`;
  const ticketId = crypto.randomUUID();

  const secret = process.env.SIGNING_PRIVATE_KEY;
  if (secret === undefined || secret === "") {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-2xl font-bold">Spike A2: ticket</h1>
        <p className="mt-4">
          No signing key on this server. Run <code>npm run keys:gen</code>, then restart the dev
          server.
        </p>
      </main>
    );
  }

  let token: string;
  let svg: string;
  let version: number;
  let modules: number;
  try {
    token = signTicketToken(
      { eventId, ticketId, entries },
      { kid: Number(process.env.SIGNING_KID ?? "1"), secretKey: parseSecretKey(secret) },
    );
    const qr = QRCode.create(token, { errorCorrectionLevel: "M" });
    version = qr.version;
    modules = qr.modules.size;
    // Quiet zone of 4 modules (the QR standard). Black on white so it scans from a dark page.
    svg = await QRCode.toString(token, {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 4,
      width: size,
      color: { dark: "#000000", light: "#ffffff" },
    });
  } catch (error) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <h1 className="text-2xl font-bold">Spike A2: ticket</h1>
        <p className="mt-4 text-danger">
          Could not sign: {error instanceof Error ? error.message : "unknown error"}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 p-6">
      <h1 className="text-2xl font-bold">Spike A2: signed ticket</h1>

      <div
        className="mx-auto w-fit max-w-full overflow-hidden rounded-xl bg-white p-1"
        // The string is produced by our own QR call from our own token: no user HTML.
        dangerouslySetInnerHTML={{ __html: svg }}
      />

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-fg-muted">Entries</dt>
        <dd>{entries}</dd>
        <dt className="text-fg-muted">Event</dt>
        <dd className="break-all">{eventId}</dd>
        <dt className="text-fg-muted">Ticket</dt>
        <dd className="break-all">{ticketId}</dd>
        <dt className="text-fg-muted">Token length</dt>
        <dd>{token.length} characters</dd>
        <dt className="text-fg-muted">QR</dt>
        <dd>
          version {version}, {modules}×{modules} modules, level M
        </dd>
      </dl>

      <label className="text-sm text-fg-muted" htmlFor="token">
        Token text (what the QR contains)
      </label>
      <textarea
        id="token"
        readOnly
        rows={4}
        value={token}
        className="w-full rounded-lg border border-line-strong bg-surface-3 p-2 font-mono text-xs text-fg"
      />

      <p className="text-sm">
        New ticket: reload. <a className="underline" href={link({ entries: "1" })}>1 entry</a> ·{" "}
        <a className="underline" href={link({ entries: "4" })}>group of 4</a> ·{" "}
        <a className="underline" href={link({ event: "7c9e6679-7425-40de-944b-e07fc1f90ae7" })}>
          other event
        </a>{" "}
        · QR <a className="underline" href={link({ size: String(Math.max(120, Math.round(size * 0.75))) })}>smaller</a>{" "}
        / <a className="underline" href={link({ size: String(Math.min(560, Math.round(size * 1.33))) })}>bigger</a>{" "}
        · <Link className="underline" href="/spike/verify">verify page</Link>
      </p>
    </main>
  );
}
