import { describe, expect, it } from "vitest";
import { agendaFilters, agendaHref } from "./agenda";
import { agendaBrand } from "./agenda-brand";

describe("agenda filters", () => {
  it("preserves valid filters across pages", () => {
    const filters = agendaFilters({ date: "2028-02-29", city: "  Asunción ", category: "Música", page: "2" });
    expect(filters).toEqual({ date: "2028-02-29", city: "Asunción", category: "Música", page: 2 });
    expect(agendaHref(filters, 1)).toBe("/agenda?date=2028-02-29&city=Asunci%C3%B3n&category=M%C3%BAsica");
  });

  it("ignores invalid dates, repeated filters, oversized input and invalid page offsets", () => {
    expect(agendaFilters({
      date: "2027-02-29", city: ["Luque", "Asunción"], category: "x".repeat(61), page: "999999999",
    })).toEqual({ date: "", city: "", category: "", page: 1 });
    expect(agendaFilters({ date: "0000-01-01" }).date).toBe("");
  });
});

describe("agenda branding", () => {
  it("uses supplied settings", () => {
    expect(agendaBrand({
      AGENDA_NAME: " Ciudad Activa ",
      AGENDA_LOGO: "/brands/ciudad.svg",
      AGENDA_PRIMARY_COLOR: "#123abc",
      AGENDA_SECONDARY_COLOR: "#456def",
    })).toEqual({
      name: "Ciudad Activa",
      logo: "/brands/ciudad.svg",
      primary: "#123abc",
      secondary: "#456def",
    });
  });

  it("falls back to Under Access and accepts only local assets and hex colors", () => {
    expect(agendaBrand({
      AGENDA_NAME: " ", AGENDA_LOGO: "//example.com/logo.svg", AGENDA_PRIMARY_COLOR: "red",
      AGENDA_SECONDARY_COLOR: "#123",
    })).toEqual({ name: "Under Access", logo: null, primary: "#7c3aed", secondary: "#db2777" });
    expect(agendaBrand({ AGENDA_LOGO: "/assets/../logo.svg" }).logo).toBeNull();
  });
});
