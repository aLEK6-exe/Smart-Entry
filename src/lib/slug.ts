// Organization / event slugs. Same rule as the database check:
// lowercase letters and digits separated by single hyphens.

export const SLUG_MIN = 3;
export const SLUG_MAX = 60;

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isValidSlug(slug: string): boolean {
  return slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SLUG_PATTERN.test(slug);
}

/** "Fiestas Ñandú & Cía." -> "fiestas-nandu-cia". Not guaranteed valid: check isValidSlug. */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
}
