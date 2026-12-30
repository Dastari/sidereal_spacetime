import { expect, it } from "vitest";
import { LEAF_POCKET_M, hasOneLeaf, singleLeaves } from "./door-leaves";
import { PREFAB_SHIPS, SHIP_PLANS, STATION_PLANS } from "./prefabs";
import { STATION_PLANS as WALKED } from "./station-plan";
import { stationDoorPassable } from "./station-plan-rules";
import { deriveInterior } from "./ship-prefab";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";

const catalog = defaultPrefabComponentCatalog(),
  EPS = 1e-6;

it("gives every open leaf of every ship and own station a whole wall of its own", () => {
  let slid = 0,
    lifted = 0;
  for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS, ...STATION_PLANS]) {
    const interior = deriveInterior(doc, 0, catalog),
      slides = singleLeaves(interior),
      /** Where the open leaves lie, metres of the plan. */
      pockets: { id: string; from: number[]; to: number[] }[] = [];
    expect([...slides.keys()].sort(), doc.id).toEqual(
      interior.doors
        .filter(hasOneLeaf)
        .map(({ id }) => id)
        .sort(),
    );
    for (const door of interior.doors) {
      const slide = slides.get(door.id);
      if (!slide) {
        if (slide === 0) lifted++;
        continue;
      }
      slid++;
      if (door.pocket) continue;
      const [near, end] = slide < 0 ? [door.b, door.a] : [door.a, door.b],
        way = [end[0] - near[0], end[1] - near[1]],
        at = (d: number) => [end[0] + way[0]! * d, end[1] + way[1]! * d];
      // Every place of it lies in the line of a whole wall: no pane, window, door or
      // end of a wall, and so no room behind it either.
      for (const d of [EPS, 0.2, 0.4, LEAF_POCKET_M - EPS]) {
        const [x, y] = at(d) as [number, number];
        expect(
          interior.partitions.some(
            ({ a, b, type }) =>
              type === "wall.full" &&
              Math.abs(
                Math.hypot(x - a[0], y - a[1]) +
                  Math.hypot(x - b[0], y - b[1]) -
                  Math.hypot(b[0] - a[0], b[1] - a[1]),
              ) < EPS,
          ),
          `${doc.id} ${door.id} ${d}`,
        ).toBe(true);
      }
      pockets.push({ id: door.id, from: at(0), to: at(LEAF_POCKET_M) });
    }
    // Two leaves never want the same piece of wall.
    for (const p of pockets)
      for (const q of pockets)
        if (p.id < q.id) {
          const k = Math.abs(p.from[0]! - p.to[0]!) > EPS ? 0 : 1;
          const line = (s: typeof p) =>
              Math.abs(s.from[1 - k]! - s.to[1 - k]!) < EPS &&
              Math.abs(s.from[1 - k]! - p.from[1 - k]!) < EPS,
            [a, b] = [p, q].map(({ from, to }) =>
              [from[k]!, to[k]!].sort((m, n) => m - n),
            ) as [number[], number[]];
          expect(
            line(q) && a[0]! < b[1]! - EPS && b[0]! < a[1]! - EPS,
            `${doc.id} ${p.id} ${q.id}`,
          ).toBe(false);
        }
  }
  expect(slid).toBeGreaterThan(100);
  expect(lifted).toBeLessThan(slid / 5);
});

it("finds no door on a walked station that is as narrow", () => {
  for (const { id, doors } of WALKED)
    for (const door of doors)
      if (stationDoorPassable(door.kind))
        expect(door.width, `${id} ${door.id}`).toBeGreaterThanOrEqual(2);
});

it("lets only one of two doors have the short wall between them, and lifts beside glass", () => {
  const door = (id: string, x: number) => ({
      id,
      a: [x, 0] as [number, number],
      b: [x + 1, 0] as [number, number],
      type: "door.standard" as const,
      rooms: ["a", "b"] as [string, string],
      exterior: false,
    }),
    wall = (x: number, type: "wall.full" | "wall.glazed") =>
      ({
        a: [x, 0],
        b: [x + 1, 0],
        type,
        rooms: ["a", "b"],
        exterior: false,
      }) as never;
  expect([
    ...singleLeaves({
      doors: [door("one", 0), door("two", 2)],
      partitions: [wall(1, "wall.full"), wall(3, "wall.glazed")],
    }),
  ]).toEqual([
    ["one", 1],
    ["two", 0],
  ]);
});
