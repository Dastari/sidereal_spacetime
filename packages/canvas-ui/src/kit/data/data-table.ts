import { drawGlassFocusRing } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";
import { createFilterBar } from "./filter-bar";
import {
  clamp,
  isEnter,
  isPressed,
  isSpace,
  keyboardOnly,
  ownsKeyboard,
  pushControl,
  targetSize,
  touching,
  type Hit,
} from "./interaction";
import { createItemMenu, type MenuItem } from "./menu";
import {
  alpha,
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawCheck,
  drawDataIcon,
  drawGlyph,
  drawGlyphButton,
  drawItemSurface,
  drawLevel,
  drawPlaceholder,
  drawSpinner,
  drawStatusMessage,
  framePath,
  hairline,
  textWidth,
  toneColor,
  type CollectionStatus,
  type DataTone,
} from "./paint";
import { drawPagination } from "./pagination";
import { createScrollArea, GUTTER } from "./scroll-area";
import {
  pickSelection,
  selectionState,
  type Selection,
  type SelectionMode,
} from "./selection";
import {
  columnTotal,
  filterRows,
  formatCell,
  placeColumns,
  reorderColumns,
  sortRows,
  tableLines,
  tableText,
  type FilterField,
  type PlacedColumn,
  type TableColumn,
  type TableDensity,
  type TableLine,
  type TableState,
} from "./table-model";
import { listLayout } from "./virtual-list";

export interface CellEdit<T> {
  readonly row: T;
  readonly key: string;
  readonly column: string;
  readonly value: string | number | boolean;
}
export interface DataTableProps<T> {
  /** Pass a new array when the data changes: sorting is cached per array. */
  readonly rows: readonly T[];
  readonly mode?: SelectionMode;
  readonly selected?: Selection;
  readonly onSelect?: (next: Selection) => void;
  /** Double click, or Enter on a cell that cannot be edited. */
  readonly onActivate?: (row: T) => void;
  readonly onContext?: (row: T, at: Rect) => void;
  readonly isDisabled?: (row: T) => boolean;
  /** Marks the side of a row that needs attention. */
  readonly rowTone?: (row: T) => DataTone | undefined;
  /** Return a message to refuse the change. A promise shows the cell as saving. */
  readonly onEdit?: (
    edit: CellEdit<T>,
  ) => void | string | Promise<void | string>;
  readonly detail?: {
    readonly height: (row: T, width: number) => number;
    readonly draw: (row: T, r: Rect) => void;
    readonly can?: (row: T) => boolean;
  };
  /** Split into pages. Leave out for one long list. */
  readonly pageSize?: number;
  /** Loading without rows, or an error. Empty states are worked out here. */
  readonly status?: CollectionStatus;
  /** Rows are being refreshed; the current ones stay usable. */
  readonly busy?: boolean;
  readonly empty?: string;
  readonly onEndReached?: () => void;
  readonly loadingMore?: boolean;
  readonly totals?: boolean;
  readonly toolbar?: boolean;
}

const rowHeights: Record<TableDensity, number> = {
  compact: 30,
  normal: 38,
  relaxed: 48,
};
const HEADER = 34;
const TOTALS = 32;
const GROUP = 36;
const cardGap = 8;

/** A sortable, filterable table that draws only the rows and columns in view.
 * It keeps the player's own arrangement in `state` and reports each change. */
