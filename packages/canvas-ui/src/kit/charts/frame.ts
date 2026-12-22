import { drawGlassFocusRing } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import {
  alpha,
  chartInk,
  drawMarker,
  drawToneGlyph,
  NO_DASH,
  toneColor,
  type MarkerShape,
} from "./colors";

export type ChartState = "ready" | "loading" | "empty" | "error";
export interface ChartBase {
  /** Accessible name: what is plotted, for what, over when. */
  readonly label: string;
  /** Visible heading. Leave out when the panel already names the chart. */
  readonly title?: string;
  readonly state?: ChartState;
  readonly emptyText?: string;
  readonly errorText?: string;
  /** Shown as a button with the error. */
  readonly retry?: () => void;
  /** Newer data is on its way: keep the last picture, dimmed. */
  readonly stale?: boolean;
  /** False hides the button that swaps the chart for its values as a table. */
  readonly table?: boolean;
  /** False hides the legend, for example when a parent draws a shared one. */
  readonly legend?: boolean;
  readonly reducedMotion?: boolean;
  /** Enter, Space or a click on a mark. */
  readonly activate?: (index: number) => void;
}

export interface LegendItem {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly dash?: readonly number[];
  readonly marker?: MarkerShape;
  /** `line` draws the stroke and marker, `box` a filled swatch. */
  readonly swatch?: "line" | "box" | "candle";
  readonly value?: string;
}
export interface TipRow {
  readonly label: string;
  readonly value: string;
  readonly color?: string;
  readonly dash?: readonly number[];
  readonly marker?: MarkerShape;
  readonly box?: boolean;
}
export interface Tip {
  readonly title?: string;
  readonly rows: readonly TipRow[];
  readonly note?: string;
}
export interface TableModel {
  readonly columns: readonly string[];
  readonly rows: number;
  readonly cell: (row: number, column: number) => string;
}

/** Marks the pointer or keyboard can read one at a time. */
export interface Track {
  readonly count: number;
  /** Mark under a point, or -1. */
  readonly pick: (x: number, y: number) => number;
  /** Next mark for an arrow, Home or End key. Return -1 to leave the key alone. */
  readonly move: (index: number, key: string, fast: boolean) => number;
  /** First mark to read when focus arrives. */
  readonly start?: number;
  /** Live data: a reader on the newest mark stays on the newest mark. */
  readonly follow?: boolean;
  /** One mark in words. */
  readonly speak: (index: number) => string;
  readonly hint?: string;
  readonly activate?: (index: number) => void;
  /** Extra keys, tried before the reading keys. */
  readonly key?: (event: CanvasKey, index: number) => boolean;
  readonly wheel?: (dy: number, dx: number) => boolean;
  readonly press?: () => void;
  readonly drag?: (dx: number, dy: number) => void;
  readonly drop?: () => void;
  readonly cancel?: () => void;
}

/** Previous and next in reading order, for marks without a useful layout. */
export function sequentialMove(count: number) {
  return (index: number, key: string, fast: boolean) => {
    const step = fast ? 10 : 1;
    switch (key) {
      case "ArrowRight":
      case "ArrowDown":
        return Math.min(count - 1, index + step);
      case "ArrowLeft":
      case "ArrowUp":
        return Math.max(0, index - step);
      case "Home":
        return 0;
      case "End":
        return count - 1;
      default:
        return -1;
    }
  };
}
/** Nearest mark in the pressed direction, by centre. */
export function spatialMove(
  count: number,
  centre: (index: number) => readonly [number, number],
) {
  const ends = sequentialMove(count);
  return (index: number, key: string) => {
    if (key === "Home" || key === "End") return ends(index, key, false);
    const dx = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0,
      dy = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    if (!dx && !dy) return -1;
    const [x, y] = centre(index);
    let best = index,
      cost = Infinity;
    for (let i = 0; i < count; i++) {
      if (i === index) continue;
      const [px, py] = centre(i);
      const along = (px - x) * dx + (py - y) * dy;
      if (along < 0.5) continue;
      const across = Math.abs((px - x) * dy) + Math.abs((py - y) * dx);
      const d = along + across * 2.5;
      if (d < cost) {
        cost = d;
        best = i;
      }
    }
    return best;
  };
}

const textWidth = (ui: CanvasUI, text: string, size: number) =>
  ui.measureWidth(canvasFont(size), text);
