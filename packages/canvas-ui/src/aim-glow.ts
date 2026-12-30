import type { FireCone, FireOverlay } from "./fire-control";
import type { LinePen, LineStyle } from "./line-pen";

type Point = { x: number; y: number };
const cyan = "#78e7ff",
  gold = "#ffd697",
  rimCyan = "#8ad8ec",
  turn = 2 * Math.PI;
const CYAN_SOLID: LineStyle = { color: cyan, alpha: 1 };
const EDGE_TICKS = [0.44, 0.7, 0.96] as const;
const CANNON_TICKS = [0.51, 0.63, 0.75] as const;
const TORPEDO_TICKS = [0.45, 0.72] as const;
const PD_TICKS = [0.82, 0.84] as const;
const SIDES_BOTH = [-1, 1] as const;
const SIDE_CENTER = [0] as const;
const HAZE_OPACITY_16 = [
  1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
] as const;

// Reusable scratch geometry for `drawAimGlow`. Every `LinePen` implementation
// (`LineStrips`, `canvasPen`) reads points, style, and opacity synchronously.
const scratchStyle: LineStyle = { color: cyan, alpha: 1 };
const scratchFillStyle: LineStyle = { color: cyan, alpha: 1 };
const pPivot: Point = { x: 0, y: 0 };
const pPrevOuter: Point = { x: 0, y: 0 };
const pPrevInner: Point = { x: 0, y: 0 };
const pCurrOuter: Point = { x: 0, y: 0 };
const pCurrInner: Point = { x: 0, y: 0 };
const pTickA: Point = { x: 0, y: 0 };
const pTickB: Point = { x: 0, y: 0 };
const pTickC: Point = { x: 0, y: 0 };
const pEdgeEnd: Point = { x: 0, y: 0 };
const pTarget: Point = { x: 0, y: 0 };
const pOrigin: Point = { x: 0, y: 0 };
const pFlak: Point = { x: 0, y: 0 };
const triPoints: Point[] = [pPivot, pPrevInner, pCurrInner];
const triAlpha: number[] = [0, 0, 0];
const quadPoints: Point[] = [pPrevInner, pPrevOuter, pCurrOuter, pCurrInner];
const quadAlpha: number[] = [0, 0, 0, 0];
const segInner: Point[] = [pPrevInner, pCurrInner];
const segOuter: Point[] = [pPrevOuter, pCurrOuter];
const segTwo: Point[] = [pTickA, pTickB];
const segThree: Point[] = [pTickA, pTickB, pTickC];
const hazePoints: Point[] = Array.from({ length: 18 }, () => ({ x: 0, y: 0 }));
const circleBufs = new Map<number, Point[]>();
function circleBuf(n: number): Point[] {
  let buf = circleBufs.get(n);
  if (!buf) {
    buf = Array.from({ length: n + 1 }, () => ({ x: 0, y: 0 }));
    circleBufs.set(n, buf);
  }
  return buf;
}

function setScreen(out: Point, p: Point, width: number, height: number) {
  out.x = p.x * width;
  out.y = p.y * height;
}
function setMix(out: Point, a: Point, b: Point, t: number) {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
}

/** Projected range samples keep the same yaw pivot, falloff and horizon gaps as
 * the shot. Fade at both limits, without a line from the mount to either edge. */