export function createDataTable<T>(
  ui: CanvasUI,
  id: string,
  options: {
    readonly label: string;
    readonly columns: readonly TableColumn<T>[];
    readonly keyOf: (row: T) => string;
    readonly state?: Partial<TableState>;
    readonly onState?: (state: TableState) => void;
    /** The caller sorts, filters and pages the rows itself. */
    readonly external?: boolean;
    /** Use cards below this width. 0 keeps the table. */
    readonly cardsBelow?: number;
    readonly reducedMotion?: () => boolean;
  },
) {
  const { columns, keyOf } = options;
  const initial: TableState = {
    sort: [],
    widths: {},
    order: [],
    hidden: columns.filter((c) => c.hidden).map((c) => c.id),
    pins: {},
    density: "normal",
    collapsed: [],
    expanded: [],
    page: 1,
    query: "",
    filters: [],
    ...options.state,
  };
  let state = initial;
  const area = createScrollArea(ui, id, {
    axis: "both",
    label: options.label,
    shade: false,
    reducedMotion: options.reducedMotion,
  });
  const cards = createScrollArea(ui, `${id}-cards`, {
    label: options.label,
    reducedMotion: options.reducedMotion,
  });
  const filterBar = createFilterBar(ui, `${id}-filter`);
  const menu = createItemMenu(ui, `${id}-menu`);
  const cellsId = `${id}-cells`,
    editorId = `${id}-editor`;
  const byId = new Map(columns.map((c) => [c.id, c]));

  // Cursor: a line and a column of the ones on screen.
  let cursorKey = "",
    cursorLine = 0,
    cursorColumn = 0,
    anchorKey = "",
    clicked = "",
    clickedAt = -Infinity,
    reportedEnd = -1,
    wantCursor = false,
    asCards = false;
  let props: DataTableProps<T> | undefined;
  let placed: PlacedColumn<T>[] = [];
  let edges = { start: 0, end: 0, total: 0 };
  let layout = listLayout(0, 0, 1);
  let resizing = "",
    resizeFrom = 0;
  let moving: { column: string; x: number } | undefined;
  let headX = { x: 0, y: 0, w: 0 };
  let editing:
    | {
        key: string;
        column: string;
        text: string;
        error?: string;
        live: boolean;
      }
    | undefined;
  const saving = new Map<string, { value: CellEdit<T>["value"] }>();
  let failed: { cell: string; message: string } | undefined;
  const cellKey = (key: string, column: string) => `${key}\n${column}`;

  const update = (next: Partial<TableState>) => {
    state = { ...state, ...next };
    options.onState?.(state);
    ui.invalidate();
  };
  /** A change that alters which rows are shown starts from the top again. */
  const query = (next: Partial<TableState>) => {
    update({ page: 1, ...next });
    area.scrollTo({ y: 0 });
    cards.scrollTo({ y: 0 });
    reportedEnd = -1;
  };

  // Each stage is kept until its own inputs change.
  let filtered: { rows: readonly T[]; from: unknown[] } = {
    rows: [],
    from: [],
  };
  let sorted: { rows: readonly T[]; from: unknown[] } = { rows: [], from: [] };
  let lines: { list: readonly TableLine<T>[]; from: unknown[] } = {
    list: [],
    from: [],
  };
  let laid: unknown[] = [];
  let totals = new Map<unknown, Map<string, string>>();
  let fieldCache: { rows: unknown; fields: readonly FilterField[] } = {
    rows: undefined,
    fields: [],
  };
  const same = (a: unknown[], b: unknown[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);

  const prepare = (p: DataTableProps<T>) => {
    const local = !options.external;
    const a = [p.rows, state.query, state.filters];
    if (!same(filtered.from, a)) {
      filtered = {
        rows: local
          ? filterRows(p.rows, columns, state.query, state.filters)
          : p.rows,
        from: a,
      };
      totals = new Map();
    }
    const b = [filtered.rows, state.sort];
    if (!same(sorted.from, b))
      sorted = {
        rows: local
          ? sortRows(filtered.rows, columns, state.sort)
          : filtered.rows,
        from: b,
      };
    const pages =
      p.pageSize && local
        ? Math.max(1, Math.ceil(sorted.rows.length / p.pageSize))
        : 1;
    const page = clamp(state.page, 1, pages);
    const c = [
      sorted.rows,
      state.groupBy,
      state.collapsed,
      state.expanded,
      page,
      p.pageSize,
      !!p.detail,
    ];
    if (!same(lines.from, c)) {
      const rows =
        p.pageSize && local
          ? sorted.rows.slice((page - 1) * p.pageSize, page * p.pageSize)
          : sorted.rows;
      lines = {
        list: tableLines(rows, keyOf, {
          group: state.groupBy ? byId.get(state.groupBy) : undefined,
          collapsed: new Set(state.collapsed),
          expanded: new Set(state.expanded),
          canExpand: p.detail ? (p.detail.can ?? (() => true)) : undefined,
        }),
        from: c,
      };
    }
    return { page, pages };
  };
  const filterFields = (p: DataTableProps<T>) => {
    if (fieldCache.rows !== p.rows)
      fieldCache = {
        rows: p.rows,
        fields: columns.flatMap((c) => {
          if (!c.filter) return [];
          let values: string[] | undefined;
          if (c.filter === "choice") {
            const found = new Set<string>();
            for (const row of p.rows) {
              found.add(String(c.value(row) ?? ""));
              if (found.size > 200) break;
            }
            values = [...found].filter(Boolean).sort();
          }
          return [
            {
              id: c.id,
              label: c.title,
              kind: c.filter,
              unit: c.unit,
              options: values,
            },
          ];
        }),
      };
    return fieldCache.fields;
  };
  const totalOf = (rows: readonly T[], column: TableColumn<T>) => {
    let map = totals.get(rows);
    if (!map) totals.set(rows, (map = new Map()));
    let text = map.get(column.id);
    if (text === undefined)
      map.set(column.id, (text = columnTotal(column, rows)));
    return text;
  };

  let all: { from: unknown[]; value: boolean | "mixed" } = {
    from: [],
    value: false,
  };
  const allSelected = (p: DataTableProps<T>) => {
    const from = [sorted.rows, p.selected];
    if (!same(all.from, from)) {
      const { rows } = sorted;
      all = {
        from,
        value:
          !!p.selected?.size &&
          selectionState(
            p.selected,
            (function* () {
              for (const row of rows) if (!disabled(row)) yield keyOf(row);
            })(),
          ),
      };
    }
    return all.value;
  };

  // --- Row actions ------------------------------------------------------
  const lineAt = (i: number) => lines.list[i];
  const focusable = (i: number) => {
    const line = lineAt(i);
    return !!line && line.kind !== "detail";
  };
  const place = (i: number, column = cursorColumn) => {
    const line = lineAt(i);
    if (!line) return;
    if (failed && line.key !== cursorKey) failed = undefined;
    cursorLine = i;
    cursorKey = line.key;
    cursorColumn = clamp(column, 0, Math.max(0, placed.length - 1));
  };
  const reveal = () => {
    const r = layout.rect(cursorLine);
    if (asCards) return cards.scrollIntoView(r, 6);
    const col = placed[cursorColumn];
    const middle = col?.region === "middle";
    area.scrollIntoView(
      {
        // Columns under a pinned one count as hidden.
        x: middle ? col.x - edges.start : area.x,
        w: middle ? col.w + edges.start + edges.end : 0,
        y: r.y,
        h: r.h,
      },
      0,
    );
  };
  const step = (from: number, by: number) => {
    const count = lines.list.length;
    let i = clamp(from + by, 0, Math.max(0, count - 1));
    const direction = by < 0 ? -1 : 1;
    while (i >= 0 && i < count && !focusable(i)) i += direction;
    return focusable(i) ? i : from;
  };
  const disabled = (row: T) => !!props?.isDisabled?.(row);
  const pick = (i: number, shift: boolean, toggle: boolean) => {
    const p = props,
      line = lineAt(i);
    if (!p?.onSelect || line?.kind !== "row" || disabled(line.row)) return;
    const selected = p.selected ?? new Set<string>();
    const next = pickSelection({
      mode: p.mode ?? "none",
      selected,
      index: i,
      anchor: shift ? lines.list.findIndex((l) => l.key === anchorKey) : -1,
      keyAt: (n) => lineAt(n).key,
      skip: (n) => {
        const l = lineAt(n);
        return l.kind !== "row" || disabled(l.row);
      },
      shift,
      toggle,
    });
    if (!shift || !anchorKey) anchorKey = line.key;
    if (next !== selected) p.onSelect(next);
  };
  const toggleGroup = (label: string) =>
    update({
      collapsed: state.collapsed.includes(label)
        ? state.collapsed.filter((l) => l !== label)
        : [...state.collapsed, label],
    });
  const canExpand = (row: T) =>
    !!props?.detail && (props.detail.can?.(row) ?? true);
  const toggleRow = (key: string) =>
    update({
      expanded: state.expanded.includes(key)
        ? state.expanded.filter((k) => k !== key)
        : [...state.expanded, key],
    });

  // --- Sorting and columns ----------------------------------------------
  const sortBy = (column: string, add: boolean, descending?: boolean) => {
    const current = state.sort.find((s) => s.column === column);
    const rest = add ? state.sort.filter((s) => s.column !== column) : [];
    // Third press returns to the order the rows came in.
    const next =
      descending !== undefined
        ? [{ column, descending }]
        : !current
          ? [{ column, descending: false }]
          : !current.descending
            ? [{ column, descending: true }]
            : [];
    query({
      sort:
        add && current && next.length
          ? state.sort.map((s) => (s.column === column ? next[0] : s))
          : [...rest, ...next],
    });
  };
  const orderIds = () => {
    const shown = placed.map((c) => c.column.id);
    return [
      ...shown,
      ...columns.map((c) => c.id).filter((c) => !shown.includes(c)),
    ];
  };
  const shiftColumn = (column: string, by: number) => {
    const at = placed.findIndex((c) => c.column.id === column);
    const other = placed[at + by];
    if (!other || other.region !== placed[at].region) return false;
    update({
      order: reorderColumns(orderIds(), column, other.column.id, by > 0),
    });
    return true;
  };
  const resize = (column: string, w: number) => {
    const least = Math.max(40, byId.get(column)?.minWidth ?? 56);
    update({
      widths: { ...state.widths, [column]: Math.round(clamp(w, least, 900)) },
    });
  };
  const fitColumn = (column: TableColumn<T>) => {
    let w = textWidth(ui, column.title, 14) + 40;
    const [first, last] = layout.range(area.y, area.y + area.viewport.h);
    for (let i = first; i < last; i++) {
      const line = lineAt(i);
      if (line?.kind !== "row") continue;
      const cell = column.cell?.(line.row);
      let used =
        textWidth(
          ui,
          cell?.text ?? (cell?.badge ? "" : formatCell(column, line.row)),
          14,
        ) + 24;
      if (cell?.badge) used += badgeWidth(ui, cell.badge) + 6;
      if (cell?.icon) used += 24;
      if (cell?.level !== undefined) used += 50;
      w = Math.max(w, used);
    }
    resize(column.id, w);
  };
  const columnMenu = (column: TableColumn<T>, at: Rect) =>
    menu.open(at, () => {
      const place = placed.findIndex((c) => c.column.id === column.id);
      const here = placed[place];
      const active = state.sort.find((s) => s.column === column.id);
      const pin = state.pins[column.id] ?? column.pin;
      const items: MenuItem[] = [];
      if (column.sortable !== false)
        items.push(
          {
            id: "ascending",
            label: "Sort ascending",
            glyph: "up",
            disabled: active?.descending === false,
            run: () => sortBy(column.id, false, false),
          },
          {
            id: "descending",
            label: "Sort descending",
            glyph: "down",
            disabled: active?.descending === true,
            run: () => sortBy(column.id, false, true),
          },
        );
      if (column.filter && props?.toolbar !== false)
        items.push({
          id: "filter",
          label: "Filter",
          glyph: "filter",
          run: () => {
            const p = props;
            if (p) filterBar.edit(barProps(p), column.id, at);
          },
        });
      if (column.groupable)
        items.push({
          id: "group",
          label:
            state.groupBy === column.id ? "Remove grouping" : "Group by this",
          divided: true,
          run: () =>
            query({
              groupBy: state.groupBy === column.id ? undefined : column.id,
              collapsed: [],
            }),
        });
      items.push(
        {
          id: "left",
          label: "Move left",
          glyph: "left",
          divided: true,
          disabled: placed[place - 1]?.region !== here?.region,
          run: () => shiftColumn(column.id, -1),
        },
        {
          id: "right",
          label: "Move right",
          glyph: "right",
          disabled: placed[place + 1]?.region !== here?.region,
          run: () => shiftColumn(column.id, 1),
        },
        {
          id: "pin",
          label: pin && pin !== "none" ? "Unpin" : "Pin to the start",
          glyph: "pin",
          run: () =>
            update({
              pins: {
                ...state.pins,
                [column.id]: pin && pin !== "none" ? "none" : "start",
              },
            }),
        },
        {
          id: "fit",
          label: "Fit width to content",
          divided: true,
          run: () => fitColumn(column),
        },
        {
          id: "hide",
          label: "Hide column",
          glyph: "close",
          disabled: column.hideable === false || placed.length < 2,
          run: () => update({ hidden: [...state.hidden, column.id] }),
        },
      );
      return items;
    });
  const viewMenu = (at: Rect) =>
    menu.open(at, () => [
      ...columns
        .filter((c) => c.hideable !== false)
        .map((c) => ({
          id: `show-${c.id}`,
          label: c.title,
          checked: !state.hidden.includes(c.id),
          disabled: !state.hidden.includes(c.id) && placed.length < 2,
          run: () =>
            update({
              hidden: state.hidden.includes(c.id)
                ? state.hidden.filter((h) => h !== c.id)
                : [...state.hidden, c.id],
            }),
        })),
      ...(["compact", "normal", "relaxed"] as const).map((density, i) => ({
        id: density,
        label: `${density[0].toUpperCase()}${density.slice(1)} rows`,
        checked: state.density === density,
        divided: i === 0,
        run: () => update({ density }),
      })),
      {
        id: "reset",
        label: "Reset columns",
        glyph: "retry" as const,
        divided: true,
        run: () =>
          update({
            widths: {},
            order: [],
            pins: {},
            hidden: columns.filter((c) => c.hidden).map((c) => c.id),
          }),
      },
    ]);

  // --- Inline editing ---------------------------------------------------
  const editorOf = (row: T, column: TableColumn<T> | undefined) =>
    column?.edit &&
    props?.onEdit &&
    !disabled(row) &&
    (column.editable?.(row) ?? true)
      ? column.edit
      : undefined;
  const save = (
    row: T,
    column: TableColumn<T>,
    value: CellEdit<T>["value"],
  ) => {
    const key = keyOf(row),
      cell = cellKey(key, column.id);
    failed = undefined;
    const settle = (message: void | string) => {
      saving.delete(cell);
      if (message) failed = { cell, message };
      ui.invalidate();
    };
    const result = props?.onEdit?.({ row, key, column: column.id, value });
    if (result instanceof Promise) {
      // The new value shows at once and is taken back if it is refused.
      saving.set(cell, { value });
      result.then(settle, (error: unknown) =>
        settle(error instanceof Error ? error.message : "Change was not saved"),
      );
    } else settle(result);
  };
  const beginEdit = (typed?: string) => {
    const line = lineAt(cursorLine);
    if (line?.kind !== "row") return false;
    const place = placed[cursorColumn];
    const editor = editorOf(line.row, place?.column);
    if (!editor || saving.has(cellKey(line.key, place.column.id))) return false;
    reveal();
    const value = place.column.value(line.row);
    if (editor.kind === "toggle") {
      if (typed === undefined) save(line.row, place.column, !value);
      return typed === undefined;
    }
    if (editor.kind === "select") {
      if (typed !== undefined) return false;
      menu.open(cellRect(cursorLine, cursorColumn), () =>
        editor.options.map((o) => ({
          id: o.value,
          label: o.label,
          glyph: o.value === value ? ("check" as const) : undefined,
          run: () => {
            if (o.value !== value) save(line.row, place.column, o.value);
          },
        })),
      );
      return true;
    }
    if (
      typed !== undefined &&
      editor.kind === "number" &&
      !/[-\d.]/.test(typed)
    )
      return false;
    failed = undefined;
    editing = {
      key: line.key,
      column: place.column.id,
      text: typed ?? String(value ?? ""),
      live: false,
    };
    ui.focus = editorId;
    ui.keyboard = true;
    return true;
  };
  /** Returns false when the value is refused and the editor stays open. */
  const commit = (keep = true) => {
    const e = editing;
    if (!e) return true;
    const line = lines.list.find((l) => l.kind === "row" && l.key === e.key);
    const column = byId.get(e.column);
    if (line?.kind !== "row" || !column?.edit) {
      editing = undefined;
      return true;
    }
    const { edit } = column;
    let value: string | number = e.text.trim(),
      error: string | undefined;
    if (edit.kind === "number") {
      const n = Number(e.text);
      if (!e.text.trim() || !Number.isFinite(n)) error = "Enter a number";
      else if (edit.min !== undefined && n < edit.min)
        error = `At least ${edit.min}`;
      else if (edit.max !== undefined && n > edit.max)
        error = `At most ${edit.max}`;
      value = n;
    }
    error ??= column.validate?.(value, line.row);
    if (error && keep) {
      e.error = error;
      ui.invalidate();
      return false;
    }
    editing = undefined;
    if (!error && value !== column.value(line.row))
      save(line.row, column, value);
    return true;
  };
  const focusCells = () => {
    ui.focus = cellsId;
    ui.keyboard = true;
    ui.invalidate();
  };
  const editorKey = (e: CanvasKey): boolean => {
    if (e.key === "Escape") {
      editing = undefined;
      focusCells();
      return true;
    }
    if (isEnter(e)) {
      if (e.repeat || !commit()) return true;
      focusCells();
      place(step(cursorLine, 1));
      reveal();
      return true;
    }
    if (e.code === "Tab") {
      if (!commit()) return true;
      focusCells();
      // Continue with the next cell that can be edited, in reading order.
      const by = e.shiftKey ? -1 : 1;
      let line = cursorLine,
        column = cursorColumn;
      for (let n = 0; n < placed.length * 4; n++) {
        column += by;
        if (column < 0 || column >= placed.length) {
          const next = step(line, by);
          if (next === line) return true;
          line = next;
          column = by > 0 ? 0 : placed.length - 1;
        }
        const at = lineAt(line);
        const kind =
          at?.kind === "row" && editorOf(at.row, placed[column].column)?.kind;
        if (kind === "text" || kind === "number") {
          place(line, column);
          beginEdit();
          return true;
        }
      }
      return true;
    }
    return false;
  };

  // --- Keyboard ---------------------------------------------------------
  const copy = () => {
    const p = props!;
    const shown = placed.map((c) => c.column);
    const chosen = p.selected?.size
      ? sorted.rows.filter((row) => p.selected!.has(keyOf(row)))
      : [];
    const line = lineAt(cursorLine);
    const text = chosen.length
      ? tableText(shown, chosen)
      : line?.kind === "row" && shown[cursorColumn]
        ? tableText([shown[cursorColumn]], [line.row], false)
        : "";
    if (text) void navigator.clipboard?.writeText(text).catch(() => {});
    return !!text;
  };
  const key = (e: CanvasKey): boolean => {
    const p = props;
    const line = lineAt(cursorLine);
    if (!p || !line || e.altKey) return false;
    const command = e.ctrlKey || e.metaKey;
    const go = (i: number, column = cursorColumn) => {
      if (e.shiftKey && !anchorKey) anchorKey = cursorKey;
      const before = cursorLine;
      place(i, column);
      focusCells();
      reveal();
      if (e.shiftKey && cursorLine !== before && p.mode === "range")
        pick(cursorLine, true, false);
      return true;
    };
    const lastLine = lines.list.length - 1;
    const viewport = asCards ? cards.viewport.h : area.viewport.h;
    const page = Math.max(
      1,
      Math.floor(viewport / rowHeights[state.density]) - 1,
    );
    if (command && e.code === "KeyA" && p.onSelect && p.mode !== "single") {
      p.onSelect(new Set(sorted.rows.filter((r) => !disabled(r)).map(keyOf)));
      return true;
    }
    if (command && e.code === "KeyC") return copy();
    if (command && !["Home", "End"].includes(e.key)) return false;
    switch (e.key) {
      case "ArrowDown":
        return go(step(cursorLine, 1));
      case "ArrowUp":
        return go(step(cursorLine, -1));
      case "ArrowRight":
      case "ArrowLeft": {
        const right = e.key === "ArrowRight";
        if (line.kind === "group") {
          if (line.open !== right) toggleGroup(line.label);
          return true;
        }
        return !asCards && go(cursorLine, cursorColumn + (right ? 1 : -1));
      }
      case "Home":
        return command || asCards ? go(step(-1, 1)) : go(cursorLine, 0);
      case "End":
        return command || asCards
          ? go(step(lastLine + 1, -1))
          : go(cursorLine, placed.length - 1);
      case "PageDown":
        return go(step(cursorLine, asCards ? 3 : page));
      case "PageUp":
        return go(step(cursorLine, asCards ? -3 : -page));
    }
    if (!ownsKeyboard(ui)) return false;
    if (isEnter(e) || e.key === "F2") {
      if (e.repeat) return true;
      if (line.kind === "group") toggleGroup(line.label);
      else if (e.shiftKey && canExpand(line.row)) toggleRow(line.key);
      else if (!asCards && beginEdit()) return true;
      else if (e.key === "F2") return false;
      else if (p.onActivate && !disabled(line.row)) p.onActivate(line.row);
      else if (canExpand(line.row)) toggleRow(line.key);
      return true;
    }
    if (isSpace(e)) {
      if (!e.repeat)
        if (line.kind === "group") toggleGroup(line.label);
        else pick(cursorLine, e.shiftKey, true);
      return true;
    }
    return e.key.length === 1 && !asCards && beginEdit(e.key);
  };
  const nav: GridNavigation = {
    hint: "",
    enter: () => {
      ui.focus = cellsId;
      if (!focusable(cursorLine)) place(step(-1, 1));
      reveal();
    },
    key: () => false,
  };
  const headNav: GridNavigation = {
    hint: "Left and Right move. Enter sorts, Shift adds a column. Down opens the column menu",
    enter: () => {
      const at = placed[clamp(cursorColumn, 0, placed.length - 1)];
      if (at) ui.focus = `${id}-head-${at.column.id}`;
    },
    key: () => false,
  };

  // --- Painting ---------------------------------------------------------
  const cellRect = (line: number, column: number): Rect => {
    const v = area.viewport,
      r = layout.rect(line),
      c = placed[column];
    const shift =
      c.region === "middle"
        ? -area.x
        : c.region === "end"
          ? -Math.max(0, edges.total - v.w)
          : 0;
    return {
      x: v.x + c.x + shift,
      y: v.y + r.y - area.y,
      w: c.w,
      h: r.h,
    };
  };
  const paintCell = (
    rowId: string,
    row: T,
    column: TableColumn<T>,
    r: Rect,
    isCursorRow: boolean,
    size = 14,
    /** Card values line up at the end, whatever the column does. */
    aligned?: "end",
  ) => {
    const pending = saving.get(cellKey(keyOf(row), column.id));
    const off = disabled(row);
    const pad = 10;
    let x = r.x + pad,
      w = r.w - pad * 2;
    if (pending) {
      drawSpinner(ui, r.x + r.w - 20, r.y + (r.h - 13) / 2, 13);
      const text =
        column.edit?.kind === "select"
          ? (column.edit.options.find((o) => o.value === pending.value)
              ?.label ?? String(pending.value))
          : typeof pending.value === "boolean"
            ? pending.value
              ? "Yes"
              : "No"
            : column.format
              ? column.format(pending.value, row)
              : String(pending.value);
      boxText(ui, text, { ...r, x, w: w - 16 }, size, colors.textMuted);
      return;
    }
    const cell = column.cell?.(row);
    const numeric = typeof column.value(row) === "number";
    const align =
      aligned ?? column.align ?? (numeric && !cell?.level ? "end" : "start");
    if (cell?.actions) {
      const button = Math.min(r.h - 4, targetSize(ui, 28));
      const each = Math.min(button, w / cell.actions.length);
      let at =
        align === "end" ? r.x + r.w - 6 - each * cell.actions.length : r.x + 6;
      for (const action of cell.actions) {
        drawGlyphButton(
          ui,
          `${rowId}/${action.id}`,
          action.glyph,
          action.label,
          { x: at, y: r.y + (r.h - button) / 2, w: each - 2, h: button },
          action.run,
          {
            disabled: action.disabled || off,
            tone: action.tone,
            skipTab: !isCursorRow,
          },
        );
        at += each;
      }
      return;
    }
    if (column.edit?.kind === "toggle" && !cell) {
      drawCheck(
        ui,
        {
          x: align === "start" ? x : align === "end" ? x + w - 18 : r.x,
          y: r.y,
          w: align === "center" ? r.w : 18,
          h: r.h,
        },
        !!column.value(row),
        { disabled: off },
      );
      return;
    }
    if (cell?.icon) {
      const s = Math.min(18, r.h - 8);
      drawDataIcon(
        ui,
        { x, y: r.y + (r.h - s) / 2, w: s, h: s },
        cell.icon,
        toneColor(cell.tone ?? "primary"),
        off,
      );
      x += s + 7;
      w -= s + 7;
    }
    if (cell?.badge) {
      const bw = Math.min(w, badgeWidth(ui, cell.badge));
      drawBadge(
        ui,
        align === "end" ? x + w - bw : x,
        r.y + (r.h - 19) / 2,
        cell.badge,
        {
          max: bw,
          disabled: off,
        },
      );
      x += bw + 7;
      w -= bw + 7;
      if (cell.text === undefined) return;
    }
    const text = cell?.text ?? formatCell(column, row);
    const tone = off
      ? colors.textMuted
      : cell?.tone
        ? toneColor(cell.tone)
        : text === "—"
          ? colors.textMuted
          : colors.text;
    if (cell?.level !== undefined) {
      const label = Math.min(w * 0.5, 42);
      const bar = w - label - 6;
      if (bar > 14)
        drawLevel(
          ui,
          { x, y: r.y + r.h / 2 - 3, w: bar, h: 6 },
          cell.level,
          off ? "muted" : cell.levelTone,
        );
      boxText(
        ui,
        text,
        { x: x + w - label, y: r.y, w: label, h: r.h },
        13,
        tone,
        "end",
      );
      return;
    }
    boxText(ui, text, { x, y: r.y, w, h: r.h }, size, tone, align);
  };
  /** The open editor or a refused change, over its cell. */
  const paintEditState = (rowKey: string, column: TableColumn<T>, r: Rect) => {
    const c = ui.ctx;
    const refused = failed?.cell === cellKey(rowKey, column.id);
    const open = editing?.key === rowKey && editing.column === column.id;
    if (!open && !refused) return;
    const box = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 3 };
    const message = open ? editing!.error : failed!.message;
    if (open) {
      const e = editing!;
      ui.input(
        editorId,
        `Edit ${column.title}`,
        e.text,
        box,
        (text) => {
          e.text = text;
          e.error = undefined;
        },
        column.edit?.kind === "text" ? (column.edit.max ?? 60) : 16,
      );
      const hit = ui.hits.at(-1)!;
      hit.key = editorKey;
      e.live = true;
    }
    if (message) {
      c.save();
      framePath(ui, box, 0.5, 5);
      c.strokeStyle = colors.danger;
      c.lineWidth = 2;
      c.stroke();
      c.restore();
      const tw = Math.min(280, textWidth(ui, message, 14) + 40);
      const tip = {
        x: clamp(box.x, 6, Math.max(6, ui.width - tw - 6)),
        y: box.y + box.h + 34 < ui.height ? box.y + box.h + 3 : box.y - 33,
        w: tw,
        h: 30,
      };
      ui.overlay({
        id: `${id}-message`,
        rect: tip,
        capture: false,
        dismiss: () => {},
        draw: () => {
          ui.panel(tip, true, colors.danger);
          drawGlyph(
            ui,
            { x: tip.x + 9, y: tip.y, w: 14, h: tip.h },
            "warning",
            colors.danger,
          );
          boxText(
            ui,
            message,
            { x: tip.x + 29, y: tip.y, w: tw - 38, h: tip.h },
            14,
          );
        },
      });
    }
  };
  const describeCursor = () => {
    const line = lineAt(cursorLine);
    if (!line) return "";
    if (line.kind === "group") return `${line.label}, ${line.rows.length} rows`;
    if (line.kind === "detail") return "";
    const first = placed[0]?.column;
    const name = first ? formatCell(first, line.row) : line.key;
    const at = placed[cursorColumn];
    if (asCards || !at || at.column === first) return name;
    return `${name}. ${at.column.title}, ${at.column.cell?.(line.row).text ?? formatCell(at.column, line.row)}`;
  };
  const pushCursor = (view: Rect) => {
    const line = lineAt(cursorLine);
    if (!line) return;
    const label = describeCursor();
    ui.hits.push({
      id: cellsId,
      grid: nav,
      rect: keyboardOnly(view),
      label,
      key,
      action: () => {},
      context: () => {
        if (line.kind === "row" && props?.onContext && !disabled(line.row))
          props.onContext(
            line.row,
            asCards
              ? {
                  x: view.x + 40,
                  y: view.y + layout.rect(cursorLine).y - cards.y + 30,
                  w: 0,
                  h: 0,
                }
              : cellRect(cursorLine, cursorColumn),
          );
      },
      a11y: {
        role: "option",
        label,
        selected: props?.selected?.has(line.key),
        expanded:
          line.kind === "group"
            ? line.open
            : line.kind === "row" && canExpand(line.row)
              ? state.expanded.includes(line.key)
              : undefined,
        disabled: line.kind === "row" && disabled(line.row),
        position: { index: cursorLine, total: lines.list.length },
      },
    });
  };
  const rowControl = (
    line: Extract<TableLine<T>, { kind: "row" }>,
    index: number,
    r: Rect,
    columnAt: (x: number) => number,
  ): Hit =>
    pushControl(ui, {
      id: `${id}:${line.key}`,
      label: placed[0] ? formatCell(placed[0].column, line.row) : line.key,
      rect: r,
      skipTab: true,
      disabled: disabled(line.row),
      key,
      press: () => place(index),
      context: (e) => {
        place(index, columnAt(e.x));
        ui.focus = cellsId;
        props?.onContext?.(line.row, { x: e.x, y: e.y, w: 0, h: 0 });
      },
      action: (e) => {
        const now = performance.now();
        const column = e ? columnAt(e.x) : cursorColumn;
        place(index, column);
        ui.focus = cellsId;
        const spot = `${line.key}/${column}`;
        const twice = clicked === spot && now - clickedAt < 350;
        clicked = twice ? "" : spot;
        clickedAt = now;
        if (twice) {
          if (!asCards && beginEdit()) return;
          if (props?.onActivate) return props.onActivate(line.row);
        }
        if (props?.mode !== "check")
          pick(index, !!e?.shiftKey, touching(ui) && props?.mode === "range");
      },
    });
  const groupControl = (
    line: Extract<TableLine<T>, { kind: "group" }>,
    index: number,
    r: Rect,
    focused: boolean,
  ) => {
    const groupId = `${id}:${line.key}`;
    pushControl(ui, {
      id: groupId,
      label: `${line.label}, ${line.rows.length} rows`,
      rect: r,
      skipTab: true,
      key,
      action: () => {
        place(index);
        ui.focus = cellsId;
        toggleGroup(line.label);
      },
    });
    const c = ui.ctx;
    c.fillStyle = alpha(colors.primary, ui.hover === groupId ? 0.14 : 0.07);
    c.fillRect(r.x, r.y + 1, r.w, r.h - 2);
    drawGlyph(
      ui,
      { x: r.x + 9, y: r.y, w: 13, h: r.h },
      line.open ? "down" : "right",
      colors.primary,
    );
    const title = textWidth(ui, line.label, 15);
    boxText(
      ui,
      line.label,
      { x: r.x + 30, y: r.y, w: Math.min(title + 1, r.w - 90), h: r.h },
      15,
    );
    boxText(
      ui,
      line.rows.length.toLocaleString("en-AU"),
      { x: r.x + 38 + Math.min(title, r.w - 90), y: r.y, w: 50, h: r.h },
      13,
      colors.textMuted,
    );
    if (focused) drawGlassFocusRing(ui, r, { inset: 1 });
    return 38 + title + 50;
  };
  const leading = (p: DataTableProps<T>) => ({
    check: p.onSelect && (p.mode === "check" || p.mode === "multi") ? 36 : 0,
    expand: p.detail ? 30 : 0,
  });
  const paintLeading = (
    p: DataTableProps<T>,
    line: Extract<TableLine<T>, { kind: "row" }>,
    index: number,
    r: Rect,
    isCursorRow: boolean,
  ) => {
    const lead = leading(p);
    const rowId = `${id}:${line.key}`;
    if (lead.check) {
      const box = { x: r.x + 4, y: r.y, w: lead.check - 6, h: r.h };
      const chosen = !!p.selected?.has(line.key);
      drawCheck(ui, box, chosen, {
        hovered: ui.hover === `${rowId}/check`,
        disabled: disabled(line.row),
      });
      pushControl(ui, {
        id: `${rowId}/check`,
        label: `Select ${placed[0] ? formatCell(placed[0].column, line.row) : line.key}`,
        rect: box,
        skipTab: true,
        disabled: disabled(line.row),
        a11y: { role: "toggle", label: "Select", checked: chosen },
        key,
        action: (e) => {
          place(index);
          ui.focus = cellsId;
          pick(index, !!e?.shiftKey, true);
        },
      });
    }
    if (lead.expand && canExpand(line.row)) {
      const open = state.expanded.includes(line.key);
      const s = Math.min(26, r.h - 4);
      drawGlyphButton(
        ui,
        `${rowId}/expand`,
        open ? "down" : "right",
        open ? "Hide details" : "Show details",
        { x: r.x + lead.check + 3, y: r.y + (r.h - s) / 2, w: 26, h: s },
        () => {
          place(index);
          toggleRow(line.key);
        },
        { expanded: open, skipTab: !isCursorRow, size: 12 },
      );
    }
  };

  const paintHeader = (p: DataTableProps<T>, r: Rect) => {
    const c = ui.ctx;
    const g = c.createLinearGradient(0, r.y, 0, r.y + r.h);
    g.addColorStop(0, alpha(colors.border, 0.32));
    g.addColorStop(1, alpha(colors.border, 0.16));
    c.fillStyle = g;
    c.fillRect(r.x, r.y, r.w, r.h);
    c.fillStyle = alpha(colors.primary, 0.55);
    c.fillRect(r.x, r.y + r.h - 1, r.w, 1);
    const lead = leading(p);
    if (lead.check && p.mode !== "single") {
      const box = { x: r.x + 4, y: r.y, w: lead.check - 6, h: r.h };
      const rows = sorted.rows;
      const value = allSelected(p);
      drawCheck(ui, box, value, { hovered: ui.hover === `${id}-all` });
      if (ui.focus === `${id}-all` && ui.keyboard)
        drawGlassFocusRing(ui, box, { inset: 3 });
      pushControl(ui, {
        id: `${id}-all`,
        label: "Select all rows",
        rect: box,
        a11y: {
          role: "toggle",
          label: "Select all rows",
          checked: value === true,
          valueText: value === "mixed" ? "some selected" : undefined,
        },
        action: () =>
          p.onSelect!(
            value === true
              ? new Set()
              : new Set(rows.filter((row) => !disabled(row)).map(keyOf)),
          ),
      });
    }
    const heading = (at: PlacedColumn<T>, index: number) => {
      const { column } = at;
      const v = area.viewport;
      const x =
        r.x +
        at.x -
        (at.region === "middle"
          ? area.x
          : at.region === "end"
            ? Math.max(0, edges.total - v.w)
            : 0);
      const box = { x, y: r.y, w: at.w, h: r.h };
      if (box.x > r.x + r.w || box.x + box.w < r.x) return;
      const headId = `${id}-head-${column.id}`;
      const menuId = `${id}-column-${column.id}`;
      const sortAt = state.sort.findIndex((s) => s.column === column.id);
      const sort = state.sort[sortAt];
      const hovered =
        ui.hover === headId ||
        ui.hover === menuId ||
        moving?.column === column.id;
      const focused = ui.focus === headId && ui.keyboard;
      if (hovered || isPressed(ui, headId)) {
        c.fillStyle = alpha(colors.primary, 0.13);
        c.fillRect(box.x, box.y, box.w, box.h - 1);
      }
      const showMenu = at.w > 74 && (hovered || focused || touching(ui));
      const menuW = showMenu ? 24 : 0;
      const sortW = sort ? (state.sort.length > 1 ? 24 : 15) : 0;
      const end =
        (column.align ??
          (sorted.rows.length &&
          typeof column.value(sorted.rows[0]) === "number" &&
          column.cell?.(sorted.rows[0]).level === undefined
            ? "end"
            : "start")) === "end";
      const room = at.w - 20 - sortW - menuW;
      const tw = Math.min(room, textWidth(ui, column.title, 14));
      const tx = end ? box.x + at.w - 10 - menuW - sortW - tw : box.x + 10;
      boxText(
        ui,
        column.title,
        { x: tx, y: box.y, w: room, h: box.h },
        14,
        sort ? colors.text : colors.primary,
      );
      if (sort) {
        drawGlyph(
          ui,
          { x: tx + tw + 4, y: box.y, w: 11, h: box.h },
          sort.descending ? "down" : "up",
          colors.text,
        );
        if (state.sort.length > 1)
          boxText(
            ui,
            String(sortAt + 1),
            { x: tx + tw + 16, y: box.y, w: 9, h: box.h },
            11,
            colors.textSecondary,
          );
      }
      const sortable = column.sortable !== false;
      pushControl(ui, {
        id: headId,
        label: column.title,
        rect: box,
        grid: headNav,
        a11y: {
          role: "button",
          label: column.title,
          valueText: sort
            ? sort.descending
              ? "sorted descending"
              : "sorted ascending"
            : undefined,
          position: { index, total: placed.length },
        },
        action: (e) => {
          if (sortable) sortBy(column.id, !!e?.shiftKey);
        },
        context: (e) => columnMenu(column, { x: e.x, y: e.y, w: 0, h: 0 }),
        key: (e) => {
          const by =
            e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (by) {
            if (e.altKey) shiftColumn(column.id, by);
            else if (e.shiftKey) resize(column.id, at.w + by * 16);
            else {
              cursorColumn = clamp(index + by, 0, placed.length - 1);
              ui.focus = `${id}-head-${placed[cursorColumn].column.id}`;
              ui.keyboard = true;
              reveal();
            }
            return true;
          }
          if (e.key === "ArrowDown") {
            columnMenu(column, { ...box, y: box.y });
            return true;
          }
          return false;
        },
        drag: (dx, dy) => {
          if (touching(ui)) return area.pan(dx, dy);
          moving = { column: column.id, x: ui.pointerPosition().x };
        },
        drop: () => {
          if (touching(ui)) return area.release();
          const target = moving && dropTarget(moving);
          if (target)
            update({
              order: reorderColumns(
                orderIds(),
                column.id,
                target.column,
                target.after,
              ),
            });
          moving = undefined;
        },
        cancel: () => {
          moving = undefined;
        },
      });
      if (focused) drawGlassFocusRing(ui, box, { inset: 1 });
      if (showMenu)
        drawGlyphButton(
          ui,
          menuId,
          "more",
          `${column.title} options`,
          { x: box.x + at.w - 29, y: box.y + 5, w: 23, h: box.h - 11 },
          () => columnMenu(column, { x: box.x, y: box.y, w: box.w, h: box.h }),
          { skipTab: true },
        );
      const sizeId = `${id}-size-${column.id}`;
      const edge = { x: box.x + at.w - 5, y: box.y, w: 9, h: box.h };
      const live = ui.hover === sizeId || resizing === column.id;
      c.fillStyle = live ? colors.primary : alpha(colors.border, 0.5);
      c.fillRect(
        box.x + at.w - (live ? 2 : 1),
        box.y + 7,
        live ? 2 : 1,
        box.h - 15,
      );
      pushControl(ui, {
        id: sizeId,
        label: `Resize ${column.title}`,
        rect: edge,
        skipTab: true,
        press: () => {
          resizing = column.id;
          resizeFrom = at.w - ui.pointerPosition().x;
          const now = performance.now();
          if (clicked === sizeId && now - clickedAt < 350) fitColumn(column);
          clicked = sizeId;
          clickedAt = now;
        },
        drag: () => resize(column.id, resizeFrom + ui.pointerPosition().x),
        drop: () => {
          resizing = "";
        },
        cancel: () => {
          resizing = "";
        },
      });
    };
    const middle = {
      x: r.x + edges.start,
      y: r.y,
      w: Math.max(0, r.w - edges.start - edges.end),
      h: r.h,
    };
    headX = r;
    ui.scrollRegion(middle, () =>
      placed.forEach((at, i) => at.region === "middle" && heading(at, i)),
    );
    placed.forEach((at, i) => at.region !== "middle" && heading(at, i));
    if (moving) {
      const target = dropTarget(moving);
      if (target) {
        c.fillStyle = colors.primary;
        c.fillRect(target.x - 1, r.y, 3, r.h);
      }
      const title = byId.get(moving.column)?.title ?? "";
      const box = {
        x: moving.x + 10,
        y: r.y - 6,
        w: textWidth(ui, title, 14) + 24,
        h: 28,
      };
      ui.overlay({
        id: `${id}-moving`,
        rect: box,
        capture: false,
        dismiss: () => {},
        draw: () => {
          ui.panel(box, true);
          boxText(ui, title, { ...box, x: box.x + 12, w: box.w - 16 }, 14);
        },
      });
    }
  };
  /** Where a dragged column would land, within its own pinned group. */
  const dropTarget = ({ column, x }: { column: string; x: number }) => {
    const region = placed.find((c) => c.column.id === column)?.region;
    const group = placed.filter((c) => c.region === region);
    for (const at of group) {
      const left =
        headX.x +
        at.x -
        (region === "middle"
          ? area.x
          : region === "end"
            ? Math.max(0, edges.total - area.viewport.w)
            : 0);
      if (x > left + at.w && at !== group.at(-1)) continue;
      const after = x > left + at.w / 2;
      if (at.column.id === column) return;
      return { column: at.column.id, after, x: after ? left + at.w : left };
    }
  };

  const paintTable = (p: DataTableProps<T>, r: Rect) => {
    const lead = leading(p),
      leadW = lead.check + lead.expand;
    const rowH = Math.max(rowHeights[state.density], touching(ui) ? 44 : 0);
    const showTotals =
      p.totals !== false &&
      sorted.rows.length > 0 &&
      columns.some((c) => c.total && !state.hidden.includes(c.id));
    const body = {
      x: r.x,
      y: r.y + HEADER,
      w: r.w,
      h: Math.max(0, r.h - HEADER - (showTotals ? TOTALS : 0)),
    };
    const more = p.loadingMore ? 36 : 0;
    const arrange = (w: number) => {
      const next = placeColumns(columns, state, w, leadW);
      placed = next.columns;
      edges = next;
      const key = [lines.list, w, rowH, state.density, p.detail];
      if (!same(laid, key)) {
        const { list } = lines;
        const simple = !state.groupBy && !state.expanded.length;
        layout = listLayout(
          list.length,
          w,
          simple
            ? rowH
            : (i) => {
                const line = list[i];
                return line.kind === "row"
                  ? rowH
                  : line.kind === "group"
                    ? Math.max(GROUP, rowH)
                    : p.detail!.height(line.row, w);
              },
        );
        laid = key;
      }
    };
    arrange(r.w);
    const wide = () => edges.total > r.w + 0.5;
    if (layout.height + more + (wide() ? GUTTER : 0) > body.h + 0.5)
      arrange(r.w - GUTTER);
    if (!focusable(cursorLine)) place(step(-1, 1));
    if (wantCursor) {
      wantCursor = false;
      reveal();
    }

    const mark = ui.hits.length;
    if (!lines.list.length) emptyState(p, body);
    else
      area.draw(
        body,
        (view) => {
          const v = view.viewport,
            top = area.y,
            [first, last] = layout.range(top, top + v.h);
          const focused = ui.focus === cellsId && ui.keyboard;
          pushCursor(v);
          const columnAt = (x: number) => {
            for (let n = placed.length - 1; n >= 0; n--)
              if (x >= cellRect(cursorLine, n).x)
                if (placed[n].region !== "middle" || x >= v.x + edges.start)
                  return n;
            return 0;
          };
          for (let i = first; i < last; i++) {
            const line = lineAt(i),
              at = layout.rect(i);
            const box = { x: v.x, y: v.y + at.y - top, w: v.w, h: at.h };
            if (line.kind === "detail") {
              ui.ctx.fillStyle = alpha(colors.input, 0.6);
              ui.ctx.fillRect(box.x, box.y, box.w, box.h - 1);
              ui.ctx.fillStyle = colors.primary;
              ui.ctx.fillRect(box.x + 2, box.y + 6, 2, box.h - 13);
              const inset = Math.min(leadW + 10, 40);
              ui.scrollRegion(box, () =>
                p.detail!.draw(line.row, {
                  x: box.x + inset,
                  y: box.y + 8,
                  w: box.w - inset - 12,
                  h: box.h - 17,
                }),
              );
              continue;
            }
            if (line.kind === "group") {
              const used = groupControl(
                line,
                i,
                box,
                focused && i === cursorLine,
              );
              for (const at of placed) {
                if (!at.column.total || at.region === "end") continue;
                const cell = {
                  ...cellRect(i, placed.indexOf(at)),
                  y: box.y,
                  h: box.h,
                };
                if (cell.x < box.x + used || cell.x + cell.w > box.x + box.w)
                  continue;
                boxText(
                  ui,
                  totalOf(line.rows, at.column),
                  { ...cell, x: cell.x + 10, w: cell.w - 20 },
                  13,
                  colors.textSecondary,
                  "end",
                );
              }
              continue;
            }
            const rowId = `${id}:${line.key}`;
            const off = disabled(line.row);
            rowControl(line, i, box, columnAt);
            const chosen = p.selected?.has(line.key);
            if (!chosen && (i & 1) === 1) {
              ui.ctx.fillStyle = alpha(colors.border, 0.06);
              ui.ctx.fillRect(box.x, box.y, box.w, box.h);
            }
            drawItemSurface(
              ui,
              { ...box, h: box.h - 1 },
              {
                selected: chosen,
                disabled: off,
                hovered:
                  !off &&
                  (ui.hover === rowId || ui.hover.startsWith(`${rowId}/`)),
                pressed: !off && isPressed(ui, rowId),
              },
              { tone: p.rowTone?.(line.row) },
            );
            hairline(ui, box.x, box.y + box.h - 1, box.w);
            paintLeading(p, line, i, box, i === cursorLine);
          }
          const cells = (region: PlacedColumn<T>["region"]) => {
            placed.forEach((at, n) => {
              if (at.region !== region) return;
              const x = cellRect(first, n).x;
              if (x > v.x + v.w || x + at.w < v.x) return;
              for (let i = first; i < last; i++) {
                const line = lineAt(i);
                if (line.kind !== "row") continue;
                const box = cellRect(i, n);
                if (!(
                  editing?.key === line.key && editing.column === at.column.id
                ))
                  paintCell(
                    `${id}:${line.key}`,
                    line.row,
                    at.column,
                    box,
                    i === cursorLine,
                  );
                if (focused && i === cursorLine && n === cursorColumn)
                  drawGlassFocusRing(
                    ui,
                    { ...box, h: box.h - 1 },
                    { inset: 1 },
                  );
                paintEditState(line.key, at.column, box);
              }
            });
          };
          ui.scrollRegion(
            {
              x: v.x + edges.start,
              y: v.y,
              w: Math.max(0, v.w - edges.start - edges.end),
              h: v.h,
            },
            () => cells("middle"),
          );
          cells("start");
          cells("end");
          if (more) {
            const y = v.y + layout.height - top;
            drawSpinner(ui, v.x + 14, y + 10);
            boxText(
              ui,
              "Loading more",
              { x: v.x + 40, y, w: v.w - 50, h: more },
              14,
              colors.textSecondary,
            );
          }
          if (
            p.onEndReached &&
            !p.loadingMore &&
            last >= lines.list.length - 8 &&
            reportedEnd !== p.rows.length
          ) {
            reportedEnd = p.rows.length;
            p.onEndReached();
          }
        },
        { w: edges.total, h: layout.height + more },
      );
    // The header needs this frame's scroll position but comes first for Tab.
    const bodyHits = ui.hits.splice(mark);
    const inner = {
      x: r.x,
      y: r.y,
      w: lines.list.length ? area.viewport.w : r.w,
      h: HEADER,
    };
    paintHeader(p, inner);
    if (inner.w < r.w) {
      ui.ctx.fillStyle = alpha(colors.border, 0.16);
      ui.ctx.fillRect(r.x + inner.w, r.y, r.w - inner.w, HEADER);
    }
    ui.hits.push(...bodyHits);
    if (p.busy) {
      const t = (performance.now() / 1100) % 1;
      ui.ctx.fillStyle = colors.primary;
      ui.ctx.fillRect(r.x + t * r.w * 0.8, r.y + HEADER - 2, r.w * 0.2, 2);
      ui.invalidate();
    }
    // A line marks the edge that columns scroll under.
    const c = ui.ctx;
    const v = area.viewport;
    if (lines.list.length && edges.start > leadW && area.x > 0) {
      c.fillStyle = alpha(colors.primary, 0.5);
      c.fillRect(r.x + edges.start - 1, r.y, 1, HEADER + v.h);
    }
    if (lines.list.length && edges.end && area.x < area.limit.x) {
      c.fillStyle = alpha(colors.primary, 0.5);
      c.fillRect(r.x + v.w - edges.end, r.y, 1, HEADER + v.h);
    }
    if (showTotals) {
      const y = r.y + r.h - TOTALS;
      c.fillStyle = alpha(colors.border, 0.18);
      c.fillRect(r.x, y, r.w, TOTALS);
      c.fillStyle = alpha(colors.primary, 0.4);
      c.fillRect(r.x, y, r.w, 1);
      const total = (at: PlacedColumn<T>, n: number) => {
        if (!at.column.total) return;
        const box = cellRect(0, n);
        boxText(
          ui,
          totalOf(filtered.rows, at.column),
          { x: box.x + 10, y, w: box.w - 20, h: TOTALS },
          14,
          colors.text,
          "end",
        );
      };
      const w = Math.max(0, inner.w - edges.start - edges.end);
      ui.scrollRegion({ x: r.x + edges.start, y, w, h: TOTALS }, () =>
        placed.forEach((at, n) => at.region === "middle" && total(at, n)),
      );
      placed.forEach((at, n) => at.region !== "middle" && total(at, n));
      if (!placed[0]?.column.total)
        boxText(
          ui,
          "Total",
          { x: r.x + leadW + 10, y, w: (placed[0]?.w ?? 80) - 12, h: TOTALS },
          14,
          colors.primary,
        );
    }
  };

  // --- Cards ------------------------------------------------------------
  const cardFields = () =>
    placed.filter(
      (at, i) =>
        i > 0 &&
        at.column.card !== "badge" &&
        at.column.card !== "hidden" &&
        at.column.card !== "title",
    );
  const paintCards = (p: DataTableProps<T>, r: Rect) => {
    placed = placeColumns(columns, state, r.w).columns;
    const titleAt = placed.find((c) => c.column.card === "title") ?? placed[0];
    if (titleAt) placed = [titleAt, ...placed.filter((c) => c !== titleAt)];
    const fields = cardFields(),
      badge = placed.find((c) => c.column.card === "badge");
    const lead = leading(p);
    const rowOf = Math.ceil(fields.length / 2);
    const cardH = 42 + rowOf * 25 + 8;
    const shape = (w: number) => {
      const key = [lines.list, w, cardH, "cards", p.detail];
      if (same(laid, key)) return;
      const { list } = lines;
      layout = listLayout(
        list.length,
        w,
        (i) => {
          const line = list[i];
          return line.kind === "row"
            ? cardH
            : line.kind === "group"
              ? 40
              : p.detail!.height(line.row, w - 20);
        },
        cardGap,
      );
      laid = key;
    };
    const more = p.loadingMore ? 36 : 0;
    shape(r.w);
    if (layout.height + more > r.h + 0.5) shape(r.w - GUTTER);
    if (!focusable(cursorLine)) place(step(-1, 1));
    if (!lines.list.length) return emptyState(p, r);
    if (wantCursor) {
      wantCursor = false;
      reveal();
    }
    cards.draw(
      r,
      (view) => {
        const v = view.viewport,
          [first, last] = layout.range(cards.y, cards.y + v.h);
        const focused = ui.focus === cellsId && ui.keyboard;
        pushCursor(v);
        for (let i = first; i < last; i++) {
          const line = lineAt(i),
            at = layout.rect(i),
            box = { x: view.x, y: view.y + at.y, w: at.w, h: at.h };
          if (line.kind === "group") {
            groupControl(line, i, box, focused && i === cursorLine);
            continue;
          }
          if (line.kind === "detail") {
            ui.scrollRegion(box, () =>
              p.detail!.draw(line.row, {
                ...box,
                x: box.x + 10,
                w: box.w - 20,
              }),
            );
            continue;
          }
          const rowId = `${id}:${line.key}`;
          const off = disabled(line.row),
            isCursor = i === cursorLine;
          rowControl(line, i, box, () => cursorColumn);
          drawItemSurface(
            ui,
            box,
            {
              selected: p.selected?.has(line.key),
              hovered: !off && ui.hover === rowId,
              pressed: !off && isPressed(ui, rowId),
              disabled: off,
              focused: focused && isCursor,
            },
            { card: true, tone: p.rowTone?.(line.row) },
          );
          paintLeading(p, line, i, { ...box, h: 40 }, isCursor);
          const x =
            box.x +
            (lead.check + lead.expand ? lead.check + lead.expand + 2 : 4);
          let right = box.x + box.w - 6;
          if (badge) {
            const content = badge.column.cell?.(line.row).badge ?? {
              label: formatCell(badge.column, line.row),
            };
            const w = Math.min(badgeWidth(ui, content), box.w * 0.4);
            drawBadge(ui, right - w - 4, box.y + 11, content, {
              max: w,
              disabled: off,
            });
            right -= w + 8;
          }
          if (titleAt)
            paintCell(
              rowId,
              line.row,
              titleAt.column,
              { x, y: box.y + 3, w: right - x, h: 36 },
              isCursor,
              16,
            );
          hairline(ui, box.x + 10, box.y + 39, box.w - 20);
          fields.forEach((f, n) => {
            const w = (box.w - 14) / 2;
            const cell = {
              x: box.x + 5 + (n % 2) * (w + 4),
              y: box.y + 43 + Math.floor(n / 2) * 25,
              w,
              h: 25,
            };
            const actions = !!f.column.cell?.(line.row).actions;
            const label = actions
              ? 0
              : Math.min(w * 0.46, textWidth(ui, f.column.title, 13) + 4);
            boxText(
              ui,
              actions ? "" : f.column.title,
              { x: cell.x + 7, y: cell.y, w: label, h: 25 },
              13,
              colors.textMuted,
            );
            const value = { ...cell, x: cell.x + label, w: w - label };
            const editor = editorOf(line.row, f.column);
            const open =
              editing?.key === line.key && editing.column === f.column.id;
            if (!open)
              paintCell(rowId, line.row, f.column, value, isCursor, 14, "end");
            if (editor && !open) {
              const editId = `${rowId}/edit-${f.column.id}`;
              drawEditMark(
                value,
                editId,
                f.column.title,
                () => {
                  place(i, placed.indexOf(f));
                  beginCardEdit(value);
                },
                isCursor,
              );
            }
            paintEditState(line.key, f.column, {
              ...value,
              y: value.y - 3,
              h: 30,
            });
          });
        }
        if (more) {
          const y = view.y + layout.height;
          drawSpinner(ui, v.x + 14, y + 12);
          boxText(
            ui,
            "Loading more",
            { x: v.x + 40, y, w: v.w - 50, h: 40 },
            14,
            colors.textSecondary,
          );
        }
        if (
          p.onEndReached &&
          !p.loadingMore &&
          last >= lines.list.length - 4 &&
          reportedEnd !== p.rows.length
        ) {
          reportedEnd = p.rows.length;
          p.onEndReached();
        }
      },
      { h: layout.height + more },
    );
  };
  /** An editable card value is underlined, and opens its editor when pressed. */
  const drawEditMark = (
    r: Rect,
    editId: string,
    label: string,
    run: () => void,
    tab: boolean,
  ) => {
    const c = ui.ctx;
    c.fillStyle = alpha(colors.primary, ui.hover === editId ? 0.9 : 0.35);
    c.fillRect(r.x + 10, r.y + r.h - 3, r.w - 20, 1);
    if (ui.focus === editId && ui.keyboard)
      drawGlassFocusRing(ui, r, { inset: 0 });
    pushControl(ui, {
      id: editId,
      label: `Edit ${label}`,
      rect: r,
      skipTab: !tab,
      action: run,
    });
  };
  const beginCardEdit = (at: Rect) => {
    const line = lineAt(cursorLine),
      column = placed[cursorColumn]?.column;
    if (line?.kind !== "row" || !column) return;
    if (column.edit?.kind !== "select") return void beginEdit();
    const { options: choices } = column.edit;
    const value = column.value(line.row);
    menu.open(at, () =>
      choices.map((o) => ({
        id: o.value,
        label: o.label,
        glyph: o.value === value ? ("check" as const) : undefined,
        run: () => {
          if (o.value !== value) save(line.row, column, o.value);
        },
      })),
    );
  };

  const emptyState = (p: DataTableProps<T>, r: Rect) => {
    if (p.status) {
      if (p.status.kind === "loading") {
        const h = asCards ? 80 : rowHeights[state.density];
        ui.scrollRegion(r, () => {
          for (let i = 0; i * h < r.h; i++) {
            if (asCards || !placed.length)
              drawPlaceholder(
                ui,
                { x: r.x + 10, y: r.y + i * h, w: r.w - 20, h },
                i,
              );
            else
              placed.forEach((at, n) =>
                drawPlaceholder(
                  ui,
                  { x: r.x + at.x + 10, y: r.y + i * h, w: at.w - 20, h },
                  i * 3 + n,
                ),
              );
            hairline(ui, r.x, r.y + (i + 1) * h - 1, r.w);
          }
        });
      }
      return drawStatusMessage(ui, id, r, p.status);
    }
    const narrowed = !!state.query || state.filters.length > 0;
    drawStatusMessage(
      ui,
      id,
      r,
      narrowed && p.rows.length
        ? {
            kind: "empty",
            title: state.query
              ? `No matches for "${state.query}"`
              : "No rows match these filters",
            action: {
              label: state.query ? "Clear search" : "Clear filters",
              run: () => query(state.query ? { query: "" } : { filters: [] }),
            },
          }
        : { kind: "empty", title: p.empty ?? "No rows" },
    );
  };
  const barProps = (p: DataTableProps<T>) => ({
    fields: filterFields(p),
    filters: state.filters,
    onFilters: (filters: TableState["filters"]) => query({ filters }),
    query: state.query,
    onQuery: (text: string) => query({ query: text }),
    placeholder: `Search ${options.label.toLowerCase()}`,
    count:
      p.rows.length === filtered.rows.length
        ? p.rows.length.toLocaleString("en-AU")
        : `${filtered.rows.length.toLocaleString("en-AU")} of ${p.rows.length.toLocaleString("en-AU")}`,
  });

  function draw(r: Rect, p: DataTableProps<T>) {
    props = p;
    asCards = r.w < (options.cardsBelow ?? 560);
    const { page, pages } = prepare(p);
    // Follow the cursor row when sorting or new data moves it.
    if (lineAt(cursorLine)?.key !== cursorKey) {
      const at = lines.list.findIndex((l) => l.key === cursorKey);
      if (at >= 0) cursorLine = at;
      else place(clamp(cursorLine, 0, Math.max(0, lines.list.length - 1)));
    }
    if (editing?.live && ui.focus !== editorId && !commit(false))
      editing = undefined;
    nav.hint =
      "Arrow keys move" +
      (p.onEdit ? ". Enter edits" : p.onActivate ? ". Enter opens" : "") +
      (p.onSelect ? ". Space selects" : "") +
      (p.detail ? ". Shift and Enter shows details" : "");
    let y = r.y;
    if (p.toolbar !== false) {
      const button = targetSize(ui, 34);
      const reserve = asCards ? 0 : button + 8;
      const used = filterBar.draw(
        { x: r.x, y, w: r.w },
        { ...barProps(p), reserve },
      );
      if (!asCards) {
        const box = { x: r.x + r.w - button, y, w: button, h: button };
        ui.button(`${id}-view`, "", box, () => viewMenu(box), {
          variant: "secondary",
          description: "Columns and density",
        });
        ui.onButton(() =>
          drawGlyph(
            ui,
            { x: box.x + 9, y: box.y + 9, w: box.w - 18, h: box.h - 18 },
            "columns",
            colors.primary,
          ),
        );
      }
      y += used + 10;
      if (asCards) {
        const sortable = columns.filter((c) => c.sortable !== false);
        const sort = state.sort[0];
        const h = targetSize(ui, 34);
        ui.select(
          `${id}-sort`,
          "Sort by",
          ["", ...sortable.map((c) => c.id)],
          sort?.column ?? "",
          { x: r.x, y, w: r.w - h - 6, h },
          (column) =>
            query({
              sort: column
                ? [{ column, descending: sort?.descending ?? false }]
                : [],
            }),
          {
            format: (c) =>
              c ? `Sort by ${byId.get(c)?.title ?? c}` : "Original order",
          },
        );
        const box = { x: r.x + r.w - h, y, w: h, h };
        drawGlyphButton(
          ui,
          `${id}-direction`,
          sort?.descending ? "down" : "up",
          sort?.descending ? "Sorted descending" : "Sorted ascending",
          box,
          () => {
            if (sort)
              query({ sort: [{ ...sort, descending: !sort.descending }] });
          },
          { framed: true, disabled: !sort },
        );
        y += h + 10;
      }
    }
    const pager = p.pageSize ? targetSize(ui, 32) + 8 : 0;
    const body = {
      x: r.x,
      y,
      w: r.w,
      h: Math.max(0, r.y + r.h - y - pager),
    };
    if (asCards) paintCards(p, body);
    else paintTable(p, body);
    if (pager)
      drawPagination(
        ui,
        `${id}-pages`,
        { x: r.x, y: r.y + r.h - pager + 8, w: r.w, h: pager - 8 },
        {
          page,
          pages,
          total: sorted.rows.length,
          pageSize: p.pageSize,
          onPage: (next) => {
            update({ page: next });
            area.scrollTo({ y: 0 });
            cards.scrollTo({ y: 0 });
          },
        },
      );
    menu.draw();
  }
  return {
    draw,
    area,
    get state() {
      return state;
    },
    /** Change the arrangement from outside, for example to restore a saved one. */
    setState: query,
    /** Rows after search, filters and sorting. */
    rows: () => sorted.rows,
    get cursor() {
      return { row: cursorKey, column: placed[cursorColumn]?.column.id };
    },
    /** Put the cursor on a row and scroll to it. */
    reveal(key: string) {
      const at = lines.list.findIndex((l) => l.key === key);
      if (at < 0) return false;
      place(at);
      wantCursor = true;
      ui.invalidate();
      return true;
    },
    focus: () => focusCells(),
  };
}
export type DataTable<T> = ReturnType<typeof createDataTable<T>>;
