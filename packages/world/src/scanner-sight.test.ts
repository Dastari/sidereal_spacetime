import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { scanBearing } from "@sidereal/sim/ship-defense";
import {
  rememberedIntelSight,
  rememberedSight,
  saveSight,
} from "./scanner-sight";
import { placedShips } from "./ship-place";

type Row = { observerId: string; sightJson: string };
const doc = prefabById("rj.m.marauder")!;
const mounts = prefabMountArcs(doc, defaultPrefabComponentCatalog());
/** Every kind of arc: all round, a half circle and a narrow cone, near and far. */
const arcs = mounts.slice(0, 3).map((arc, i) => ({
  ...arc,
  arcDeg: [360, 180, 40][i]!,
  boresightRad: i,
  rangeM: [150, 400, 300][i]!,
}));
const ship = (shipId: string, x: number, y: number, heading = 0) =>
  ({ shipId, systemId: "home", x, y, heading }) as never;
function database() {
  const rows = new Map<string, Row>();
  let writes = 0;
  const db = {
    scannerSight: {
      observerId: {
        find: (id: string) => rows.get(id),
        update: (row: Row) => (writes++, rows.set(row.observerId, row)),
      },
      insert: (row: Row) => (writes++, rows.set(row.observerId, row)),
    },
  } as never as Parameters<typeof saveSight>[0];
  return {
    db,
    view: Object.create(db, placedShips(db as never)) as object,
    writes: () => writes,
  };
}

test("the remembered sight is what the scanners measure, at every angle and distance", () => {
  const { db, view } = database();
  let seen = 0,
    missed = 0;
  for (let i = 0; i < 400; i++) {
    const source = ship("own", 1000 + i, -500, i * 0.37),
      others = Array.from({ length: 6 }, (_, n) => {
        const angle = i * 0.7 + n,
          away = 20 + ((i * 53 + n * 97) % 420);
        return ship(
          `other-${n}`,
          1000 + i + Math.cos(angle) * away,
          -500 + Math.sin(angle) * away,
        );
      });
    saveSight(db, source, others, doc, arcs);
    for (const working of [arcs, arcs.slice(1), arcs.slice(2), []]) {
      const measured = others
        .filter((row) =>
          working.some(
            (arc) => scanBearing(source, doc, arc, row) !== undefined,
          ),
        )
        .map((row) => (row as { shipId: string }).shipId);
      const remembered = rememberedSight(view, "own", doc, working);
      expect([...remembered!].sort()).toEqual(measured);
      seen += measured.length;
      missed += others.length - measured.length;
    }
  }
  expect(seen).toBeGreaterThan(500);
  expect(missed).toBeGreaterThan(500);
});
test("it is written only when a ship comes into sight or leaves it", () => {
  const { db, writes } = database();
  for (let step = 0; step < 50; step++)
    saveSight(
      db,
      ship("own", step, 0),
      [ship("other", step + 60, 5)],
      doc,
      arcs.slice(0, 1),
    );
  expect(writes()).toBe(1);
  saveSight(
    db,
    ship("own", 50, 0),
    [ship("other", 900, 5)],
    doc,
    arcs.slice(0, 1),
  );
  expect(writes()).toBe(2);
});
test("another scanner, another ship or a reducer measures for itself", () => {
  const { db, view } = database();
  saveSight(db, ship("own", 0, 0), [ship("other", 60, 5)], doc, arcs);
  expect(rememberedSight(view, "own", doc, arcs)).toBeDefined();
  const refitted = [{ ...arcs[0]!, rangeM: 200 }];
  expect(rememberedSight(view, "own", doc, refitted)).toBeUndefined();
  expect(rememberedSight(view, "other", doc, arcs)).toBeUndefined();
  expect(rememberedSight(db, "own", doc, arcs)).toBeUndefined();
});
test("rememberedIntelSight preserves exact per-arc ship and body hits", () => {
  const { db, view } = database();
  const source = ship("own", 1000, -500, 0.4);
  const others = [ship("other-0", 1060, -480), ship("other-1", 1900, -500)];
  const bodies = [
    { bodyId: "body-near", x: 1050, y: -510 },
    { bodyId: "body-far", x: 3000, y: 3000 },
  ];
  saveSight(db, source, others, doc, arcs, bodies);
  const intel = rememberedIntelSight(view, "own", doc, arcs);
  expect(intel).toBeDefined();
  for (let i = 0; i < arcs.length; i++) {
    const arc = arcs[i]!;
    const expectedShips = others
      .filter((o) => scanBearing(source, doc, arc, o) !== undefined)
      .map((o) => (o as { shipId: string }).shipId);
    const expectedBodies = bodies
      .filter((b) => scanBearing(source, doc, arc, b) !== undefined)
      .map((b) => b.bodyId);
    expect(intel!.ships[i]).toEqual(expectedShips);
    expect(intel!.bodies[i]).toEqual(expectedBodies);
  }
  // Legacy rows saved without bodies fall back cleanly to live measurement.
  saveSight(db, source, others, doc, arcs);
  expect(rememberedIntelSight(view, "own", doc, arcs)).toBeUndefined();
});
