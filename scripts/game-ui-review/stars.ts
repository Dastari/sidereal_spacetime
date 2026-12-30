/** Charts of star systems for the review page (#3145): the two that the game has, and a made-up one of 25
 * that shows whether a design still holds later. */
import type {
  ChartedLane,
  ChartedSystem,
  StarChart,
  StarLaw,
} from "../../packages/canvas-ui/src/star-chart";
import { WATCH_FARES } from "../../packages/content/src/jump-gates";
import { SOLAR_SYSTEM } from "../../packages/content/src/shared-system";
import {
  HOME_SYSTEM,
  STAR_SYSTEMS,
} from "../../packages/content/src/star-systems";
import { STAR_KINDS } from "../../packages/content/src/stars";
import { jumpTravelSeconds } from "../../packages/sim/src/jump-travel";

/** The gate itself: line up, charge, open, the run into the light, and out of it. */
const GATE_S = 0.5 + 4 + 1.5 + 2.4 + 1.5;
const secondsOf = (a: ChartedSystem, b: ChartedSystem) =>
  GATE_S + jumpTravelSeconds(Math.hypot(a.x - b.x, a.y - b.y));

export function chartOfToday(): StarChart {
  const sun = SOLAR_SYSTEM.bodies.find(({ kind }) => kind === "star")!,
    home: ChartedSystem = {
      ...{
        id: HOME_SYSTEM,
        name: "Bosona",
        law: "watch",
        star: "star-yellow-r001",
      },
      ...{ x: sun.x, y: sun.y, radiusM: 76e6 },
      stations: ["Keystone"],
    },
    others = STAR_SYSTEMS.map(({ id, name, map, bodies }): ChartedSystem => ({
      ...{ id, name, law: "wild", star: "star-white-r001" },
      ...{ x: map.center.x, y: map.center.y, radiusM: map.radius },
      ships: ["Minots"],
      bodies: bodies.map((b) => ({
        ...b,
        appearance: b.kind === "star" ? "star-white-r001" : b.appearance,
      })),
    }));
  return {
    here: home.id,
    systems: [home, ...others],
    lanes: others.flatMap((to): ChartedLane[] => {
      const way = { from: home.id, to: to.id, seconds: secondsOf(home, to) };
      return [
        { ...way, id: "gate", law: "watch", fare: WATCH_FARES.M },
        { ...way, id: "wild", law: "wild", fare: 0 },
      ];
    }),
  };
}

/** TEST DATA. Nothing of this is in the game. */
export function chartOfMany(): StarChart {
  let seed = 90;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const systems: ChartedSystem[] = [],
    columns = [4, 6, 5, 6, 4];
  columns.forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      const n = systems.length + 1,
        x = (i - (count - 1) / 2 + (random() - 0.5) * 0.52) * 340e6,
        y = (2 - row + (random() - 0.5) * 0.46) * 300e6,
        wild = x + y * 0.5 > 230e6 || (x < -560e6 && y < 0);
      systems.push({
        ...{ id: `s${n}`, name: `System ${String(n).padStart(2, "0")}` },
        ...{ x, y, radiusM: 55e6 + random() * 25e6 },
        law: wild ? "wild" : "watch",
        star: STAR_KINDS.filter(({ id }) => id.startsWith("star-"))[n % 5]!.id,
        ...(n === 13
          ? {
              stations: ["Test station A", "Test station B"],
              ships: ["Test ship 1"],
            }
          : n === 4 || n === 17
            ? { ships: ["Test ship 2", "Test ship 3"] }
            : n === 8
              ? { stations: ["Test station C"] }
              : {}),
      });
    }
  });
  const alone = new Set(["s1", "s25"]),
    lanes: ChartedLane[] = [],
    far = (a: ChartedSystem, b: ChartedSystem) =>
      Math.hypot(a.x - b.x, a.y - b.y),
    join = (
      a: ChartedSystem,
      b: ChartedSystem,
      more: Partial<ChartedLane> = {},
    ) => {
      const law: StarLaw =
        a.law === "wild" && b.law === "wild" ? "wild" : "watch";
      lanes.push({
        ...{ id: `${a.id}-${b.id}`, from: a.id, to: b.id, law },
        ...{
          seconds: secondsOf(a, b),
          fare: law === "wild" ? 0 : WATCH_FARES.M,
        },
        ...more,
      });
    },
    // The shortest net that reaches everybody, and a few short cuts.
    reached = [systems[12]!],
    left = systems.filter((s) => s !== systems[12] && !alone.has(s.id));
  while (left.length) {
    let best = [reached[0]!, left[0]!] as const;
    for (const a of reached)
      for (const b of left) if (far(a, b) < far(...best)) best = [a, b];
    join(...best);
    reached.push(best[1]);
    left.splice(left.indexOf(best[1]), 1);
  }
  const joined = (a: ChartedSystem, b: ChartedSystem) =>
    lanes.some((l) => l.id === `${a.id}-${b.id}` || l.id === `${b.id}-${a.id}`);
  let more = 0;
  reached.forEach((a, i) =>
    reached.slice(i + 1).forEach((b) => {
      if (more < 9 && !joined(a, b) && far(a, b) < 350e6) {
        more++;
        join(a, b, more === 4 ? { shut: "Too small for your ship" } : {});
      }
    }),
  );
  return { here: "s13", systems, lanes };
}
