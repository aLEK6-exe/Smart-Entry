// Organizations are created by the platform (AUTH-02, AUTH-07): the pure parts of the admin's
// "new organization" and "owner link" forms. The rules themselves live in the database
// (supabase/migrations/20261218120000_platform_creates_organizations.sql); this file cleans
// what a form sends and turns what the functions raise into the key of a friendly message.

import { normalizeInviteEmail } from "./invitations";

/** How long an owner link works. Two weeks: it travels by hand, to somebody who may be busy. */
export const OWNER_INVITE_EXPIRY_DAYS = 14;

export type NewOrgError =
  | "name_invalid"
  | "slug_invalid"
  | "email_invalid"
  | "slug_taken"
  | "not_allowed"
  | "generic";

export type OwnerInviteError = "email_invalid" | "has_owner" | "missing" | "not_allowed" | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * The owner's email, lower-cased, or null when it is missing or does not look like one. Unlike a
 * team invitation it is REQUIRED: an owner link anyone could use would give the organization to
 * whoever opened it first.
 */
export function normalizeOwnerEmail(raw: string): string | null {
  const result = normalizeInviteEmail(raw);
  return result.ok ? result.email : null;
}

/** Maps what admin_create_organization raises to a friendly key. */
export function mapNewOrgError(error: DbError): NewOrgError {
  const message = error.message ?? "";
  if (error.code === "23505") return "slug_taken";
  if (message.includes("invalid_email")) return "email_invalid";
  if (error.code === "42501" || message.includes("not allowed")) return "not_allowed";
  return "generic";
}

/** Maps what admin_invite_owner raises to a friendly key. */
export function mapOwnerInviteError(error: DbError): OwnerInviteError {
  const message = error.message ?? "";
  if (message.includes("organization_has_owner")) return "has_owner";
  if (error.code === "P0002" || message.includes("org_not_found")) return "missing";
  if (message.includes("invalid_email")) return "email_invalid";
  if (error.code === "42501" || message.includes("not allowed")) return "not_allowed";
  return "generic";
}

export type IssuedOwnerInvite = { token: string; expiresAt: string; slug: string | null };

/**
 * The one row both functions answer with, checked before anything is built from it. `slug` is
 * only there for admin_create_organization. null when the answer is not what the migration says.
 */
export function readIssuedOwnerInvite(data: unknown): IssuedOwnerInvite | null {
  const row: unknown = Array.isArray(data) ? data[0] : data;
  if (typeof row !== "object" || row === null) return null;
  const { invite_token: token, invite_expires_at: expiresAt, created_org_slug: slug } = row as Record<string, unknown>;
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  if (typeof expiresAt !== "string" || Number.isNaN(Date.parse(expiresAt))) return null;
  return { token, expiresAt, slug: typeof slug === "string" ? slug : null };
}
