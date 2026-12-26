import { drawGlassFocusRing } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";
import {
  clamp,
  isEnter,
  isSpace,
  keyboardOnly,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawGlyph,
  drawStatusMessage,
  hairline,
  selectedFill,
  type CollectionStatus,
} from "./paint";
import { createScrollArea } from "./scroll-area";

export type PivotTotal = "sum" | "count" | "average" | "min" | "max";
export interface PivotProps<T> {
  /** Pass a new array when records change. */
  readonly data: readonly T[];
  /** Grouping from outermost to innermost. */
  readonly rows: readonly {
    readonly label: string;
    readonly of: (item: T) => string;
  }[];
  readonly column: {
    readonly label: string;
    readonly of: (item: T) => string;
    /** Column order. Others follow by name. */
    readonly order?: readonly string[];
  };
  readonly measure: {
    readonly label: string;
    readonly of: (item: T) => number;
    readonly total?: PivotTotal;
    readonly format?: (value: number) => string;
  };
  /** Tint cells by their share of the largest one. */
  readonly heat?: boolean;
  readonly onOpen?: (cell: PivotCell<T>) => void;
  readonly status?: CollectionStatus;
}
export interface PivotCell<T> {
  /** Group names from the outermost in. Empty for the total row. */
  readonly path: readonly string[];
  /** Missing for the total column. */
  readonly column?: string;
  readonly value: number | undefined;
  readonly items: readonly T[];
}
export interface PivotNode<T> {
  readonly key: string;
  readonly path: readonly string[];
  readonly depth: number;
  readonly cells: ReadonlyMap<string, readonly T[]>;
  readonly items: readonly T[];
  readonly children: readonly PivotNode<T>[];
}

export function aggregate(
  values: readonly number[],
  how: PivotTotal = "sum",
): number | undefined {
  if (how === "count") return values.length;
  if (!values.length) return undefined;
  if (how === "min" || how === "max") {
    let best = values[0];
    for (const v of values)
      best = how === "min" ? Math.min(best, v) : Math.max(best, v);
    return best;
  }
  let sum = 0;
  for (const v of values) sum += v;
  return how === "average" ? sum / values.length : sum;
}

/** Group records into rows and columns. Totals always use the records, so an
 * average of a group is not an average of averages. */
export function pivot<T>(
  data: readonly T[],
  rows: readonly ((item: T) => string)[],
  column: (item: T) => string,
  order: readonly string[] = [],
): { columns: string[]; total: PivotNode<T> } {
  const seen = new Set<string>();
  const build = (
    items: readonly T[],
    path: readonly string[],
  ): PivotNode<T> => {
    const cells = new Map<string, T[]>();
    const groups = new Map<string, T[]>();
    const of = rows[path.length];
    const push = (map: Map<string, T[]>, key: string, item: T) => {
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    };
    for (const item of items) {
      const c = column(item);
      seen.add(c);
      push(cells, c, item);
      if (of) push(groups, of(item), item);
    }
    return {
      key: JSON.stringify(path),
      path,
      depth: path.length,
      cells,
      items,
      children: [...groups.keys()]
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .map((name) => build(groups.get(name)!, [...path, name])),
    };
  };
  const total = build(data, []);
  const rank = (name: string) => {
    const i = order.indexOf(name);
    return i < 0 ? order.length : i;
  };
  const columns = [...seen].sort(
    (a, b) =>
      rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }),
  );
  return { columns, total };
}

const HEAD = 34,
  CELL = 92;

