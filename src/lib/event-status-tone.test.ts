import { describe, expect, it } from "vitest";
import { eventStatusTone } from "./event-status-tone";

describe("eventStatusTone", () => {
  it("gives each status its own meaning in color", () => {
    expect(eventStatusTone("draft")).toBe("neutral");
    expect(eventStatusTone("published")).toBe("success");
    expect(eventStatusTone("sales_closed")).toBe("warning");
    expect(eventStatusTone("ended")).toBe("neutral");
    expect(eventStatusTone("cancelled")).toBe("danger");
  });

  it("a status it does not know is neutral, never a crash", () => {
    expect(eventStatusTone("postponed")).toBe("neutral");
    expect(eventStatusTone(null)).toBe("neutral");
  });
});
