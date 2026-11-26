import { describe, expect, it } from "vitest";
import { APP_NAME } from "@/lib/constants";
import { readAgendaBrand } from "./brand";

describe("agenda branding", () => {
  it("defaults to Smart Entry and inherits the app colors", () => {
    expect(readAgendaBrand({})).toEqual({
      name: APP_NAME,
      logo: null,
      primary: null,
      secondary: null,
    });
  });

  it("provides the Under Access example", () => {
    const preset = readAgendaBrand({ AGENDA_BRAND: "under-access" });
    expect(preset.name).toBe("Under Access");
    expect(preset.logo).toBe("/agenda/under-access.png");
    expect(readAgendaBrand({
      AGENDA_BRAND: "under-access",
      AGENDA_BRAND_PRIMARY: preset.primary ?? undefined,
      AGENDA_BRAND_SECONDARY: preset.secondary ?? undefined,
    })).toEqual(preset);
  });

  it("applies valid name, logo and color overrides", () => {
    expect(readAgendaBrand({
      AGENDA_BRAND: "under-access",
      AGENDA_BRAND_NAME: "  Agenda   Local  ",
      AGENDA_BRAND_LOGO: "/assets/local-mark.webp",
      AGENDA_BRAND_PRIMARY: " #005F73 ",
      AGENDA_BRAND_SECONDARY: "#70204a",
    })).toEqual({
      name: "Agenda Local",
      logo: "/assets/local-mark.webp",
      primary: "#005f73",
      secondary: "#70204a",
    });
  });

  it.each(["//external.test/logo.png", "https://external.test/logo.png", "/brand/../logo.png", "/brand.svg?tag=x"])(
    "ignores the unsafe logo path %s and invalid overrides",
    (logo) => {
      expect(readAgendaBrand({
        AGENDA_BRAND: "unknown-preset",
        AGENDA_BRAND_NAME: "x".repeat(61),
        AGENDA_BRAND_LOGO: logo,
        AGENDA_BRAND_PRIMARY: "#ffffff",
        AGENDA_BRAND_SECONDARY: "red",
      })).toEqual(readAgendaBrand({}));
    },
  );
});
