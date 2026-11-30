import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  EMBED_THEME_SCRIPT,
  EMBED_THEME_STORAGE_KEY,
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
  nextThemeChoice,
  parseThemeChoice,
} from "./theme";

function runScript(stored: string | null | Error) {
  const setAttribute = vi.fn();
  const localStorage = {
    getItem: (key: string) => {
      if (stored instanceof Error) throw stored;
      return key === THEME_STORAGE_KEY ? stored : null;
    },
  };
  const document = { documentElement: { setAttribute } };
  new Function("localStorage", "document", THEME_SCRIPT)(localStorage, document);
  return setAttribute;
}

describe("theme choice", () => {
  it("parses the two explicit choices and treats everything else as system", () => {
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("dark")).toBe("dark");
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("blue")).toBe("system");
    expect(parseThemeChoice(undefined)).toBe("system");
  });

  it("cycles system, light, dark and back", () => {
    expect(nextThemeChoice("system")).toBe("light");
    expect(nextThemeChoice("light")).toBe("dark");
    expect(nextThemeChoice("dark")).toBe("system");
  });
});

describe("the no-flash script", () => {
  it("sets data-theme from a stored explicit choice", () => {
    expect(runScript("dark")).toHaveBeenCalledWith("data-theme", "dark");
    expect(runScript("light")).toHaveBeenCalledWith("data-theme", "light");
  });

  it("sets nothing for no choice or an unknown one, so the device setting decides", () => {
    expect(runScript(null)).not.toHaveBeenCalled();
    expect(runScript("blue")).not.toHaveBeenCalled();
  });

  it("survives a browser that refuses localStorage", () => {
    expect(() => runScript(new Error("blocked"))).not.toThrow();
  });

  it("is in both root layouts, which let React keep the attribute the script sets", () => {
    for (const path of ["src/app/[locale]/layout.tsx", "src/app/scan/layout.tsx"]) {
      const layout = readFileSync(join(process.cwd(), path), "utf8");
      expect(layout, path).toContain("THEME_SCRIPT");
      expect(layout, path).toContain("suppressHydrationWarning");
    }
  });

  it("the Golden Era theme is armed on buyer pages only, and remembered for checkout", () => {
    const run = (pathname: string, search: string, stored: string | null) => {
      const memory = new Map<string, string>();
      if (stored !== null) memory.set(EMBED_THEME_STORAGE_KEY, stored);
      const setAttribute = vi.fn();
      const sessionStorage = {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => memory.set(key, value),
      };
      new Function(
        "location",
        "sessionStorage",
        "document",
        EMBED_THEME_SCRIPT,
      )({ pathname, search }, sessionStorage, { documentElement: { setAttribute } });
      return { setAttribute, stored: memory.get(EMBED_THEME_STORAGE_KEY) ?? null };
    };

    const fromHere = run("/e/halloween-part", "?tema=oro", null);
    expect(fromHere.setAttribute).toHaveBeenCalledWith("data-embed-theme", "golden");
    expect(fromHere.stored).toBe("oro");

    const checkout = run("/e/halloween-part/checkout", "", "oro");
    expect(checkout.setAttribute).toHaveBeenCalledWith("data-embed-theme", "golden");

    const dashboard = run("/dashboard/namaste/events", "?tema=oro", "oro");
    expect(dashboard.setAttribute).not.toHaveBeenCalled();
    expect(dashboard.stored).toBe("oro");

    const together = vi.fn();
    const memory = new Map<string, string>();
    new Function(
      "location",
      "sessionStorage",
      "document",
      "localStorage",
      THEME_SCRIPT + EMBED_THEME_SCRIPT,
    )(
      { pathname: "/e/halloween-part", search: "?tema=oro" },
      { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) },
      { documentElement: { setAttribute: together } },
      { getItem: () => null },
    );
    expect(together).toHaveBeenCalledWith("data-embed-theme", "golden");
  });

  it("the scanner's browser bar takes the page color of each theme", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const layout = readFileSync(join(process.cwd(), "src/app/scan/layout.tsx"), "utf8");
    // Light is the default (the first --color-page of the file); dark is the rule on <html>.
    const light = /--color-page:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
    const dark = /\n\[data-theme="dark"\]\s*\{[^}]*--color-page:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
    expect(light).not.toBe(dark);
    expect(light).toBeDefined();
    expect(dark).toBeDefined();
    expect(layout).toContain(`{ media: "(prefers-color-scheme: light)", color: "${light}" }`);
    expect(layout).toContain(`{ media: "(prefers-color-scheme: dark)", color: "${dark}" }`);
  });
});
