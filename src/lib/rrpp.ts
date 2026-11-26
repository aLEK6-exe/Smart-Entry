/** Normalize the public referral code without accepting ambiguous query values. */
export function readRrppCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim();
  return /^[a-z0-9]{4,16}$/i.test(code) ? code.toUpperCase() : null;
}

/** Append a validated referral to an event or checkout path. */
export function withRrppCode(path: string, code: string | null): string {
  if (code === null) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}r=${encodeURIComponent(code)}`;
}
