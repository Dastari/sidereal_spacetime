import type { CanvasUI } from "../../toolkit";
import { contains } from "../../layout";
import { local } from "../overlays/parts";
type Point = { x: number; y: number };
export function pinchStep(previous: number, a: Point, b: Point) {
  const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  return {
    ratio: previous > 0 ? previous / distance : 1,
    distance,
    at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
}
// One pointer stays with the usual plot or room hit. On a second finger,
// cancel that click before taking over until both fingers lift.
export function pinch(
  ui: CanvasUI,
  id: string,
  zoom: (ratio: number, at: Point) => void,
) {
  const owner = local(ui, "phone-map-pinch", () => {
    const points = new Map<number, Point>();
    const state = { id, zoom };
    let spread = 0;
    const handle = (e: PointerEvent) => {
      if (e.pointerType !== "touch") return;
      const r = ui.canvas.getBoundingClientRect();
      const pt = {
        x: ((e.clientX - r.left) * ui.width) / r.width,
        y: ((e.clientY - r.top) * ui.height) / r.height,
      };
      if (e.type === "pointerdown") {
        if (!ui.phone || points.size > 1) return;
        const hit = [...ui.hits]
          .reverse()
          .find((h) => contains(h.rect, pt.x, pt.y));
        if (!hit || !hit.id.startsWith(state.id + "-") || !hit.wheel) return;
        points.set(e.pointerId, pt);
      } else if (!points.has(e.pointerId)) return;
      else if (e.type === "pointermove") points.set(e.pointerId, pt);
      else points.delete(e.pointerId);
      if (points.size === 2) {
        const [a, b] = [...points.values()],
          step = pinchStep(spread, a, b);
        if (spread && ui.hits.some((h) => h.id === state.id + "-plot"))
          state.zoom(step.ratio, step.at);
        spread = step.distance;
      }
      if (!spread) return;
      if (!points.size) spread = 0;
      e.stopImmediatePropagation();
      e.preventDefault();
      return true;
    };
    ui.mapGesture = handle;
    return state;
  });
  owner.id = id;
  owner.zoom = zoom;
}
