import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import es from "../../messages/es.json";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value] as [string, string]]
      : flatten(value, `${prefix}${key}.`),
  );
}

describe("translations", () => {
  it("es and en define exactly the same keys", () => {
    const esKeys = flatten(es).map(([key]) => key).sort();
    const enKeys = flatten(en).map(([key]) => key).sort();
    expect(esKeys).toEqual(enKeys);
  });

  it("never tells people to download an app (D10)", () => {
    const banned = /descarg\w*\s+(la\s+)?app|download\s+(the\s+)?app/i;
    const offenders = [...flatten(es), ...flatten(en)]
      .filter(([, value]) => banned.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});
