import { TUMBE_PLAN } from "@sidereal/content/station-plan";
import { expect, test } from "vitest";
import { resolveFixedObstacles, type RigidBody } from "@sidereal/sim/collision";
import { isMassive } from "@sidereal/sim/rock-carving";
import { rockGrid, unpackCells } from "@sidereal/sim/rock-pieces";
import {
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  readRockVeins,
  resolveProceduralFieldRock,
  stepFieldRespawns,
} from "./asteroid-fields";
import * as worldModule from "./index";
import { held, miner } from "./mining-test-field";
import { startQuest } from "./rules/quests";

const massive = () =>
  miner({
    ...{ minRadius: 45, maxRadius: 45, density: 5, depth: 300, height: -8 },
    materials: (["iron-ore", "water-ice"] as const).map((materialId) => ({
      materialId,
      chancePct: 100,
      richness: { small: 700, medium: 700, large: 700 },
    })),
  });

test(
  "a massive rock is carved: a tunnel to fly through, a part that drifts off, and all of its ore",
  { timeout: 60_000 },
  () => {
    const { db, systemId, shipId, rock, auth, harness, ...m } = massive(),
      total = rock.veins.reduce((sum, vein) => sum + vein.totalUnits, 0),
      now = () => db.asteroidRockState.rockId.find(rock.id),
      inRock = () => {
        const found = resolveProceduralFieldRock(db, systemId, rock.id);
        return found
          ? readRockVeins(rock, found.state).reduce(
              (sum, vein) => sum + vein.remainingUnits,
              0,
            )
          : 0;
      },
      /** A ship of 8 m radius flies from the left to the right through the middle of the rock. */
      fly = () => {
        let ship: RigidBody = {
          ...{ id: "ship", x: rock.x - 70, y: rock.y, vx: 20, vy: 0 },
          ...{ heading: 0, omega: 0, massKg: 1e5, inertia: 1e6 },
          ...{ radius: 8, halfLength: 0 },
        };
        for (let i = 0; i < 160; i++) {
          const next = { ...ship, x: ship.x + ship.vx * 0.05 };
          ship = resolveFixedObstacles(
            ship,
            next,
            nearbyFieldRocksForMover(db, systemId, {
              ...{ id: "ship", x: ship.x, y: ship.y },
              ...{ nextX: next.x, nextY: next.y, boundRadius: 8 },
            }),
            0.05,
          ).body;
        }
        return ship.x - rock.x;
      },
      shot = () =>
        fieldRocksForShot(
          db,
          systemId,
          { x: rock.x - 70, y: rock.y },
          { x: rock.x + 70, y: rock.y },
        );
    expect(isMassive(rock.radius)).toBe(true);
    expect(rock.height).toBe(0);
    // Whole, it has no row in the database, but the picture is told of its veins.
    m.goTo(rock);
    expect(
      worldModule
        .nearbyRockShapes(m.view())
        .find(({ rockId }) => rockId === rock.id),
    ).toMatchObject({
      cellsLeft: "",
      // Whole, it tells only its first ore.
      minerals: (
        { "iron-ore": "iron", "water-ice": "ice" } as Record<string, string>
      )[rock.veins[0]!.materialId],
    });
    expect(now()).toBeFalsy();
    const wall = fly();
    expect(wall).toBeLessThan(-35);
    expect(shot()[0]!.x).toBeLessThan(rock.x - 30);

    // Somebody waits for ice cut out of a rock (#1438): only the ice counts.
    const [{ id: cutter }] = [...db.character.iter()] as { id: string }[],
      errand = "ice-for-the-pumps",
      step = () => db.characterQuest.id.find(`${errand}|${cutter}`)!;
    db.stationPlanHost.insert({
      stationId: "tumbe",
      planId: TUMBE_PLAN.id,
      name: TUMBE_PLAN.name,
      planRevision: TUMBE_PLAN.revision,
      systemId,
      factionId: "",
      x: 9000,
      y: 5000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    });
    harness.withReducerTx(auth, (ctx) =>
      startQuest(ctx, cutter, "tumbe", errand, { level: () => 1 } as any),
    );
    expect(step()).toMatchObject({ step: 0, have: 0, waits: "deed" });

    const aim = { x: rock.x, y: rock.y };
    harness.withReducerTx(auth, (ctx) =>
      worldModule.carveRock(ctx, { shipId, rockId: rock.id, ...aim }),
    );
    // Both lasers of the ship, each at a cell of its own.
    const at = [...db.shipMiningBeam.iter()].map(({ cell }) => cell);
    expect(at.every((cell) => cell >= 0) && new Set(at).size).toBe(2);
    /** A part that the tunnel cut off is a rock in its own place: it stops a shot, and it can be carved. */
    const carve = (
      part: (typeof m)["pieces"] extends () => (infer P)[] ? P : never,
    ) => {
      expect(
        fieldRocksForShot(
          db,
          systemId,
          { x: part.x, y: part.y + 70 },
          { x: part.x, y: part.y - 70 },
        ).map(({ id }) => id),
      ).toContain(part.id);
      const { x } = db.shipWorldMotion.shipId.find(shipId)!;
      for (const { mountKey } of [...db.shipMiningBeam.iter()])
        db.shipMiningBeam.mountKey.delete(mountKey);
      m.goTo(part);
      m.mine(part.id);
      const before = m.afloat();
      for (let i = 0; i < 12; i++) m.cut();
      expect(m.afloat()).toBeGreaterThan(before);
      for (const { mountKey } of [...db.shipMiningBeam.iter()])
        db.shipMiningBeam.mountKey.delete(mountKey);
      m.goTo({ x: x + 40, y: rock.y, radius: 0 });
    };
    let cells = Infinity,
      idle = 0,
      parted = false;
    for (let i = 0; i < 400 && (shot().length || fly() < 60); i++) {
      const large = !parted && m.pieces().find((piece) => held([piece]) > 15);
      if (large) {
        parted = true;
        carve(large);
      }
      const idler = ![...db.shipMiningBeam.iter()].length,
        inWay = m.pieces().find(({ id }) => id === shot()[0]?.id);
      if (idler && inWay) {
        // A part that came loose has come to rest in the tunnel. It is a rock like any other.
        m.goTo(inWay);
        m.mine(inWay.id);
      } else if (idler) {
        // The way is clear as far as the laser reaches: on through the tunnel.
        const x = db.shipWorldMotion.shipId.find(shipId)!.x + 15;
        m.goTo({ x: x + 40, y: rock.y, radius: 0 });
        try {
          harness.withReducerTx(auth, (ctx) =>
            worldModule.carveRock(ctx, {
              ...{ shipId, rockId: rock.id },
              ...{ x: rock.x + 60, y: rock.y },
            }),
          );
        } catch (error) {
          // Nothing in reach yet: a little farther.
          expect(String(error)).toMatch("Too far away");
          continue;
        }
      }
      const onRock = [...db.shipMiningBeam.iter()].some(
        ({ rockId }) => rockId === rock.id,
      );
      m.cut();
      const left = unpackCells(
        now()!.cellsLeft,
        rockGrid(rock.seed, rock.radius),
      ).reduce((sum, one) => sum + one, 0);
      // Now and then the lasers only find their way on.
      idle = left < cells || !onRock ? 0 : idle + 1;
      expect(idle).toBeLessThan(4);
      cells = left;
      if (i % 10 === 0)
        expect(m.afloat() + inRock() + held(m.pieces())).toBe(total);
    }
    // Ore of neighbouring cells floats in one lump, not in one for each cell.
    const lumps = [...db.salvageContainer.iter()].filter(
      ({ kind }) => kind === "ore_chunk",
    ).length;
    expect(lumps).toBeLessThan(m.afloat() / 6);
    expect(step()).toMatchObject({ step: 1, waits: "report" });
    // Ship and shot go through where rock was.
    expect(shot()).toHaveLength(0);
    expect(fly()).toBeGreaterThan(60);
    expect(parted).toBe(true);
    expect(m.afloat() + inRock() + held(m.pieces())).toBe(total);
  },
);

