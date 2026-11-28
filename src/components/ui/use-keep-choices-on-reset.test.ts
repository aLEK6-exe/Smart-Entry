// useKeepChoicesOnReset: the part that can be tested without a browser. rememberChoices only
// needs something that answers querySelectorAll, so the form here is a stand-in made of plain
// objects. The hook's wiring (the "reset" listener and the microtask) is read from the source;
// what it does in a real form was checked in the browser on every form that uses it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rememberChoices, type ChoiceForm } from "./use-keep-choices-on-reset";

type FakeSelect = { value: string };
type FakeCheck = { checked: boolean };

function fakeForm(selects: FakeSelect[], checks: FakeCheck[]): ChoiceForm & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelectorAll(selectors: string) {
      asked.push(selectors);
      if (selectors === "select") return selects;
      if (selectors.includes("checkbox")) return checks;
      return [];
    },
  };
}

describe("rememberChoices", () => {
  it("puts back the selects, checkboxes and radios a reset moved", () => {
    const zone = { value: "America/Sao_Paulo" };
    const names = { value: "required" };
    const group = { checked: false };
    const cash = { checked: true };
    const restore = rememberChoices(fakeForm([zone, names], [group, cash]));

    // What a form reset does to them: back to the first option and to the first state.
    zone.value = "Africa/Abidjan";
    names.value = "off";
    group.checked = true;
    cash.checked = false;
    restore();

    expect(zone.value).toBe("America/Sao_Paulo");
    expect(names.value).toBe("required");
    expect(group.checked).toBe(false);
    expect(cash.checked).toBe(true);
  });

  it("remembers what the controls show when it is called, not when it restores", () => {
    const select = { value: "a" };
    const restore = rememberChoices(fakeForm([select], []));
    select.value = "b";
    restore();
    expect(select.value).toBe("a");
  });

  it("does not write to a control that still shows its value", () => {
    let writes = 0;
    let shown = "kept";
    const select = {
      get value() {
        return shown;
      },
      set value(next: string) {
        writes += 1;
        shown = next;
      },
    };
    let checkWrites = 0;
    let ticked = true;
    const check = {
      get checked() {
        return ticked;
      },
      set checked(next: boolean) {
        checkWrites += 1;
        ticked = next;
      },
    };
    rememberChoices(fakeForm([select], [check]))();
    expect(writes).toBe(0);
    expect(checkWrites).toBe(0);
  });

  it("only looks at selects, checkboxes and radios: a text input is never read or written", () => {
    const form = fakeForm([], []);
    rememberChoices(form)();
    expect(form.asked).toEqual(["select", 'input[type="checkbox"], input[type="radio"]']);
  });

  it("a form with no such control is fine", () => {
    expect(() => rememberChoices(fakeForm([], []))()).not.toThrow();
  });
});

describe("the hook, read from the source", () => {
  const source = readFileSync(join(process.cwd(), "src/components/ui/use-keep-choices-on-reset.ts"), "utf8");
  const code = source.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

  it("listens for the form's reset and stops listening when the form goes away", () => {
    expect(code).toContain('form.addEventListener("reset", onReset)');
    expect(code).toContain('form.removeEventListener("reset", onReset)');
  });

  it("remembers before the reset and restores right after it, before the next paint", () => {
    expect(code).toMatch(/const restore = rememberChoices\(form\);\s*queueMicrotask\(restore\);/);
    expect(code).not.toMatch(/setTimeout|requestAnimationFrame/);
  });

  it("is a hook, not a client boundary of its own, and imports nothing but React", () => {
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    const imports = [...code.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
    expect(imports).toEqual(["react"]);
  });
});
