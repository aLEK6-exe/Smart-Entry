// DataTable (UI redesign, UX-09): one table that is a table on desktop and a stack of labeled
// rows on phone, from the same markup (so a control inside a cell exists once). On phone each
// cell shows its column's header before its value, taken from data-label. A cell with nothing
// in it is hidden on phone: a line that has nothing to say is not drawn.
// Server component, no text of its own.

import { cx } from "./cx";

export type DataTableColumn = {
  key: string;
  header: string;
  /** "end" right-aligns the column on desktop (numbers, money). Default "start". */
  align?: "start" | "end";
};

export type DataTableRow = {
  key: string;
  /** The cell of each column, by the column's key. */
  cells: Record<string, React.ReactNode>;
  /**
   * "warning" tints the row (a stale device, a row tied to an alert). "total" sets a row of
   * sums apart from the rows it adds up.
   */
  tone?: "warning" | "total";
};

export type DataTableProps = {
  /** Names the table for assistive tech; not shown. */
  caption: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  className?: string;
};

const PHONE_CELL =
  "flex items-baseline justify-between gap-4 py-1 text-right before:shrink-0 before:text-left before:text-fg-muted before:content-[attr(data-label)] md:table-cell md:before:content-none";

export function DataTable({ caption, columns, rows, className }: DataTableProps) {
  return (
    <table className={cx("w-full border-collapse font-body text-sm text-fg", className)}>
      <caption className="sr-only">{caption}</caption>
      <thead className="hidden md:table-header-group">
        <tr className="border-b border-line bg-surface-2">
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className={cx(
                "px-4 py-3 text-xs font-semibold tracking-wide text-fg-muted uppercase",
                column.align === "end" ? "text-right" : "text-left",
              )}
            >
              {column.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="block md:table-row-group">
        {rows.map((row) => (
          <tr
            key={row.key}
            className={cx(
              "block border-b border-line px-4 py-3 last:border-b-0 md:table-row md:p-0",
              row.tone === "warning" && "bg-warning-soft",
              row.tone === "total" && "bg-surface-2 font-semibold",
            )}
          >
            {columns.map((column) => {
              const value = row.cells[column.key];
              const empty = value === null || value === undefined || value === "";
              return (
                <td
                  key={column.key}
                  data-label={column.header}
                  className={cx(
                    empty ? "hidden md:table-cell" : PHONE_CELL,
                    "md:px-4 md:py-3",
                    column.align === "end" ? "md:text-right" : "md:text-left",
                  )}
                >
                  <span className="min-w-0 wrap-anywhere">{value}</span>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
