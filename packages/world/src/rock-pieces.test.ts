import { expect, test } from "vitest";
import {
  newAsteroidField,
  newSystemMap,
  type AsteroidField,
} from "@sidereal/content/system-map";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { ROCK_RULES, rockGrid, unpackCells } from "@sidereal/sim/rock-pieces";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  clearCompiledFieldCache,
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  resolveProceduralFieldRock,
  stepFieldRespawns,
} from "./asteroid-fields";
import { saveCharacter } from "./character-place";
import * as worldModule from "./index";
import { stepShipMiningBeams } from "./mining";
import { createWorldTestContext } from "./module-test-harness";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { stepRockPieces, type RockPieceRow } from "./rock-pieces";

/** A miner at the helm of a ship with two mining lasers, in a field of large rocks. */
function miner() {
  const world = createWorldTestContext(),
    { harness } = world,
    { db } = harness;
  world.configureStarterPrefab(
    SHIP_PLAN_PINS.find((p) => p.prefabId === "ind.m.mule-plan")!,
  );
  const session = world.connectDevPlayer("miner"),
    { auth } = session,
    { shipId } = world.enterPlayer(session, "Miner");
  world.stepWorldTicks(2);
  const seat = db.station.shipId.find(shipId)!;
  harness.withReducerTx(auth, (ctx) => {
    worldModule.claimInputControl(ctx, {});
    const actor = [...ctx.db.character.iter()].find((c) =>
      c.owner.isEqual(ctx.sender),
    )!;
    saveCharacter(ctx, {
      ...actor,
      localX: seat.localX,
      localY: seat.localY,
    });
  });
  const flight = [
    ...worldModule.ownAuthoredFlights(harness.viewContext(auth)),
  ].find((row) => row.shipId === shipId)!;
  harness.withReducerTx(auth, (ctx) =>
    worldModule.enterAuthoredPilot(ctx, {
      stationId: flight.stationId,
      expectedStationRevision: flight.stationRevision,
      operationId: "seat",
    }),
  );
  const pose = () => db.shipWorldMotion.shipId.find(shipId)!,
    { systemId, x, y } = pose();
  const field: AsteroidField = {
    ...newAsteroidField("disc", x, y),
    ...{ procedural: true, shape: "disc", outerRadius: 1600, depth: 2 },
    ...{ density: 40, edgeFalloff: 0.1, minRadius: 9, maxRadius: 14 },
    ...{ seed: 77, resources: [], finds: [] },
    materials: (["iron-ore", "water-ice"] as const).map((materialId) => ({
      materialId,
      chancePct: 100,
      richness: { small: 83, medium: 83, large: 83 },
    })),
  };
  clearCompiledFieldCache();
  const doc = { ...newSystemMap(systemId), radius: 50_000, fields: [field] },
    old = db.systemMapDefinition.id.find(systemId),
    map = {
      id: systemId,
      revision: (old?.revision ?? 0n) + 1n,
      documentJson: JSON.stringify(doc),
      updatedMicros: 1n,
      updatedBy: "test",
    };
  if (old) db.systemMapDefinition.id.update(map);
  else db.systemMapDefinition.insert(map);
  const { cellX, cellY } = spatialCell({ x, y }),
    rock = fieldRocksInCell(field, doc.bodies, cellX, cellY, { systemId })[0]!;
  return {
    ...{ world, harness, db, auth, shipId, systemId, rock },
    view: () => harness.viewContext(auth),
    pieces: () => [...db.asteroidRockPiece.iter()] as RockPieceRow[],
    goTo(to: { x: number; y: number; radius: number }) {
      const at = { x: to.x - to.radius - 40, y: to.y },
        cell = spatialCell(at);
      db.shipWorldMotion.shipId.update({
        ...pose(),
        ...at,
        ...{ vx: 0, vy: 0 },
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
      db.shipVicinity.shipId.delete(shipId);
      db.shipCell.shipId.delete(shipId);
    },
    mine: (rockId: string) =>
      harness.withReducerTx(auth, (ctx) =>
        worldModule.startMiningRock(ctx, { shipId, rockId }),
      ),
    cut() {
      world.advanceMicros(10_000_000n);
      world.stepShipPowerTicks(1);
      harness.withReducerTx(auth, (ctx) => stepShipMiningBeams(ctx));
    },
  };
}
const held = (rows: readonly RockPieceRow[]) =>
  rows.reduce(
    (sum, { veinsJson }) =>
      sum +
      (JSON.parse(veinsJson) as { remainingUnits: number }[]).reduce(
        (units, vein) => units + vein.remainingUnits,
        0,
      ),
    0,
  );

test(
  "a rock breaks into real rocks that break again, down to nothing, and no ore is lost or made",
  { timeout: 60_000 },
  () => {
    const { db, systemId, rock, ...m } = miner(),
      total = rock.veins.reduce((sum, vein) => sum + vein.totalUnits, 0),
      cutSoFar = () =>
        [...db.salvageContainer.iter()]
          .filter(({ kind }) => kind === "ore_chunk")
          .flatMap(({ containerId }) =>
            [...db.inventoryItem.iter()].filter(
              (item) => item.containerId === containerId,
            ),
          )
          .reduce((sum, item) => sum + item.quantity, 0);
    expect(total).toBeGreaterThan(100);
    m.goTo(rock);
    m.mine(rock.id);
    while (!m.pieces().length) {
      const before = cutSoFar();
      m.cut();
      expect(cutSoFar()).toBeGreaterThan(before);
    }
    // Broken early, with every unit accounted for, and the laser goes on with a piece.
    const first = m.pieces();
    expect(first.length).toBeGreaterThanOrEqual(2);
    expect(cutSoFar()).toBeLessThan(total * 0.45);
    expect(cutSoFar() + held(first)).toBe(total);
    expect(first.map(({ id }) => id)).toContain(
      [...db.shipMiningBeam.iter()][0]!.rockId,
    );
    // The old rock is gone, and each piece is seen, scanned, bumped into and shot at in its place.
    const seen = worldModule.nearbyFieldAsteroids(m.view()),
      shapes = worldModule.nearbyRockShapes(m.view());
    expect(seen.some(({ id }) => id === rock.id)).toBe(false);
    for (const piece of first) {
      const { id, x, y, radius } = piece,
        grid = rockGrid(piece.seed, piece.rockRadius),
        shape = shapes.find(({ rockId }) => rockId === id)!;
      expect(seen.find((row) => row.id === id)).toMatchObject({ x, y, radius });
      expect(
        worldModule
          .nearbyFieldRockVeins(m.view())
          .find(({ rockId }) => rockId === id)!.remainingUnits,
      ).toBe(held([piece]));
      expect(
        nearbyFieldRocksForMover(db, systemId, {
          ...{ id: "ship", x: x - 40, y, nextX: x, nextY: y, boundRadius: 5 },
        }).map((body) => body.id),
      ).toContain(id);
      expect(
        fieldRocksForShot(db, systemId, { x: x - 40, y }, { x: x + 40, y }).map(
          (body) => body.id,
        ),
      ).toContain(id);
      expect(unpackCells(shape.cellsLeft, grid)).toContain(1);
    }
    let again = 0;
    for (let i = 0; i < 80 && m.pieces().length; i++) {
      if (![...db.shipMiningBeam.iter()].length) {
        m.goTo(m.pieces()[0]!);
        m.mine(m.pieces()[0]!.id);
      }
      const known = new Set(m.pieces().map(({ id }) => id));
      m.cut();
      if (m.pieces().some(({ id }) => !known.has(id))) again++;
      expect(cutSoFar() + held(m.pieces())).toBe(total);
    }
    expect(again).toBeGreaterThan(0);
    expect(m.pieces()).toHaveLength(0);
    expect(cutSoFar()).toBe(total);
    expect([...db.shipMiningBeam.iter()]).toHaveLength(0);
  },
);

test(
  "pieces that nobody cuts are not written, go in time, and are gone long before the rock is back",
  { timeout: 60_000 },
  () => {
    const { db, systemId, rock, ...m } = miner();
    m.goTo(rock);
    m.mine(rock.id);
    while (!m.pieces().length) m.cut();
    for (const { mountKey } of [...db.shipMiningBeam.iter()])
      db.shipMiningBeam.mountKey.delete(mountKey);
    const rows = m.pieces(),
      [{ expiresMicros, lastMicros }] = rows as [RockPieceRow],
      back = db.asteroidRockState.rockId.find(rock.id)!.depletedUntilMicros,
      far = () => false,
      near = () => true;
    expect(lastMicros).toBeLessThan(back);
    expect(stepRockPieces(db, systemId, expiresMicros - 1n, far)).toBe(0);
    expect(m.pieces()).toEqual(rows);
    // In somebody's sight they stay a little longer, but not for ever.
    expect(stepRockPieces(db, systemId, expiresMicros, near)).toBe(0);
    expect(stepRockPieces(db, systemId, lastMicros, near)).toBe(rows.length);
    expect(stepFieldRespawns(db, systemId, back)).toBe(1);
    expect(m.pieces()).toHaveLength(0);
    // The new rock is found where it is now, not only by those who are near its old place.
    const grown = resolveProceduralFieldRock(db, systemId, rock.id)!.rock,
      { cellX, cellY } = spatialCell(grown);
    expect(grown).toMatchObject({ cellX, cellY });
    expect([cellX, cellY]).not.toEqual([rock.cellX, rock.cellY]);
    m.goTo(grown);
    expect(
      worldModule.nearbyFieldAsteroids(m.view()).map(({ id }) => id),
    ).toContain(rock.id);
  },
);

test(
  "in a field full of pieces no more rocks break: they are cut to the end",
  { timeout: 60_000 },
  () => {
    const { db, rock, ...m } = miner();
    m.goTo(rock);
    m.mine(rock.id);
    while (!m.pieces().length) m.cut();
    const [one] = m.pieces() as [RockPieceRow];
    for (let i = m.pieces().length; i < ROCK_RULES.maxPiecesPerField; i++)
      db.asteroidRockPiece.insert({
        ...one,
        id: `far~0.${i}`,
        x: 9e5,
        cellX: 9n,
      });
    const target = m
      .pieces()
      .filter(({ id }) => id.startsWith(rock.id))
      .sort((a, b) => b.radius - a.radius)[0]!;
    for (const { mountKey } of [...db.shipMiningBeam.iter()])
      db.shipMiningBeam.mountKey.delete(mountKey);
    m.goTo(target);
    m.mine(target.id);
    for (let i = 0; i < 40 && db.asteroidRockPiece.id.find(target.id); i++) {
      m.cut();
      expect(m.pieces().length).toBeLessThanOrEqual(
        ROCK_RULES.maxPiecesPerField,
      );
    }
    expect(db.asteroidRockPiece.id.find(target.id)).toBeNull();
    expect(m.pieces()).toHaveLength(ROCK_RULES.maxPiecesPerField - 1);
  },
);
