/**
 * Ships of the Common Watch at a station (#490). An operator parks one at a
 * berth: it has no crew, belongs to the server, keeps its doors shut and is held
 * there by the station's clamps. Nobody can board or fly it.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import {
  prefabById,
  WATCH_SHIPS,
  WATCH_SHIP_SUCCESSORS,
} from "@sidereal/content/prefabs";
import { shipName } from "@sidereal/content/display-names";
import {
  berthFrame,
  motionInWorld,
  shipBerths,
  stationToWorld,
} from "@sidereal/sim/station-docking";
import {
  readGroundPlacement,
  writeGroundPlacement,
} from "@sidereal/sim/ground-placement";
import {
  stationDeckElevation,
  stationDeckId,
  stationDockDeck,
} from "@sidereal/sim/station-structure";
import { freeStationSpot } from "@sidereal/sim/station-walk";
import { forgetMoments, shipRows, takeRows } from "./developer-rows";
import {
  installPrefabShip,
  trustedPrefabTemplate,
} from "./prefab-ship-authority";
import {
  archiveJson,
  archiveRow,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { updateShipWorldPose } from "./eva-docking";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { isWatchShip } from "./faction-relations";
import { shipPrefabBinding } from "./ship-logic";
import { settleShipMotion, shipMotionOf } from "./ship-motion";
import { dropCompactShown, settleShip } from "./ship-running";
import { REMOVED_SHIP_TABLES } from "./ship-wipe";
import {
  berthClaimOf,
  berthTraffic,
  shipDockingProfile,
} from "./station-berths";
import { fitOf, freshClaim, obstructed, reserve } from "./station-docking";
import { stationPassages } from "./station-passages";
import { stationStructureFor } from "./station-plans";
import { changeRowOf, saveBerthClaim } from "./station-sight-changes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Row = Record<string, unknown>;
/** Columns that name a ship or something installed on it. */
const KEYS = [
  "id",
  "shipId",
  "instanceId",
  "deckId",
  "objectId",
  "stationId",
  "bodyId",
];

function stationOf(db: Db, stationId: string) {
  const host = db.stationPlanHost.stationId.find(stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  if (!host || !plan) throw new SenderError("No such station");
  return { ...host, plan };
}
/** The berth decides where the ship lies, and its clamps hold it there. A failure takes all of it back. */
function holdAt(
  ctx: Context,
  shipId: string,
  at: { stationId: string; berthId: string },
) {
  const { db } = ctx,
    { plan, ...host } = stationOf(db, at.stationId),
    binding = shipPrefabBinding(db, shipId),
    fit = binding && fitOf(plan, at, shipDockingProfile(binding));
  if (!fit) throw new SenderError("That berth does not fit this ship");
  if (obstructed(ctx, host, fit, shipId, binding.eva.radiusM))
    throw new SenderError("Another ship is in the way");
  updateShipWorldPose(
    ctx,
    shipMotionOf(db, shipId)!,
    motionInWorld(host, { ...fit.pose, vx: 0, vy: 0, omega: 0 }),
  );
  saveBerthClaim(db, {
    ...reserve(ctx, freshClaim(ctx, shipId, "", host.stationId, ""), fit),
    phase: "docked",
    // Its door was "opened for this visit": the clamps leave it shut.
    doorOpened: true,
    expiresMicros: 0n,
  });
  const [x, y] = stationToWorld(host, [fit.pose.x, fit.pose.y]);
  return { x, y };
}

export function parkWatchShip(
  ctx: Context,
  args: {
    operationId: string;
    prefabId: string;
    stationId: string;
    berthId: string;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "park-watch-ship",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const design = WATCH_SHIPS.find(({ id }) => id === args.prefabId);
  if (!design) throw new SenderError("Not a ship of the Common Watch");
  const host = stationOf(db, args.stationId);
  const { taken, closed } = berthTraffic(db, args.stationId);
  if (taken.has(args.berthId) || closed.has(args.berthId))
    throw new SenderError("That berth is taken or closed");
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: args.prefabId,
      name: shipName(design),
      pose: {
        kind: "at",
        systemId: host.systemId,
        x: host.x,
        y: host.y,
        heading: 0,
      },
    },
    { boardActor: false },
  );
  const { x, y } = holdAt(ctx, shipId, args);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, x, y }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Takes a parked Watch ship away again, with everything that belongs to it. */
