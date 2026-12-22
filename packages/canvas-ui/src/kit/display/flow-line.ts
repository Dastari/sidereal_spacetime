import { uiTheme } from "@sidereal/ui/theme";
import { palette, type CanvasUI } from "../../toolkit";
import { alpha } from "./text";

type Point = { x: number; y: number };
/** `moving` carries goods, `idle` has none, `held` waits for room, `broken` is cut. */
export type FlowLineState = "moving" | "idle" | "held" | "broken";
export interface FlowLineProps {
  readonly from: Point;
  readonly to: Point;
  /** `hand` is a thin guide where the player carries goods across. */
  readonly kind: "belt" | "pipe" | "hand";
  readonly state: FlowLineState;
  /** Total thickness of a belt or pipe. */
  readonly width?: number;
  /** Leave and arrive vertically, for a diagram that reads downwards. */
  readonly down?: boolean;
}

/** Sample a rounded dogleg by distance, so arrows don't bunch at an elbow. */
export function flowRoute(from: Point, to: Point) {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const sx = Math.sign(dx) || 1,
    sy = Math.sign(dy) || 1;
  const r = Math.min(16, Math.abs(dx) / 3, Math.abs(dy) / 2);
  const leg = Math.abs(dx) / 2 - r,
    bend = (r * Math.PI) / 2,
    rise = Math.abs(dy) - 2 * r;
  const length = 2 * (leg + bend) + rise;
  const mid = from.x + dx / 2;
  function at(d: number) {
    let x = 0,
      y = 0,
      angle = 0;
    d = Math.max(0, Math.min(length, d));
    if (d < leg) x = d;
    else if (d < leg + bend) {
      angle = (d - leg) / r;
      x = leg + r * Math.sin(angle);
      y = r * (1 - Math.cos(angle));
    } else if (d < leg + bend + rise) {
      angle = Math.PI / 2;
      x = leg + r;
      y = r + d - leg - bend;
    } else if (d < length - leg) {
      angle = (length - leg - d) / r;
      x = Math.abs(dx) - leg - r * Math.sin(angle);
      y = Math.abs(dy) - r * (1 - Math.cos(angle));
    } else {
      x = Math.abs(dx) - (length - d);
      y = Math.abs(dy);
    }
    return {
      x: from.x + x * sx,
      y: from.y + y * sy,
      angle: Math.atan2(sy * Math.sin(angle), sx * Math.cos(angle)),
    };
  }
  return { mid, r, length, at };
}

/** A belt, pipe or hand-carry guide between two points. It moves only while goods
 * do, and keeps its direction marks when motion is reduced. */
export function drawFlowLine(ui: CanvasUI, p: FlowLineProps) {
  const { kind, state } = p;
  // Drawn sideways; `down` swaps the two axes of the canvas instead.
  const swap = ({ x, y }: Point) => (p.down ? { x: y, y: x } : { x, y });
  const from = swap(p.from),
    to = swap(p.to);
  const route = flowRoute(from, to);
  if (!Number.isFinite(route.length) || route.length < 4) return;
  const c = ui.ctx,
    hand = kind === "hand";
  const scale = Math.max(0.5, (p.width ?? 20) / 20);
  const tone =
    state === "broken"
      ? palette.red
      : state === "held"
        ? palette.gold
        : state === "idle"
          ? uiTheme.colors.textMuted
          : kind === "pipe"
            ? palette.blue
            : uiTheme.colors.success;
  const motion = state === "moving" && !ui.still();
  if (motion) ui.wake(50);
  const time = motion ? performance.now() : 0;
  c.save();
  if (p.down) c.transform(0, 1, 1, 0, 0, 0);
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(from.x, from.y);
  if (route.r) {
    c.arcTo(route.mid, from.y, route.mid, to.y, route.r);
    c.arcTo(route.mid, to.y, to.x, to.y, route.r);
  }
  c.lineTo(to.x, to.y);
  const stroke = (width: number, color: string) => {
    c.strokeStyle = color;
    c.lineWidth = width * scale;
    c.stroke();
  };
  const { surface } = uiTheme;
  if (hand) {
    stroke(6, surface.inset);
    stroke(2, alpha(palette.line, 0.6));
  } else {
    stroke(20, surface.scrim);
    stroke(17, alpha(palette.line, 0.75));
    stroke(14, surface.panelTop);
    stroke(10, surface.inset);
  }
  if (kind === "pipe") {
    stroke(5, alpha(tone, 0.28));
    c.setLineDash([10, 18]);
    c.lineDashOffset = -time / 25;
    stroke(5, tone);
    c.setLineDash([]);
  } else {
    const spacing = (hand ? 14 : 20) * Math.min(1, scale + 0.2);
    const travel = motion ? (time / 24) % spacing : spacing / 2;
    for (let d = travel; d < route.length; d += spacing) {
      const q = route.at(d);
      c.save();
      c.translate(q.x, q.y);
      c.rotate(q.angle);
      c.globalAlpha *= Math.min(1, d / 7, (route.length - d) / 7);
      c.beginPath();
      c.moveTo(-2.5 * scale, -4 * scale);
      c.lineTo(1.5 * scale, 0);
      c.lineTo(-2.5 * scale, 4 * scale);
      stroke(2.6, tone);
      c.restore();
    }
  }
  if (!hand)
    // Couplings, so both ends read as sockets.
    for (const d of [0, route.length]) {
      const q = route.at(d);
      c.save();
      c.translate(q.x, q.y);
      c.rotate(q.angle);
      c.scale(scale, scale);
      c.fillStyle = surface.scrim;
      c.fillRect(-5, -13, 10, 26);
      c.fillStyle = alpha(palette.line, 0.9);
      c.fillRect(-4, -12, 8, 24);
      c.fillStyle = surface.raised;
      c.fillRect(-2.5, -10, 5, 20);
      c.fillStyle = tone;
      c.fillRect(-1, -5, 2, 10);
      c.restore();
    }
  if (state === "broken") {
    // A cross over the middle, so a cut line does not rely on colour.
    const q = route.at(route.length / 2);
    c.beginPath();
    for (const s of [-1, 1]) {
      c.moveTo(q.x - 6 * s, q.y - 6);
      c.lineTo(q.x + 6 * s, q.y + 6);
    }
    c.lineWidth = 7;
    c.strokeStyle = surface.scrim;
    c.stroke();
    c.lineWidth = 3;
    c.strokeStyle = tone;
    c.stroke();
  }
  c.restore();
}
