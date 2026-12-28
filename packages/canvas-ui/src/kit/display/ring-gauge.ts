import { uiTheme } from "@sidereal/ui/theme";
import { healthColor } from "../../eva-reserves";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "./icon";
import { alpha } from "./text";

const { colors, surface } = uiTheme,
  TURN = Math.PI * 2,
  /** The ring is open at the bottom, where its sign stands. */
  OPEN = Math.PI * 0.64,
  SWEEP = Math.PI * 1.72;

/** One face of a shield. Without a charge nobody knows it. */
export interface RingFace {
  readonly part?: number;
  readonly off?: boolean;
}
export interface RingGaugeState {
  /** What is left, 0 to 1. Undefined: not known. */
  readonly part?: number;
  readonly color: string;
  /** What it measures, in the opening of the ring. */
  readonly sign?: KitIcon;
  /** It has nothing to measure: the ring alone. */
  readonly plain?: boolean;
  /** The shield around it, from the bow on over port. Without one there are small marks. */
  readonly faces?: readonly RingFace[];
}
const faceTone = ({ part, off }: RingFace) =>
  off
    ? colors.signalRed
    : part === undefined
      ? colors.textMuted
      : healthColor(part, colors.shield);

/** How much is left, as a ring of light with a dark middle for a number. The player, the own ship and
 * a target all wear it. Full it is a thin line: the less there is, the more it shows. Returns the
 * middle. */
export function drawRingGauge(
  ui: CanvasUI,
  r: Rect,
  { part, color, sign, plain, faces }: RingGaugeState,
): { x: number; y: number; radius: number } {
  const c = ui.ctx,
    k = Math.min(r.w, r.h) / 124,
    x = r.x + r.w / 2,
    y = r.y + r.h / 2,
    radius = 50 * k,
    middle = radius - Math.max(5, 8 * k),
    danger = part !== undefined && part <= 0.25;
  const arc = (
    at: number,
    from: number,
    to: number,
    stroke: string,
    width: number,
  ) => {
    c.beginPath();
    c.arc(x, y, at, from, to);
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  };
  c.save();
  const disc = c.createRadialGradient(x, y, 0, x, y, middle);
  disc.addColorStop(0, alpha(surface.panelTop, 0.85));
  disc.addColorStop(1, alpha(surface.panelBottom, 0.9));
  c.fillStyle = disc;
  c.beginPath();
  c.arc(x, y, middle, 0, TURN);
  c.fill();
  if (faces?.length) {
    const wide = TURN / faces.length,
      half = wide / 2 - 0.05,
      at = radius + 9 * k;
    faces.forEach((face, i) => {
      const mid = -TURN / 4 - i * wide,
        tone = faceTone(face),
        left = face.off ? 0 : (face.part ?? 0);
      // Its way is always there, so what is missing can be seen.
      arc(at, mid - half, mid + half, alpha(surface.scrim, 0.6), 5 * k + 1);
      arc(
        at,
        mid - half,
        mid + half,
        alpha(left <= 0.25 ? tone : palette.text, left <= 0.25 ? 0.5 : 0.2),
        left < 0.02 ? 1.5 : 3.5 * k,
      );
      if (left >= 0.02)
        arc(at, mid - half * left, mid + half * left, tone, 3.5 * k + 0.5);
    });
  } else {
    c.strokeStyle = alpha(palette.blue, 0.32);
    c.lineWidth = 1.5;
    c.beginPath();
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TURN,
        [s, q] = [Math.sin(a), Math.cos(a)];
      c.moveTo(x + q * (radius + 7 * k), y + s * (radius + 7 * k));
      c.lineTo(x + q * (radius + 11 * k), y + s * (radius + 11 * k));
    }
    c.stroke();
  }
  const ring = (end: number, stroke: string, width: number) =>
    arc(radius, OPEN, OPEN + SWEEP * end, stroke, width);
  if (plain) arc(radius, 0, TURN, alpha(color, 0.8), 2);
  else if (part === undefined) {
    c.setLineDash([4 * k, 5 * k]);
    ring(1, alpha(color, 0.7), 2);
    c.setLineDash([]);
  } else if (part >= 0.99) ring(1, alpha(color, 0.85), 3);
  else {
    ring(1, danger ? alpha(color, 0.35) : alpha(palette.text, 0.2), 5 * k);
    if (part) {
      ring(part, alpha(color, 0.25), 11 * k);
      ring(part, color, 5 * k);
    }
  }
  c.restore();
  const side = Math.max(12, 18 * k);
  if (sign)
    drawIcon(
      ui,
      { x: x - side / 2, y: y + radius + 2 * k - side, w: side, h: side },
      sign,
      { color },
    );
  return { x, y, radius: middle };
}
