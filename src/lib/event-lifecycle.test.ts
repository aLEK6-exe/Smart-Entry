import { describe, expect, it } from "vitest";

import { isEventEditable } from "./event-edit";
import {
  EVENT_STATUSES,
  LIFECYCLE_FUNCTIONS,
  LIFECYCLE_MOVES,
  MOVE_TARGET,
  availableMoves,
  canEditEventIn,
  canPublishEvent,
  checkEventMove,
  eventEndedBy,
  isEventFinal,
  isEventStatus,
  mapEventLifecycleError,
  moveNeedsConfirmation,
  parseLifecycleMove,
  toLifecycleCall,
  type EventStatus,
  type LifecycleMove,
  type MoveCheck,
} from "./event-lifecycle";

const NOW = new Date("2026-12-01T12:00:00.000Z");

describe("statuses and moves", () => {
  it("knows the five statuses of the database enum, in life order", () => {
    expect([...EVENT_STATUSES]).toEqual(["draft", "published", "sales_closed", "ended", "cancelled"]);
  });

  it("isEventStatus accepts only those five exact words", () => {
    for (const status of EVENT_STATUSES) expect(isEventStatus(status)).toBe(true);
    for (const bad of ["Draft", " draft", "closed", "sales closed", "", null, undefined, 3, {}, ["draft"]]) {
      expect(isEventStatus(bad)).toBe(false);
    }
  });

  it("has three moves, in button order, each leading to its own status", () => {
    expect([...LIFECYCLE_MOVES]).toEqual(["publish", "close_sales", "cancel"]);
    expect(MOVE_TARGET).toEqual({ publish: "published", close_sales: "sales_closed", cancel: "cancelled" });
  });

  it("parseLifecycleMove takes exact words and nothing else", () => {
    expect(parseLifecycleMove("publish")).toBe("publish");
    expect(parseLifecycleMove("close_sales")).toBe("close_sales");
    expect(parseLifecycleMove("cancel")).toBe("cancel");
    for (const bad of ["Publish", " cancel", "close", "ended", "end", "", null, undefined, 1, {}]) {
      expect(parseLifecycleMove(bad)).toBeNull();
    }
  });
});

describe("the move table", () => {
  const table: Record<EventStatus, Record<LifecycleMove, MoveCheck>> = {
    draft: { publish: "moves", close_sales: "not_allowed", cancel: "moves" },
    published: { publish: "already_there", close_sales: "moves", cancel: "moves" },
    sales_closed: { publish: "not_allowed", close_sales: "already_there", cancel: "moves" },
    ended: { publish: "locked", close_sales: "locked", cancel: "locked" },
    cancelled: { publish: "locked", close_sales: "locked", cancel: "already_there" },
  };

  for (const status of EVENT_STATUSES) {
    for (const move of LIFECYCLE_MOVES) {
      it(`${move} from ${status}: ${table[status][move]}`, () => {
        expect(checkEventMove(status, move)).toBe(table[status][move]);
      });
    }
  }

  it("an unknown or missing status is locked for every move (it fails closed)", () => {
    for (const bad of ["archived", "Draft", "", null, undefined, 0, {}]) {
      for (const move of LIFECYCLE_MOVES) expect(checkEventMove(bad, move)).toBe("locked");
    }
  });

  it("the only move into a status is never also an already-there for another status", () => {
    // "already there" means: the status the move leads to is the current one.
    for (const move of LIFECYCLE_MOVES) {
      for (const status of EVENT_STATUSES) {
        expect(checkEventMove(status, move) === "already_there").toBe(MOVE_TARGET[move] === status);
      }
    }
  });

  it("nothing moves backwards: no move leads into draft, and no move leaves a final status", () => {
    expect(Object.values(MOVE_TARGET)).not.toContain("draft");
    for (const move of LIFECYCLE_MOVES) {
      expect(checkEventMove("ended", move)).not.toBe("moves");
      expect(checkEventMove("cancelled", move)).not.toBe("moves");
    }
  });

  it("there is no reopen: closed sales cannot go back to published", () => {
    expect(checkEventMove("sales_closed", "publish")).toBe("not_allowed");
  });
});

