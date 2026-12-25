import type { ChartView } from "@sidereal/canvas-ui";

const KEY = "sidereal.chartView";

/** How the player left the tactical map, kept in this browser across a reload. */
export const chartView = {
  read(): ChartView | undefined {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
      return saved &&
        [saved.x, saved.y, saved.scale].every(Number.isFinite) &&
        saved.scale > 0
        ? saved
        : undefined;
    } catch {
      return undefined;
    }
  },
  save(view: ChartView) {
    try {
      localStorage.setItem(KEY, JSON.stringify(view));
    } catch {
      // Storage is blocked: the map still remembers until the page closes.
    }
  },
};
