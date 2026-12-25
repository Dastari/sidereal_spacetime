/** Where the struts of a ship can stand: in pairs under its hull, clear of its doors
 * (owner, 2026-12-26). The plans carry the result, see `@sidereal/content/ship-landing`;
 * a hull that a player has changed asks again. */
import type { ShipStrutPlace } from "@sidereal/content/ship-landing";
import { POD_HEIGHT, type StructureInput } from "./input";
import { STRUTS, type StrutSize } from "./landing";
import { TEXELS, toPlan } from "./layers";
import { curveAt, holds } from "./outline";
import { frameOf, lengthOf } from "./pen";

/** From this length on, metres, a ship stands on the large ones. */
const LARGE = 30;
/** Room beside a housing, texels. */
const AIR = 2;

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
  const reach = STRUTS[size].half + AIR,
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
        [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)];
      if (Math.abs(c) < 0.6 || curveAt(outline, i)) return;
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
      for (let u = Math.ceil(reach / 4) * 4; u <= length - reach; u += 4) {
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
    want = long >= 24 ? [0.12, 0.47, 0.82] : [0.17, 0.78],
    out: ShipStrutPlace[] = [],
    taken: Place[] = [],
    apart = (2 * STRUTS[usual].half) / TEXELS + 1;
  for (const [k, share] of want.entries()) {
    const x = stern + long * share,
      strong =
        !k &&
        usual !== "S" &&
        heavy.every((list) =>
          list.some((p) => Math.abs(p.x - x) < 0.12 * long),
        ),
      size = strong ? "L" : usual,
      free = (strong ? heavy : sides).map((list) =>
        list.filter((p) =>
          taken.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > apart),
        ),
      );
    let best: [Place, Place] | undefined,
      least = Infinity;
    for (const p of free[0]!)
      for (const q of free[1]!) {
        const cost =
          Math.abs(p.x - x) +
          Math.abs(q.x - x) +
          // A pair stands level, and as wide as it can.
          Math.abs(p.x - q.x) * 0.8 -
          Math.abs(p.y - q.y) * 0.25 +
          (Math.abs(Math.cos(p.turn)) + Math.abs(Math.cos(q.turn)) < 1.9
            ? 1
            : 0);
        if (cost < least) [best, least] = [[p, q], cost];
      }
    if (!best || least > long * 0.45) continue;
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