/** Records summed by two or more fields, with groups that open. */
export function createPivotGrid<T>(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    /** Group keys open at the start, or all of them. */
    expanded?: "all" | "none";
    reducedMotion?: () => boolean;
  },
) {
  const area = createScrollArea(ui, id, {
    axis: "both",
    label: options.label,
    shade: false,
    reducedMotion: options.reducedMotion ?? prefersReducedMotion,
  });
  const focusId = `${id}-cells`;
  /** Groups changed from the starting state. */
  const flipped = new Set<string>();
  let cache:
    | {
        data: unknown;
        fields: string;
        columns: string[];
        total: PivotNode<T>;
        values: Map<string, number | undefined>;
        most: number;
      }
    | undefined;
  let rows: PivotNode<T>[] = [];
  /** Column -1 is the group's name; the last one is the total. */
  const cursor = { key: "", row: 0, column: -1 };
  let latest: PivotProps<T> | undefined;
  let geometry = { nameW: 0, w: 0, h: 0 };

  const isOpen = (node: PivotNode<T>) =>
    (options.expanded !== "none") !== flipped.has(node.key);
  const toggle = (node: PivotNode<T>) => {
    if (!node.children.length) return;
    if (!flipped.delete(node.key)) flipped.add(node.key);
    ui.invalidate();
  };
  const valueOf = (node: PivotNode<T>, column?: string) => {
    const key = `${node.key}|${column ?? ""}`;
    const { values } = cache!;
    if (values.has(key)) return values.get(key);
    const p = latest!;
    const items = column === undefined ? node.items : node.cells.get(column);
    const value = items
      ? aggregate(items.map(p.measure.of), p.measure.total)
      : undefined;
    values.set(key, value);
    return value;
  };
  const cellOf = (row: number, column: number): PivotCell<T> => {
    const node = rows[row],
      name = cache!.columns[column];
    return {
      path: node.path,
      column: name,
      value: valueOf(node, name),
      items: name === undefined ? node.items : (node.cells.get(name) ?? []),
    };
  };
  const place = (row: number, column: number) => {
    cursor.row = clamp(row, 0, rows.length - 1);
    cursor.column = clamp(column, -1, cache!.columns.length);
    cursor.key = rows[cursor.row]?.key ?? "";
    area.scrollIntoView(
      {
        x: Math.max(0, cursor.column) * geometry.w,
        y: cursor.row * geometry.h,
        w: geometry.w,
        h: geometry.h,
      },
      2,
    );
  };
  const open = () => {
    const node = rows[cursor.row];
    if (cursor.column < 0 && node?.children.length) toggle(node);
    else if (node) latest?.onOpen?.(cellOf(cursor.row, cursor.column));
  };
  const key = (e: CanvasKey): boolean => {
    if (!latest || !rows.length || e.ctrlKey || e.metaKey || e.altKey)
      return false;
    const go = (row: number, column: number) => {
      ui.keyboard = true;
      ui.focus = focusId;
      place(row, column);
      return true;
    };
    const node = rows[cursor.row];
    switch (e.key) {
      case "ArrowDown":
        return go(cursor.row + 1, cursor.column);
      case "ArrowUp":
        return go(cursor.row - 1, cursor.column);
      case "ArrowRight":
        // On a closed group the first press opens it.
        if (cursor.column < 0 && node.children.length && !isOpen(node)) {
          toggle(node);
          return true;
        }
        return go(cursor.row, cursor.column + 1);
      case "ArrowLeft":
        if (cursor.column < 0) {
          if (node.children.length && isOpen(node)) {
            toggle(node);
            return true;
          }
          const parent = rows.findIndex(
            (n) => n.key === JSON.stringify(node.path.slice(0, -1)),
          );
          return node.depth && parent >= 0 ? go(parent, -1) : false;
        }
        return go(cursor.row, cursor.column - 1);
      case "Home":
        return go(0, cursor.column);
      case "End":
        return go(rows.length - 1, cursor.column);
      case "PageDown":
      case "PageUp": {
        const page = Math.max(1, Math.floor(area.viewport.h / geometry.h) - 1);
        return go(
          cursor.row + (e.key === "PageDown" ? page : -page),
          cursor.column,
        );
      }
    }
    if (!ownsKeyboard(ui) || !(isEnter(e) || isSpace(e))) return false;
    if (!e.repeat) open();
    return true;
  };
  const grid: GridNavigation = {
    hint: "Arrow keys move. Enter opens",
    enter: () => {
      ui.focus = focusId;
      place(cursor.row, cursor.column);
    },
    key: () => false,
  };

  function draw(r: Rect, p: PivotProps<T>) {
    latest = p;
    if (p.status || !p.data.length) {
      drawStatusMessage(
        ui,
        id,
        r,
        p.status ?? { kind: "empty", title: "Nothing to summarise" },
      );
      return;
    }
    const fields = [
      ...p.rows.map((f) => f.label),
      p.column.label,
      p.measure.label,
      p.measure.total,
    ].join("|");
    if (cache?.data !== p.data || cache.fields !== fields) {
      cache = {
        data: p.data,
        fields,
        ...pivot(
          p.data,
          p.rows.map((f) => f.of),
          p.column.of,
          p.column.order,
        ),
        values: new Map(),
        most: 0,
      };
      // Innermost cells set the scale, so group totals do not wash it out.
      const visit = (node: PivotNode<T>) => {
        if (node.children.length) return node.children.forEach(visit);
        for (const column of cache!.columns)
          cache!.most = Math.max(cache!.most, valueOf(node, column) ?? 0);
      };
      visit(cache.total);
    }
    rows = [];
    const add = (node: PivotNode<T>) => {
      rows.push(node);
      if (isOpen(node)) node.children.forEach(add);
    };
    cache.total.children.forEach(add);
    rows.push(cache.total);
    const at = rows.findIndex((n) => n.key === cursor.key);
    if (at >= 0) cursor.row = at;
    else {
      cursor.row = clamp(cursor.row, 0, rows.length - 1);
      cursor.key = rows[cursor.row].key;
    }

    const c = ui.ctx,
      h = targetSize(ui, 32),
      nameW = clamp(r.w * 0.32, 110, 240);
    const count = cache.columns.length + 1;
    const box = {
      x: r.x + nameW,
      y: r.y + HEAD,
      w: r.w - nameW,
      h: r.h - HEAD,
    };
    const w = Math.max(CELL, (box.w - 12) / count);
    geometry = { nameW, w, h };
    const format =
      p.measure.format ??
      ((v: number) => v.toLocaleString("en-AU", { maximumFractionDigits: 1 }));
    const focused = ui.focus === focusId && ui.keyboard;
    const strong = (node: PivotNode<T>) =>
      node === cache!.total || node.children.length > 0;

    area.draw(
      box,
      (view) => {
        const v = view.viewport;
        const first = Math.max(0, Math.floor((v.y - view.y) / h)),
          last = Math.min(rows.length, Math.ceil((v.y + v.h - view.y) / h));
        const node = rows[cursor.row];
        const cell =
          cursor.column < 0 ? undefined : cellOf(cursor.row, cursor.column);
        const name = node.path.at(-1) ?? "Total";
        ui.hits.push({
          id: focusId,
          rect: keyboardOnly(v),
          label: name,
          grid,
          key,
          action: () => {},
          a11y: {
            role: "option",
            label: node.path.join(", ") || "Total",
            valueText: cell
              ? `${cell.column ?? "Total"}: ${cell.value === undefined ? "none" : format(cell.value)}`
              : `${p.measure.label}: ${format(valueOf(node) ?? 0)}`,
            expanded:
              node.children.length && node !== cache!.total
                ? isOpen(node)
                : undefined,
            position: { index: cursor.row, total: rows.length },
          },
        });
        for (let i = first; i < last; i++) {
          const row = rows[i],
            y = view.y + i * h;
          if (strong(row)) {
            c.fillStyle = alpha(
              colors.raised,
              row.depth || row === cache!.total ? 0.45 : 0.7,
            );
            c.fillRect(v.x, y, v.w, h);
          }
          for (let n = 0; n < count; n++) {
            const x = view.x + n * w;
            if (x + w < v.x || x > v.x + v.w) continue;
            const column = cache!.columns[n],
              value = valueOf(row, column),
              cellId = `${id}:${i}/${n}`,
              cellBox = { x, y, w, h };
            if (
              p.heat &&
              value &&
              column !== undefined &&
              !strong(row) &&
              cache!.most
            ) {
              c.fillStyle = alpha(
                colors.primary,
                0.05 + 0.32 * clamp(value / cache!.most, 0, 1),
              );
              c.fillRect(x + 1, y + 1, w - 2, h - 2);
            }
            if (ui.hover === cellId) {
              c.fillStyle = alpha(colors.primary, 0.14);
              c.fillRect(x, y, w, h);
            }
            boxText(
              ui,
              value === undefined ? "—" : format(value),
              { x: x + 4, y, w: w - 14, h },
              14,
              value === undefined
                ? colors.textMuted
                : strong(row) || column === undefined
                  ? colors.text
                  : colors.textSecondary,
              "end",
            );
            pushControl(ui, {
              id: cellId,
              label: `${row.path.join(", ") || "Total"}, ${column ?? "Total"}`,
              rect: cellBox,
              skipTab: true,
              key,
              action: () => {
                ui.focus = focusId;
                place(i, n);
                p.onOpen?.(cellOf(i, n));
              },
            });
            if (focused && cursor.row === i && cursor.column === n)
              drawGlassFocusRing(ui, cellBox, { inset: 1 });
          }
          hairline(ui, v.x, y + h - 1, v.w);
        }
      },
      { w: count * w, h: rows.length * h },
    );

    const v = area.viewport;
    // Names stay at the side, column headings at the top.
    ui.scrollRegion({ x: r.x, y: v.y, w: nameW, h: v.h }, () => {
      const first = Math.max(0, Math.floor(area.y / h)),
        last = Math.min(rows.length, Math.ceil((area.y + v.h) / h));
      for (let i = first; i < last; i++) {
        const row = rows[i],
          y = v.y - area.y + i * h,
          rowId = `${id}:${row.key}`,
          total = row === cache!.total;
        const box = { x: r.x, y, w: nameW, h };
        if (strong(row)) {
          c.fillStyle = alpha(colors.raised, row.depth || total ? 0.45 : 0.7);
          c.fillRect(box.x, y, nameW, h);
        }
        if (ui.hover === rowId && row.children.length) {
          c.fillStyle = alpha(colors.primary, 0.12);
          c.fillRect(box.x, y, nameW, h);
        }
        let x = r.x + 8 + Math.max(0, row.depth - 1) * 16;
        if (row.children.length && !total)
          drawGlyph(
            ui,
            { x, y, w: 12, h },
            isOpen(row) ? "down" : "right",
            colors.primary,
          );
        if (p.rows.length > 1 && !total) x += 18;
        boxText(
          ui,
          total ? "Total" : row.path.at(-1)!,
          { x, y, w: r.x + nameW - x - 6, h },
          15,
          strong(row) ? colors.text : colors.textSecondary,
        );
        hairline(ui, r.x, y + h - 1, nameW);
        pushControl(ui, {
          id: rowId,
          label: total ? "Total" : row.path.at(-1)!,
          rect: box,
          skipTab: true,
          key,
          wheel: (dy, dx) => area.scrollBy(dx, dy),
          action: () => {
            ui.focus = focusId;
            place(i, -1);
            if (!total) toggle(row);
          },
        });
        if (focused && cursor.row === i && cursor.column < 0)
          drawGlassFocusRing(ui, box, { inset: 1 });
      }
    });
    c.fillStyle = selectedFill();
    c.fillRect(r.x, r.y, r.w, HEAD);
    boxText(
      ui,
      p.rows.map((f) => f.label).join(" / "),
      { x: r.x + 8, y: r.y, w: nameW - 14, h: HEAD },
      14,
      colors.textSecondary,
    );
    c.save();
    c.beginPath();
    c.rect(v.x, r.y, v.w, HEAD);
    c.clip();
    for (let n = 0; n < count; n++) {
      const x = v.x - area.x + n * w;
      if (x + w < v.x || x > v.x + v.w) continue;
      boxText(
        ui,
        cache.columns[n] ?? "Total",
        { x: x + 4, y: r.y, w: w - 14, h: HEAD },
        14,
        cursor.column === n && focused ? colors.primary : colors.text,
        "end",
      );
    }
    c.restore();
    c.fillStyle = alpha(colors.primary, 0.5);
    c.fillRect(r.x, r.y + HEAD - 1, r.w, 1);
    c.fillStyle = alpha(colors.border, 0.6);
    c.fillRect(r.x + nameW - 1, r.y, 1, Math.min(r.h, HEAD + rows.length * h));
  }
  return {
    draw,
    area,
    focusId,
    get cursor() {
      return { path: rows[cursor.row]?.path, column: cursor.column };
    },
    setExpanded(path: readonly string[], value: boolean) {
      const node = { key: JSON.stringify(path) } as PivotNode<T>;
      if (isOpen(node) !== value && !flipped.delete(node.key))
        flipped.add(node.key);
      ui.invalidate();
    },
  };
}