describe("availableMoves (which buttons a status shows)", () => {
  it("draft: publish and cancel", () => expect(availableMoves("draft")).toEqual(["publish", "cancel"]));
  it("published: close sales and cancel", () => expect(availableMoves("published")).toEqual(["close_sales", "cancel"]));
  it("sales closed: cancel only", () => expect(availableMoves("sales_closed")).toEqual(["cancel"]));
  it("ended: none", () => expect(availableMoves("ended")).toEqual([]));
  it("cancelled: none", () => expect(availableMoves("cancelled")).toEqual([]));
  it("unknown or missing: none", () => {
    for (const bad of ["archived", "", null, undefined, 7]) expect(availableMoves(bad)).toEqual([]);
  });
  it("every offered move really moves, in button order", () => {
    for (const status of EVENT_STATUSES) {
      const moves = availableMoves(status);
      for (const move of moves) expect(checkEventMove(status, move)).toBe("moves");
      expect(moves).toEqual(LIFECYCLE_MOVES.filter((move) => moves.includes(move)));
    }
  });
});

describe("isEventFinal and the edit rules", () => {
  it("ended, cancelled and unknown statuses are final; the other three are not", () => {
    expect(isEventFinal("draft")).toBe(false);
    expect(isEventFinal("published")).toBe(false);
    expect(isEventFinal("sales_closed")).toBe(false);
    expect(isEventFinal("ended")).toBe(true);
    expect(isEventFinal("cancelled")).toBe(true);
    for (const bad of ["archived", "", null, undefined]) expect(isEventFinal(bad)).toBe(true);
  });

  it("final is exactly what isEventEditable refuses, so an event that cannot be edited cannot be moved", () => {
    for (const status of [...EVENT_STATUSES, "archived", "", null, undefined]) {
      expect(isEventFinal(status)).toBe(!isEventEditable(status));
      expect(canEditEventIn(status)).toBe(isEventEditable(status));
    }
  });
});

describe("moveNeedsConfirmation", () => {
  it("cancel asks first, publish and close sales do not", () => {
    expect(moveNeedsConfirmation("cancel")).toBe(true);
    expect(moveNeedsConfirmation("publish")).toBe(false);
    expect(moveNeedsConfirmation("close_sales")).toBe(false);
  });
});

describe("eventEndedBy and canPublishEvent", () => {
  it("an event that ends later is not over", () => {
    expect(eventEndedBy("2026-12-01T12:00:01.000Z", NOW)).toBe(false);
    expect(eventEndedBy(new Date("2027-01-01T00:00:00Z"), NOW)).toBe(false);
  });

  it("an event that ends this very instant is over (ends_at <= now)", () => {
    expect(eventEndedBy("2026-12-01T12:00:00.000Z", NOW)).toBe(true);
    expect(eventEndedBy(new Date(NOW.getTime()), NOW)).toBe(true);
  });

  it("an event that ended earlier is over", () => {
    expect(eventEndedBy("2026-12-01T11:59:59.999Z", NOW)).toBe(true);
    expect(eventEndedBy("2020-01-01T00:00:00Z", NOW)).toBe(true);
  });

  it("works with the offset text the database may return", () => {
    expect(eventEndedBy("2026-12-01T09:30:00-03:00", NOW)).toBe(false); // 12:30 UTC, after NOW
    expect(eventEndedBy("2026-12-01T08:30:00-03:00", NOW)).toBe(true); // 11:30 UTC, before NOW
  });

  it("a value that is not a date counts as over (fails closed)", () => {
    for (const bad of ["", "tomorrow", "2026-13-45", null, undefined, 12, {}]) {
      expect(eventEndedBy(bad, NOW)).toBe(true);
    }
    expect(eventEndedBy(new Date("nope"), NOW)).toBe(true);
    expect(eventEndedBy("2027-01-01T00:00:00Z", new Date("nope"))).toBe(true);
  });

  it("canPublishEvent needs a draft that is not over", () => {
    const future = "2026-12-05T04:00:00Z";
    const past = "2026-11-01T04:00:00Z";
    expect(canPublishEvent({ status: "draft", endsAt: future }, NOW)).toBe(true);
    expect(canPublishEvent({ status: "draft", endsAt: past }, NOW)).toBe(false);
    expect(canPublishEvent({ status: "published", endsAt: future }, NOW)).toBe(false); // already there
    expect(canPublishEvent({ status: "sales_closed", endsAt: future }, NOW)).toBe(false);
    expect(canPublishEvent({ status: "ended", endsAt: future }, NOW)).toBe(false);
    expect(canPublishEvent({ status: "cancelled", endsAt: future }, NOW)).toBe(false);
    expect(canPublishEvent({ status: "archived", endsAt: future }, NOW)).toBe(false);
    expect(canPublishEvent({ status: "draft", endsAt: null }, NOW)).toBe(false);
  });

  it("an event that is in progress (started, not over) can still be published", () => {
    expect(canPublishEvent({ status: "draft", endsAt: "2026-12-01T20:00:00Z" }, NOW)).toBe(true);
  });
});

