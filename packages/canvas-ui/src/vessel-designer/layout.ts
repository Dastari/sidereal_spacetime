import type { Rect } from "../layout";

export const DESIGNER_BAR = 58;
export type DesignerSide = "parts" | "modules" | "look" | "ship";

/** Where the parts sit. The ship stands in `world`. */
export function designerLayout(width: number, height: number) {
  const gap = width < 900 ? 6 : 12,
    top = DESIGNER_BAR + gap,
    h = Math.max(0, height - top - gap);
  const bar: Rect = { x: 0, y: 0, w: width, h: DESIGNER_BAR };
  if (width < 1180) {
    // One panel for both sides, below the ship on a phone and beside it on a tablet.
    const phone = width < 700,
      only: Rect = phone
        ? { x: gap, y: top + h * 0.46, w: width - gap * 2, h: h * 0.54 }
        : { x: gap, y: top, w: 330, h };
    return {
      bar,
      only,
      world: phone
        ? { x: gap, y: top, w: only.w, h: h * 0.46 - gap }
        : {
            x: only.x + only.w + gap,
            y: top,
            w: width - only.w - gap * 3,
            h,
          },
    };
  }
  const parts: Rect = { x: gap, y: top, w: 330, h },
    ship: Rect = { x: width - gap - 380, y: top, w: 380, h };
  return {
    bar,
    parts,
    ship,
    world: {
      x: parts.x + parts.w + gap,
      y: top,
      w: ship.x - parts.x - parts.w - gap * 2,
      h,
    },
  };
}
