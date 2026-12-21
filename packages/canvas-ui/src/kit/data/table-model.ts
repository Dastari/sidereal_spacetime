import type { RowAction } from "./list-row";
import type { DataBadge, DataIcon, DataTone } from "./paint";

export type CellValue = string | number | boolean | undefined;

/** What a cell shows. Combine parts freely, for example an icon with text. */
export interface CellContent {
  readonly text?: string;
  readonly tone?: DataTone;
  readonly icon?: DataIcon;
  readonly badge?: DataBadge;
  /** Level from 0 to 1, drawn beside the text. */
  readonly level?: number;
  readonly levelTone?: DataTone;
  readonly actions?: readonly RowAction[];
}
export type CellEditor =
  | { readonly kind: "text"; readonly max?: number }
  | { readonly kind: "number"; readonly min?: number; readonly max?: number }
  | {
      readonly kind: "select";
      readonly options: readonly { value: string; label: string }[];
    }
  | { readonly kind: "toggle" };
export type ColumnTotal<T> =
  | "sum"
  | "average"
  | "min"
  | "max"
  | "count"
  | ((rows: readonly T[]) => string);

export interface TableColumn<T> {
  readonly id: string;
  readonly title: string;
  /** Raw value for sorting, filtering, totals and copying. */
  readonly value: (row: T) => CellValue;
  readonly format?: (value: CellValue, row?: T) => string;
  readonly cell?: (row: T) => CellContent;
  readonly width?: number;
  readonly minWidth?: number;
  /** Shares any space left over. The first column does by default. */
  readonly grow?: number;
  readonly align?: "start" | "center" | "end";
  readonly sortable?: boolean;
  readonly compare?: (a: T, b: T) => number;
  readonly hideable?: boolean;
  readonly hidden?: boolean;
  readonly pin?: "start" | "end";
  readonly filter?: "text" | "number" | "choice";
  readonly unit?: string;
  readonly groupable?: boolean;
  readonly total?: ColumnTotal<T>;
  readonly edit?: CellEditor;
  readonly editable?: (row: T) => boolean;
  readonly validate?: (value: string | number, row: T) => string | undefined;
  /** Place on a card when the table is narrow. The first column is the title. */
  readonly card?: "title" | "badge" | "hidden";
}

/** One filter per field. `any` lists accepted values. */
export interface TableFilter {
  readonly field: string;
  readonly text?: string;
  readonly min?: number;
  readonly max?: number;
  readonly any?: readonly string[];
}
export interface FilterField {
  readonly id: string;
  readonly label: string;
  readonly kind: "text" | "number" | "choice";
  readonly unit?: string;
  readonly options?: readonly string[];
}

export interface TableSort {
  readonly column: string;
  readonly descending: boolean;
}
export type TableDensity = "compact" | "normal" | "relaxed";
/** Everything a player can change about a table. Plain data, so it can be saved. */
export interface TableState {
  readonly sort: readonly TableSort[];
  readonly widths: Readonly<Record<string, number>>;
  readonly order: readonly string[];
  readonly hidden: readonly string[];
  readonly pins: Readonly<Record<string, "start" | "end" | "none">>;
  readonly density: TableDensity;
  readonly groupBy?: string;
  readonly collapsed: readonly string[];
  readonly expanded: readonly string[];
  readonly page: number;
  readonly query: string;
  readonly filters: readonly TableFilter[];
}

