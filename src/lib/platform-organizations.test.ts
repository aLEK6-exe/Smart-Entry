import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OWNER_INVITE_EXPIRY_DAYS,
  mapNewOrgError,
  mapOwnerInviteError,
  normalizeOwnerEmail,
  readIssuedOwnerInvite,
} from "./platform-organizations";

const MIGRATION = readFileSync(
  join(process.cwd(), "supabase/migrations/20261218120000_platform_creates_organizations.sql"),
  "utf8",
);

describe("normalizeOwnerEmail", () => {
  it("trims and lower-cases", () => {
    expect(normalizeOwnerEmail("  Ana@Example.COM ")).toBe("ana@example.com");
  });

  it("is required: an empty box is not 'anyone with the link'", () => {
    expect(normalizeOwnerEmail("")).toBeNull();
    expect(normalizeOwnerEmail("   ")).toBeNull();
  });

  it("refuses what does not look like an email", () => {
    expect(normalizeOwnerEmail("ana")).toBeNull();
    expect(normalizeOwnerEmail("ana@example")).toBeNull();
    expect(normalizeOwnerEmail(`${"a".repeat(250)}@example.com`)).toBeNull();
  });
});

describe("mapNewOrgError", () => {
  it("knows each refusal of admin_create_organization", () => {
    expect(mapNewOrgError({ code: "23505", message: "duplicate key value" })).toBe("slug_taken");
    expect(mapNewOrgError({ code: "22023", message: "invalid_email" })).toBe("email_invalid");
    expect(mapNewOrgError({ code: "42501", message: "not allowed" })).toBe("not_allowed");
  });

  it("falls back to the generic message for anything else", () => {
    expect(mapNewOrgError({ code: "23514", message: "check constraint" })).toBe("generic");
    expect(mapNewOrgError({})).toBe("generic");
  });
});

describe("mapOwnerInviteError", () => {
  it("knows each refusal of admin_invite_owner", () => {
    expect(mapOwnerInviteError({ code: "P0001", message: "organization_has_owner" })).toBe("has_owner");
    expect(mapOwnerInviteError({ code: "P0002", message: "org_not_found" })).toBe("missing");
    expect(mapOwnerInviteError({ code: "22023", message: "invalid_email" })).toBe("email_invalid");
    expect(mapOwnerInviteError({ code: "42501", message: "not allowed" })).toBe("not_allowed");
    expect(mapOwnerInviteError({ message: "something else" })).toBe("generic");
  });

  it("names only messages the migration really raises", () => {
    // "not allowed" is not in this list: require_platform_moderator raises it, in the moderation
    // migration.
    for (const message of ["organization_has_owner", "org_not_found", "invalid_email"]) {
      expect(MIGRATION, message).toContain(`'${message}'`);
    }
  });
});

describe("readIssuedOwnerInvite", () => {
  const token = "a".repeat(64);
  const row = { invite_token: token, invite_expires_at: "2026-12-12T03:00:00+00:00" };

  it("reads the row of either function, as a row or as a list of one", () => {
    expect(readIssuedOwnerInvite([row])).toEqual({ token, expiresAt: row.invite_expires_at, slug: null });
    expect(readIssuedOwnerInvite({ ...row, created_org_slug: "second-crew" })).toEqual({
      token,
      expiresAt: row.invite_expires_at,
      slug: "second-crew",
    });
  });

  it("answers null for anything that is not that row", () => {
    expect(readIssuedOwnerInvite(null)).toBeNull();
    expect(readIssuedOwnerInvite([])).toBeNull();
    expect(readIssuedOwnerInvite({ ...row, invite_token: "short" })).toBeNull();
    expect(readIssuedOwnerInvite({ ...row, invite_token: 7 })).toBeNull();
    expect(readIssuedOwnerInvite({ ...row, invite_expires_at: "not a date" })).toBeNull();
  });
});

describe("the owner link's life", () => {
  it("is inside what the database accepts (1 to 30 days) and is the function's own default", () => {
    expect(OWNER_INVITE_EXPIRY_DAYS).toBeGreaterThanOrEqual(1);
    expect(OWNER_INVITE_EXPIRY_DAYS).toBeLessThanOrEqual(30);
    expect(MIGRATION).toContain(`p_expires_in_days integer default ${OWNER_INVITE_EXPIRY_DAYS}`);
  });
});