export function removeWatchShip(
  ctx: Context,
  args: { operationId: string; shipId: string },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "remove-watch-ship",
    request = archiveJson(args),
    { shipId } = args;
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  if (
    !isWatchShip(ctx, shipId) ||
    db.gameShipAccess.shipId.find(shipId) ||
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length
  )
    throw new SenderError("Not an empty ship of the Common Watch");
  const own = new Set<unknown>([
    shipId,
    db.station.shipId.find(shipId)?.id,
    ...[...db.constructionDeck.by_instance.filter(shipId)].map(({ id }) => id),
    ...[...db.interactionObject.iter()]
      .filter((o) => o.shipId === shipId)
      .map(({ id }) => id),
  ]);
  own.delete(undefined);
  // Its small motion and running rows name no ship, so the search below would leave them.
  settleShip(db, shipId);
  dropCompactShown(db, shipId);
  settleShipMotion(db, shipId);
  const seq = { next: 0 },
    deleted: Record<string, number> = {};
  for (const table of ["stationBerthClaim", ...REMOVED_SHIP_TABLES] as const) {
    const rows = db[table] as unknown as {
      iter(): Iterable<Row>;
      delete(row: Row): boolean;
    };
    const gone = [...rows.iter()].filter((r) =>
      KEYS.some((key) => own.has(r[key])),
    );
    for (const row of gone) {
      archiveRow(db, args.operationId, seq, table, "deleted", row);
      changeRowOf(db, table, row, () => rows.delete(row));
    }
    if (gone.length) deleted[table] = gone.length;
  }
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, deleted }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export interface ReplaceWatchShipArgs {
  operationId: string;
  dryRun: boolean;
  shipId: string;
  expectedInstanceRevision: bigint;
}

/** What a replacement would do, and what stands against it. Changes nothing. */
function planWatchReplacement(ctx: Context, shipId: string) {
  const { db } = ctx,
    refusals: string[] = [],
    instance = db.constructionInstance.id.find(shipId),
    ship = db.ship.id.find(shipId),
    motion = shipMotionOf(db, shipId),
    from = shipPrefabBinding(db, shipId)?.doc;
  if (!instance || !ship || !motion || !from || !isWatchShip(ctx, shipId))
    throw new SenderError("Not a ship of the Common Watch");
  const to = prefabById(WATCH_SHIP_SUCCESSORS.get(from.id) ?? from.id)!;
  if (trustedPrefabTemplate(to.id).snapshot.sha256 === instance.blueprintSha256)
    refusals.push("it has the newest plan already");
  if (db.gameShipAccess.shipId.find(shipId))
    refusals.push("it belongs to a player");
  const claim = berthClaimOf(db, shipId);
  if (claim?.phase !== "docked") refusals.push("it is not held at a berth");
  if (
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length
  )
    refusals.push("somebody is aboard");
  if (
    [...db.evaBody.by_anchor.filter(shipId)].length ||
    [...db.evaTetherLink.by_target.filter(["ship_anchor", shipId])].length
  )
    refusals.push("somebody stands on its hull or is tied to it");
  if (
    [...db.shipDockingLink.by_ship_a.filter(shipId)].length ||
    [...db.shipDockingLink.by_ship_b.filter(shipId)].length
  )
    refusals.push("another ship is docked to it");
  // Things that a player laid down on its deck go to the station, in front of the berth.
  const things = [...db.inventoryContainer.by_ship.filter(shipId)].flatMap(
    (box) => {
      if (box.carried || box.parentItemId) return [];
      const binding = db.storageBinding.containerId.find(box.id),
        placement = binding && readGroundPlacement(binding.placementId);
      if (binding && placement && box.characterId)
        return [{ box, binding, itemId: placement.itemId }];
      if ([...db.inventoryItem.by_container.filter(box.id)].length)
        refusals.push(`there are things in its storage (${box.name})`);
      return [];
    },
  );
  const spot = things.length && claim ? besideBerth(ctx, claim) : undefined;
  if (things.length && !spot)
    refusals.push("there is no free floor at the berth for things left aboard");
  return { refusals, instance, ship, motion, claim, from, to, things, spot };
}

