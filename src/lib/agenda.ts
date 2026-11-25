import { EVENT_CATEGORY_MAX, EVENT_CITY_MAX } from "./event-edit";

export const AGENDA_PAGE_SIZE = 24;
const MAX_PAGE = Math.floor(2_147_483_647 / AGENDA_PAGE_SIZE);
type Query = Record<string, string | string[] | undefined>;

function optionalText(value: Query[string], max: number): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length <= max ? trimmed : "";
}

export function agendaFilters(query: Query) {
  const date = typeof query.date === "string" ? query.date : "";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) && !date.startsWith("0000")
    ? new Date(`${date}T00:00:00.000Z`)
    : null;
  const page = typeof query.page === "string" && /^[1-9]\d{0,8}$/.test(query.page)
    ? Number(query.page)
    : 1;

  return {
    date: parsed && Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date
      ? date
      : "",
    city: optionalText(query.city, EVENT_CITY_MAX),
    category: optionalText(query.category, EVENT_CATEGORY_MAX),
    page: page <= MAX_PAGE ? page : 1,
  };
}

export function agendaHref(filters: ReturnType<typeof agendaFilters>, page = filters.page): string {
  const query = new URLSearchParams();
  if (filters.date) query.set("date", filters.date);
  if (filters.city) query.set("city", filters.city);
  if (filters.category) query.set("category", filters.category);
  if (page > 1) query.set("page", String(page));
  const search = query.toString();
  return search ? `/agenda?${search}` : "/agenda";
}
