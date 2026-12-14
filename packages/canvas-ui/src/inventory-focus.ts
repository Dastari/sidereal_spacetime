import type { Rect } from "./layout";
import { palette, type CanvasUI, type GridNavigation } from "./toolkit";

export type FocusCell = Rect & { id: string };
const steps: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const order = (a: FocusCell, b: FocusCell) =>
  a.y - b.y || a.x - b.x || a.id.localeCompare(b.id);

/** Prefer an intersecting row/column, then the closest edge, then centre.
 * Resolve the gaps between sparse rows against the full layout, including
 * unpainted footprints. Left/right at a row edge continue in reading order. */
export function gridNeighbor(cells: FocusCell[], id: string, code: string) {
  const sorted = [...cells].sort(order);
  const index = sorted.findIndex((c) => c.id === id);
  const from = sorted[index];
  if (code === "End") return sorted.at(-1);
  if (!from || code === "Home") return sorted[0];
  // Reading order remains available even for a staggered set of large
  // items where the closest neighbour in each direction skips an outlier.
  if (code === "PageDown" || code === "PageUp")
    return sorted[index + (code === "PageDown" ? 1 : -1)] ?? from;
  const [dx, dy] = steps[code] ?? [0, 0];
  if (!dx && !dy) return from;
  const [u, v, w, h] = dx
    ? (["x", "y", "w", "h"] as const)
    : (["y", "x", "h", "w"] as const);
  let best: FocusCell | undefined,
    distance = Infinity;
  for (const to of sorted) {
    const ahead =
      (dx || dy) > 0 ? to[u] - from[u] - from[w] : from[u] - to[u] - to[w];
    if (ahead < -0.001) continue;
    const side = Math.max(from[v] - to[v] - to[h], to[v] - from[v] - from[h]);
    const centre = Math.abs(from[v] + from[h] / 2 - to[v] - to[h] / 2);
    const score =
      (side < -0.001 ? 0 : 1e6) +
      Math.hypot(ahead, Math.max(0, side) * 2) +
      centre * 0.01;
    if (score < distance) {
      best = to;
      distance = score;
    }
  }
  return best ?? sorted[index + dx] ?? from;
}

/** Hold the top-left anchor in bounds, including when the currently held
 * footprint cannot fit. Actual placement always goes through inventoryPlacement. */
export function gridStep(
  x: number,
  y: number,
  width: number,
  height: number,
  code: string,
) {
  const [dx, dy] = steps[code] ?? [0, 0];
  if (code === "Home") return { x: 0, y: 0 };
  if (code === "End") return { x: width - 1, y: height - 1 };
  return {
    x: Math.max(0, Math.min(width - 1, x + dx)),
    y: Math.max(0, Math.min(height - 1, y + dy)),
  };
}

/** Minimal scroll delta, keeping the anchor visible for oversized footprints. */
export function revealOffset(
  start: number,
  size: number,
  span: number,
  scroll: number,
  limit: number,
) {
  const edge = start + Math.min(size, span);
  return Math.max(
    0,
    Math.min(limit, Math.max(edge - span, Math.min(start, scroll))),
  );
}

export function itemNavigation(
  ui: CanvasUI,
  cells: () => FocusCell[],
  focus: (target: FocusCell) => void,
  pickup?: (target: FocusCell) => void,
): GridNavigation {
  const move = (code: string) => {
    const target = gridNeighbor(cells(), ui.focus, code);
    if (target) focus(target);
  };
  return {
    hint: pickup
      ? "Arrows move   ·   Enter / A actions   ·   Space / X carry"
      : "Arrows move   ·   Enter / A select",
    enter: (reverse) => move(reverse ? "End" : "Home"),
    key: (code) => {
      if (pickup && code === "Space") {
        const target = cells().find((c) => c.id === ui.focus);
        if (target) pickup(target);
        return true;
      }
      if (
        !Object.hasOwn(steps, code) &&
        !["Home", "End", "PageUp", "PageDown"].includes(code)
      )
        return false;
      move(code);
      return true;
    },
  };
}

/** A bright set of corner brackets remains distinct from the rarity border. */
export function drawGridFocus(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.save();
  const t = Math.min(13, r.w / 3, r.h / 3);
  c.beginPath();
  for (const [x, y, sx, sy] of [
    [r.x, r.y, 1, 1],
    [r.x + r.w, r.y, -1, 1],
    [r.x + r.w, r.y + r.h, -1, -1],
    [r.x, r.y + r.h, 1, -1],
  ]) {
    c.moveTo(x + sx * t, y);
    c.lineTo(x, y);
    c.lineTo(x, y + sy * t);
  }
  c.shadowColor = palette.blue;
  c.shadowBlur = 7;
  c.strokeStyle = palette.blue;
  c.lineWidth = 4;
  c.stroke();
  c.shadowBlur = 0;
  c.strokeStyle = "#efffff";
  c.lineWidth = 2;
  c.stroke();
  c.restore();
}
