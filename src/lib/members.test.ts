import { describe, expect, it } from "vitest";
import {
  assignableRoles,
  canManageMember,
  countActiveOwners,
  isAssignableRole,
  isLastOwner,
  mapMemberError,
  memberActions,
  memberChangeError,
  type MemberLike,
} from "./members";
import { can, ORG_ROLES, type OrgRole } from "./permissions";

const member = (role: OrgRole, active = true): MemberLike => ({ role, active });

describe("canManageMember", () => {
  it("lets an owner change or remove anyone, including another owner", () => {
    for (const role of ORG_ROLES) {
      expect(canManageMember("owner", member(role)), role).toBe(true);
    }
  });

  it("lets a manager change or remove anyone except owners", () => {
    expect(canManageMember("manager", member("owner"))).toBe(false);
    for (const role of ["manager", "payment_reviewer", "door_staff", "rrpp"] as const) {
      expect(canManageMember("manager", member(role)), role).toBe(true);
    }
  });

  it("lets nobody else change or remove anyone", () => {
    for (const actor of ["payment_reviewer", "door_staff", "rrpp", null, undefined] as const) {
      for (const role of ORG_ROLES) {
        expect(canManageMember(actor, member(role)), `${String(actor)} / ${role}`).toBe(false);
      }
    }
  });

  it("has nothing to change on someone who was already removed", () => {
    for (const actor of ["owner", "manager"] as const) {
      expect(canManageMember(actor, member("door_staff", false))).toBe(false);
    }
  });

  it("treats a member without an active flag as active", () => {
    expect(canManageMember("owner", { role: "rrpp" })).toBe(true);
  });

  it("treats yourself like anyone else", () => {
    expect(canManageMember("manager", member("manager"))).toBe(true);
    expect(canManageMember("owner", member("owner"))).toBe(true);
  });

  it("never allows more than the permission table gives to managing the team", () => {
    for (const actor of ORG_ROLES) {
      for (const role of ORG_ROLES) {
        if (canManageMember(actor, member(role))) {
          expect(can({ role: actor }, "manage_team"), `${actor} / ${role}`).toBe(true);
        }
      }
    }
  });
});

describe("assignableRoles", () => {
  it("gives an owner every role to hand out, including owner", () => {
    for (const role of ORG_ROLES) {
      expect(assignableRoles("owner", member(role)).sort(), role).toEqual([...ORG_ROLES].sort());
    }
  });

  it("never offers owner to a manager", () => {
    for (const role of ["manager", "payment_reviewer", "door_staff", "rrpp"] as const) {
      const roles = assignableRoles("manager", member(role));
      expect(roles, role).toHaveLength(4);
      expect(roles, role).not.toContain("owner");
    }
  });

  it("offers a manager nothing for an owner", () => {
    expect(assignableRoles("manager", member("owner"))).toEqual([]);
  });

  it("offers nothing to anyone who cannot manage the team", () => {
    for (const actor of ["payment_reviewer", "door_staff", "rrpp", null, undefined] as const) {
      expect(assignableRoles(actor, member("door_staff"))).toEqual([]);
    }
  });

  it("offers nothing for a removed member", () => {
    expect(assignableRoles("owner", member("rrpp", false))).toEqual([]);
  });

  it("includes the current role, so a select can show it", () => {
    expect(assignableRoles("manager", member("rrpp"))).toContain("rrpp");
    expect(assignableRoles("owner", member("owner"))).toContain("owner");
  });

  it("lists door staff first, like the invite form", () => {
    expect(assignableRoles("owner", member("manager"))[0]).toBe("door_staff");
  });
});

describe("isAssignableRole", () => {
  it("rejects unknown strings and roles above the actor", () => {
    expect(isAssignableRole("manager", member("rrpp"), "owner")).toBe(false);
    expect(isAssignableRole("owner", member("rrpp"), "owner")).toBe(true);
    expect(isAssignableRole("owner", member("rrpp"), "superuser")).toBe(false);
    expect(isAssignableRole("owner", member("rrpp"), "")).toBe(false);
  });

  it("rejects every role when the actor may not manage that member", () => {
    expect(isAssignableRole("manager", member("owner"), "door_staff")).toBe(false);
    expect(isAssignableRole("door_staff", member("rrpp"), "rrpp")).toBe(false);
    expect(isAssignableRole("owner", member("rrpp", false), "rrpp")).toBe(false);
  });
});

