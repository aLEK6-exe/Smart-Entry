import { describe, expect, it } from "vitest";
import {
  invitableRoles,
  isInvitableRole,
  invitePath,
  joinUrl,
  mapAcceptError,
  mapCancelError,
  mapCreateError,
  normalizeInviteEmail,
  safeNextPath,
} from "./invitations";

describe("invitableRoles", () => {
  it("lets an owner invite every role, including another owner", () => {
    expect(invitableRoles("owner").sort()).toEqual(
      ["door_staff", "manager", "owner", "payment_reviewer", "rrpp"].sort(),
    );
  });

  it("never offers owner to a manager", () => {
    const roles = invitableRoles("manager");
    expect(roles).not.toContain("owner");
    expect(roles).toHaveLength(4);
  });

  it("offers nothing to anyone who cannot manage the team", () => {
    for (const role of ["payment_reviewer", "door_staff", "rrpp", null, undefined] as const) {
      expect(invitableRoles(role)).toEqual([]);
    }
  });

  it("offers door staff first", () => {
    expect(invitableRoles("owner")[0]).toBe("door_staff");
  });
});

describe("isInvitableRole", () => {
  it("rejects unknown strings and roles above the actor", () => {
    expect(isInvitableRole("manager", "owner")).toBe(false);
    expect(isInvitableRole("owner", "owner")).toBe(true);
    expect(isInvitableRole("owner", "superuser")).toBe(false);
    expect(isInvitableRole("owner", "")).toBe(false);
    expect(isInvitableRole("rrpp", "door_staff")).toBe(false);
  });
});

describe("normalizeInviteEmail", () => {
  it("treats empty input as 'anyone with the link'", () => {
    expect(normalizeInviteEmail("")).toEqual({ ok: true, email: null });
    expect(normalizeInviteEmail("   ")).toEqual({ ok: true, email: null });
  });

  it("trims and lower-cases", () => {
    expect(normalizeInviteEmail("  Ana@Example.COM ")).toEqual({ ok: true, email: "ana@example.com" });
  });

  it("rejects things that are not emails", () => {
    for (const bad of ["ana", "ana@", "@example.com", "ana@example", "a b@example.com", `${"a".repeat(250)}@x.co`]) {
      expect(normalizeInviteEmail(bad), bad).toEqual({ ok: false });
    }
  });
});

