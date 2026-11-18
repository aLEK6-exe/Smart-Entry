// Which door an e-mail leaves through (step 2.7, DLV-04). Pure: the environment is read by the
// caller (mail/send.ts, the site-origin.ts / site-url.ts split), so the rules are unit tested
// without a server.
//
// THE RULES:
//   RESEND_API_KEY + EMAIL_FROM both set -> Resend's HTTP API (the production door; .env.example
//     documents both, and a key without a from-address is a half-configuration, not a door).
//   no key, but the server runs in development -> the local Mailpit SMTP port that
//     supabase/config.toml exposes (127.0.0.1:54325, overridable with MAIL_DEV_SMTP_HOST /
//     MAIL_DEV_SMTP_PORT), so the whole step is hand-testable exactly the way the OTP flow is: the
//     e-mail lands in Mailpit's web UI at 127.0.0.1:54324.
//   neither -> null: this build sends nothing. A send attempt then answers `skipped`, and the
//     delivery log records it — the buyer's order, approval and tickets all stand; e-mail is an
//     extra door, not a load-bearing one (the same degrade the order link taught).
//
// The from-address: EMAIL_FROM when set (Resend requires it; dev falls back to a local label so
// Mailpit shows something honest). No error ever shows a key's value.

export type MailTransport =
  | { kind: "resend"; from: string; apiKey: string }
  | { kind: "smtp"; from: string; host: string; port: number };

/** Mailpit's SMTP door as supabase/config.toml exposes it (the web UI is 54324). */
export const DEV_SMTP_HOST = "127.0.0.1";
export const DEV_SMTP_PORT = 54325;

/** The dev from-address when EMAIL_FROM is not set: local, honest, deliverable to Mailpit. */
export const DEV_FROM = "tickets@smartentry.local";

export type MailTransportEnv = {
  /** RESEND_API_KEY. */
  apiKey?: string | undefined;
  /** EMAIL_FROM. */
  from?: string | undefined;
  /** MAIL_DEV_SMTP_HOST, overriding 127.0.0.1. */
  devHost?: string | undefined;
  /** MAIL_DEV_SMTP_PORT, overriding 54325. */
  devPort?: number | undefined;
  /** True when the server runs in development. */
  dev: boolean;
};

/** "  " and "\n" are not set; the trim is the caller's word being generous, not a value. */
function clean(value: string | undefined): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

/**
 * The door this build sends through, or null when it cannot send. A half-configured Resend (a key
 * without an address) is null, never a guess: an e-mail sent from a made-up address through a real
 * provider is worse than no e-mail.
 */
export function resolveMailTransport(env: MailTransportEnv): MailTransport | null {
  const apiKey = clean(env.apiKey);
  const from = clean(env.from);
  if (apiKey !== "" && from !== "") {
    return { kind: "resend", from, apiKey };
  }
  if (env.dev) {
    const host = clean(env.devHost);
    const port = env.devPort;
    const sanePort =
      typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEV_SMTP_PORT;
    return {
      kind: "smtp",
      from: from !== "" ? from : DEV_FROM,
      host: host !== "" ? host : DEV_SMTP_HOST,
      port: sanePort,
    };
  }
  return null;
}
