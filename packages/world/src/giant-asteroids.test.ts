import { expect, test } from "vitest";
import {
  giantWalls,
  inHeart,
  type GiantHeart,
  type GiantShell,
} from "@sidereal/sim/giant-asteroid";
import { unpackCells } from "@sidereal/sim/rock-pieces";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  nearbyProceduralFieldRocks,
} from "./asteroid-fields";
import { nearbyGiants, sightPastGiants } from "./giant-asteroids";
import { stepGiants } from "./giant-contents";
import * as worldModule from "./index";
import { miner } from "./mining-test-field";
import { STANDS } from "./rock-pieces";

/** Not one of the game: a lump with a straight way from the south into one round hall. */
const SHELL: GiantShell = {
    ...{ seed: 7, stone: "none", dents: [] },
    body: [{ x: 0, y: 0, r: 180, tall: 0.6 }],
    mouth: [
      { x: 0, y: -190, r: 40, up: 90, down: 20 },
      { x: 0, y: -110, r: 30, up: 24, down: 18 },
    ],
  },
  HEART: GiantHeart = {
    ...{ cut: 6, seams: [] },
    hollows: [
      [
        { x: 0, y: -60, r: 28, up: 24, down: 18 },
        { x: 0, y: 30, r: 70, up: 40, down: 22 },
      ],
    ],
  },
  ROCK = { x: 40, y: 40, radius: 6, seed: 3 };

test("walls stand where the plan has none, and the hollow begins behind the mouth", () => {
  const { n, radius, solid } = giantWalls(SHELL, HEART),
    /** Beside the grid there is open space. */
    there = (x: number, y: number) => {
      const [i, j] = [x, y].map((v) =>
        Math.floor(((v + radius) * n) / 2 / radius),
      ) as [number, number];
      return i < 0 || j < 0 || i >= n || j >= n ? 0 : solid[j * n + i];
    };
  // Nowhere narrower than on the plan.
  for (const { x, y, r } of [...SHELL.mouth, ...HEART.hollows[0]!])
    for (let a = 0; a < 6.3; a += 0.3)
      for (const far of [0, 0.5, 0.93])
        expect(
          there(x + r * far * Math.cos(a), y + r * far * Math.sin(a)),
        ).toBe(0);
  expect(there(0, 140)).toBe(1);
  expect(there(-110, -40)).toBe(1);
  expect(inHeart(SHELL, HEART, { x: 0, y: 30 })).toBe(true);
  expect(inHeart(SHELL, HEART, { x: 0, y: -150 })).toBe(false);
  expect(inHeart(SHELL, HEART, { x: 0, y: 160 })).toBe(false);
  // Without its heart it is a rock with a bay, which says nothing of the ways.
  const bay = giantWalls(SHELL);
  expect(bay.solid[Math.floor(n / 2) * n + Math.floor(n / 2)]).toBe(1);
});

function giant() {
  const m = miner(),
    { db, systemId, world } = m,
    place = { x: m.rock.x + 6_000, y: m.rock.y },
    args = {
      ...{ operationId: "place-giant-1", id: "test-lump", systemId, ...place },
      shellJson: JSON.stringify(SHELL),
      heartJson: JSON.stringify(HEART),
      contentsJson: JSON.stringify({
        rocks: [{ ...ROCK, ores: [{ materialId: "iron-ore", units: 120 }] }],
        derelict: {
          ...{ prefabId: "ind.m.mule-plan", name: "Old hauler" },
          ...{ x: -20, y: 30, heading: 1, broken: [], holes: [] },
        },
      }),
    },
    set = (change: Partial<typeof args> = {}) =>
      m.harness.withReducerTx(world.operatorAuth, (ctx) =>
        worldModule.operatorSetGiantAsteroid(ctx, { ...args, ...change }),
      ),
    /** From the middle of the asteroid. */
    at = (x: number, y: number) => ({ x: place.x + x, y: place.y + y }),
    put = (x: number, y: number) => {
      const to = at(x, y),
        cell = spatialCell(to);
      db.shipWorldMotion.shipId.update({
        ...db.shipWorldMotion.shipId.find(m.shipId)!,
        ...{ ...to, vx: 0, vy: 0 },
        ...{ cellX: BigInt(cell.cellX), cellY: BigInt(cell.cellY) },
      });
      db.shipVicinity.shipId.delete(m.shipId);
      db.shipCell.shipId.delete(m.shipId);
      for (const { observerId } of [...db.spaceContacts.iter()])
        db.spaceContacts.observerId.delete(observerId);
    };
  return { ...m, place, set, at, put };
}

