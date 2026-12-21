import { uiTheme } from "@sidereal/ui/theme";
import { contains, type Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "./icon";
import { alpha, drawText, textWidth, toneColor, type KitTone } from "./text";

export interface StatusItem {
  readonly id: string;
  readonly icon?: KitIcon;
  readonly label?: string;
  readonly value: string;
  readonly tone?: KitTone;
  /** Higher stays longer when the bar is narrow. */
  readonly priority?: number;
  readonly press?: () => void;
}
const itemWidth = (ui: CanvasUI, item: StatusItem) =>
  (item.icon ? 20 : 0) +
  (item.label ? textWidth(ui, item.label, 13) + 6 : 0) +
  textWidth(ui, item.value, 13);

/** One line of live facts along an edge. Drops the least important items when
 * there is no room rather than squeezing all of them. */
export function drawStatusBar(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly left?: readonly StatusItem[];
    readonly right?: readonly StatusItem[];
  },
) {
  const c = ui.ctx;
  c.save();
  c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.92);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = alpha(palette.line, 0.8);
  c.fillRect(r.x, r.y, r.w, 1);
  c.restore();
  const gap = 25;
  const sides = [options.left ?? [], options.right ?? []] as const;
  const kept = new Set<StatusItem>();
  let used = 16;
  for (const item of [...sides[0], ...sides[1]].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
  )) {
    const w = itemWidth(ui, item) + gap;
    if (used + w > r.w) break;
    used += w;
    kept.add(item);
  }
  const paint = (item: StatusItem, x: number, w: number, last: boolean) => {
    const id = "status-" + item.id;
    const active = item.press && (ui.hover === id || ui.focus === id);
    const y = r.y + (r.h - 13) / 2;
    const color = item.tone ? toneColor(item.tone) : palette.text;
    let at = x;
    if (active) {
      c.fillStyle = alpha(palette.line, 0.25);
      c.fillRect(x - 6, r.y + 2, w + 12, r.h - 3);
    }
    if (item.icon) {
      drawIcon(
        ui,
        { x: at, y: r.y + (r.h - 14) / 2, w: 14, h: 14 },
        item.icon,
        {
          color: item.tone ? color : palette.blue,
        },
      );
      at += 20;
    }
    if (item.label)
      at +=
        drawText(ui, item.label, at, y, { size: 13, color: palette.muted }) + 6;
    drawText(ui, item.value, at, y, { size: 13, color });
    if (!last) {
      c.fillStyle = alpha(palette.line, 0.5);
      c.fillRect(Math.round(x + w + gap / 2), r.y + 7, 1, r.h - 14);
    }
    if (item.press)
      ui.hits.push({
        id,
        rect: { x: x - 6, y: r.y, w: w + 12, h: r.h },
        label: [item.label, item.value].filter(Boolean).join(" "),
        action: item.press,
      });
  };
  const run = (items: readonly StatusItem[], start: number) => {
    let x = start;
    const list = items.filter((item) => kept.has(item));
    list.forEach((item, i) => {
      const w = itemWidth(ui, item);
      paint(item, x, w, i === list.length - 1);
      x += w + gap;
    });
  };
  run(sides[0], r.x + 12);
  const total = sides[1]
    .filter((item) => kept.has(item))
    .reduce((sum, item) => sum + itemWidth(ui, item) + gap, -gap);
  run(sides[1], r.x + r.w - 12 - total);
}

export interface TickerItem {
  readonly id: string;
  readonly text: string;
  readonly tone?: KitTone;
  readonly icon?: KitIcon;
}
/** Running line of alerts. It holds while hovered or focused. With reduced
 * motion it shows one alert at a time instead of scrolling. */
export function createTicker(ui: CanvasUI) {
  let offset = 0,
    last = 0,
    page = 0;
  return {
    draw(
      id: string,
      r: Rect,
      items: readonly TickerItem[],
      options: {
        /** Pixels per second. */
        readonly speed?: number;
        readonly press?: (item: TickerItem) => void;
      } = {},
    ) {
      const c = ui.ctx;
      const now = performance.now();
      c.save();
      c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.92);
      c.fillRect(r.x, r.y, r.w, r.h);
      c.fillStyle = alpha(palette.line, 0.7);
      c.fillRect(r.x, r.y, r.w, 1);
      c.fillRect(r.x, r.y + r.h - 1, r.w, 1);
      c.restore();
      if (!items.length) {
        drawText(ui, "No alerts", r.x + 12, r.y + (r.h - 14) / 2, {
          size: 14,
          color: uiTheme.colors.textMuted,
        });
        return;
      }
      const reduced = ui.reducedMotion?.() ?? false;
      const paint = (item: TickerItem, x: number, width?: number) => {
        const color = toneColor(item.tone ?? "neutral");
        drawIcon(
          ui,
          { x, y: r.y + (r.h - 16) / 2, w: 16, h: 16 },
          item.icon ??
            (item.tone === "danger" || item.tone === "warning"
              ? "warning"
              : "info"),
          { color },
        );
        return (
          24 +
          drawText(ui, item.text, x + 24, r.y + (r.h - 14) / 2, {
            size: 14,
            color: item.tone === "danger" ? color : palette.text,
            width,
          })
        );
      };
      const announce = (item: TickerItem) =>
        ui.hits.push({
          id,
          rect: r,
          label: `Alert ${items.indexOf(item) + 1} of ${items.length}. ${item.text}`,
          action: () => {
            if (options.press) options.press(item);
            else page = (page + 1) % items.length;
            ui.invalidate();
          },
          key: ({ key }) => {
            const by = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
            if (!by) return false;
            page = (page + by + items.length) % items.length;
            return true;
          },
        });
      page = Math.min(page, items.length - 1);
      const focused = ui.focus === id && ui.keyboard;
      if (reduced || focused) {
        const count = `${page + 1} / ${items.length}`;
        const w = textWidth(ui, count, 13);
        paint(items[page], r.x + 12, r.w - w - 60);
        drawText(ui, count, r.x + r.w - 12, r.y + (r.h - 13) / 2, {
          size: 13,
          color: palette.muted,
          align: "right",
        });
        announce(items[page]);
        last = now;
        return;
      }
      const gap = 48;
      const widths = items.map((item) => 24 + textWidth(ui, item.text, 14));
      const total = widths.reduce((sum, w) => sum + w + gap, 0);
      const p = ui.pointerPosition();
      const held = contains(r, p.x, p.y);
      // A long pause, such as a hidden tab, must not make the line jump.
      if (!held)
        offset =
          (offset +
            (Math.min(100, last ? now - last : 0) / 1000) *
              (options.speed ?? 48)) %
          total;
      last = now;
      let under = items[0];
      ui.scrollRegion(r, () => {
        let x = r.x + 12 - offset;
        for (let i = 0; x < r.x + r.w; i = (i + 1) % items.length) {
          const w = widths[i];
          if (x + w > r.x) {
            paint(items[i], x);
            if (held && p.x >= x - gap / 2 && p.x < x + w + gap / 2)
              under = items[i];
          }
          x += w + gap;
        }
      });
      announce(under);
      if (!held) ui.invalidate();
      else ui.passiveHover(r);
    },
  };
}
