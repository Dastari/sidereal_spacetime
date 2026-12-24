import { uiTheme } from "@sidereal/ui/theme";
import { palette, type CanvasUI } from "../../toolkit";

export interface HitDirectionProps {
  /** On the screen, clockwise from the right, as `Math.atan2(dy, dx)` gives it. */
  readonly angle: number;
  /** 0 when it appears, 1 when it is gone. */
  readonly age: number;
  readonly radius?: number;
  readonly reducedMotion?: boolean;
}
export const HIT_DIRECTION_RADIUS = 74;
/** Half of the arc: wider than one side of the hit, so that it promises no more than it knows. */
const HALF = 0.5;

/**
 * From where the player was hit: a thick arc round a point with an arrowhead that points at the
 * source. The shape says it, with a light edge on a dark one, so that it needs no colour.
 */
export function drawHitDirection(
  ui: CanvasUI,
  at: { x: number; y: number },
  { angle, age, radius = HIT_DIRECTION_RADIUS, ...props }: HitDirectionProps,
) {
  if (!(age >= 0 && age < 1) || !Number.isFinite(angle + at.x + at.y)) return;
  const c = ui.ctx;
  c.save();
  // Full for the first half, then it fades.
  c.globalAlpha *= Math.min(1, 2 * (1 - age));
  c.translate(at.x, at.y);
  c.rotate(angle);
  // It lands with a small push inwards, as the hit does.
  const r = radius + (props.reducedMotion ? 0 : 12 * Math.max(0, 1 - age * 7)),
    band = 7,
    tip = 16,
    wing = 10;
  c.beginPath();
  c.arc(0, 0, r + band / 2, -HALF, -wing / r);
  c.lineTo(r + tip, 0);
  c.arc(0, 0, r + band / 2, wing / r, HALF);
  c.arc(0, 0, r - band / 2, HALF, -HALF, true);
  c.closePath();
  c.lineJoin = "round";
  c.strokeStyle = palette.well;
  c.lineWidth = 6;
  c.stroke();
  c.strokeStyle = palette.text;
  c.lineWidth = 2.5;
  c.stroke();
  c.fillStyle = uiTheme.colors.signalRed;
  c.fill();
  c.restore();
}
