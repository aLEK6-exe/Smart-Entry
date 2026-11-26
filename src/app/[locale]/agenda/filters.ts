import { EVENT_CATEGORY_MAX, EVENT_CITY_MAX } from "@/lib/event-edit";
import { charLength, cleanOneLine } from "@/lib/org-settings";

export const AGENDA_PAGE_SIZE = 24;
const MAX_PAGE = Math.floor(2_147_483_647 / AGENDA_PAGE_SIZE);

type SearchParams = Record<string, string | string[] | undefined>;

function filterText(value: SearchParams[string], max: number): string {
  const text = cleanOneLine(value);
  return charLength(text) <= max ? text : "";
}

export function readAgendaFilters(query: SearchParams) {
  const date = typeof query.date === "string" ? query.date : "";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  const pageNumber = typeof query.page === "string" && /^[1-9]\d{0,7}$/.test(query.page)
    ? Number(query.page)
    : 1;

  return {
    date: day && date >= "0001-01-01" && Number.isFinite(day.getTime()) &&
      day.toISOString().startsWith(date) ? date : "",
    city: filterText(query.city, EVENT_CITY_MAX),
    category: filterText(query.category, EVENT_CATEGORY_MAX),
    page: pageNumber <= MAX_PAGE ? pageNumber : 1,
  };
}

export function agendaHref(filters: ReturnType<typeof readAgendaFilters>, page: number): string {
  const query = new URLSearchParams();
  if (filters.date) query.set("date", filters.date);
  if (filters.city) query.set("city", filters.city);
  if (filters.category) query.set("category", filters.category);
  if (page > 1) query.set("page", String(page));
  return query.size > 0 ? `/agenda?${query}` : "/agenda";
}