describe("mapCreateError", () => {
  it("maps the messages create_invitation raises", () => {
    expect(mapCreateError({ message: "already_member" })).toBe("already_member");
    expect(mapCreateError({ message: "already_invited" })).toBe("already_invited");
    expect(mapCreateError({ message: "too_many_pending" })).toBe("too_many_pending");
    expect(mapCreateError({ message: "invalid_email", code: "22023" })).toBe("email_invalid");
    expect(mapCreateError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
    expect(mapCreateError({ code: "42501" })).toBe("not_allowed");
  });

  it("falls back to generic for anything else", () => {
    expect(mapCreateError({ message: "invalid_expiry", code: "22023" })).toBe("generic");
    expect(mapCreateError({ message: "boom" })).toBe("generic");
    expect(mapCreateError({})).toBe("generic");
  });
});

describe("mapCancelError", () => {
  it("maps not found and not allowed", () => {
    expect(mapCancelError({ message: "invitation_not_found", code: "P0002" })).toBe("not_found");
    expect(mapCancelError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
    expect(mapCancelError({ message: "boom" })).toBe("generic");
  });
});

describe("joinUrl", () => {
  it("joins with exactly one slash", () => {
    expect(joinUrl("https://x.com", "/invite/abc")).toBe("https://x.com/invite/abc");
    expect(joinUrl("https://x.com/", "invite/abc")).toBe("https://x.com/invite/abc");
    expect(joinUrl("http://localhost:3000//", "//en/invite/abc")).toBe("http://localhost:3000/en/invite/abc");
  });
});

describe("safeNextPath", () => {
  it("keeps same-site paths exactly as given", () => {
    for (const path of [
      "/dashboard",
      "/",
      "/invite/abc123",
      "/en/invite/abc123",
      "/dashboard/my-org/team",
      "/invite/abc123?x=1&y=2#top",
    ]) {
      expect(safeNextPath(path), path).toBe(path);
    }
  });

  it("falls back to /dashboard when there is nothing usable", () => {
    for (const value of [null, undefined, "", 42, {}, ["/invite/abc"], true]) {
      expect(safeNextPath(value), String(value)).toBe("/dashboard");
    }
  });

  it("rejects full URLs and other schemes", () => {
    for (const bad of [
      "https://evil.com",
      "http://evil.com/dashboard",
      "HTTPS://evil.com",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "mailto:a@b.co",
      "evil.com",
      "evil.com/dashboard",
    ]) {
      expect(safeNextPath(bad), bad).toBe("/dashboard");
    }
  });

  it("rejects protocol-relative paths and backslash tricks", () => {
    for (const bad of ["//evil.com", "///evil.com", "/\\evil.com", "\\\\evil.com", "\\/evil.com", "/ok\\path"]) {
      expect(safeNextPath(bad), bad).toBe("/dashboard");
    }
  });

  it("rejects control characters, which browsers strip from URLs", () => {
    for (const bad of ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/dashboard\n", "/da\u0000shboard", "/a\u007fb"]) {
      expect(safeNextPath(bad), JSON.stringify(bad)).toBe("/dashboard");
    }
  });

  it("rejects dot segments that collapse into //", () => {
    for (const bad of ["/..//evil.com", "/.//evil.com", "/a/..//evil.com", "/%2e%2e//evil.com", "/%2E/%2e//evil.com"]) {
      expect(safeNextPath(bad), bad).toBe("/dashboard");
    }
  });

  it("rejects relative or padded values instead of repairing them", () => {
    for (const bad of ["dashboard", "./dashboard", " /dashboard", " "]) {
      expect(safeNextPath(bad), JSON.stringify(bad)).toBe("/dashboard");
    }
  });

  it("rejects absurdly long values", () => {
    expect(safeNextPath(`/${"a".repeat(2048)}`)).toBe("/dashboard");
    expect(safeNextPath(`/${"a".repeat(2047)}`)).toBe(`/${"a".repeat(2047)}`);
  });

  it("uses the fallback the caller passes", () => {
    expect(safeNextPath("https://evil.com", "/en/dashboard")).toBe("/en/dashboard");
    expect(safeNextPath(undefined, "/")).toBe("/");
    expect(safeNextPath("/invite/abc", "/")).toBe("/invite/abc");
  });
});

describe("mapAcceptError", () => {
  it("maps every refusal accept_invitation raises", () => {
    expect(mapAcceptError({ message: "invitation_not_found", code: "P0002" })).toBe("not_found");
    expect(mapAcceptError({ message: "invitation_expired", code: "P0001" })).toBe("expired");
    expect(mapAcceptError({ message: "email_mismatch", code: "P0001" })).toBe("email_mismatch");
    expect(mapAcceptError({ message: "organization_suspended", code: "P0001" })).toBe("org_suspended");
    expect(mapAcceptError({ message: "already_member", code: "P0001" })).toBe("already_member");
    expect(mapAcceptError({ message: "not authenticated", code: "28000" })).toBe("not_signed_in");
  });

  it("recognises the SQLSTATE when there is no message", () => {
    expect(mapAcceptError({ code: "P0002" })).toBe("not_found");
    expect(mapAcceptError({ code: "28000" })).toBe("not_signed_in");
  });

  it("treats a permission error as signed out (anon may not execute the function)", () => {
    expect(
      mapAcceptError({ message: "permission denied for function accept_invitation", code: "42501" }),
    ).toBe("not_signed_in");
  });

  it("falls back to generic for anything else", () => {
    expect(mapAcceptError({ message: "boom" })).toBe("generic");
    expect(mapAcceptError({ message: "invalid_email", code: "22023" })).toBe("generic");
    expect(mapAcceptError({ code: "P0001" })).toBe("generic");
    expect(mapAcceptError({ message: null, code: null })).toBe("generic");
    expect(mapAcceptError({})).toBe("generic");
  });
});

describe("invitePath", () => {
  const token = "0123456789abcdef".repeat(4); // what create_invitation makes: 64 hex characters

  it("builds the invitation page path without a language prefix", () => {
    expect(invitePath(token)).toBe(`/invite/${token}`);
  });

  it("survives the sign-in round trip: safeNextPath accepts it unchanged", () => {
    expect(safeNextPath(invitePath(token))).toBe(invitePath(token));
  });

  it("keeps whatever is in the address bar as a single path segment", () => {
    for (const odd of ["a/b", "../../evil", "//evil.com", "a?next=/x", "a#b", "a\\b", "a b", "a\tb", "ñ"]) {
      const path = invitePath(odd);
      expect(path.startsWith("/invite/"), odd).toBe(true);
      const segment = path.slice("/invite/".length);
      expect(segment, odd).not.toMatch(/[/?#\\\s]/);
      // and it is still an acceptable ?next= value
      expect(safeNextPath(path), odd).toBe(path);
    }
  });

  it("is reversible", () => {
    const odd = "a/b?c#d ñ";
    expect(decodeURIComponent(invitePath(odd).slice("/invite/".length))).toBe(odd);
  });
});
