import {
  newAsteroidField,
  newSystemMap,
  type AsteroidField,
} from "@sidereal/content/system-map";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  clearCompiledFieldCache,
  resolveProceduralFieldRock,
} from "./asteroid-fields";
import { saveCharacter } from "./character-place";
import * as worldModule from "./index";
import { stepShipMiningBeams } from "./mining";
import { createWorldTestContext } from "./module-test-harness";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { noteSystemMapChanged } from "./system-map";
import type { RockPieceRow } from "./rock-pieces";

/** The same ore in every run. In the game the secret of a server is made by chance. */
export function setSecret(
  db: ReturnType<typeof createWorldTestContext>["harness"]["db"],
) {
  const row = { id: 0, value: "5e".repeat(32), sinceMicros: 0n };
  if (db.lastingSecretRow.id.find(0)) db.lastingSecretRow.id.update(row);
  else db.lastingSecretRow.insert(row);
}
/** A miner at the helm of a ship with two mining lasers, in a field of large rocks. */
export function miner(rocks: Partial<AsteroidField> = {}) {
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
    ...rocks,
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
  noteSystemMapChanged(db, systemId);
  const { cellX, cellY } = spatialCell({ x, y }),
    [{ id }] = fieldRocksInCell(field, doc.bodies, cellX, cellY, {
      systemId,
    }) as unknown as [{ id: string }];
  setSecret(db);
  const { rock } = resolveProceduralFieldRock(db, systemId, id)!;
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
    /** Units that float about. */
    afloat: () =>
      [...db.salvageContainer.iter()]
        .filter(({ kind }) => kind === "ore_chunk")
        .flatMap(({ containerId }) =>
          [...db.inventoryItem.iter()].filter(
            (item) => item.containerId === containerId,
          ),
        )
        .reduce((sum, item) => sum + item.quantity, 0),
    cut(micros = 10_000_000n) {
      world.advanceMicros(micros);
      world.stepShipPowerTicks(1);
      harness.withReducerTx(auth, (ctx) => stepShipMiningBeams(ctx));
    },
  };
}
/** Units of ore in these pieces. */
export const held = (rows: readonly RockPieceRow[]) =>
  rows.reduce(
    (sum, { veinsJson }) =>
      sum +
      (JSON.parse(veinsJson) as { remainingUnits: number }[]).reduce(
        (units, vein) => units + vein.remainingUnits,
        0,
      ),
    0,
  );