export { textWidth };
export const isTouch = (ui: CanvasUI) => ui.pointerType === "touch";
/** Text drawn with an alignment. `ui.text` itself leaves alignment alone. */
export function label(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign = "left",
  width?: number,
) {
  const c = ui.ctx;
  c.textAlign = align;
  ui.text(text, x, y, size, color, width);
  c.textAlign = "left";
}
/** Uppercase, spaced section title in the style of the character screen. */
export function drawHeading(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  width: number,
  color: string = chartInk.focus,
) {
  const c = ui.ctx;
  c.save();
  if ("letterSpacing" in c) c.letterSpacing = "1.2px";
  // Spacing is not in the cached width, so leave room for it.
  ui.text(text.toUpperCase(), x, y, 14, color, width / 1.16);
  c.restore();
}

export function drawSwatch(
  ui: CanvasUI,
  item: Pick<LegendItem, "color" | "dash" | "marker" | "swatch">,
  x: number,
  y: number,
  width = 22,
) {
  const c = ui.ctx;
  if (item.swatch === "candle") {
    // One rising and one falling, as the plot draws them.
    c.fillStyle = toneColor.good;
    c.fillRect(x + 2, y - 7, 1, 14);
    c.fillRect(x, y - 4, 5, 8);
    c.fillStyle = chartInk.surface;
    c.fillRect(x + 1, y - 3, 3, 6);
    c.fillStyle = toneColor.critical;
    c.fillRect(x + 10, y - 7, 1, 14);
    c.fillRect(x + 8, y - 4, 5, 8);
    return;
  }
  if (item.swatch === "box") {
    if (item.marker) drawMarker(c, item.marker, x + 6, y, 5, item.color, null);
    else {
      c.fillStyle = item.color;
      c.fillRect(x, y - 5, 10, 10);
    }
    return;
  }
  c.strokeStyle = item.color;
  c.lineWidth = 2;
  c.setLineDash((item.dash as number[] | undefined) ?? []);
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x + width, y);
  c.stroke();
  c.setLineDash(NO_DASH as number[]);
  if (item.marker)
    drawMarker(c, item.marker, x + width / 2, y, 3.6, item.color, null);
}

/** Values beside a mark. Never takes input and never leaves the screen. */
export function drawTip(
  ui: CanvasUI,
  id: string,
  at: { x: number; y: number },
  tip: Tip,
  /** `span`: width of the mark that ends at `at.x`, kept clear on both sides. */
  options: { above?: boolean; span?: number } = {},
) {
  const limit = 12;
  const span = options.span ?? 0;
  const rows = tip.rows.slice(0, limit);
  const more = tip.rows.length - rows.length;
  const swatches = rows.some((r) => r.color);
  const inset = swatches ? 24 : 0;
  let left = 0,
    right = 0;
  for (const row of rows) {
    left = Math.max(left, textWidth(ui, row.label, 13));
    right = Math.max(right, textWidth(ui, row.value, 14));
  }
  const noteWidth = tip.note ? textWidth(ui, tip.note, 12) : 0;
  const w = Math.min(
    ui.width - 16,
    300,
    22 +
      Math.max(
        inset + left + (left ? 18 : 0) + right,
        tip.title ? textWidth(ui, tip.title, 13) : 0,
        noteWidth,
      ),
  );
  const h =
    14 +
    (tip.title ? 19 : 0) +
    (rows.length + (more > 0 ? 1 : 0)) * 18 +
    (tip.note ? 17 : 0);
  // Keep clear of the finger on touch, and of the cursor otherwise.
  const above = options.above || isTouch(ui);
  let x = above ? at.x - span / 2 - w / 2 : at.x + 16,
    y = above ? at.y - h - 22 : at.y - h / 2;
  if (!above && x + w > ui.width - 8) x = at.x - span - w - 16;
  x = Math.max(8, Math.min(ui.width - w - 8, x));
  if (above && y < 8) y = at.y + 26;
  y = Math.max(8, Math.min(ui.height - h - 8, y));
  const rect = { x, y, w, h };
  ui.overlay({
    id: `${id}-tip`,
    rect,
    capture: false,
    dismiss: () => {},
    draw: () => {
      // Panels are translucent; marks showing through would hide the numbers.
      ui.ctx.fillStyle = alpha(chartInk.dark, 0.86);
      ui.ctx.fillRect(x + 8, y + 1, w - 16, h - 2);
      ui.ctx.fillRect(x + 1, y + 8, w - 2, h - 16);
      ui.panel(rect);
      let line = y + 8;
      if (tip.title) {
        label(ui, tip.title, x + 11, line, 13, chartInk.label, "left", w - 22);
        line += 19;
      }
      const value = Math.min(right, (w - 22) * 0.6);
      for (const row of rows) {
        if (row.color)
          drawSwatch(
            ui,
            {
              color: row.color,
              dash: row.dash,
              marker: row.marker,
              swatch: row.box ? "box" : "line",
            },
            x + 11,
            line + 7,
            15,
          );
        label(
          ui,
          row.label,
          x + 11 + inset,
          line,
          13,
          chartInk.label,
          "left",
          w - 22 - inset - value - 10,
        );
        label(
          ui,
          row.value,
          x + w - 11,
          line - 1,
          14,
          chartInk.text,
          "right",
          value + 1,
        );
        line += 18;
      }
      if (more > 0) {
        label(
          ui,
          `${more} more in the table`,
          x + 11,
          line,
          12,
          chartInk.muted,
        );
        line += 18;
      }
      if (tip.note)
        label(ui, tip.note, x + 11, line, 12, chartInk.muted, "left", w - 22);
    },
  });
}

