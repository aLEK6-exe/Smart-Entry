// Pure helpers for the app's own address (step 1.15, Part 1).
//
// One question, answered in one place: what is the public origin of this app? Everything that has
// to hand out an ABSOLUTE address asks here — the invite links of 1.5, the canonical address and
// the Open Graph tags of the public page (1.15 Part 2) and the share links (Part 4). Before this
// file the rule lived as a private function inside `team/actions.ts`; three copies of it would have
// drifted the day one of them changed.
//
// THE PRECEDENCE, in order:
//   1. `NEXT_PUBLIC_SITE_URL`, when it is set AND is a plain http(s) address (trailing slashes
//      trimmed, an optional base path kept). It is what a deployment sets, so a link pasted from a
//      laptop cannot leak "localhost:3000" into an email or into a WhatsApp message.
//   2. Otherwise the address the request came in on: `x-forwarded-host` first, because behind a
//      proxy `host` is the internal name, and a proxy chain sends a LIST — the first value is the
//      one the visitor typed. Then `host`.
//   3. The protocol: `x-forwarded-proto` when it is http or https, otherwise http for a local host
//      and https for anything else. Local development runs on http and everything real on https,
//      and a forwarded header is the only reliable way to know when a proxy terminates TLS.
//
// NEVER NULL, unlike almost everything in `src/lib`: an origin is plumbing, not a rule, and every
// caller would otherwise need the same fallback. With no usable header the answer is
// `http://localhost:3000`, which is where `npm run dev` serves the app. A value that is not a host
// (a slash, a space, a `<>`, a header-injection attempt) is refused like a missing one, so a
// string that arrived in a request can never become part of a URL's authority.
//
// What this file does NOT do: decide which page is being linked (that is `page-url.ts`), or read the
// request itself (that is `site-origin.ts`, which is `server-only`). Keeping the rules here is what
// makes them testable without a request.

/** Where the app is when nothing better is known: the address `npm run dev` serves. */
export const LOCAL_HOST = "localhost:3000";

// The same shape `supabaseEnv()` accepts for the Supabase URL: no quotes, no angle brackets, no
// spaces, so a value copied out of a `.env` file with a stray character is refused instead of
// becoming half a URL.
const CONFIGURED_SHAPE = /^https?:\/\/[^\s"'<>,]+$/;

// A host and an optional port. The bracketed form is IPv6 (`[::1]:3000`), which a forwarded header
// can carry in local development.
const HOST_SHAPE = /^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::[0-9]{1,5})?$/i;

// The hosts that are always plain http: this machine, by name or by address.
const LOCAL_HOST_SHAPE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/i;

export type SiteOriginInput = {
  /** `NEXT_PUBLIC_SITE_URL`, as it came from the environment. */
  configured?: string | null;
  /** The `x-forwarded-host` header, which may be a list. */
  forwardedHost?: string | null;
  /** The `host` header. */
  host?: string | null;
  /** The `x-forwarded-proto` header, which may be a list. */
  forwardedProto?: string | null;
};

/** The first value of a header that a proxy may have repeated: "a.example, b.internal" -> "a.example". */
function firstValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const first = value.split(",")[0]?.trim() ?? "";
  return first === "" ? null : first;
}

/** A configured origin, or null when it is missing or is not a plain http(s) address. */
export function configuredOrigin(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!CONFIGURED_SHAPE.test(text) || /[\\?#]/.test(text)) return null;
  if (!HOST_SHAPE.test(text.split("/")[2] ?? "")) return null;
  try {
    new URL(text);
  } catch {
    return null;
  }
  return text.replace(/\/+$/, "");
}

/** A host header, or null when it is missing or is not a host. Lower case: hosts are not case-sensitive. */
function usableHost(value: unknown): string | null {
  const host = firstValue(value);
  if (host === null || !HOST_SHAPE.test(host)) return null;
  return host.toLowerCase();
}

function usableProtocol(value: unknown): "http" | "https" | null {
  const protocol = firstValue(value)?.toLowerCase();
  return protocol === "http" || protocol === "https" ? protocol : null;
}

/**
 * The app's origin, with no trailing slash: "https://smartentry.lat", or "http://localhost:3000"
 * when nothing else is known. Never throws and never returns null.
 */
export function resolveSiteOrigin(input: SiteOriginInput): string {
  const configured = configuredOrigin(input.configured);
  if (configured !== null) return configured;

  const host = usableHost(input.forwardedHost) ?? usableHost(input.host) ?? LOCAL_HOST;
  const protocol = usableProtocol(input.forwardedProto) ?? (LOCAL_HOST_SHAPE.test(host) ? "http" : "https");
  return `${protocol}://${host}`;
}
