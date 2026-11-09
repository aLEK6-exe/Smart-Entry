import { describe, expect, it } from "vitest";
import {
  APP_NAME,
  DEFAULT_CURRENCY,
  DEFAULT_FORMAT_LOCALE,
  DEFAULT_TIMEZONE,
} from "@/lib/constants";

describe("project defaults (D6, D16)", () => {
  it("uses the Paraguay defaults", () => {
    expect(DEFAULT_FORMAT_LOCALE).toBe("es-PY");
    expect(DEFAULT_TIMEZONE).toBe("America/Asuncion");
    expect(DEFAULT_CURRENCY).toBe("PYG");
  });

  it("keeps the product name as Smart Entry", () => {
    expect(APP_NAME).toBe("Smart Entry");
  });
});