describe("the database call", () => {
  it("each move has its own function", () => {
    expect(LIFECYCLE_FUNCTIONS).toEqual({
      publish: "publish_event",
      close_sales: "close_event_sales",
      cancel: "cancel_event",
    });
  });

  it("toLifecycleCall sends only p_event, so the app can never choose a status", () => {
    const id = "00000000-0000-0000-0000-0000000001a1";
    expect(toLifecycleCall("publish", id)).toEqual({ fn: "publish_event", args: { p_event: id } });
    expect(toLifecycleCall("close_sales", id)).toEqual({ fn: "close_event_sales", args: { p_event: id } });
    expect(toLifecycleCall("cancel", id)).toEqual({ fn: "cancel_event", args: { p_event: id } });
    for (const move of LIFECYCLE_MOVES) {
      expect(Object.keys(toLifecycleCall(move, id).args)).toEqual(["p_event"]);
    }
  });
});

describe("mapEventLifecycleError", () => {
  it("maps what the functions raise", () => {
    expect(mapEventLifecycleError({ message: "event_locked", code: "55000" })).toBe("event_locked");
    expect(mapEventLifecycleError({ message: "transition_invalid", code: "55000" })).toBe("transition_invalid");
    expect(mapEventLifecycleError({ message: "ends_in_past", code: "22023" })).toBe("ends_in_past");
    expect(mapEventLifecycleError({ message: "event_not_found", code: "P0002" })).toBe("not_found");
    expect(mapEventLifecycleError({ message: "not allowed", code: "42501" })).toBe("not_allowed");
    expect(mapEventLifecycleError({ message: "not authenticated", code: "28000" })).toBe("not_allowed");
  });

  it("event_locked and transition_invalid share a SQLSTATE but stay apart", () => {
    expect(mapEventLifecycleError({ message: "event_locked", code: "55000" })).not.toBe(
      mapEventLifecycleError({ message: "transition_invalid", code: "55000" }),
    );
  });

  it("an expired session (anon) and a missing EXECUTE grant read as not allowed", () => {
    expect(mapEventLifecycleError({ message: "permission denied for function publish_event", code: "42501" })).toBe("not_allowed");
    expect(mapEventLifecycleError({ code: "42501" })).toBe("not_allowed");
    expect(mapEventLifecycleError({ code: "28000" })).toBe("not_allowed");
  });

  it("a missing event is recognised by the code alone", () => {
    expect(mapEventLifecycleError({ code: "P0002" })).toBe("not_found");
  });

  it("anything else is generic", () => {
    expect(mapEventLifecycleError({})).toBe("generic");
    expect(mapEventLifecycleError({ message: null, code: null })).toBe("generic");
    expect(mapEventLifecycleError({ message: "boom", code: "XX000" })).toBe("generic");
    expect(mapEventLifecycleError({ message: "timezone_invalid", code: "22023" })).toBe("generic");
  });

  it("a SQLSTATE of 55000 alone is not guessed at", () => {
    expect(mapEventLifecycleError({ code: "55000" })).toBe("generic");
  });
});
