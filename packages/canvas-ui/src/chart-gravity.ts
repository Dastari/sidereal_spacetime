import { SOLAR_SYSTEM } from "@sidereal/content/shared-system";
import type { Rect } from "./layout";
import { alpha } from "./kit/display/text";
import { palette } from "./toolkit";
type Point = { x: number; y: number };
type Well = Point & { radius: number; strength: number; star: boolean };
const catalog = new Map(SOLAR_SYSTEM.bodies.map((b) => [b.id, b]));
const smooth = (x: number) => x * x * (3 - 2 * x);

/** The chart bends only its grid. World-space contacts, clicks and trajectories
 * share one undistorted transform. Adapted from tactical_map_overlay.wgsl. */
export function warpedPoint(x: number, y: number, wells: readonly Well[]) {
  let u = x,
    v = y;
  for (const w of wells) {
    const dx = x - w.x,
      dy = y - w.y,
      d2 = dx * dx + dy * dy;
    if (d2 >= w.radius * w.radius) continue;
    const t = Math.sqrt(d2) / w.radius;
    const basin = (1 - smooth(t)) * (1 - t) ** 2;
    const relief = smooth(Math.max(0, Math.min(1, (t - 0.06) / 0.16)));
    const pull = 0.72 * w.strength * basin * relief;
    u -= dx * pull;
    v -= dy * pull;
  }
  return { x: u, y: v };
}
type Body = Point & { id: string; kind: string };
export function chartWells(
  bodies: readonly Body[],
  project: (p: Point) => Point,
  r: Rect,
  scale: number,
) {
  const wells: Well[] = [];
  for (const body of bodies) {
    const { x, y } = project(body),
      src = catalog.get(body.id),
      star = body.kind === "star";
    const radius = Math.min(
      360,
      Math.max(
        star ? 160 : 80,
        ((src?.radius ?? 25) * (star ? 1000 : 550)) / scale,
      ),
    );
    if (
      x < r.x - radius ||
      x > r.x + r.w + radius ||
      y < r.y - radius ||
      y > r.y + r.h + radius
    )
      continue;
    wells.push({
      x,
      y,
      radius,
      star,
      strength: star
        ? 1.32
        : Math.max(0.38, Math.min(0.95, (src?.radius ?? 24) / 32)),
    });
  }
  return wells.sort((a, b) => b.strength - a.strength).slice(0, 4);
}
export function orbits(
  bodies: readonly Body[],
  project: (p: Point) => Point,
  r: Rect,
  scale: number,
) {
  const paths = [];
  for (const b of bodies) {
    const src = catalog.get(b.id);
    if (!src?.parentId) continue;
    const parent = bodies.find((p) => p.id === src.parentId);
    if (!parent) continue;
    const p = project(parent),
      radius = src.orbitRadius / scale,
      span = Math.hypot(r.w, r.h) / 2;
    const distance = Math.hypot(p.x - r.x - r.w / 2, p.y - r.y - r.h / 2);
    if (radius < 12 || Math.abs(distance - radius) > span + 1 || radius > 1e6)
      continue;
    paths.push({ ...p, radius, moon: parent.kind !== "star" });
  }
  return paths;
}
export function drawOrbits(
  c: CanvasRenderingContext2D,
  paths: ReturnType<typeof orbits>,
  wells: Well[],
) {
  c.save();
  c.lineWidth = 1;
  for (const w of wells) {
    const gradient = c.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.radius);
    if (!gradient) continue;
    const tint = w.star ? palette.gold : palette.blue;
    gradient.addColorStop(0, alpha(tint, 0.05));
    gradient.addColorStop(0.35, alpha(tint, 0.1));
    gradient.addColorStop(1, alpha(tint, 0));
    c.fillStyle = gradient;
    c.fillRect(w.x - w.radius, w.y - w.radius, w.radius * 2, w.radius * 2);
  }
  for (const p of paths) {
    c.beginPath();
    c.arc(p.x, p.y, p.radius, 0, 2 * Math.PI);
    c.strokeStyle = alpha(palette.muted, p.moon ? 0.53 : 0.47);
    c.setLineDash(p.moon ? [3, 5] : []);
    c.stroke();
  }
  c.restore();
}
export function gridStroke(
  c: CanvasRenderingContext2D,
  r: Rect,
  horizontal: boolean,
  p: number,
  wells: readonly Well[],
  color: string,
) {
  const length = horizontal ? r.w : r.h,
    offset = horizontal ? r.y : r.x;
  if (
    !wells.some(
      (w) => Math.abs((horizontal ? w.y : w.x) - offset - p) < w.radius,
    )
  ) {
    c.fillStyle = color;
    if (horizontal) c.fillRect(r.x, r.y + p, r.w, 1);
    else c.fillRect(r.x + p, r.y, 1, r.h);
    return;
  }
  c.beginPath();
  c.lineWidth = 1;
  c.strokeStyle = color;
  for (let k = 0; k <= length + 8; k += 8) {
    const q = warpedPoint(
      r.x + (horizontal ? k : p) + 0.5,
      r.y + (horizontal ? p : k) + 0.5,
      wells,
    );
    if (k === 0) c.moveTo(q.x, q.y);
    else c.lineTo(q.x, q.y);
  }
  c.stroke();
}
