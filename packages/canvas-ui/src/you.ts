import { uiTheme } from "@sidereal/ui/theme";
import type { LiveHealth } from "./character-sheet";
import {
  drawEvaLockerHint,
  evaMeters,
  healthColor,
  type EvaReserves,
} from "./eva-reserves";
import { drawKeyPrompt, drawShade } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { drawRingGauge } from "./kit/display/ring-gauge";
import { alpha, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

/** The health of the player, bottom left on a wide screen: on foot, at the helm, and beside every
 * window. Whatever stands there has this size; how it looks is `paintHealth` alone. */
const SIZE = 124,
  EDGE_X = 22,
  EDGE_Y = 14;
export const YOU_WIDTH = EDGE_X + SIZE;
/** The ship beside them: a ring as large, and its readings. */
export const SHIP_RING = { w: SIZE + 10 + 112, h: SIZE } as const;
/** A tiny window has the plate with the readings. */
export const showsYou = (width: number, height: number) =>
  width >= 800 && height >= 480;
/** Room for them beside an open window too. In a smaller one the window needs all of it. */
export const showsBeside = (width: number, height: number) =>
  width >= 1000 && height >= 560;
/** `lift`: what stands under it on an upright tablet. */
export const youRect = (height: number, lift = 0): Rect => ({
  ...{ x: EDGE_X, y: height - EDGE_Y - SIZE - lift },
  ...{ w: SIZE, h: SIZE },
});

const { colors, surface } = uiTheme;

/** What a suit has left: quiet while it is well. */
const tone = (part: number, well: string) =>
  part <= 0.25 ? palette.red : part <= 0.5 ? palette.gold : well;

/** A ring of light with the number in it. */
function paintHealth(
  ui: CanvasUI,
  r: Rect,
  part: number | undefined,
  text: string,
) {
  const mark = healthColor(part);
  drawShade(ui, r, 0.7);
  const { x, y, radius } = drawRingGauge(ui, r, {
    ...{ part, color: mark, sign: "heart" },
  });
  drawText(ui, text, x, y - 19, {
    ...{ size: 34, align: "center", width: 2 * radius - 10 },
    color:
      part !== undefined && part <= 0.25
        ? // Letters are paler, so that they can be read.
          colors.danger
        : part !== undefined && part <= 0.5
          ? mark
          : palette.text,
  });
}

const ROW = 27;
export interface YouState {
  readonly health?: LiveHealth;
  /** What a suit outside has left. */
  readonly suit?: { readonly reserves?: EvaReserves };
  /** Of the ship under the feet of whoever walks in it, in words. */
  readonly speed?: string;
  /** What the B key would do for whoever drifts outside. */
  readonly beacon?: string;
  readonly openLocker?: () => void;
}
/** The ring, beside it what a suit has left, over it what there is to do. Returns the place it all
 * takes. */
export function drawYou(
  ui: CanvasUI,
  height: number,
  state: YouState,
  /** Under the thumbs of a tablet. */
  tablet?: { readonly lift: number },
): Rect {
  const r = youRect(height, tablet?.lift),
    [life, ...rest] = evaMeters(state.suit?.reserves, state.health),
    ratio = ({
      current,
      max,
    }: Pick<(typeof rest)[number], "current" | "max">) =>
      current === undefined || !max
        ? undefined
        : Math.max(0, Math.min(1, current / max));
  const rows = [
      ...(state.suit
        ? rest.map((m) => ({ icon: m.icon, part: ratio(m), text: "" }))
        : []),
      ...(state.speed
        ? [{ icon: "gauge" as const, part: undefined, text: state.speed }]
        : []),
    ],
    // Clear of the bar in the middle.
    x = r.x + r.w + 10,
    w = 112,
    top = r.y + (r.h - rows.length * ROW) / 2;
  let all = r;
  if (rows.length) {
    drawShade(ui, { x, y: top, w, h: rows.length * ROW }, 0.74);
    all = { ...r, w: x + w - r.x };
  }
  paintHealth(
    ui,
    r,
    ratio(life!),
    life!.current === undefined ? "—" : `${life!.current}`,
  );
  for (const [i, { icon, part, text }] of rows.entries()) {
    const low = part !== undefined && part <= 0.5,
      color = tone(part ?? 1, palette.muted),
      y = top + i * ROW;
    drawIcon(ui, { x, y: y + 3, w: 18, h: 18 }, icon, { color });
    const value =
      text || (part === undefined ? "—" : `${Math.round(part * 100)}%`);
    drawText(ui, value, x + 26, y + 3, {
      ...{ size: 17, color: low ? color : palette.text },
      width: part === undefined ? w - 26 : 46,
    });
    if (part === undefined) continue;
    const c = ui.ctx,
      at = x + 76;
    // Its own dark edge: a white floor would swallow the line.
    c.fillStyle = alpha(surface.scrim, 0.7);
    c.fillRect(at - 1, y + 10, x + w - at + 2, 5);
    c.fillStyle = alpha(palette.text, 0.24);
    c.fillRect(at, y + 11, x + w - at, 3);
    c.fillStyle = low ? color : palette.blue;
    c.fillRect(at, y + 11, (x + w - at) * part, 3);
  }
  const over = (h: number) => {
    all = {
      ...all,
      y: all.y - h - 6,
      h: all.h + h + 6,
      w: Math.max(all.w, 236),
    };
    return { x: r.x, y: all.y, w: 236, h };
  };
  if (state.beacon) {
    const at = over(24);
    drawShade(ui, at, 0.62);
    drawKeyPrompt(ui, at.x, at.y + 2, "B", state.beacon, { width: at.w });
  }
  if (state.openLocker) {
    // Over the ring is a thumb there.
    const at = tablet ? { x: x, y: r.y + r.h - 44, w: 220, h: 44 } : over(36);
    if (tablet) all = { ...all, w: at.x + at.w - r.x };
    drawEvaLockerHint(ui, at, state.openLocker);
  }
  return all;
}
