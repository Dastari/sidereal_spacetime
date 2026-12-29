/**
 * Pure Babylon-free glow-card vertex builder for station lamps, shared by the
 * off-thread exterior worker and `glow-cards.ts`.
 */
import type { Point3, StationGlow, StationSlot } from "./geometry-core";

export const GLOW_CARD_STRIDE = 12;
/** Metres the light reaches round a strip, and more for a thick one. */
const STRIP_REACH_M = 0.42,
  ROUND_REACH_M = 0.45,
  /** Strips thinner than this, metres, shine less: lines in a floor. */
  FULL_WIDTH_M = 0.06,
  /** The faction's own light lines are thin but shine as much as a lamp. */
  LINE_WIDTH_M = 0.035,
  /** Strips closer than this shine as one, without bright spots between. */
  JOIN_M = 0.4;

const length = (v: Point3) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Strips that go on in the next piece become one card. */
export function joinStationGlows(
  glows: readonly StationGlow[],
): readonly StationGlow[] {
  const out: StationGlow[] = [],
    lines = new Map<
      string,
      {
        first: StationGlow;
        along: Point3;
        v: Point3;
        parts: [number, number][];
      }
    >();
  for (const glow of glows) {
    const long = length(glow.u);
    if (glow.round || long < length(glow.v)) {
      out.push(glow);
      continue;
    }
    let along = glow.u.map((n) => n / long) as Point3,
      v = glow.v;
    if ((along.find((n) => Math.abs(n) > 1e-3) ?? 1) < 0) {
      along = along.map((n) => -n) as Point3;
      v = v.map((n) => -n) as Point3;
    }
    const middle = dot(glow.at, along),
      key = [
        glow.slot,
        glow.row,
        ...along.map((n) => Math.round(n * 200)),
        ...glow.at.map((n, k) => Math.round((n - along[k]! * middle) * 25)),
        ...v.map((n) => Math.round(n * 100)),
      ].join(),
      line = lines.get(key);
    const part: [number, number] = [middle - long, middle + long];
    if (line) line.parts.push(part);
    else lines.set(key, { first: glow, along, v, parts: [part] });
  }
  for (const { first, along, v, parts } of lines.values()) {
    parts.sort((a, b) => a[0] - b[0]);
    const add = ([from, to]: [number, number]) => {
      const middle = dot(first.at, along),
        by = (from + to) / 2 - middle;
      out.push({
        ...first,
        at: first.at.map((n, k) => n + along[k]! * by) as Point3,
        u: along.map((n) => (n * (to - from)) / 2) as Point3,
        v,
      });
    };
    let now = parts[0]!;
    for (const part of parts.slice(1))
      if (part[0] - now[1] < JOIN_M) now = [now[0], Math.max(now[1], part[1])];
      else {
        add(now);
        now = part;
      }
    add(now);
  }
  return out;
}

/** Four corners for each card, ready for the one mesh that draws them. */
export function stationGlowCards(
  glows: readonly StationGlow[],
  colorOf: (slot: StationSlot, row: number) => readonly number[],
  /** Metres that the lamps stand above the mesh. */
  up = 0,
): Float32Array {
  const joined = joinStationGlows(glows),
    out = new Float32Array(joined.length * 4 * GLOW_CARD_STRIDE);
  joined.forEach(({ at, u, v, round, slot, row }, card) => {
    const [hu, hv] = [length(u), length(v)],
      power = round
        ? 1
        : Math.min(
            1,
            (Math.min(hu, hv) * 2) /
              (slot === "emit_a" ? LINE_WIDTH_M : FULL_WIDTH_M),
          ) ** 0.8,
      reach = round
        ? ROUND_REACH_M + 1.4 * Math.max(hu, hv)
        : STRIP_REACH_M * power + 1.4 * Math.min(hu, hv, 0.2),
      // A round lamp is a dot that shines `reach` metres past its rim.
      half = round ? [hu * 0.5, hv * 0.5] : [hu, hv],
      [x, y] = [half[0]! + reach, half[1]! + reach],
      color = colorOf(slot, row).map((part) => part * power);
    [
      [-x, -y],
      [x, -y],
      [x, y],
      [-x, y],
    ].forEach(([a, b], corner) => {
      const place = at.map((n, k) =>
        round ? n : n + (u[k]! / hu) * a! + (v[k]! / hv) * b!,
      );
      out.set(
        [
          place[0]!,
          place[1]! + up,
          place[2]!,
          a!,
          b!,
          half[0]!,
          half[1]!,
          round ? -reach : reach,
          ...color,
          slot === "emit_a" || slot === "emit_b" ? 1 : 0,
        ],
        (card * 4 + corner) * GLOW_CARD_STRIDE,
      );
    });
  });
  return out;
}
