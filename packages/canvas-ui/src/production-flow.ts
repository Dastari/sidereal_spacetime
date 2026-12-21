import { palette, type CanvasUI } from "./toolkit";

type Point = { x: number; y: number };
type FlowState = "running" | "idle" | "blocked";
export type ProductionFlow = {
  from: Point;
  to: Point;
  kind: "belt" | "pipe" | "manual";
  state: FlowState;
  timeMs: number;
  reducedMotion: boolean;
};

/** Sample a rounded dogleg by distance, so arrows don't bunch at an elbow. */
export function routeFlow(from: Point, to: Point) {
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

export function drawProductionFlow(ui: CanvasUI, flow: ProductionFlow) {
  const { from, to, kind, state, reducedMotion, timeMs } = flow;
  const route = routeFlow(from, to);
  if (!Number.isFinite(route.length) || route.length < 4) return;
  const c = ui.ctx,
    manual = kind === "manual";
  const tone =
    state === "blocked"
      ? palette.red
      : state === "idle"
        ? palette.muted
        : kind === "pipe"
          ? palette.blue
          : palette.gold;
  const motion = state === "running" && !reducedMotion;
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  c.beginPath();
  c.moveTo(from.x, from.y);
  if (route.r) {
    c.arcTo(route.mid, from.y, route.mid, to.y, route.r);
    c.arcTo(route.mid, to.y, to.x, to.y, route.r);
  }
  c.lineTo(to.x, to.y);
  function stroke(width: number, color: string) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  if (!manual) {
    stroke(20, palette.well);
    stroke(17, "#516d8d");
    stroke(14, "#263e5b");
    stroke(10, "#0a1c33");
    c.setLineDash([2, 9]);
    stroke(10, "#253c54");
    c.setLineDash([]);
  } else {
    stroke(6, palette.well);
    stroke(2, palette.line);
  }
  if (kind === "pipe") {
    c.setLineDash([10, 18]);
    c.lineDashOffset = motion ? -timeMs / 25 : 0;
    stroke(5, tone);
    c.setLineDash([]);
  } else {
    const spacing = manual ? 14 : 23;
    const travel = motion ? (timeMs / 24) % spacing : spacing / 2;
    for (let d = travel; d < route.length; d += spacing) {
      const p = route.at(d);
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.angle);
      c.globalAlpha *= Math.min(1, d / 7, (route.length - d) / 7);
      if (state === "running") {
        c.shadowColor = tone;
        c.shadowBlur = 6;
      }
      c.beginPath();
      c.moveTo(-2.5, -4);
      c.lineTo(1.5, 0);
      c.lineTo(-2.5, 4);
      stroke(3, tone);
      c.restore();
    }
  }
  if (!manual) {
    for (const d of [0, route.length]) {
      const p = route.at(d);
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.angle);
      c.fillStyle = palette.well;
      c.fillRect(-6, -12, 12, 24);
      const metal = c.createLinearGradient(0, -10, 0, 10);
      ["#375371", "#adc8db", "#547593", "#25334c"].forEach((v, i) =>
        metal.addColorStop(i / 3, v),
      );
      c.fillStyle = metal;
      c.fillRect(-5, -10, 10, 20);
      c.fillStyle = tone;
      c.fillRect(-1, -5, 2, 10);
      c.restore();
    }
  }
  c.restore();
}
