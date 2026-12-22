import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { isPressed, pushControl } from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawDataIcon,
  drawGlyph,
  drawItemSurface,
  drawLevel,
  drawPlaceholder,
  hairline,
  textWidth,
  toneColor,
  type DataIcon,
  type DataTone,
} from "./paint";

export interface Fact {
  readonly label: string;
  /** Undefined shows a dash. */
  readonly value?: string | number;
  readonly tone?: DataTone;
  readonly icon?: DataIcon;
}
interface FactListOptions {
  readonly columns?: number;
  readonly size?: number;
  readonly divided?: boolean;
}
/** Rows of measured cells, so that a list can be sized without painting it. */
function layoutFacts(
  ui: CanvasUI,
  width: number,
  facts: readonly Fact[],
  options: FactListOptions,
) {
  const size = options.size ?? 14,
    gap = 22;
  const columns = Math.max(
    1,
    Math.min(options.columns ?? 1, Math.floor((width + gap) / (150 + gap))),
  );
  const w = (width - gap * (columns - 1)) / columns;
  const rows = [];
  for (let i = 0; i < facts.length; i += columns) {
    const cells = facts.slice(i, i + columns).map((fact, n) => {
      const text = fact.value === undefined ? "—" : String(fact.value);
      const icon = fact.icon ? size + 9 : 0;
      const label = Math.min(
        w * 0.55,
        textWidth(ui, fact.label, size) + 12 + icon,
      );
      const lines =
        textWidth(ui, text, size) <= w - label
          ? [text]
          : ui.wrap(text, w - label, size).map((l) => l.trimEnd());
      return { fact, lines, label, icon, x: n * (w + gap) };
    });
    const height = Math.max(
      size + 12,
      ...cells.map((cell) => cell.lines.length * (size + 4) + 8),
    );
    rows.push({ cells, height });
  }
  return { rows, w, size };
}
/** The height `drawFactList` will use at this width. */
export const factListHeight = (
  ui: CanvasUI,
  width: number,
  facts: readonly Fact[],
  options: FactListOptions = {},
) =>
  layoutFacts(ui, width, facts, options).rows.reduce(
    (sum, row) => sum + row.height,
    0,
  );
/** Label and value pairs. Long values wrap. Returns the height used. */
export function drawFactList(
  ui: CanvasUI,
  r: Rect,
  facts: readonly Fact[],
  options: FactListOptions = {},
) {
  const { rows, w, size } = layoutFacts(ui, r.w, facts, options);
  const divided = options.divided !== false;
  let y = r.y;
  for (const row of rows) {
    for (const { fact, lines, label, icon, x: offset } of row.cells) {
      const x = r.x + offset;
      if (fact.icon)
        drawDataIcon(
          ui,
          { x, y: y + 5, w: size + 2, h: size + 2 },
          fact.icon,
          toneColor(fact.tone ?? "primary"),
        );
      ui.text(
        fact.label,
        x + icon,
        y + 6,
        size,
        colors.textSecondary,
        label - icon - 6,
      );
      lines.forEach((line, n) =>
        boxText(
          ui,
          line,
          { x: x + label, y: y + 6 + n * (size + 4), w: w - label, h: size },
          size,
          fact.value === undefined
            ? colors.textMuted
            : fact.tone
              ? toneColor(fact.tone)
              : colors.text,
          "end",
        ),
      );
      if (divided) hairline(ui, x, y + row.height - 1, w);
    }
    y += row.height;
  }
  return y - r.y;
}

export interface DetailTile {
  readonly label: string;
  readonly value?: string;
  readonly unit?: string;
  readonly detail?: string;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  /** Change since an earlier reading. The arrow follows the sign of `value`. */
  readonly delta?: {
    readonly text: string;
    readonly value: number;
    readonly tone?: DataTone;
  };
  readonly level?: number;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly onPress?: () => void;
}
/** One figure with its label, change and level. */
export function drawDetailTile(
  ui: CanvasUI,
  id: string,
  r: Rect,
  tile: DetailTile,
) {
  const hovered = !!tile.onPress && ui.hover === id;
  drawItemSurface(
    ui,
    r,
    {
      selected: tile.selected,
      hovered,
      pressed: isPressed(ui, id),
      focused: ui.focus === id && ui.keyboard,
    },
    { card: true },
  );
  const x = r.x + 12,
    w = r.w - 24;
  const icon = tile.icon && r.w >= 90 ? 22 : 0;
  if (tile.icon && icon)
    drawDataIcon(
      ui,
      { x, y: r.y + 10, w: 16, h: 16 },
      tile.icon,
      toneColor(tile.tone ?? "primary"),
    );
  boxText(
    ui,
    tile.label,
    { x: x + icon, y: r.y + 9, w: w - icon, h: 18 },
    13,
    colors.textSecondary,
  );
  if (tile.loading) {
    drawPlaceholder(ui, { x, y: r.y + 32, w, h: 24 }, 3);
  } else {
    const value = tile.value ?? "—";
    const size = r.h >= 72 ? 24 : 20;
    const vw = Math.min(w, textWidth(ui, value, size));
    boxText(
      ui,
      value,
      { x, y: r.y + 30, w, h: size },
      size,
      tile.value === undefined
        ? colors.textMuted
        : tile.tone
          ? toneColor(tile.tone)
          : colors.text,
    );
    if (tile.unit)
      ui.text(
        tile.unit,
        x + vw + 5,
        r.y + 30 + size - 15,
        13,
        colors.textMuted,
        Math.max(0, w - vw - 5),
      );
    if (tile.delta) {
      const tone = toneColor(tile.delta.tone ?? "neutral");
      const dw = Math.min(w * 0.45, textWidth(ui, tile.delta.text, 13) + 16);
      if (w - vw - (tile.unit ? 30 : 6) > dw) {
        const at = { x: x + w - dw, y: r.y + 30, w: dw, h: size };
        if (tile.delta.value)
          drawGlyph(
            ui,
            { x: at.x, y: at.y, w: 12, h: at.h },
            tile.delta.value > 0 ? "up" : "down",
            tone,
          );
        boxText(ui, tile.delta.text, at, 13, tone, "end");
      }
    }
  }
  if (tile.detail && r.h >= 78)
    boxText(
      ui,
      tile.detail,
      { x, y: r.y + 58, w, h: 16 },
      12,
      colors.textMuted,
    );
  if (tile.level !== undefined)
    drawLevel(
      ui,
      { x, y: r.y + r.h - 10, w, h: 4 },
      tile.level,
      tile.tone ?? "primary",
    );
  if (tile.onPress)
    pushControl(ui, {
      id,
      label: tile.label,
      rect: r,
      a11y: {
        role: "card",
        label: tile.label,
        valueText: `${tile.value ?? "no reading"} ${tile.unit ?? ""}`.trim(),
        selected: tile.selected,
      },
      action: tile.onPress,
    });
}

/** Soft well behind grouped facts or text. */
export function drawWell(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.save();
  c.fillStyle = alpha(colors.input, 0.7);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = alpha(colors.border, 0.35);
  c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  c.restore();
}
