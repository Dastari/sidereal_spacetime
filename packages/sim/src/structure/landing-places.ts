/** Where the struts of a ship can stand: in pairs under its hull, clear of its doors
 * (owner, 2026-12-26). The plans carry the result, see `@sidereal/content/ship-landing`;
 * a hull that a player has changed asks again. */
import type { ShipStrutPlace } from "@sidereal/content/ship-landing";
import { POD_HEIGHT, type StructureInput } from "./input";
import { STRUTS, type StrutSize } from "./landing";
import { TEXELS, toPlan, type Pt2 } from "./layers";
import { bendAt, curveAt, holds } from "./outline";
import { frameOf, lengthOf } from "./pen";

/** From this length on, metres, a ship stands on the large ones. */
const LARGE = 30;
/** Under the engines of a shorter one than this large ones look too big. */
const STRONG = 20;
/** Room beside a housing, texels. */
const AIR = { S: 0.75, M: 2, L: 2 };
/** Narrowest curve that a strut stands under, metres of its radius. */
const ROUND = 3;
/** On a round bow a strut stands a little beside the hull line, metres. */
const BESIDE = 0.3;
/** Most of its length that a ship reaches over its struts, at each end. */
const OVER = 0.36;

export function strutSize(input: StructureInput): StrutSize {
  const xs = input.volumes.flatMap(({ outline }) => outline.map((p) => p[0]));
  return input.small
    ? "S"
    : Math.max(...xs) - Math.min(...xs) >= LARGE
      ? "L"
      : "M";
}
interface Place {
  x: number;
  y: number;
  turn: number;
}
/** Every place, a quarter of a metre apart, on the sides that look to port or starboard. */
function places(input: StructureInput, size: StrutSize) {
  const reach = STRUTS[size].half + AIR[size],
    // The leaves of its own doors open towards the stairs.
    swing = STRUTS[size].half * (size === "S" ? 0.2 : 0.5),
    out: Place[] = [];
  for (const volume of input.volumes) {
    const { outline, rooms, z } = volume;
    // Under the hull itself, or under an engine pod.
    if (!rooms && z[1] - z[0] < POD_HEIGHT) continue;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!,
        length = lengthOf(a, b) * TEXELS,
        frame = frameOf(a, b),
        [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)],
        round = curveAt(outline, i);
      // On a round corner only its middle: the housing touches it there.
      if (Math.abs(c) < 0.6 || (round && !roundAt(outline, i, reach))) return;
      // Doors for people need room for their stairs, those for goods for the loader.
      const doors = input.mounts.flatMap(({ door, at, cells }) => {
        const [dx, dy] = [at[0] - a[0], at[1] - a[1]],
          along = (dx * c + dy * s) * TEXELS;
        return door && Math.abs(dy * c - dx * s) < 0.1
          ? [
              [
                along - cells[0] * 8 - swing,
                along + cells[0] * 8 + swing,
              ] as const,
            ]
          : [];
      });
      const steps = [length / 2];
      if (!round)
        for (let u = Math.ceil(reach / 4) * 4; u <= length - reach; u += 4)
          steps.push(u);
      for (const u of steps) {
        if (!round && (u < reach || u > length - reach)) continue;
        if (doors.some(([p, q]) => u + reach > p && u - reach < q)) continue;
        const [x, y] = toPlan(frame, u, 0),
          [px, py] = toPlan(frame, u, -4);
        // Another part of the ship stands before it, or hangs over the foot.
        if (
          input.volumes.some(
            (v) =>
              v !== volume &&
              v.z[1] - v.z[0] >= POD_HEIGHT &&
              holds(v.outline, px, py),
          )
        )
          continue;
        out.push({ x, y, turn: frame.turn });
      }
    });
  }
  return out;
}
/** Whether a strut of a plan still stands well: along the edge of the hull, clear of doors. */
export function standsHere(
  input: StructureInput,
  [size, x, y, degrees]: ShipStrutPlace,
): boolean {
  const turn = (degrees * Math.PI) / 180,
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    /** Along its housing, and how far beside it. */
    from = ([px, py]: Pt2) =>
      [
        (px - x) * c + (py - y) * s,
        Math.abs((py - y) * c - (px - x) * s),
      ] as const;
  return (
    input.volumes.some(({ outline }) =>
      outline.some((a, i) => {
        const [u, off] = from(a),
          [v, away] = from(outline[(i + 1) % outline.length]!);
        return u < 0.01 && v > -0.01 && off < BESIDE && away < BESIDE;
      }),
    ) &&
    !input.mounts.some(({ door, at, cells }) => {
      const [u, off] = from(at);
      return (
        door &&
        off < 0.1 &&
        Math.abs(u) < STRUTS[size].half / TEXELS + cells[0] / 2 - 0.01
      );
    })
  );
}
/** Whether a ship on these struts tips over neither its stern nor its bow. */
export function balanced(
  { volumes }: StructureInput,
  struts: readonly ShipStrutPlace[],
): boolean {
  const xs = volumes.flatMap(({ outline }) => outline.map((p) => p[0])),
    [stern, bow] = [Math.min(...xs), Math.max(...xs)],
    at = struts.map((p) => p[1]),
    most = (bow - stern) * OVER;
  return Math.min(...at) - stern <= most && bow - Math.max(...at) <= most;
}
/** The middle of a round corner that is wide enough for a housing. */
function roundAt(outline: readonly Pt2[], i: number, reach: number) {
  const n = outline.length,
    size = (k: number) =>
      lengthOf(outline[(k + n) % n]!, outline[(k + n + 1) % n]!) * TEXELS;
  let [from, to, before, after] = [i, i, 0, 0];
  while (i - from < n && curveAt(outline, (from - 1 + n) % n))
    before += size(--from);
  while (to - i < n && curveAt(outline, (to + 1) % n)) after += size(++to);
  const turn = (to - from + 1) * Math.abs(bendAt(outline, (i + 1) % n)),
    long = before + size(i) + after;
  return (
    Math.abs(before - after) < size(i) * 1.01 &&
    long >= 2 * reach &&
    long / turn >= ROUND * TEXELS
  );
}
/** Under the middle of the bow: a ship that is round there stands on three. */
function nosePlace(input: StructureInput, size: StrutSize): ShipStrutPlace {
  const { outline } = input.volumes[0]!,
    x = Math.max(...outline.map((p) => p[0])),
    ys = outline.filter((p) => p[0] > x - 1e-6).map((p) => p[1]);
  return [size, x, (Math.min(...ys) + Math.max(...ys)) / 2, 90];
}
export function strutPlaces(input: StructureInput): ShipStrutPlace[] {
  const usual = strutSize(input),
    // Port looks to stern, starboard to the bow.
    sidesFor = (size: StrutSize) => {
      const all = places(input, size);
      return [1, -1].map((s) =>
        all.filter(({ turn }) => Math.cos(turn) * s > 0),
      );
    },
    sides = sidesFor(usual),
    // The engines are the heavy end.
    heavy = usual === "M" ? sidesFor("L") : sides,
    xs = input.volumes.flatMap(({ outline }) => outline.map((p) => p[0])),
    [stern, bow] = [Math.min(...xs), Math.max(...xs)],
    long = bow - stern,
    ys = input.volumes.flatMap(({ outline }) => outline.map((p) => p[1])),
    wide = Math.max(...ys) - Math.min(...ys),
    want = long >= 24 ? [0.12, 0.47, 0.82] : [0.17, 0.78],
    out: ShipStrutPlace[] = [],
    taken: Place[] = [],
    apart = (2 * STRUTS[usual].half) / TEXELS + 1;
  for (const [k, share] of want.entries()) {
    const x = stern + long * share,
      strong =
        !k &&
        usual !== "S" &&
        long >= STRONG &&
        heavy.every((list) =>
          list.some((p) => Math.abs(p.x - x) < 0.12 * long),
        ),
      size = strong ? "L" : usual,
      free = (strong ? heavy : sides)
        .map((list) =>
          list.filter((p) =>
            taken.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > apart),
          ),
        )
        .map((list) =>
          list
            .map((p) => [p, Math.abs(p.x - x)] as const)
            .sort((p, q) => p[1] - q[1]),
        );
    let best: [Place, Place] | undefined,
      least = Infinity;
    for (const [p, far] of free[0]!)
      for (const [q, off] of free[1]!) {
        // Nothing after it can be better.
        if (far + off - wide * 0.25 >= least) break;
        const cost =
          Math.abs(p.x - x) +
          Math.abs(q.x - x) +
          // A pair stands level where it can, and as wide.
          Math.abs(p.x - q.x) * 1.05 -
          Math.abs(p.y - q.y) * 0.25 +
          (Math.abs(Math.cos(p.turn)) + Math.abs(Math.cos(q.turn)) < 1.9
            ? 1
            : 0);
        if (cost < least) [best, least] = [[p, q], cost];
      }
    if (!best || least > long * 0.45) {
      if (k === want.length - 1) out.push(nosePlace(input, usual));
      continue;
    }
    taken.push(...best);
    for (const { x, y, turn } of best)
      out.push([
        size,
        Math.round(x * 1000) / 1000,
        Math.round(y * 1000) / 1000,
        Math.round((turn * 180_000) / Math.PI) / 1000,
      ]);
  }
  return out;
}