export function drawAimGlow(
  pen: LinePen,
  frame: FireOverlay,
  width: number,
  height: number,
  ink: string,
) {
  const stroke = (points: readonly Point[], alpha: number, color = cyan) => {
    scratchStyle.color = color;
    scratchStyle.alpha = alpha;
    pen.stroke(points, scratchStyle);
  };
  const strokeCircle = (
    p: Point,
    r: number,
    alpha: number,
    color: string,
    from = 0,
    to = turn,
    n = 24,
  ) => {
    const buf = circleBuf(n);
    for (let i = 0; i <= n; i++) {
      const a = from + ((to - from) * i) / n;
      const pt = buf[i]!;
      pt.x = p.x + r * Math.sin(a);
      pt.y = p.y - r * Math.cos(a);
    }
    stroke(buf, alpha, color);
  };
  function haze(p: Point, radius: number, alpha: number, color = cyan) {
    hazePoints[0]!.x = p.x;
    hazePoints[0]!.y = p.y;
    for (let i = 0; i <= 16; i++) {
      const a = (turn * i) / 16;
      const pt = hazePoints[i + 1]!;
      pt.x = p.x + radius * Math.sin(a);
      pt.y = p.y - radius * Math.cos(a);
    }
    scratchFillStyle.color = color;
    scratchFillStyle.alpha = alpha;
    pen.fill(hazePoints, scratchFillStyle, HAZE_OPACITY_16);
  }
  function fan(f: FireCone, strength: number, lead: boolean) {
    setScreen(pPivot, f.origin, width, height);
    const count = f.outer.length - 1;
    if (count < 1) return;
    const arc = ((f.arc ?? 360) * Math.PI) / 180;
    const limited = !!f.edges.length;
    const edgeScale = Math.max(6, arc * 6);
    const aimFraction = f.aimFraction ?? 0.5;
    const hasAimLight = lead && !!frame.pointer && f.distance > 1;
    let hasLast = false;
    let lastLight = 0;
    let lastRim = 0;
    let along = 0;
    for (let i = 0; i <= count; i++) {
      const a = f.outer[i],
        b = f.inner[i];
      if (!a || !b) {
        hasLast = false;
        continue;
      }
      setScreen(pCurrOuter, a, width, height);
      setScreen(pCurrInner, b, width, height);
      const t = i / count;
      const edge = limited ? Math.min(1, Math.min(t, 1 - t) * edgeScale) : 1;
      const delta = Math.abs(t - aimFraction);
      const angle = (limited ? delta : Math.min(delta, 1 - delta)) * arc;
      const light = hasAimLight ? Math.exp(-18 * angle * angle) : 0;
      const rim = (0.12 + 0.25 * edge + 0.54 * light) * strength;
      const shade = edge * (0.095 + 0.23 * light) * strength;
      if (hasLast) {
        const mid = (lastRim + rim) / 2;
        // A smooth vertex ramp avoids per-frame texture uploads on either GPU backend.
        triAlpha[1] = lastLight;
        triAlpha[2] = shade;
        pen.fill(triPoints, CYAN_SOLID, triAlpha);
        quadAlpha[0] = lastLight;
        quadAlpha[1] = lastLight * 0.25;
        quadAlpha[2] = shade * 0.25;
        quadAlpha[3] = shade;
        pen.fill(quadPoints, CYAN_SOLID, quadAlpha);
        stroke(segInner, mid * 0.84);
        stroke(segOuter, mid, light > 0.42 ? gold : rimCyan);
        along += Math.hypot(
          pCurrOuter.x - pPrevOuter.x,
          pCurrOuter.y - pPrevOuter.y,
        );
        if (lead && along >= 48) {
          along = 0;
          const len = Math.hypot(
            pCurrOuter.x - pPivot.x,
            pCurrOuter.y - pPivot.y,
          );
          if (len > 12) {
            setMix(pTickA, pCurrOuter, pPivot, 5 / len);
            pTickB.x = pCurrOuter.x;
            pTickB.y = pCurrOuter.y;
            stroke(segTwo, 0.4);
          }
        }
      }
      pPrevOuter.x = pCurrOuter.x;
      pPrevOuter.y = pCurrOuter.y;
      pPrevInner.x = pCurrInner.x;
      pPrevInner.y = pCurrInner.y;
      lastLight = shade;
      lastRim = rim;
      hasLast = true;
    }
    if (lead)
      for (const edge of f.edges) {
        setScreen(pEdgeEnd, edge, width, height);
        const length = Math.hypot(pEdgeEnd.x - pPivot.x, pEdgeEnd.y - pPivot.y);
        if (length < 24) continue;
        const step = 4 / length;
        for (const t of EDGE_TICKS) {
          setMix(pTickA, pPivot, pEdgeEnd, t);
          haze(pTickA, 10, 0.32);
          setMix(pTickA, pPivot, pEdgeEnd, t - step);
          setMix(pTickB, pPivot, pEdgeEnd, t + step);
          stroke(segTwo, 0.65);
        }
      }
  }
  // Keep combined secondary brightness bounded even for very large groups.
  const others = frame.others;
  if (others?.length) {
    const secondary = 0.54 / others.length;
    for (let i = 0; i < others.length; i++) fan(others[i]!, secondary, false);
  }
  fan(frame, 1, true);
  if (!frame.pointer || frame.distance <= 1) return;
  setScreen(pTarget, frame.pointer, width, height);
  setScreen(pOrigin, frame.origin, width, height);
  const dx = pTarget.x - pOrigin.x,
    dy = pTarget.y - pOrigin.y,
    d = Math.hypot(dx, dy);
  if (d < 1) return;
  const setPoint = (out: Point, t: number, off = 0) => {
    out.x = pOrigin.x + t * dx - (off * dy) / d;
    out.y = pOrigin.y + t * dy + (off * dx) / d;
  };
  haze(pTarget, 17, 0.44, ink);
  if (!frame.inside || frame.distance > frame.range) return;
  const comp = frame.component;
  const dot = comp ? comp.indexOf(".") : -1;
  const kind = comp ? (dot < 0 ? comp : comp.slice(0, dot)) : undefined;
  switch (kind) {
    case "railgun":
    case "laser-cannon": {
      const rail = !!comp?.startsWith("railgun.");
      for (const side of rail ? SIDES_BOTH : SIDE_CENTER) {
        for (let i = 0; i < 12; i++) {
          const t = i / 12,
            next = (i + 1) / 12;
          const strength = 0.72 * Math.sin(Math.PI * t) * (0.3 + t);
          setPoint(pTickA, 0.08 + t * 0.88, side * (6 - t * 4.3));
          setPoint(pTickB, 0.08 + next * 0.88, side * (6 - next * 4.3));
          stroke(segTwo, strength);
          if (!rail) {
            setPoint(pTickA, t, 1);
            setPoint(pTickB, next, 1);
            stroke(segTwo, strength * 0.7);
          }
        }
      }
      break;
    }
    case "autocannon":
    case "side-cannon":
      for (const side of SIDES_BOTH)
        for (const t of CANNON_TICKS) {
          setPoint(pTickA, t, 3 * side);
          setPoint(pTickB, t + Math.min(0.09, 5 / d), 3 * side);
          stroke(segTwo, 0.8);
        }
      break;
    case "torpedo-launcher":
      for (const t of TORPEDO_TICKS)
        for (const side of SIDES_BOTH) {
          setPoint(pTickA, t - 5 / d, 14 * side);
          setPoint(pTickB, t, 9 * side);
          setPoint(pTickC, t + 5 / d, 9 * side);
          stroke(segThree, 0.85);
        }
      break;
    case "plasma-turret":
      haze(pTarget, 39, 0.66, "#609fff");
      strokeCircle(pTarget, 23, 0.64, "#b4ceff");
      break;
    case "flak-cannon":
      for (let i = 0; i < 22; i++) {
        const a = (i * turn) / 22,
          r = 25 + 4 * Math.sin(47 * i);
        pFlak.x = pTarget.x + Math.sin(a) * r;
        pFlak.y = pTarget.y + Math.cos(a) * r;
        haze(pFlak, 3, 0.87);
      }
      break;
    case "missile-pod":
      for (let i = 0; i < 3; i++)
        strokeCircle(
          pTarget,
          22,
          0.85,
          ink,
          (i * turn) / 3 + 0.28,
          ((i + 1) * turn) / 3 - 0.28,
          9,
        );
      break;
    case "point-defense":
      for (let i = 1; i < frame.outer.length; i++) {
        const p = frame.outer[i - 1],
          q = frame.outer[i];
        if (
          !p ||
          !q ||
          i % 2 ||
          Math.abs(i / (frame.outer.length - 1) - (frame.aimFraction ?? 0.5)) >
            0.18
        )
          continue;
        setScreen(pCurrOuter, p, width, height);
        setScreen(pPrevOuter, q, width, height);
        for (const t of PD_TICKS) {
          setMix(pTickA, pOrigin, pCurrOuter, t);
          setMix(pTickB, pOrigin, pPrevOuter, t);
          stroke(segTwo, 0.7);
        }
      }
  }
  if (frame.charge)
    strokeCircle(pTarget, 17, 1, gold, 0, turn * frame.charge, 32);
}
