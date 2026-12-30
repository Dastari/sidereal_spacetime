/** Paints the ground of a control whose theme does not draw a lit box around it:
 * solid blocks, light plates, flat rows and typed words. What each state looks like
 * comes from `resolveControlStyle`; nothing here knows a theme. */
import {
  type ControlShape,
  cornerPoints,
  resolveControlStyle,
  uiTheme,
} from "@sidereal/ui/theme";
import {
  contrast,
  firstReadable,
  loadBuildColors,
  mix,
} from "@sidereal/ui/theme-builds";
import { controlCornerCut } from "./component-state";
import { drawChosenMark } from "./form-marks";
import { builds, leanOf } from "./later-builds";
import type { Rect } from "./layout";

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

const drawBuild: NonNullable<typeof builds.control> = (c, r, style, state) => {
  const { build, shape, line, mark } = style,
    { text } = uiTheme.colors,
    fill =
      state.plain && style.fill && contrast(style.fill, text) < 4.5
        ? mix(uiTheme.surface.panel, style.fill, 0.2)
        : style.fill;
  c.save();
  c.miterLimit = 3;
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
      // Round a tile they hold all of it.
      out = r.h > 60 ? 2 : r.h * 0.18,
      top = r.y + out,
      foot = r.y + r.h - out;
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
    // A straight edge does not fit a round end: the filled pill says it alone.
    if (!(shape === "pill" && form === "edge" && fill))
      // On a filled one it goes from edge to edge.
      drawChosenMark(
        c,
        form === "edge" && fill ? { ...r, y: r.y - 1, h: r.h + 2 } : r,
        ...([form, mark, 2] as const),
      );
    c.restore();
  }
  if (state.ring) {
    shapePath(c, r, shape, fill ? 3 : 1.5);
    c.strokeStyle = style.ring;
    c.lineWidth = 2.5;
    c.stroke();
  }
  c.restore();
};

const drawPanelForm: NonNullable<typeof builds.panel> = (c, r, form, paint) => {
  c.save();
  c.miterLimit = 3;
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
};

const drawFieldForm: NonNullable<typeof builds.field> = (c, r, state, tone) => {
  // Letters are written in the usual colour, so the ground stays the usual one.
  const { colors } = uiTheme,
    live = !state.disabled && !state.readOnly,
    thick = state.focused ? 4 : state.readOnly ? 0 : 2;
  c.globalAlpha = state.disabled ? 0.55 : 1;
  c.fillStyle = state.hovered && live ? colors.raised : colors.input;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = tone ?? (state.focused ? colors.primary : colors.border);
  c.fillRect(r.x, r.y + r.h - thick, r.w, thick);
  if (tone || state.focused) c.fillRect(r.x, r.y, 4, r.h);
};

/** Gives the toolkit these painters. Whoever makes a skin with other builds, or builds
 * a single control another way, calls it first; an import alone is not kept by the
 * bundler. */
export function loadBuilds() {
  loadBuildColors();
  Object.assign(builds, {
    ...{ control: drawBuild, panel: drawPanelForm, field: drawFieldForm },
    chosen() {
      const { fill } = resolveControlStyle({
        ...{ variant: "secondary", part: "row", selected: true },
      });
      return fill && contrast(fill, uiTheme.colors.text) >= 4.5
        ? fill
        : undefined;
    },
    tones(fill) {
      const { danger, warning, success } = uiTheme.colors,
        on = (now: string, bright: string) =>
          firstReadable([now, bright], fill);
      return {
        danger: on(danger, "#ff8eaa"),
        warning: on(warning, "#ffd26d"),
        success: on(success, "#74dcbb"),
      };
    },
  } satisfies typeof builds);
}