/** Free floor of the station a step inside its berth. */
function besideBerth(
  ctx: Context,
  { stationId, berthId }: { stationId: string; berthId: string },
) {
  const host = ctx.db.stationPlanHost.stationId.find(stationId),
    station = host && stationStructureFor(ctx.db, host),
    berth = station && shipBerths(station.plan).find((b) => b.id === berthId);
  if (!station || !berth) return undefined;
  const { at, out } = berthFrame(station.plan, berth),
    deck = stationDockDeck(station.plan),
    free = freeStationSpot(
      station,
      stationId,
      deck,
      stationPassages(ctx, stationId),
      { x: at[0] - 2 * out[0], y: at[1] - 2 * out[1] },
    );
  return (
    free && {
      ...free,
      stationId,
      deckId: stationDeckId(stationId, deck),
      elevationM: stationDeckElevation(station.plan, deck),
    }
  );
}

/**
 * Puts the plan of today in the place of a parked Watch ship (#1652). Ship, name and berth stay the
 * same, so whatever names them stays right. What a player left aboard lies in front of the berth
 * afterwards. Every row that goes is kept in the archive under the operation.
 */
export function replaceWatchShip(ctx: Context, args: ReplaceWatchShipArgs) {
  requireShipOperator(ctx);
  const { db } = ctx,
    { operationId, dryRun, shipId } = args,
    kind = dryRun ? "replace-watch-ship-dry-run" : "replace-watch-ship",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const plan = planWatchReplacement(ctx, shipId),
    { refusals, instance, ship, motion, claim, from, to, things, spot } = plan;
  if (instance.revision !== args.expectedInstanceRevision)
    refusals.push(
      `it has changed since: revision ${instance.revision}, not ${args.expectedInstanceRevision}`,
    );
  const record = (after?: { x: number; y: number }) =>
    db.shipOperatorOperation.insert({
      operationId,
      principal: ctx.sender,
      kind,
      request,
      summaryJson: archiveJson({
        shipId,
        name: ship.name,
        from: { design: from.id, revision: from.revision },
        to: { design: to.id, revision: to.revision },
        stationId: claim?.stationId ?? "",
        berthId: claim?.berthId ?? "",
        before: { x: motion.x, y: motion.y },
        ...(after && { after }),
        things: things.map(({ box, itemId }) => ({
          characterId: box.characterId,
          name: box.name,
          itemId,
        })),
        ...(things.length && spot && { thingsGoTo: spot }),
        refusals,
      }),
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  if (dryRun) {
    record();
    return;
  }
  if (refusals.length)
    throw new SenderError(`Not replaced: ${refusals.join("; ")}`);
  const seq = { next: 0 };
  if (spot) {
    const owners = new Map(
      things.map(({ box: { characterId } }) => [
        characterId,
        legacyInventorySnapshot(ctx, characterId),
      ]),
    );
    for (const { box, binding, itemId } of things) {
      archiveRow(db, operationId, seq, "inventoryContainer", "updated", box);
      archiveRow(db, operationId, seq, "storageBinding", "updated", binding);
      db.inventoryContainer.id.update({
        ...box,
        ...{ shipId: spot.stationId, localX: spot.x, localY: spot.y },
      });
      db.storageBinding.id.update({
        ...binding,
        placementId: writeGroundPlacement({
          version: 2,
          itemId,
          instanceId: spot.stationId,
          deckId: spot.deckId,
          elevationM: spot.elevationM,
        }),
      });
    }
    for (const [characterId, before] of owners) {
      synchronizeLegacyInventory(ctx, characterId, before);
      const state = db.inventoryState.characterId.find(characterId);
      if (state)
        db.inventoryState.characterId.update({
          ...state,
          revision: state.revision + 1n,
        });
    }
  }
  const decks = [...db.constructionDeck.by_instance.filter(shipId)];
  forgetMoments(ctx, shipId);
  takeRows(ctx, operationId, shipRows(ctx, shipId).rows, seq.next);
  installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: to.id,
      name: ship.name,
      pose: {
        kind: "at",
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        heading: motion.heading,
      },
    },
    {
      boardActor: false,
      reuseIds: [shipId, ...decks.slice(0, 1).map(({ id }) => id)],
      instanceRevision: instance.revision + 1n,
    },
  );
  record(holdAt(ctx, shipId, claim!));
}