describe("countActiveOwners", () => {
  it("counts only owners who are still on the team", () => {
    const team = [member("owner"), member("owner", false), member("manager"), member("door_staff")];
    expect(countActiveOwners(team)).toBe(1);
    expect(countActiveOwners([])).toBe(0);
  });
});

describe("isLastOwner", () => {
  it("is true for the only active owner", () => {
    const owner = member("owner");
    expect(isLastOwner(owner, [owner, member("manager")])).toBe(true);
  });

  it("is false when another active owner exists", () => {
    const owner = member("owner");
    expect(isLastOwner(owner, [owner, member("owner")])).toBe(false);
  });

  it("does not count a removed owner as a second owner", () => {
    const owner = member("owner");
    expect(isLastOwner(owner, [owner, member("owner", false)])).toBe(true);
  });

  it("is false for everyone who is not an active owner", () => {
    const team = [member("owner"), member("manager")];
    expect(isLastOwner(member("manager"), team)).toBe(false);
    expect(isLastOwner(member("owner", false), team)).toBe(false);
  });

  it("errs towards true when the target is missing from the list", () => {
    expect(isLastOwner(member("owner"), [])).toBe(true);
  });
});

describe("memberActions", () => {
  it("offers the only owner no buttons, and says why", () => {
    const owner = member("owner");
    expect(memberActions("owner", owner, [owner, member("manager")])).toEqual({
      roles: [],
      canRemove: false,
      lastOwner: true,
    });
  });

  it("lets an owner change or remove a second owner", () => {
    const first = member("owner");
    const second = member("owner");
    const actions = memberActions("owner", second, [first, second]);
    expect(actions.canRemove).toBe(true);
    expect(actions.roles).toContain("door_staff");
    expect(actions.lastOwner).toBe(false);
  });

  it("lets an owner manage everyone else", () => {
    const team = [member("owner"), member("manager"), member("door_staff")];
    for (const target of team.slice(1)) {
      const actions = memberActions("owner", target, team);
      expect(actions.canRemove, target.role).toBe(true);
      expect(actions.roles, target.role).toHaveLength(5);
    }
  });

  it("offers a manager nothing on owners, but still reports the last owner", () => {
    const owner = member("owner");
    const team = [owner, member("manager")];
    expect(memberActions("manager", owner, team)).toEqual({ roles: [], canRemove: false, lastOwner: true });
    expect(memberActions("manager", owner, [owner, member("owner")])).toEqual({
      roles: [],
      canRemove: false,
      lastOwner: false,
    });
  });

  it("lets a manager manage everyone who is not an owner, without owner as a choice", () => {
    const team = [member("owner"), member("manager"), member("rrpp")];
    for (const target of team.slice(1)) {
      const actions = memberActions("manager", target, team);
      expect(actions.canRemove, target.role).toBe(true);
      expect(actions.roles, target.role).toHaveLength(4);
      expect(actions.roles, target.role).not.toContain("owner");
    }
  });

  it("offers nothing to people who cannot manage the team", () => {
    const team = [member("owner"), member("door_staff"), member("rrpp")];
    for (const actor of ["payment_reviewer", "door_staff", "rrpp", null, undefined] as const) {
      for (const target of team) {
        const actions = memberActions(actor, target, team);
        expect(actions.roles).toEqual([]);
        expect(actions.canRemove).toBe(false);
      }
    }
  });

  it("offers nothing on a removed member", () => {
    const removed = member("door_staff", false);
    const team = [member("owner"), removed];
    expect(memberActions("owner", removed, team)).toEqual({ roles: [], canRemove: false, lastOwner: false });
  });

  // Every team of up to three people with at least one owner, every actor in it, every target in
  // it, every button the page would offer: pressing it must never leave the team without an
  // owner, and a manager must never be able to touch or create an owner.
  it("never offers a button that would leave the team without an owner", () => {
    const teams: OrgRole[][] = [];
    for (const a of ORG_ROLES) {
      teams.push([a]);
      for (const b of ORG_ROLES) {
        teams.push([a, b]);
        for (const c of ORG_ROLES) teams.push([a, b, c]);
      }
    }

    let checked = 0;
    for (const roles of teams.filter((team) => team.includes("owner"))) {
      const team = roles.map((role) => member(role));
      for (const actor of team) {
        for (const [index, target] of team.entries()) {
          const actions = memberActions(actor.role, target, team);
          // Owners left after applying a change to this one person in a copy of the team.
          const ownersAfter = (change: (person: MemberLike) => void): number => {
            const copy = team.map((person) => ({ ...person }));
            const changed = copy[index];
            if (changed) change(changed);
            return countActiveOwners(copy);
          };

          if (actions.canRemove) {
            expect(
              ownersAfter((person) => {
                person.active = false;
              }),
              roles.join(),
            ).toBeGreaterThan(0);
          }
          for (const role of actions.roles) {
            expect(
              ownersAfter((person) => {
                person.role = role;
              }),
              roles.join(),
            ).toBeGreaterThan(0);
          }
          if (actor.role === "manager") {
            expect(actions.roles).not.toContain("owner");
            if (target.role === "owner") expect(actions.canRemove).toBe(false);
          }
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});

describe("mapMemberError", () => {
  it("maps the messages the member functions raise", () => {
    expect(mapMemberError({ message: "last_owner", code: "P0001" })).toBe("last_owner");
    expect(mapMemberError({ message: "already_removed", code: "P0001" })).toBe("already_removed");
    expect(mapMemberError({ message: "member_not_found", code: "P0002" })).toBe("not_found");
    expect(mapMemberError({ message: "role_invalid", code: "22023" })).toBe("role_invalid");
    expect(mapMemberError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
  });

  it("maps the keep_one_owner trigger from schema v0 to last_owner", () => {
    expect(mapMemberError({ message: "organization must keep at least one owner" })).toBe("last_owner");
  });

  it("maps an unknown role string (enum cast failure) to role_invalid", () => {
    expect(
      mapMemberError({ message: 'invalid input value for enum org_role: "superuser"', code: "22P02" }),
    ).toBe("role_invalid");
  });

  it("reads a missing or expired session as not_allowed", () => {
    expect(mapMemberError({ message: "not authenticated", code: "28000" })).toBe("not_allowed");
    expect(mapMemberError({ message: "permission denied for function remove_member", code: "42501" })).toBe(
      "not_allowed",
    );
  });

  it("uses the error code when the message is missing", () => {
    expect(mapMemberError({ code: "P0002" })).toBe("not_found");
    expect(mapMemberError({ code: "42501" })).toBe("not_allowed");
  });

  it("falls back to generic for anything else", () => {
    expect(mapMemberError({})).toBe("generic");
    expect(mapMemberError({ message: null, code: null })).toBe("generic");
    expect(mapMemberError({ message: "connection reset", code: "08006" })).toBe("generic");
  });
});

describe("memberChangeError", () => {
  it("lets an owner act on anyone who is still on the team", () => {
    for (const role of ORG_ROLES) {
      expect(memberChangeError("owner", member(role)), role).toBeNull();
    }
  });

  it("lets a manager act on everyone except owners", () => {
    expect(memberChangeError("manager", member("owner"))).toBe("not_allowed");
    for (const role of ["manager", "payment_reviewer", "door_staff", "rrpp"] as const) {
      expect(memberChangeError("manager", member(role)), role).toBeNull();
    }
  });

  it("refuses everyone else, and says not_allowed before anything about the member", () => {
    for (const actor of ["payment_reviewer", "door_staff", "rrpp", null, undefined] as const) {
      expect(memberChangeError(actor, member("door_staff")), String(actor)).toBe("not_allowed");
      expect(memberChangeError(actor, null), `${String(actor)} / missing`).toBe("not_allowed");
      expect(memberChangeError(actor, member("rrpp", false)), `${String(actor)} / removed`).toBe("not_allowed");
    }
  });

  it("says not_found when the member is missing or in another organization", () => {
    expect(memberChangeError("owner", null)).toBe("not_found");
    expect(memberChangeError("manager", undefined)).toBe("not_found");
  });

  it("says already_removed for someone who left the team", () => {
    expect(memberChangeError("owner", member("door_staff", false))).toBe("already_removed");
    expect(memberChangeError("manager", member("rrpp", false))).toBe("already_removed");
  });

  it("reports an already removed owner as removed, not as forbidden, even to a manager", () => {
    // The member is gone, so there is nothing a manager could be refused on.
    expect(memberChangeError("manager", member("owner", false))).toBe("already_removed");
  });

  it("agrees with canManageMember for every actor and role", () => {
    for (const actor of [...ORG_ROLES, null] as const) {
      for (const role of ORG_ROLES) {
        expect(memberChangeError(actor, member(role)) === null, `${String(actor)} / ${role}`).toBe(
          canManageMember(actor, member(role)),
        );
      }
    }
  });
});