test(
  "nothing is written while nobody carves or before a cell is done, and a carved rock grows back once",
  { timeout: 60_000 },
  () => {
    const { db, systemId, rock, world, ...m } = massive();
    m.goTo(rock);
    m.mine(rock.id);
    for (let i = 0; i < 8; i++) m.cut();
    const row = db.asteroidRockState.rockId.find(rock.id)!,
      beams = [...db.shipMiningBeam.iter()];
    m.cut(1_000n);
    expect(db.asteroidRockState.rockId.find(rock.id)).toEqual(row);
    expect([...db.shipMiningBeam.iter()]).toEqual(beams);
    for (const { mountKey } of beams)
      db.shipMiningBeam.mountKey.delete(mountKey);
    const later = row.updatedMicros + 3n * 86_400_000_000n;
    expect(stepFieldRespawns(db, systemId, later - 1n)).toBe(0);
    // Not around a ship that is in it.
    expect(stepFieldRespawns(db, systemId, later, 32, () => true)).toBe(0);
    expect(stepFieldRespawns(db, systemId, later)).toBe(1);
    expect(stepFieldRespawns(db, systemId, later * 2n)).toBe(0);
    const again = resolveProceduralFieldRock(db, systemId, rock.id)!;
    expect(again.rock).toMatchObject({ x: rock.x, y: rock.y, radius: 45 });
    expect(readRockVeins(again.rock, again.state)).toMatchObject(
      again.rock.veins.map(({ totalUnits }) => ({
        remainingUnits: totalUnits,
      })),
    );
  },
);
