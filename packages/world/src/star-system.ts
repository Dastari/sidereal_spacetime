/**
 * Star systems besides the first one (#248): opened and closed by an operator, stepped while a ship is in
 * them, and never a trap. What is in one is authored content (`star-systems.ts`).
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  HOME_SYSTEM,
  depotOf,
  STAR_SYSTEMS,
  type StarSystem,
} from "@sidereal/content/star-systems";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { readSystemMap } from "@sidereal/sim/system-map";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { shipMotionOf, everyShipIn } from "./ship-motion";
import { bodiesChanged } from "./ship-place";
import { forgetRockPieces } from "./rock-pieces";
import { noteSystemMapChanged, writeMapFields } from "./system-map";
import { publishZones } from "./zones";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Placed = { systemId: string } | null | undefined;

/** The systems this step has work in: always the first one, another only while a ship is there. */
export function systemsWithShips(
  db: Pick<Db, "worldSystem"> & Parameters<typeof everyShipIn>[0],
): string[] {
  const ids = [HOME_SYSTEM];
  for (const { id } of db.worldSystem.iter()) {
    if (id === HOME_SYSTEM) continue;
    for (const _ of everyShipIn(db, id)) {
      ids.push(id);
      break;
    }
  }
  return ids;
}

/** Whoever returns to a ship by rescue or shuttle is from then on where that ship is, also when that is
 * another star system. Without it they would be refused aboard and stay behind. */
export function followShip(ctx: Context, characterId: string, shipId: string) {
  const { db } = ctx,
    admission = db.worldAdmission.characterId.find(characterId),
    systemId = shipMotionOf(db, shipId)?.systemId;
  if (!admission || !systemId || admission.systemId === systemId) return;
  db.worldAdmission.characterId.update({
    ...admission,
    systemId,
    revision: admission.revision + 1n,
  });
}
/** Where somebody without a way aboard is set down: beside their ship's depot, or at home. */
export function harbourOf(
  db: {
    shipWorldMotion: { shipId: { find(id: string): Placed } };
    transitGateStructure?: {
      gateId: {
        find(id: string): { systemId: string; x: number; y: number } | null;
      };
    };
  },
  ship = "",
) {
  const systemId =
    (ship ? shipMotionOf(db, ship)?.systemId : undefined) ?? HOME_SYSTEM;
  const { x, y } = depotOf(systemId, (id) =>
    db.transitGateStructure?.gateId.find(id),
  ) ?? { x: 0, y: 0 };
  return { systemId, x, y };
}

function insertSystem(ctx: Context, system: StarSystem) {
  const { db } = ctx,
    doc = readSystemMap(JSON.stringify(system.map));
  for (const { id } of system.bodies)
    if (db.systemBody.id.find(id) || db.bodyWorldMotion.bodyId.find(id))
      throw new SenderError("A body of this system is in the world already");
  db.worldSystem.insert({
    id: system.id,
    // From revision 2 on a star is a danger to ships.
    seedRevision: 2n,
    seedSha256: constructionHash(JSON.stringify(system)),
    migrationRevision: 2n,
    lastSimulationTick: 0n,
    law: "",
  });
  for (const body of system.bodies) {
    const { cellX, cellY } = spatialCell(body);
    db.systemBody.insert({
      id: body.id,
      systemId: system.id,
      authoredKey: body.key,
      kind: body.kind,
      appearance: body.appearance,
      seed: body.seed,
      radius: body.radius,
      height: body.height,
      massKg: body.massKg,
      charted: true,
      name: body.name,
      starJson: "",
    });
    db.bodyWorldMotion.insert({
      ...{ bodyId: body.id, systemId: system.id, x: body.x, y: body.y },
      ...{ vx: 0, vy: 0, heading: 0, omega: 0, serverTick: 0n },
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  }
  db.systemMapDefinition.insert({
    id: system.id,
    revision: 1n,
    documentJson: JSON.stringify(doc),
  });
  noteSystemMapChanged(db, system.id);
  writeMapFields(ctx, doc);
  publishZones(ctx, doc, 1n);
}

function removeSystem(ctx: Context, id: string) {
  const map = ctx.db.systemMapDefinition.id.find(id);
  if (map && map.revision > 1n)
    throw new SenderError(
      "This system has an edited live map and cannot be closed",
    );
  takeSystemAway(ctx, id);
}
/** Everything of a system leaves the world. Refused while anybody or anything is there or on the way. */
export function takeSystemAway({ db }: Context, id: string) {
  const activeGateState = [...(db.transitGateState?.iter() ?? [])].some(
    (row) =>
      row.phase !== "standby" &&
      row.phase !== "cooldown" &&
      row.phase !== "denied" &&
      row.phase !== "cancelled" &&
      row.phase !== "fault" &&
      row.phase !== "power_loss" &&
      (row.systemId === id ||
        row.originSystemId === id ||
        row.destinationSystemId === id),
  );
  const activeDrive = [...(db.shipJumpDrive?.iter() ?? [])].some(
    (row) =>
      (row.phase === "charging" ||
        row.phase === "opening" ||
        row.phase === "transit" ||
        row.phase === "exit") &&
      (row.originSystemId === id || row.targetSystemId === id),
  );
  const inUse =
    [...everyShipIn(db, id)].length > 0 ||
    [...db.stationPlanHost.by_system.filter(id)].length > 0 ||
    [...db.worldAdmission.by_system.filter(id)].length > 0 ||
    [...db.evaBody.iter()].some((row) => row.systemId === id) ||
    // What lies there would be lost with it.
    [...(db.salvageContainer?.iter() ?? [])].some(
      (row) => row.systemId === id,
    ) ||
    [...(db.giantAsteroid?.iter() ?? [])].some((row) => row.systemId === id) ||
    activeGateState ||
    activeDrive ||
    [...db.transitGateStructure.iter()].some(
      (row) =>
        row.lifecycle === "active" &&
        (row.systemId === id || row.destinationSystemId === id),
    );
  if (inUse)
    throw new SenderError(
      "Ships, people, stations or gates still use this system",
    );
  for (const row of [...db.systemBody.by_system.filter(id)]) {
    db.bodyWorldMotion.bodyId.delete(row.id);
    db.systemBody.id.delete(row.id);
  }
  for (const row of [...db.fieldAsteroid.by_system.filter(id)])
    db.fieldAsteroid.id.delete(row.id);
  for (const row of [...(db.asteroidRockState?.by_system?.filter(id) ?? [])])
    db.asteroidRockState.rockId.delete(row.rockId);
  forgetRockPieces(db, id);
  for (const row of [...db.systemZone.by_system.filter(id)])
    db.systemZone.id.delete(row.id);
  for (const row of [...(db.shipZoneState?.by_system?.filter(id) ?? [])])
    db.shipZoneState.shipId.delete(row.shipId);
  db.systemMapDefinition.id.delete(id);
  noteSystemMapChanged(db, id);
  db.worldSystem.id.delete(id);
}

/** Put a system into the world, or take it away again while nobody uses it. */
export function openStarSystem(
  ctx: Context,
  args: { operationId: string; key: string; open: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "open-star-system",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const system = STAR_SYSTEMS.find(({ key }) => key === args.key);
  if (!system) throw new SenderError("Unknown star system");
  if (!!db.worldSystem.id.find(system.id) === args.open)
    throw new SenderError(
      args.open ? "The system is open already" : "The system is not open",
    );
  if (args.open) insertSystem(ctx, system);
  else removeSystem(ctx, system.id);
  bodiesChanged(db);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ systemId: system.id, open: args.open }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
