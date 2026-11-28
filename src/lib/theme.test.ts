import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { THEME_SCRIPT, THEME_STORAGE_KEY, nextThemeChoice, parseThemeChoice } from "./theme";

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
