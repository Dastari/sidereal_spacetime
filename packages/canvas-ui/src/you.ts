import { uiTheme } from "@sidereal/ui/theme";
import type { LiveHealth } from "./character-sheet";
import { drawEvaLockerHint, evaMeters, type EvaReserves } from "./eva-reserves";
import { drawKeyPrompt, drawShade } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { alpha, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

/** The health of the player, bottom left on a wide screen: on foot, at the helm, and beside every
 * window. Whatever stands there has this size; how it looks is `paintHealth` alone. */
const SIZE = 124,
  EDGE_X = 22,
  EDGE_Y = 14;
export const YOU_WIDTH = EDGE_X + SIZE;
/** A smaller screen has the plate with the readings, a touch screen a row of them. */
export const showsYou = (width: number, height: number) =>
  width >= 1000 && height >= 560;
export const youRect = (height: number): Rect => ({
  ...{ x: EDGE_X, y: height - EDGE_Y - SIZE },
  ...{ w: SIZE, h: SIZE },
});

const { colors, surface } = uiTheme,
  TURN = Math.PI * 2,
  /** The ring is open at the bottom, where its sign stands. */
  OPEN = Math.PI * 0.64,
  SWEEP = Math.PI * 1.72;

/** Quiet while it is well, gold from a half, red from a quarter. */
const tone = (part: number, well: string) =>
  part <= 0.25 ? palette.red : part <= 0.5 ? palette.gold : well;

/** A ring of light with the number in it. */
function paintHealth(
  ui: CanvasUI,
  r: Rect,
  part: number | undefined,
  text: string,
) {
  const c = ui.ctx,
    x = r.x + r.w / 2,
    y = r.y + r.h / 2,
    radius = r.w / 2 - 12,
    full = part !== undefined && part >= 0.99,
    color = tone(part ?? 1, colors.health),
    danger = color === colors.danger,
    // Letters are paler, so that they can be read. The mark is not.
    mark = danger ? colors.signalRed : color;
  const arc = (end: number, stroke: string, width: number) => {
    c.beginPath();
    c.arc(x, y, radius, OPEN, OPEN + SWEEP * end);
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  };
  drawShade(ui, r, 0.7);
  c.save();
  const disc = c.createRadialGradient(x, y, 0, x, y, radius - 8);
  disc.addColorStop(0, alpha(surface.panelTop, 0.85));
  disc.addColorStop(1, alpha(surface.panelBottom, 0.9));
  c.fillStyle = disc;
  c.beginPath();
  c.arc(x, y, radius - 8, 0, TURN);
  c.fill();
  c.strokeStyle = alpha(palette.blue, 0.32);
  c.lineWidth = 1.5;
  c.beginPath();
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * TURN,
      [s, k] = [Math.sin(a), Math.cos(a)];
    c.moveTo(x + k * (radius + 7), y + s * (radius + 7));
    c.lineTo(x + k * (radius + 11), y + s * (radius + 11));
  }
  c.stroke();
  // Full it is a thin line. The less there is, the more it shows.
  if (!full) {
    arc(1, danger ? alpha(mark, 0.35) : alpha(palette.text, 0.2), 5);
    if (part) {
      arc(part, alpha(mark, 0.25), 11);
      arc(part, mark, 5);
    }
  } else arc(1, alpha(mark, 0.85), 3);
  c.restore();
  drawText(ui, text, x, y - 19, {
    ...{ size: 34, align: "center", width: 2 * radius - 26 },
    color: part !== undefined && part <= 0.5 ? color : palette.text,
  });
  drawIcon(ui, { x: x - 9, y: y + radius - 16, w: 18, h: 18 }, "heart", {
    color: mark,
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
export function drawYou(ui: CanvasUI, height: number, state: YouState): Rect {
  const r = youRect(height),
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
    drawShade(ui, { x, y: top, w, h: rows.length * ROW }, 0.62);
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
    c.fillStyle = alpha(palette.text, 0.2);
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
  if (state.openLocker) drawEvaLockerHint(ui, over(36), state.openLocker);
  return all;
}