export const formatCell = <T>(column: TableColumn<T>, row: T) => {
  const value = column.value(row);
  if (column.format) return column.format(value, row);
  if (value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return typeof value === "number"
    ? value.toLocaleString("en-AU", { maximumFractionDigits: 2 }) +
        (column.unit ? ` ${column.unit}` : "")
    : value;
};

export function compareValues(a: CellValue, b: CellValue) {
  if (a === b) return 0;
  // Missing values sort last in either direction; the caller handles that.
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

export function matchesFilter(value: CellValue, filter: TableFilter) {
  if (filter.any?.length) return filter.any.includes(String(value ?? ""));
  if (filter.min !== undefined || filter.max !== undefined) {
    if (typeof value !== "number") return false;
    return (
      value >= (filter.min ?? -Infinity) && value <= (filter.max ?? Infinity)
    );
  }
  const text = filter.text?.trim().toLowerCase();
  return (
    !text ||
    String(value ?? "")
      .toLowerCase()
      .includes(text)
  );
}
export const isActiveFilter = (f: TableFilter) =>
  !!f.any?.length ||
  !!f.text?.trim() ||
  f.min !== undefined ||
  f.max !== undefined;

export function describeFilter(field: FilterField, filter: TableFilter) {
  const unit = field.unit ? ` ${field.unit}` : "";
  if (filter.any?.length)
    return filter.any.length > 2
      ? `${field.label}: ${filter.any.length} chosen`
      : `${field.label}: ${filter.any.join(", ")}`;
  if (filter.min !== undefined && filter.max !== undefined)
    return `${field.label}: ${filter.min} to ${filter.max}${unit}`;
  if (filter.min !== undefined)
    return `${field.label}: at least ${filter.min}${unit}`;
  if (filter.max !== undefined)
    return `${field.label}: at most ${filter.max}${unit}`;
  return `${field.label}: "${filter.text?.trim() ?? ""}"`;
}

export function filterRows<T>(
  rows: readonly T[],
  columns: readonly TableColumn<T>[],
  query: string,
  filters: readonly TableFilter[],
): readonly T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const active = filters.filter(isActiveFilter).flatMap((filter) => {
    const column = columns.find((c) => c.id === filter.field);
    return column ? [{ filter, column }] : [];
  });
  if (!words.length && !active.length) return rows;
  return rows.filter((row) => {
    for (const { filter, column } of active)
      if (!matchesFilter(column.value(row), filter)) return false;
    if (!words.length) return true;
    let text = "";
    for (const column of columns) text += `${column.value(row) ?? ""}\n`;
    text = text.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function sortRows<T>(
  rows: readonly T[],
  columns: readonly TableColumn<T>[],
  sort: readonly TableSort[],
): readonly T[] {
  const keys = sort.flatMap(({ column: id, descending }) => {
    const column = columns.find((c) => c.id === id);
    return column ? [{ column, sign: descending ? -1 : 1 }] : [];
  });
  if (!keys.length) return rows;
  return [...rows].sort((a, b) => {
    for (const { column, sign } of keys) {
      if (column.compare) {
        const order = column.compare(a, b);
        if (order) return order * sign;
        continue;
      }
      const x = column.value(a),
        y = column.value(b);
      if (x === undefined || y === undefined) {
        if (x === y) continue;
        return x === undefined ? 1 : -1;
      }
      const order = compareValues(x, y);
      if (order) return order * sign;
    }
    return 0;
  });
}

export function columnTotal<T>(
  column: TableColumn<T>,
  rows: readonly T[],
): string {
  const { total } = column;
  if (!total) return "";
  if (typeof total === "function") return total(rows);
  if (total === "count") return rows.length.toLocaleString("en-AU");
  let sum = 0,
    low = Infinity,
    high = -Infinity,
    count = 0;
  for (const row of rows) {
    const value = column.value(row);
    if (typeof value !== "number") continue;
    sum += value;
    low = Math.min(low, value);
    high = Math.max(high, value);
    count++;
  }
  if (!count) return "—";
  const value =
    total === "sum"
      ? sum
      : total === "average"
        ? sum / count
        : total === "min"
          ? low
          : high;
  return column.format
    ? column.format(value)
    : value.toLocaleString("en-AU", { maximumFractionDigits: 1 }) +
        (column.unit ? ` ${column.unit}` : "");
}

export type TableLine<T> =
  | { readonly kind: "row"; readonly key: string; readonly row: T }
  | { readonly kind: "detail"; readonly key: string; readonly row: T }
  | {
      readonly kind: "group";
      readonly key: string;
      readonly label: string;
      readonly rows: readonly T[];
      readonly open: boolean;
    };

/** Flatten rows, groups and open details into the lines that are drawn. */
export function tableLines<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  options: {
    group?: TableColumn<T>;
    collapsed: ReadonlySet<string>;
    expanded: ReadonlySet<string>;
    canExpand?: (row: T) => boolean;
  },
): TableLine<T>[] {
  const lines: TableLine<T>[] = [];
  const push = (list: readonly T[]) => {
    for (const row of list) {
      const key = keyOf(row);
      lines.push({ kind: "row", key, row });
      if (options.expanded.has(key) && options.canExpand?.(row))
        lines.push({ kind: "detail", key, row });
    }
  };
  if (!options.group) {
    push(rows);
    return lines;
  }
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const label = formatCell(options.group, row);
    const list = groups.get(label);
    if (list) list.push(row);
    else groups.set(label, [row]);
  }
  for (const [label, list] of [...groups].sort((a, b) =>
    collator.compare(a[0], b[0]),
  )) {
    const open = !options.collapsed.has(label);
    lines.push({
      kind: "group",
      key: `group ${label}`,
      label,
      rows: list,
      open,
    });
    if (open) push(list);
  }
  return lines;
}

export interface PlacedColumn<T> {
  readonly column: TableColumn<T>;
  readonly region: "start" | "middle" | "end";
  /** Offset within the whole row, before scrolling. */
  readonly x: number;
  readonly w: number;
}
/** Order, hide, pin and size the columns for a width. `lead` is reserved at
 * the start for the check box and the row expander. */
export function placeColumns<T>(
  columns: readonly TableColumn<T>[],
  state: Pick<TableState, "order" | "hidden" | "pins" | "widths">,
  width: number,
  lead = 0,
): { columns: PlacedColumn<T>[]; start: number; end: number; total: number } {
  const rank = (id: string) => {
    const at = state.order.indexOf(id);
    return at < 0
      ? state.order.length + columns.findIndex((c) => c.id === id)
      : at;
  };
  const visible = columns
    .filter((c) => !state.hidden.includes(c.id))
    .sort((a, b) => rank(a.id) - rank(b.id));
  const least = (c: TableColumn<T>) => Math.max(40, c.minWidth ?? 56);
  const base = (c: TableColumn<T>) =>
    Math.max(least(c), state.widths[c.id] ?? c.width ?? 120);
  const pinOf = (c: TableColumn<T>) => {
    const pin = state.pins[c.id] ?? c.pin;
    return pin === "none" ? undefined : pin;
  };
  const pinned = visible.reduce((w, c) => w + (pinOf(c) ? base(c) : 0), lead);
  // Pinned columns must leave room to scroll the others.
  const pinning = pinned <= width * 0.6;
  const region = (c: TableColumn<T>) =>
    (pinning && pinOf(c)) || ("middle" as const);
  const total = visible.reduce((w, c) => w + base(c), lead);
  const spare = Math.max(0, width - total);
  const flexible = visible.filter((c) => state.widths[c.id] === undefined);
  const growing = flexible.some((c) => c.grow)
    ? flexible.filter((c) => c.grow)
    : flexible.slice(0, 1);
  const share = growing.reduce((n, c) => n + (c.grow ?? 1), 0);
  const placed: PlacedColumn<T>[] = [];
  let x = lead,
    start = lead,
    end = 0;
  for (const part of ["start", "middle", "end"] as const)
    for (const column of visible) {
      if (region(column) !== part) continue;
      const w =
        base(column) +
        (growing.includes(column) ? (spare * (column.grow ?? 1)) / share : 0);
      placed.push({ column, region: part, x, w });
      x += w;
      if (part === "start") start += w;
      if (part === "end") end += w;
    }
  return { columns: placed, start, end, total: x };
}

/** Move a column next to another one. The result lists every column. */
export function reorderColumns(
  ids: readonly string[],
  id: string,
  target: string,
  after: boolean,
) {
  if (id === target) return [...ids];
  const rest = ids.filter((c) => c !== id);
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, id);
  return rest;
}

/** Tab-separated text for the clipboard. */
export const tableText = <T>(
  columns: readonly TableColumn<T>[],
  rows: readonly T[],
  headings = true,
) =>
  [
    ...(headings ? [columns.map((c) => c.title)] : []),
    ...rows.map((row) =>
      columns.map((c) => String(c.value(row) ?? "").replace(/[\t\r\n]+/g, " ")),
    ),
  ]
    .map((cells) => cells.join("\t"))
    .join("\n");

/** Page numbers to offer, with gaps shown as undefined. */
export function pageNumbers(
  page: number,
  pages: number,
  slots: number,
): (number | undefined)[] {
  if (pages <= slots) return Array.from({ length: pages }, (_, i) => i + 1);
  const inner = Math.max(1, slots - 4);
  const from = Math.max(
    3,
    Math.min(pages - 1 - inner, page - Math.floor(inner / 2)),
  );
  const first = page <= inner / 2 + 3;
  const last = page >= pages - inner / 2 - 2;
  if (first)
    return [
      ...Array.from({ length: slots - 2 }, (_, i) => i + 1),
      undefined,
      pages,
    ];
  if (last)
    return [
      1,
      undefined,
      ...Array.from({ length: slots - 2 }, (_, i) => pages - slots + 3 + i),
    ];
  return [
    1,
    undefined,
    ...Array.from({ length: inner }, (_, i) => from + i),
    undefined,
    pages,
  ];
}
