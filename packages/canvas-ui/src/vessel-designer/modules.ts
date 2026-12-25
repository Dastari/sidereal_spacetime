import { createScrollArea } from "../kit/data/scroll-area";
import { colors, fade } from "../kit/choices/paint";
import { clampLines, drawSectionHeading, drawText } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawTiles } from "./look";

/** One of several parts that fit the same place, with the ship as it would be, seen from above. */
export interface DesignerModule {
  readonly id: string;
  readonly label: string;
  /** Outlines in metres, the bow towards +x and port towards +y. `strong`: the part itself. */
  readonly shapes: readonly {
    readonly points: readonly (readonly [number, number])[];
    readonly strong?: boolean;
  }[];
}
/** Whole parts of a ship that are exchanged at once (#434). */
export interface DesignerModulesProps {
  readonly groups: readonly {
    readonly id: string;
    readonly label: string;
    /** Left out when it is none of them. */
    readonly value?: string;
    readonly options: readonly DesignerModule[];
  }[];
  readonly choose: (group: string, id: string) => void;
  readonly note?: string;
  readonly disabled?: boolean;
}

const TILE_H = 128,
  LABEL_H = 24;
/** All pictures of a page in one scale, so that a long nose is longer. */
function scaleOf(p: DesignerModulesProps, w: number) {
  let [x0, x1, y1] = [Infinity, -Infinity, 0];
  for (const { options } of p.groups)
    for (const { shapes } of options)
      for (const { points } of shapes)
        for (const [x, y] of points) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, Math.abs(y));
        }
  return {
    middle: (x0 + x1) / 2,
    scale: Math.min(
      (TILE_H - LABEL_H - 14) / Math.max(1, x1 - x0),
      (w - 12) / Math.max(1, 2 * y1),
    ),
  };
}

export function createDesignerModules(ui: CanvasUI) {
  const area = createScrollArea(ui, "designer-modules", { label: "modules" });
  return {
    draw(r: Rect, p: DesignerModulesProps) {
      area.draw(r, (view) => {
        const { x, w } = view,
          columns = 2;
        let y = view.y;
        if (p.note) {
          for (const line of clampLines(ui, p.note, w, 4, 14).lines) {
            drawText(ui, line, x, y, { size: 14, color: palette.muted });
            y += 18;
          }
          y += 10;
        }
        const { middle, scale } = scaleOf(p, w / columns);
        for (const { id, label, value, options } of p.groups) {
          drawSectionHeading(ui, { x, y, w, h: 24 }, label);
          y += 34;
          y +=
            drawTiles(
              ui,
              `designer-module-${id}`,
              { x, y, w },
              {
                ...{ label, tiles: options, value: value ?? "", columns },
                ...{ height: TILE_H, disabled: p.disabled },
                change: (to) => p.choose(id, to),
                paint: ({ shapes, label: name }, at) => {
                  const c = ui.ctx,
                    cx = at.x + at.w / 2,
                    cy = at.y + (at.h - LABEL_H) / 2 + 2;
                  for (const { points, strong } of shapes) {
                    c.beginPath();
                    points.forEach(([px, py], i) => {
                      const to = [
                        cx - py * scale,
                        cy - (px - middle) * scale,
                      ] as const;
                      if (i) c.lineTo(...to);
                      else c.moveTo(...to);
                    });
                    c.closePath();
                    c.fillStyle = strong
                      ? colors.primary
                      : fade(colors.textSecondary, 0.45);
                    c.fill();
                  }
                  drawText(ui, name, at.x + 6, at.y + at.h - LABEL_H + 2, {
                    ...{ size: 14, width: at.w - 12, align: "center" },
                  });
                },
              },
            ) + 20;
        }
        return y - view.y;
      });
    },
  };
}
