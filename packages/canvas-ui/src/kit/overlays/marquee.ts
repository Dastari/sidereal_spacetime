import { contains, type Rect } from "../../layout";
import { type CanvasUI, palette, rgba } from "../../toolkit";
import type { KitPage } from "../gallery-page";

type Point = { x: number; y: number };
export type MarqueePoint = Point & { id: string };

/** A drag can go in any direction. A tap on its own never issues a selection. */
export function createMarquee() {
  let start: Point | undefined, box: Rect | undefined;
  return {
    get box() {
      return box;
    },
    begin(p: Point) {
      start = p;
      box = undefined;
    },
    move(p: Point) {
      if (!start) return;
      const w = Math.abs(p.x - start.x),
        h = Math.abs(p.y - start.y);
      box =
        w >= 4 && h >= 4
          ? { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w, h }
          : undefined;
    },
    within(points: readonly MarqueePoint[]) {
      const r = box;
      return r ? points.filter(({ x, y }) => contains(r, x, y)) : [];
    },
    clear() {
      box = start = undefined;
    },
  };
}

/** Bind before world gestures. A captured drag owns just its starting pointer. */
export function bindMarquee<T extends string>(
  ui: CanvasUI,
  enabled: () => boolean,
  intent: (event: PointerEvent) => T | undefined,
  finish: (mode: T, box: Rect) => void,
) {
  const selection = createMarquee();
  let pointer: number | undefined, mode: T | undefined;
  const cancel = () => {
    if (pointer === undefined) return;
    if (ui.canvas.hasPointerCapture(pointer))
      ui.canvas.releasePointerCapture(pointer);
    pointer = undefined;
    selection.clear();
    ui.invalidate();
  };
  const handle = (event: PointerEvent) => {
    if (event.type !== "pointerdown" && pointer !== event.pointerId) return;
    const r = ui.canvas.getBoundingClientRect();
    const p = {
      x: Math.max(0, Math.min(ui.width, (event.clientX - r.left) / ui.scale)),
      y: Math.max(0, Math.min(ui.height, (event.clientY - r.top) / ui.scale)),
    };
    if (event.type === "pointerdown") {
      if (
        pointer !== undefined ||
        event.target !== ui.canvas ||
        !event.isPrimary ||
        event.button !== 0 ||
        event.buttons !== 1 ||
        !enabled() ||
        ui.blocked() ||
        ui.hits.some((h) => contains(h.rect, p.x, p.y)) ||
        ui.panels.some((panel) => contains(panel, p.x, p.y))
      )
        return;
      mode = intent(event);
      if (!mode) return;
      pointer = event.pointerId;
      ui.canvas.setPointerCapture(pointer);
      selection.begin(p);
    } else if (pointer !== event.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (
      !enabled() ||
      event.type === "pointercancel" ||
      event.type === "lostpointercapture"
    )
      return cancel();
    selection.move(p);
    if (event.type === "pointerup") {
      const box = selection.box;
      cancel();
      if (box && mode) finish(mode, box);
    } else ui.invalidate();
  };
  const events = [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const;
  for (const name of events) window.addEventListener(name, handle, true);
  window.addEventListener("blur", cancel);
  return {
    selection,
    get mode() {
      return pointer === undefined ? undefined : mode;
    },
    cancel,
    dispose() {
      cancel();
      for (const name of events) window.removeEventListener(name, handle, true);
      window.removeEventListener("blur", cancel);
    },
  };
}

export function drawMarquee(
  ui: CanvasUI,
  box: Rect | undefined,
  points: readonly Point[],
) {
  const c = ui.ctx;
  c.save();
  c.strokeStyle = palette.blue;
  c.lineWidth = 1.5;
  if (box) {
    c.fillStyle = rgba(palette.blue, 0.13);
    c.fillRect(box.x, box.y, box.w, box.h);
    c.strokeRect(box.x, box.y, box.w, box.h);
  }
  c.strokeStyle = palette.gold;
  c.lineWidth = 2;
  for (const { x, y } of points) {
    c.beginPath();
    c.arc(x, y, 12, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();
}

export const marqueePage: KitPage = {
  id: "marquee",
  title: "Box selection",
  create(ui) {
    const drag = createMarquee();
    return ({ area }) => {
      const r = { ...area, h: 190 };
      ui.panel(r);
      const points = [0.2, 0.45, 0.8].map((f, i) => ({
        id: String(i),
        x: r.x + f * r.w,
        y: r.y + 60 + i * 32,
      }));
      for (const p of points) ui.text("◆", p.x - 6, p.y - 9, 16, palette.text);
      ui.hits.push({
        id: "marquee-example",
        rect: r,
        label: "Drag around the diamonds",
        press: () => drag.begin({ ...ui.pointerPosition() }),
        drag: () => drag.move(ui.pointerPosition()),
        drop: (x, y) => drag.move({ x, y }),
        cancel: () => drag.clear(),
      });
      drawMarquee(ui, drag.box, drag.within(points));
      ui.text("Drag around the diamonds", r.x + 10, r.y + 8, 14, palette.muted);
      return r.h;
    };
  },
};