test("its walls stop ships and shots, and the way in is open", () => {
  const { db, systemId, set, at } = giant();
  set();
  const [giants] = [[...db.giantAsteroid.iter()]],
    n = giants[0]!.wallCells;
  expect(giants).toHaveLength(1);
  expect(
    unpackCells(giants[0]!.walls, { n, solid: new Uint8Array(n * n).fill(1) }),
  ).toEqual(giantWalls(SHELL, HEART).solid);
  const shot = (from: [number, number], to: [number, number]) =>
      fieldRocksForShot(db, systemId, at(...from), at(...to)),
    mover = (from: [number, number], to: [number, number]) =>
      nearbyFieldRocksForMover(db, systemId, {
        ...{ id: "ship", ...at(...from), boundRadius: 10 },
        ...{ nextX: at(...to).x, nextY: at(...to).y },
      });
  expect(shot([0, -300], [0, 20])).toEqual([]);
  expect(shot([-300, 0], [0, 0])).toHaveLength(1);
  expect(mover([0, -120], [0, -100])).toEqual([]);
  expect(mover([-190, 0], [-170, 0])).toHaveLength(1);
});

test("what is inside is told only to those who are inside or look in", () => {
  const { db, systemId, set, at, put, shipId, ...m } = giant();
  set();
  const [row] = [...db.giantAsteroid.iter()],
    wreck = row!.derelictId,
    told = () => {
      const view = m.view();
      return {
        giants: [...worldModule.nearbyGiantAsteroids(view)],
        ships: [...worldModule.visibleShipMotion(view)].map((s) => s.shipId),
        rocks: [...worldModule.nearbyFieldAsteroids(view)].filter(({ id }) =>
          id.startsWith("in:"),
        ),
      };
    };
  expect(db.ship.id.find(wreck)).toBeTruthy();
  // Behind it: a rock like any other, though the hall is less than 400 m away.
  put(0, 220);
  let now = told();
  expect(now.giants).toHaveLength(1);
  expect(now.giants[0]!.heartJson).toBe("");
  expect(JSON.stringify(now.giants)).not.toContain("iron");
  expect(now.ships).not.toContain(wreck);
  expect(now.rocks).toEqual([]);
  // Before the entrance one looks in.
  put(0, -260);
  now = told();
  expect(now.giants[0]!.heartJson).toBe(JSON.stringify(HEART));
  expect(now.ships).toContain(wreck);
  expect(now.rocks).toHaveLength(1);
  put(0, 20);
  now = told();
  expect(now.giants[0]!.heartJson).not.toBe("");
  // And not the amounts, which only the lasers find out.
  expect(JSON.stringify(now.giants)).not.toContain("120");
  expect(now.ships).toContain(wreck);
  put(0, 2_000);
  expect(told().giants).toEqual([]);
  expect(nearbyGiants(db, systemId, at(0, 2_000))).toEqual([]);

  // From inside one does not see through the rock either.
  const past = sightPastGiants(db, systemId, () => at(0, 30))!;
  expect(past(at(0, 250))).toBe(false);
  expect(past(at(0, -260))).toBe(true);
  expect(past(at(20, 40))).toBe(true);
  // A scanner reaches farther than the eye, but not through rock.
  const scans = (x: number, y: number) =>
    sightPastGiants(db, systemId, () => at(x, y), true)!;
  expect(scans(0, 3_000)(at(0, 30))).toBe(false);
  expect(scans(0, 30)(at(0, 3_000))).toBe(false);
  expect(scans(0, 3_000)(at(900, 3_000))).toBe(true);
});

test("a rock in it stands until it is cut up, and comes back days later while nobody is inside", () => {
  const { db, systemId, set, at, world, harness } = giant();
  set();
  const rocks = () => [...db.asteroidRockPiece.iter()],
    [rock] = rocks();
  expect(rock!.expiresMicros).toBe(STANDS);
  expect(
    nearbyProceduralFieldRocks(db, systemId, at(0, 30), () => false).some(
      ({ id }) => id === rock!.id,
    ),
  ).toBe(true);
  db.asteroidRockPiece.id.delete(rock!.id);
  const later = (micros: bigint) => {
    world.advanceMicros(micros);
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepGiants(ctx, systemId),
    );
  };
  later(6_000_000n);
  expect(rocks()).toEqual([]);
  later(2n * 24n * 3600n * 1_000_000n);
  expect(rocks()).toEqual([]);
  later(24n * 3600n * 1_000_000n);
  expect(rocks()).toHaveLength(1);
});

test("an operator puts it there only where there is room, and takes it away with all that lies in it", () => {
  const { db, set, put, shipId } = giant();
  put(0, 100);
  expect(() => set()).toThrow("is there");
  put(0, 3_000);
  set();
  const wreck = [...db.giantAsteroid.iter()][0]!.derelictId;
  put(0, 20);
  const gone = { operationId: "remove-giant-1", shellJson: "", heartJson: "" };
  expect(() => set(gone)).toThrow(shipId);
  put(0, 3_000);
  set(gone);
  expect([...db.giantAsteroid.iter()]).toEqual([]);
  expect([...db.asteroidRockPiece.iter()]).toEqual([]);
  expect(db.ship.id.find(wreck)).toBeFalsy();
});
