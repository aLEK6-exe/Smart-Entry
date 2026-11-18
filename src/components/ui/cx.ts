// Tiny class-joining helper for the base components (step 1.13 Part 2), instead of a new
// dependency. Joins the truthy parts with one space. It does NOT resolve conflicts (no
// tailwind-merge): a className passed in is added last and cannot remove a base class.

export type ClassPart = string | false | null | undefined;

export function cx(...parts: ClassPart[]): string {
  return parts.filter((part): part is string => typeof part === "string" && part !== "").join(" ");
}
