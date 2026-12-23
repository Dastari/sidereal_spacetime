import type { Rect } from "./layout";

const EDGE = 12,
  GAP = 4,
  HEIGHT = 44;
/** The vessel panel, and buttons at the right end of its row. Buttons that do
 * not fit beside it wrap below. */
export function topHudLayout(width: number, buttonWidths: readonly number[]) {
  const sum = buttonWidths.reduce((a, b) => a + b + GAP, -GAP);
  const beside = width - 2 * EDGE - sum - EDGE;
  const sameRow = beside >= 120;
  const vessel: Rect = {
    x: EDGE,
    y: EDGE,
    w: Math.min(230, sameRow ? beside : width - 2 * EDGE),
    h: HEIGHT,
  };
  const rows: number[][] = [[]];
  let used = 0;
  buttonWidths.forEach((size, i) => {
    if (used && used + GAP + size > width - 2 * EDGE) {
      rows.push([]);
      used = 0;
    }
    rows.at(-1)!.push(i);
    used += size + (used ? GAP : 0);
  });
  const buttons: Rect[] = [];
  let bottom = EDGE + HEIGHT;
  rows.forEach((row, line) => {
    const rowWidth = row.reduce((a, i) => a + buttonWidths[i] + GAP, -GAP);
    let x = width - EDGE - rowWidth;
    const y = EDGE + (line + (sameRow ? 0 : 1)) * (HEIGHT + GAP);
    for (const i of row) {
      buttons[i] = { x, y, w: buttonWidths[i], h: HEIGHT };
      x += buttonWidths[i] + GAP;
    }
    bottom = Math.max(bottom, y + HEIGHT);
  });
  return { vessel, buttons, bottom };
}
/** The same buttons beside the ship's own panel in flight. One that does not fit in the row
 * becomes a square under the last button, still beside the panel. */
export function flightButtons(
  width: number,
  panel: Rect,
  buttonWidths: readonly number[],
): Rect[] {
  const { vessel, buttons } = topHudLayout(width, buttonWidths);
  const free = panel.x + panel.w + 2 * GAP;
  if (buttons.every((r) => r.y === vessel.y && r.x >= free)) return buttons;
  return buttons.map((r, i) =>
    i === buttons.length - 1
      ? { ...r, y: EDGE }
      : {
          x: width - EDGE - HEIGHT,
          y: EDGE + (buttons.length - 1 - i) * (HEIGHT + GAP),
          w: HEIGHT,
          h: HEIGHT,
        },
  );
}
