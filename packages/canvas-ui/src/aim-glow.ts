import type { FireCone, FireOverlay } from "./fire-control";
import type { LinePen } from "./line-pen";

type Point = { x: number; y: number };
const cyan = "#78e7ff",
  gold = "#ffd697",
  turn = 2 * Math.PI;
const mix = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** Projected range samples keep the same yaw pivot, falloff and horizon gaps as
 * the shot. Fade at both limits, without a line from the mount to either edge. */
export function drawAimGlow(
  pen: LinePen,
  frame: FireOverlay,
  width: number,
  height: number,
  ink: string,
) {
  const screen = (p: Point) => ({ x: p.x * width, y: p.y * height });
  const stroke = (points: Point[], alpha: number, color = cyan) =>
    pen.stroke(points, { color, alpha });
  const circle = (p: Point, r: number, from = 0, to = turn, n = 24) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / n;
      return { x: p.x + r * Math.sin(a), y: p.y - r * Math.cos(a) };
    });
  function haze(p: Point, radius: number, alpha: number, color = cyan) {
    const points = [p, ...circle(p, radius, 0, turn, 16)];
    pen.fill(
      points,
      { color, alpha },
      points.map((_, i) => (i ? 0 : 1)),
    );
  }
  function fan(f: FireCone, strength: number, lead: boolean) {
    const pivot = screen(f.origin),
      count = f.outer.length - 1;
    if (count < 1) return;
    const arc = ((f.arc ?? 360) * Math.PI) / 180;
    const limited = !!f.edges.length;
    let last:
      { outer: Point; inner: Point; light: number; rim: number } | undefined;
    let along = 0;
    for (let i = 0; i <= count; i++) {
      const a = f.outer[i],
        b = f.inner[i];
      if (!a || !b) {
        last = undefined;
        continue;
      }
      const outer = screen(a),
        inner = screen(b);
      const t = i / count;
      const edge = limited
        ? Math.min(1, Math.min(t, 1 - t) * Math.max(6, arc * 6))
        : 1;
      const delta = Math.abs(t - (f.aimFraction ?? 0.5));
      const angle = (limited ? delta : Math.min(delta, 1 - delta)) * arc;
      const light =
        lead && frame.pointer && f.distance > 1
          ? Math.exp(-18 * angle * angle)
          : 0;
      const rim = (0.12 + 0.25 * edge + 0.54 * light) * strength;
      const shade = edge * (0.095 + 0.23 * light) * strength;
      if (last) {
        const mid = (last.rim + rim) / 2;
        // A smooth vertex ramp avoids per-frame texture uploads on either GPU backend.
        pen.fill([pivot, last.inner, inner], { color: cyan, alpha: 1 }, [
          0,
          last.light,
          shade,
        ]);
        pen.fill(
          [last.inner, last.outer, outer, inner],
          { color: cyan, alpha: 1 },
          [last.light, last.light * 0.25, shade * 0.25, shade],
        );
        stroke([last.inner, inner], mid * 0.84);
        stroke([last.outer, outer], mid, light > 0.42 ? gold : "#8ad8ec");
        along += Math.hypot(outer.x - last.outer.x, outer.y - last.outer.y);
        if (lead && along >= 48) {
          along = 0;
          const len = Math.hypot(outer.x - pivot.x, outer.y - pivot.y);
          if (len > 12) stroke([mix(outer, pivot, 5 / len), outer], 0.4);
        }
      }
      last = { outer, inner, light: shade, rim };
    }
    if (lead)
      for (const edge of f.edges) {
        const end = screen(edge);
        const length = Math.hypot(end.x - pivot.x, end.y - pivot.y);
        if (length < 24) continue;
        for (const t of [0.44, 0.7, 0.96]) {
          haze(mix(pivot, end, t), 10, 0.32);
          stroke(
            [mix(pivot, end, t - 4 / length), mix(pivot, end, t + 4 / length)],
            0.65,
          );
        }
      }
  }
  // Keep combined secondary brightness bounded even for very large groups.
  const others = frame.others ?? [];
  for (const other of others)
    fan(other, 0.54 / Math.max(1, others.length), false);
  fan(frame, 1, true);
  if (!frame.pointer || frame.distance <= 1) return;
  const target = screen(frame.pointer),
    origin = screen(frame.origin);
  const dx = target.x - origin.x,
    dy = target.y - origin.y,
    d = Math.hypot(dx, dy);
  if (d < 1) return;
  const point = (t: number, off = 0) => ({
    x: origin.x + t * dx - (off * dy) / d,
    y: origin.y + t * dy + (off * dx) / d,
  });
  haze(target, 17, 0.44, ink);
  if (!frame.inside || frame.distance > frame.range) return;
  switch (frame.component?.split(".")[0]) {
    case "railgun":
    case "laser-cannon": {
      const rail = frame.component?.startsWith("railgun.");
      for (const side of rail ? [-1, 1] : [0]) {
        for (let i = 0; i < 12; i++) {
          const t = i / 12,
            next = (i + 1) / 12;
          const ray = (v: number) =>
            point(0.08 + v * 0.88, side * (6 - v * 4.3));
          const strength = 0.72 * Math.sin(Math.PI * t) * (0.3 + t);
          stroke([ray(t), ray(next)], strength);
          if (!rail) stroke([point(t, 1), point(next, 1)], strength * 0.7);
        }
      }
      break;
    }
    case "autocannon":
    case "side-cannon":
      for (const side of [-1, 1])
        for (const t of [0.51, 0.63, 0.75])
          stroke(
            [point(t, 3 * side), point(t + Math.min(0.09, 5 / d), 3 * side)],
            0.8,
          );
      break;
    case "torpedo-launcher":
      for (const t of [0.45, 0.72])
        for (const side of [-1, 1])
          stroke(
            [
              point(t - 5 / d, 14 * side),
              point(t, 9 * side),
              point(t + 5 / d, 9 * side),
            ],
            0.85,
          );
      break;
    case "plasma-turret":
      haze(target, 39, 0.66, "#609fff");
      stroke(circle(target, 23), 0.64, "#b4ceff");
      break;
    case "flak-cannon":
      for (let i = 0; i < 22; i++) {
        const a = (i * turn) / 22,
          r = 25 + 4 * Math.sin(47 * i);
        haze(
          { x: target.x + Math.sin(a) * r, y: target.y + Math.cos(a) * r },
          3,
          0.87,
        );
      }
      break;
    case "missile-pod":
      for (let i = 0; i < 3; i++)
        stroke(
          circle(
            target,
            22,
            (i * turn) / 3 + 0.28,
            ((i + 1) * turn) / 3 - 0.28,
            9,
          ),
          0.85,
          ink,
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
        for (const t of [0.82, 0.84])
          stroke([mix(origin, screen(p), t), mix(origin, screen(q), t)], 0.7);
      }
  }
  if (frame.charge)
    stroke(circle(target, 17, 0, turn * frame.charge, 32), 1, gold);
}
