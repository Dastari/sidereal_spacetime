/** Paints the ground of a control whose theme does not draw a lit box around it:
 * solid blocks, light plates, flat rows and typed words. What each state looks like
 * comes from `resolveControlStyle`; nothing here knows a theme. */
import {
  type ControlShape,
  cornerPoints,
  type PanelForm,
  type resolveControlStyle,
  uiTheme,
} from "@sidereal/ui/theme";
import { controlCornerCut } from "./component-state";
import { drawChosenMark } from "./form-marks";
import type { Rect } from "./layout";

type ControlStyle = ReturnType<typeof resolveControlStyle>;

/** How far the end of a tail leans: as steep as a title plate, never a triangle. */
const leanOf = ({ w, h }: Rect) => Math.min(h * 0.55, w * 0.3);
/** What the form of a control leaves for its words: they never reach its slope. */
export const shapeRoom = (r: Rect, shape: ControlShape): Rect =>
  shape === "tail" ? { ...r, w: r.w - leanOf(r) * 0.72 } : r;
/** The outline of a control in the form of its part. */
export function shapePath(
  c: CanvasRenderingContext2D,
  r: Rect,
  shape: ControlShape,
  inset = 0,
) {
  const x = r.x + inset,
    y = r.y + inset,
    w = Math.max(0, r.w - inset * 2),
    h = Math.max(0, r.h - inset * 2),
    form = shape === "frame" ? uiTheme.frame.corner : shape;
  c.beginPath();
  if (form === "square") return c.rect(x, y, w, h);
  if (form === "pill") return c.roundRect(x, y, w, h, Math.min(w, h) / 2);
  if (form === "tail") {
    const lean = leanOf({ x, y, w, h });
    c.moveTo(x, y);
    c.lineTo(x + w, y);
    c.lineTo(x + w - lean, y + h);
    c.lineTo(x, y + h);
    return c.closePath();
  }
  const cut = Math.max(
    0,
    controlCornerCut(r.w, r.h, uiTheme.frame.cornerCut) - inset * 0.586,
  );
  if (form === "round") return c.roundRect(x, y, w, h, cut);
  cornerPoints(w, h, cut, form)
    .flat()
    .forEach(([px, py], i) => c[i ? "lineTo" : "moveTo"](x + px, y + py));
  c.closePath();
}

export function drawBuild(
  c: CanvasRenderingContext2D,
  r: Rect,
  style: ControlStyle,
  state: {
    readonly selected?: boolean;
    /** Chosen with the keys or a controller, not with a pointer. */
    readonly ring?: boolean;
  },
) {
  const { build, shape, fill, line, mark } = style;
  c.save();
  if (fill) {
    shapePath(c, r, shape);
    c.fillStyle = fill;
    c.fill();
  }
  if (
    line &&
    !(state.ring && !fill) &&
    (build !== "flat" || !state.selected || !fill)
  ) {
    c.save();
    if (fill) {
      shapePath(c, r, shape);
      c.clip();
    }
    const thick = build === "flat" ? 1 : Math.max(2, Math.min(4, r.h * 0.07));
    c.fillStyle = line;
    c.fillRect(r.x, r.y + r.h - thick, r.w, thick);
    c.restore();
  }
  if (style.alarm) {
    const h = Math.max(1, r.h - 12),
      step = h / 3;
    c.fillStyle = mark;
    c.beginPath();
    // Clear of the ring.
    for (let i = 0; i < 3; i++) {
      const y = r.y + 6 + i * step,
        x = r.x + (build === "typed" ? 10 : 6);
      c.moveTo(x, y + step * 0.3);
      c.lineTo(x + 4, y);
      c.lineTo(x + 4, y + step * 0.6);
      c.lineTo(x, y + step * 0.9);
      c.closePath();
    }
    c.fill();
  }
  if (
    build === "typed" &&
    !fill &&
    !state.ring &&
    style.part !== "row" &&
    r.w > 24
  ) {
    const arm = 5,
      top = r.y + r.h * 0.18,
      foot = r.y + r.h * 0.82;
    c.strokeStyle = mark;
    c.lineWidth = 2;
    c.beginPath();
    for (const [x, to] of [
      [r.x + 2, arm],
      [r.x + r.w - 2, -arm],
    ] as const) {
      c.moveTo(x + to, top);
      c.lineTo(x, top);
      c.lineTo(x, foot);
      c.lineTo(x + to, foot);
    }
    c.stroke();
  }
  if (state.selected && !style.alarm && build !== "typed") {
    const form =
      style.part === "tab"
        ? "line"
        : uiTheme.frame.mark === "brackets"
          ? "edge"
          : uiTheme.frame.mark;
    c.save();
    if (fill && (form === "edge" || form === "line")) {
      shapePath(c, r, shape);
      c.clip();
    }
    drawChosenMark(c, r, form, mark, 2);
    c.restore();
  }
  if (state.ring) {
    shapePath(c, r, shape, fill ? 3 : 1.5);
    c.strokeStyle = style.ring;
    c.lineWidth = 2.5;
    c.stroke();
  }
  c.restore();
}

/** A panel that is not a frame. `ground`: it lies over something else, so it always
 * has one. */
export function drawPanelForm(
  c: CanvasRenderingContext2D,
  r: Rect,
  form: Exclude<PanelForm, "frame">,
  paint: {
    readonly ground: string | undefined;
    readonly line: string;
    /** The outline of a panel in this theme. */
    readonly path: () => void;
  },
) {
  c.save();
  if (paint.ground) {
    paint.path();
    c.fillStyle = paint.ground;
    c.fill();
  }
  c.fillStyle = c.strokeStyle = paint.line;
  if (form === "line") c.fillRect(r.x, r.y, r.w, 2);
  if (form === "ticks") {
    const arm = Math.min(10, r.w / 5, r.h / 5);
    c.lineWidth = 2;
    c.beginPath();
    for (const [x, dx] of [
      [r.x + 1, arm],
      [r.x + r.w - 1, -arm],
    ] as const)
      for (const [y, dy] of [
        [r.y + 1, arm],
        [r.y + r.h - 1, -arm],
      ] as const) {
        c.moveTo(x + dx, y);
        c.lineTo(x, y);
        c.lineTo(x, y + dy);
      }
    c.stroke();
  }
  c.restore();
}