/** Shared chart parts: heading, legend, table view, load and error states, and
 * reading marks by pointer, touch, keyboard or controller. */
export function createChartShell(ui: CanvasUI, id: string) {
  const plotId = `${id}-plot`;
  const hidden = new Set<string>();
  let table = false,
    row = 0,
    column = 0,
    scroll = 0;
  let cursor = -1;
  let source: "pointer" | "key" = "pointer";
  let seen = { x: -1, y: -1 };
  let dragged = 0;
  let marks = 0;

  const drawLegend = (
    items: readonly LegendItem[],
    r: Rect,
    toggles: boolean,
    draw: boolean,
  ) => {
    const touch = isTouch(ui) && toggles;
    const height = touch ? 44 : 24;
    const maxRows = Math.max(1, Math.min(3, Math.floor((r.h * 0.34) / height)));
    let x = r.x,
      line = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const off = hidden.has(item.key);
      const lead =
        item.swatch === "box" ? 17 : item.swatch === "candle" ? 21 : 30;
      const value = item.value ? textWidth(ui, item.value, 13) + 7 : 0;
      const w = Math.min(
        r.w,
        lead + textWidth(ui, item.label, 13) + value + (toggles ? 14 : 12),
      );
      if (x > r.x && x + w > r.x + r.w) {
        if (line + 1 >= maxRows) {
          if (draw)
            label(
              ui,
              `+${items.length - i}`,
              Math.min(x + 2, r.x + r.w - 22),
              r.y + line * height + (height - 13) / 2,
              13,
              chartInk.muted,
            );
          break;
        }
        line++;
        x = r.x;
      }
      if (draw) {
        const box = { x, y: r.y + line * height, w: w - 4, h: height };
        const key = `${id}-legend-${item.key}`;
        const mid = box.y + height / 2;
        const c = ui.ctx;
        if (toggles && ui.hover === key) {
          c.fillStyle = alpha(chartInk.axis, 0.28);
          c.fillRect(box.x, mid - 11, box.w, 22);
        }
        c.globalAlpha = off ? 0.35 : 1;
        drawSwatch(ui, item, x + 3, mid);
        c.globalAlpha = 1;
        const text = off ? chartInk.muted : chartInk.text;
        const room = w - lead - (toggles ? 10 : 8) - value;
        label(ui, item.label, x + lead, mid - 7, 13, text, "left", room);
        if (item.value)
          label(
            ui,
            item.value,
            box.x + box.w - 6,
            mid - 7,
            13,
            chartInk.label,
            "right",
          );
        if (off) {
          // Struck through, so a hidden series does not depend on dimming.
          c.fillStyle = chartInk.label;
          c.fillRect(
            x + lead,
            mid,
            Math.min(room, textWidth(ui, item.label, 13)),
            1,
          );
        }
        if (toggles) {
          ui.hits.push({
            id: key,
            label: item.label,
            rect: box,
            a11y: {
              role: "toggle",
              label: item.label,
              checked: !off,
              description: "Shift selects it alone",
            },
            action: (event) => {
              const only = () => {
                for (const other of items)
                  if (other.key !== item.key) hidden.add(other.key);
                hidden.delete(item.key);
              };
              const shown = items.filter((o) => !hidden.has(o.key));
              if (event?.shiftKey)
                shown.length === 1 && !off ? hidden.clear() : only();
              else if (off) hidden.delete(item.key);
              // Hiding the last one would leave an empty plot: show all again.
              else if (shown.length === 1) hidden.clear();
              else hidden.add(item.key);
              ui.invalidate();
            },
          });
          if (ui.focus === key && ui.inputModality !== "pointer")
            drawGlassFocusRing(
              ui,
              { ...box, y: mid - 12, h: 24 },
              { inset: 0 },
            );
        }
      }
      x += w;
    }
    return (line + 1) * height;
  };

  const drawTable = (r: Rect, model: TableModel, name: string) => {
    const line = isTouch(ui) ? 32 : 22;
    const body = { ...r, y: r.y + 24, h: Math.max(0, r.h - 24) };
    const first = Math.min(r.w * 0.45, 170);
    const others = model.columns.length - 1;
    const fit = Math.max(1, Math.min(others, Math.floor((r.w - first) / 78)));
    const w = (r.w - first) / fit;
    column = Math.max(0, Math.min(others - fit, column));
    row = Math.max(0, Math.min(model.rows - 1, row));
    const limit = Math.max(0, model.rows * line - body.h);
    const reveal = () => {
      scroll = Math.min(
        row * line,
        Math.max(scroll, (row + 1) * line - body.h),
      );
    };
    scroll = Math.max(0, Math.min(limit, scroll));
    const c = ui.ctx;
    const focused =
      ui.focus === `${id}-table` && ui.inputModality !== "pointer";
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    c.fillStyle = chartInk.track;
    c.fillRect(r.x, r.y, r.w, 23);
    const cells = (
      y: number,
      value: (i: number) => string,
      tones: string[],
    ) => {
      label(ui, value(0), r.x + 8, y, 13, tones[0], "left", first - 12);
      for (let i = 0; i < fit; i++)
        label(
          ui,
          value(1 + column + i),
          r.x + first + w * (i + 1) - 8,
          y,
          13,
          tones[1],
          "right",
          w - 10,
        );
    };
    cells(r.y + 5, (i) => model.columns[i] ?? "", [
      chartInk.label,
      chartInk.label,
    ]);
    c.beginPath();
    c.rect(body.x, body.y, body.w, body.h);
    c.clip();
    const from = Math.floor(scroll / line);
    for (let i = from; i < model.rows; i++) {
      const y = body.y + i * line - scroll;
      if (y > body.y + body.h) break;
      if (i % 2 || (focused && i === row)) {
        c.fillStyle = alpha(chartInk.track, focused && i === row ? 0.95 : 0.4);
        c.fillRect(r.x, y, r.w, line);
      }
      if (focused && i === row) {
        c.fillStyle = chartInk.focus;
        c.fillRect(r.x, y, 3, line);
      }
      cells(y + (line - 13) / 2, (k) => model.cell(i, k), [
        chartInk.text,
        chartInk.text,
      ]);
    }
    if (limit > 0) {
      const thumb = Math.max(18, (body.h * body.h) / (limit + body.h));
      c.fillStyle = chartInk.axis;
      c.fillRect(
        r.x + r.w - 3,
        body.y + (scroll / limit) * (body.h - thumb),
        3,
        thumb,
      );
    }
    c.restore();
    if (focused) drawGlassFocusRing(ui, r, { inset: 0 });
    const spoken = model.rows
      ? model.columns.map((k, i) => `${k} ${model.cell(row, i)}`).join(", ")
      : "No rows";
    ui.hits.push({
      id: `${id}-table`,
      label: name,
      rect: r,
      a11y: { role: "region", label: `${name}, table`, valueText: spoken },
      action: () => {},
      key: (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return false;
        const page = Math.max(1, Math.floor(body.h / line) - 1);
        const to: Record<string, number> = {
          ArrowDown: row + 1,
          ArrowUp: row - 1,
          PageDown: row + page,
          PageUp: row - page,
          Home: 0,
          End: model.rows - 1,
        };
        if (e.key in to) {
          row = Math.max(0, Math.min(model.rows - 1, to[e.key]));
          reveal();
          return true;
        }
        if (others > fit && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          column += e.key === "ArrowLeft" ? -1 : 1;
          return true;
        }
        return false;
      },
      wheel: (dy, dx) => {
        const before = scroll;
        scroll = Math.max(0, Math.min(limit, scroll + dy));
        if (Math.abs(dx) > 20 && others > fit) {
          column += Math.sign(dx);
          return true;
        }
        return scroll !== before;
      },
      drag: (_dx, dy) => {
        dragged += dy;
        scroll = Math.max(0, Math.min(limit, scroll - dy));
      },
      cancel: () => {
        dragged = 0;
      },
    });
  };

  const drawState = (r: Rect, base: ChartBase, state: ChartState) => {
    const c = ui.ctx;
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    c.strokeStyle = alpha(chartInk.axis, 0.16);
    c.lineWidth = 1;
    c.beginPath();
    for (let i = 0; i <= 4; i++) {
      const y = Math.round(r.y + (r.h - 1) * (i / 4)) + 0.5;
      c.moveTo(r.x, y);
      c.lineTo(r.x + r.w, y);
    }
    c.stroke();
    const y = r.y + r.h / 2;
    const middle = r.x + r.w / 2;
    if (state === "loading") {
      const phase = base.reducedMotion ? 0.5 : (performance.now() / 1500) % 1;
      const w = Math.max(40, r.w * 0.3);
      const x = r.x - w + (r.w + w) * phase;
      const sweep = c.createLinearGradient(x, 0, x + w, 0);
      sweep.addColorStop(0, alpha(chartInk.focus, 0));
      sweep.addColorStop(0.5, alpha(chartInk.focus, 0.16));
      sweep.addColorStop(1, alpha(chartInk.focus, 0));
      c.fillStyle = sweep;
      c.fillRect(x, r.y, w, r.h);
      if (!base.reducedMotion) ui.invalidate();
      if (r.h > 30)
        label(
          ui,
          "Loading",
          middle,
          y - 8,
          14,
          chartInk.label,
          "center",
          r.w - 12,
        );
    } else {
      const failed = state === "error";
      const text = failed
        ? (base.errorText ?? "The readings could not be loaded")
        : (base.emptyText ?? "No readings");
      const retry = failed && base.retry && r.h > 90;
      const top = y - (retry ? 34 : 8);
      const width = Math.min(r.w - 40, textWidth(ui, text, 14));
      drawToneGlyph(
        c,
        failed ? "critical" : "unknown",
        middle - width / 2 - 13,
        top + 7,
        13,
      );
      label(ui, text, middle + 3, top, 14, chartInk.label, "center", r.w - 36);
      if (retry)
        ui.button(
          `${id}-retry`,
          "Retry",
          { x: middle - 48, y: top + 26, w: 96, h: isTouch(ui) ? 44 : 32 },
          base.retry!,
          { variant: "secondary" },
        );
    }
    c.restore();
    if (state !== "error" || !base.retry)
      ui.hits.push({
        id: plotId,
        label: base.label,
        rect: r,
        skipTab: true,
        a11y: {
          role: "region",
          label: base.label,
          pending: state === "loading",
        },
      });
  };

  return {
    id,
    plotId,
    hidden,
    /** Keyboard position of the last mark read. */
    get cursor() {
      return cursor;
    },
    setCursor(index: number) {
      cursor = index;
      source = "key";
    },
    showTable(value: boolean) {
      table = value;
      ui.invalidate();
    },
    /** Lay out the parts around a plot, then draw it in what is left. */
    draw(
      r: Rect,
      base: ChartBase,
      parts: {
        legend?: readonly LegendItem[];
        /** Let legend entries hide their series. */
        toggles?: boolean;
        table?: () => TableModel;
        /** A labelled button beside the table switch, such as Reset zoom. */
        tool?: { id: string; label: string; run: () => void };
        plot: (box: Rect) => void;
      },
    ) {
      if (r.w < 24 || r.h < 16) return;
      const c = ui.ctx;
      const state = base.state ?? "ready";
      const roomy = r.h >= 130 && r.w >= 170;
      const touch = isTouch(ui);
      const row1 = touch && roomy ? 44 : 26;
      let right = r.x + r.w;
      let y = r.y;
      const switcher = roomy && base.table !== false && !!parts.table;
      const legend =
        roomy &&
        base.legend !== false &&
        parts.legend &&
        parts.legend.length > 1
          ? parts.legend
          : undefined;
      if (switcher) {
        const size = touch ? 44 : 26;
        right -= size;
        ui.button(
          `${id}-view`,
          "",
          { x: right, y, w: size, h: Math.min(size, row1) },
          () => {
            table = !table;
            row = scroll = 0;
            ui.invalidate();
          },
          {
            variant: "ghost",
            selected: table,
            disabled: state !== "ready",
            description: table ? "Show chart" : "Show values as a table",
            a11y: { role: "toggle" },
            icon: (_, q, s) => {
              c.fillStyle = s.disabled ? chartInk.muted : chartInk.text;
              const u = q.w / 14;
              for (let i = 0; i < 3; i++) {
                c.fillRect(q.x + u, q.y + u * (2 + i * 4), u * 3, u * 2);
                c.fillRect(
                  q.x + u * 5.5,
                  q.y + u * (2 + i * 4),
                  u * 7.5,
                  u * 2,
                );
              }
            },
          },
        );
        right -= 6;
      }
      if (parts.tool && roomy && state === "ready") {
        const w = textWidth(ui, parts.tool.label, 14) + 20;
        right -= w;
        ui.button(
          `${id}-${parts.tool.id}`,
          parts.tool.label,
          { x: right, y, w, h: row1 },
          parts.tool.run,
          { variant: "secondary" },
        );
        right -= 6;
      }
      if (base.title) {
        drawHeading(ui, base.title, r.x, y + (row1 - 15) / 2, right - r.x - 4);
        y += row1;
      }
      if (legend) {
        // Without a heading the legend shares the first row with the buttons.
        const width = (base.title ? r.x + r.w : right) - r.x;
        y += drawLegend(
          legend,
          { x: r.x, y, w: width, h: r.h },
          !!parts.toggles && state === "ready",
          true,
        );
      } else if (!base.title && (switcher || parts.tool)) y += row1;
      if (y > r.y) y += 4;
      const box = { x: r.x, y, w: r.w, h: r.y + r.h - y };
      if (state !== "ready") {
        drawState(box, base, state);
        return;
      }
      c.save();
      if (base.stale) c.globalAlpha = 0.45;
      if (table && switcher) drawTable(box, parts.table!(), base.label);
      else parts.plot(box);
      c.restore();
    },
    /** Register the plot's marks and return the one being read, or -1. */
    track(box: Rect, name: string, t: Track) {
      if (t.follow && cursor >= 0 && cursor === marks - 1) cursor = t.count - 1;
      marks = t.count;
      const p = ui.pointerPosition();
      if (p.x !== seen.x || p.y !== seen.y) {
        seen = { x: p.x, y: p.y };
        if (ui.hover === plotId) source = "pointer";
      }
      const over = ui.hover === plotId && source === "pointer";
      const focused = ui.focus === plotId && ui.inputModality !== "pointer";
      let index = -1;
      if (over) {
        index = t.count ? t.pick(p.x, p.y) : -1;
        if (index >= 0) cursor = index;
      } else if (focused && t.count) {
        if (cursor < 0 || cursor >= t.count) cursor = t.start ?? 0;
        index = cursor;
      }
      if (cursor >= t.count) cursor = -1;
      ui.hits.push({
        id: plotId,
        label: name,
        rect: box,
        a11y: {
          role: "region",
          label: name,
          valueText: index >= 0 ? t.speak(index) : undefined,
          description: t.hint ?? "Arrow keys read values",
        },
        press: t.press,
        drag: t.drag,
        drop: t.drop ? () => t.drop!() : undefined,
        cancel: t.cancel,
        wheel: t.wheel,
        action: (event) => {
          if (!t.activate) return;
          const at = event ? t.pick(event.x, event.y) : cursor;
          if (at >= 0) t.activate(at);
        },
        key: (e) => {
          if (e.ctrlKey || e.metaKey || e.altKey || !t.count) return false;
          if (t.key?.(e, cursor)) return true;
          if (e.key === "Enter" || e.key === " ") {
            if (!t.activate || cursor < 0) return true;
            if (!e.repeat) t.activate(cursor);
            return true;
          }
          const reading = cursor >= 0 && cursor < t.count;
          const from = reading ? cursor : (t.start ?? 0);
          const next = t.move(from, e.key, e.shiftKey);
          if (next < 0) return false;
          cursor = reading ? next : from;
          source = "key";
          return true;
        },
      });
      return index;
    },
    focusRing(box: Rect) {
      if (ui.focus === plotId && ui.inputModality !== "pointer")
        drawGlassFocusRing(ui, box, { inset: 0 });
    },
  };
}
export type ChartShell = ReturnType<typeof createChartShell>;
