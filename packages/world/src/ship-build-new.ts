/**
 * A new ship from the bare hull of a plan (#1491). The order goes into the same queue as a change of
 * a ship, under the id that the ship will have, with the same drones and the same material. There is
 * no ship before the last step: then it is made in one piece and moored at a free berth. From there on
 * the ship builder changes it like any other.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type { Bill } from "@sidereal/content/industry-core";
import {
  addBill,
  SHIP_MATERIALS_REVISION,
} from "@sidereal/content/ship-materials";
import {
  prefabOrigin,
  readShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { missingMaterialGuidance } from "@sidereal/content/item-sources";
import { shipPart } from "@sidereal/content/ship-part-items";
import { shipStart } from "@sidereal/content/ship-starts";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  STATION_BUILD_DRONES,
  buildDroneSpecFor,
  buildOrderMaterials,
  type BuildQueueStep,
} from "@sidereal/sim/ship-build-queue";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import { stationLenderFleet } from "@sidereal/sim/drone-rules";
import {
  flightNeeds,
  newShipDone,
  newShipOrder,
  newShipProblem,
  newShipSteps,
} from "@sidereal/sim/ship-new";
import { nameAfterLook } from "@sidereal/sim/ship-look";
import {
  fitBerth,
  shipBerths,
  shipDockProfile,
} from "@sidereal/sim/station-docking";
import {
  editVessel,
  NEW_SHIP_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { atStationBuilder } from "./station-builder";

import { homeBerth, NO_BUILD_ROOM, type HomeBerth } from "./home-yard";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { coupleAtStation, shipsActivelyDocked } from "./eva-docking";
import { fitPartBoxes } from "./boxed-part";
import { fitFirstCrate, issueStarterSmallCrates } from "./first-cargo";
import { takeLot } from "./goods-origin";
import { connectedActor } from "./cargo-containers";
import { builtShipCatalog, currentComponentCatalog } from "./component-catalog";
import { assertShipSizeAllowed } from "./hull-plans";
import { assertTechnologyAllowed } from "./ship-technology";
import type world from "./index";
import { settleBuiltJumpDrive } from "./jump-drive-parts";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { payFitted } from "./progression";
import {
  publishExterior,
  readOrder,
  settleGuns,
  settleStorage,
  socketsOf,
} from "./ship-build";
import {
  availableMaterials,
  availableMaterialSources,
  clearQueueWake,
  fittedIn,
  giveBack,
  goodsOfQueue,
  pauseQueue,
  reserveAvailableMaterials,
  resumeQueue,
  RETRY_NO_POWER_MICROS,
  scheduleQueueWake,
  shipBuildMode,
  shipBayDrones,
  supplyOriginLocal,
  waitForMaterial,
  type QueueRow,
} from "./ship-build-queue";
import { shipBuildId } from "./ship-feature-qualification";
import { hasFreeBerth, moorShip } from "./station-docking";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { stationStructureFor } from "./station-plans";
import { requireOpen, servedAt } from "./station-shops";
import {
  hasPlaceForShip,
  requirePlaceForShip,
  SYSTEM_FULL,
} from "./station-yard";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Actor = ReturnType<typeof connectedActor>;

/** What the queue keeps about a ship that is not there yet. */
interface NewShip {
  readonly berth?: HomeBerth;
  readonly startId: string;
  readonly name: string;
  /** The parts there were when it was ordered. */
  readonly catalog: string;
  readonly commands: readonly VesselCommand[];
}
const OPERATION = "ship-build-new:";
/** Every ship begins with this number. */
const REVISION = 1n;

function fail(message: string): never {
  throw new SenderError(message);
}
/** Drones build one new ship at a time for a player. */
const newShipOf = (db: Db, characterId: string) =>
  [...db.shipBuildQueue.by_character.filter(characterId)].find(
    (q) => q.newShipJson,
  );
const readNew = (queue: QueueRow) => JSON.parse(queue.newShipJson) as NewShip;

/** Built from the bare hull of a plan, and not that plan itself. */
export const isBuiltFromHull = (db: Db, shipId: string) =>
  !!db.shipBuild?.id
    .find(shipBuildId(shipId, REVISION))
    ?.operationId.startsWith(OPERATION);

const dockOf = (
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) => {
  const eva = prefabEvaModel(ship, catalog);
  return { dock: shipDockProfile(eva, ship.sizeClass), radiusM: eva.radiusM };
};

/** Check a new design at this station before taking any goods or creating a ship. */
export function checkedNewDesign(
  ctx: Context,
  actor: Actor,
  stationId: string,
  startId: string,
  commandsJson: string,
) {
  const { db } = ctx;
  const host = db.stationPlanHost.stationId.find(stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  const home = atStationBuilder(db, actor.id, stationId);
  if (!home && (!host || !plan)) fail("This station has no berths");

  const start = shipStart(startId);
  if (!start) fail("This ship is not built here");
  if (home) assertShipSizeAllowed(ctx, actor.id, undefined, start.sizeClass);
  const pin = currentComponentCatalog(ctx).revision,
    catalog = shipBuildCatalogFor(pin),
    commands = readOrder(commandsJson, REVISION),
    edit = editVessel(start, commands, { catalog, profile: NEW_SHIP_PROFILE });
  if (!edit.ok) fail(edit.problems[0]!.text);
  const ship = edit.document,
    problem = newShipProblem(ship, catalog);
  if (problem) fail(problem);
  assertShipSizeAllowed(ctx, actor.id, undefined, ship.sizeClass);
  assertTechnologyAllowed(ctx, actor.id, undefined, ship);
  if (home) {
    const missing = flightNeeds(ship, catalog).find((n) => !n.done);
    if (missing) fail(missing.hint);
    const berth = homeBerth(db, stationId, prefabEvaModel(ship, catalog));
    if (!berth) fail(NO_BUILD_ROOM);
    return { start, ship, pin, catalog, commands, berth };
  }
  if (!plan) fail("This station has no berths");
  const { dock } = dockOf(ship, catalog);
  if (!shipBerths(plan).some(({ id }) => fitBerth(plan, id, dock).ok))
    fail("No berth of this station is large enough for this ship");

  return { start, ship, pin, catalog, commands };
}

export function startNewShip(
  ctx: Context,
  args: { startId: string; commandsJson: string; operationId: string },
) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    { startId, commandsJson } = args,
    operationId = OPERATION + args.operationId,
    request = JSON.stringify([startId, commandsJson]),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  const home = atStationBuilder(db, actor.id, actor.shipId);
  if (!home && shipBuildMode(db) !== "queue")
    fail("Drones do not build ships on this server");
  let stationId = actor.shipId;
  const bay = home ? shipBayDrones(ctx, stationId) : undefined;
  if (!home) {
    const { place, shop } = servedAt(ctx, actor, SHIP_BUILD_SHOP_ID);
    requireOpen(ctx, place, shop);
    stationId = place.stationId;
  } else if (bay?.problem) fail(bay.problem);
  if (newShipOf(db, actor.id)) fail("Your last new ship is still being built");
  requirePlaceForShip(ctx, actor);
  const { start, ship, pin, catalog, commands, berth } = checkedNewDesign(
    ctx,
    actor,
    stationId,
    startId,
    commandsJson,
  );
  const shipId = ctx.newUuidV4().toString(),
    available = availableMaterials(ctx, actor.id, shipId, stationId),
    { required } = buildOrderMaterials(
      newShipOrder(ship, catalog),
      catalog,
      (id) => available.get(id) ?? 0,
    ),
    { tier, itemLevel, count } = bay ?? STATION_BUILD_DRONES,
    [ox, oy] = prefabOrigin(ship),
    originLocal = supplyOriginLocal(db, shipId, ship, 0, true),
    steps = newShipSteps(
      ...([start, ship, commands, catalog] as const),
      ...([buildDroneSpecFor(tier, itemLevel), count, required] as const),
      bay?.fleet ?? stationLenderFleet(),
    ).map((s) => ({
      ...s,
      ...(s.targetPlanAt
        ? {
            targetLocal: [
              oy - s.targetPlanAt[1],
              s.targetPlanAt[0] - ox,
              s.targetExterior ? 2.9 : 2.35,
            ],
          }
        : {}),
      originLocal,
      droneLevel: itemLevel,
    })),
    { reserved, missing, origins } = reserveAvailableMaterials(
      ctx,
      actor,
      shipId,
      stationId,
      required,
      !home,
      home,
    ),
    now = ctx.timestamp.microsSinceUnixEpoch,
    firstEnd = now + BigInt(steps[0]!.durationMicros),
    waits = missing.length > 0,
    newShip: NewShip = {
      berth,
      ...{ startId, name: nameAfterLook(start, ship, "New ship") },
      ...{ catalog: pin, commands },
    };
  db.shipBuildQueue.insert({
    ...{ shipId, characterId: actor.id, stationId, operationId },
    ...{ droneTier: tier, droneCount: count },
    targetDocumentJson: JSON.stringify(ship),
    stepsJson: JSON.stringify(steps),
    currentStep: 0,
    ...{ stepStartedMicros: now, stepFinishesMicros: firstEnd },
    workSecondsUsed: 0,
    reservedJson: JSON.stringify(reserved),
    spentJson: "{}",
    craftedJson: JSON.stringify(origins),
    status: waits ? "paused_missing_material" : "active",
    statusReason: waits ? missingMaterialGuidance(missing) : "",
    materialsRevision: SHIP_MATERIALS_REVISION,
    createdMicros: now,
    revision: 1n,
    heldJson: "",
    newShipJson: JSON.stringify(newShip),
    boughtJson: "",
  });
  scheduleQueueWake(
    ctx,
    shipId,
    waits ? now + RETRY_NO_POWER_MICROS : firstEnd,
  );
  writeStationReceipt(ctx, {
    ...{ id: receipt.id, actorId: actor.id, stationId, operationId },
    ...{ kind: "ship-build-new-start", request, targetId: shipId },
    ...{ creditsDelta: 0n, resultingRevision: REVISION },
  });
}

/** One finished step of a ship that is not there yet. */
export function wakeNewShip(
  ctx: Context,
  queue: QueueRow,
  actor: Actor,
  steps: BuildQueueStep[],
) {
  const { db } = ctx,
    { shipId, stationId } = queue,
    now = ctx.timestamp.microsSinceUnixEpoch,
    order = readNew(queue),
    catalog = shipBuildCatalogFor(order.catalog);
  const home = !!order.berth;
  if (home) {
    if (db.ownStation.shipId.find(stationId)?.characterId !== actor.id)
      fail("Station unavailable");
    const bay = shipBayDrones(ctx, stationId);
    if (bay.problem) {
      if (
        queue.status === "paused_no_power" &&
        queue.statusReason === bay.problem
      )
        return scheduleQueueWake(ctx, shipId, now + RETRY_NO_POWER_MICROS);
      return pauseQueue(ctx, queue, "paused_no_power", bay.problem, now);
    }
  }
  if (waitForMaterial(ctx, queue, actor, steps, stationId, () => catalog))
    return;
  const step = steps[queue.currentStep]!,
    last = queue.currentStep + 1 >= steps.length;
  // The finished ship waits in the yard until there is a place for it.
  let berth: HomeBerth | undefined;
  if (last && (queue.status !== "active" || now >= queue.stepFinishesMicros)) {
    if (home)
      berth = homeBerth(
        db,
        stationId,
        prefabEvaModel(
          readShipPrefab(JSON.parse(queue.targetDocumentJson)),
          catalog,
        ),
      );
    const why = home
      ? !berth
        ? NO_BUILD_ROOM
        : !hasPlaceForShip(ctx, berth.systemId)
          ? SYSTEM_FULL
          : undefined
      : noPlace(ctx, queue, catalog);
    if (why && queue.status === "paused_no_berth" && queue.statusReason === why)
      return scheduleQueueWake(ctx, shipId, now + RETRY_NO_POWER_MICROS);
    if (why) return pauseQueue(ctx, queue, "paused_no_berth", why, now);
  }
  if (queue.status !== "active") return resumeQueue(ctx, queue, now);
  if (now < queue.stepFinishesMicros)
    return scheduleQueueWake(ctx, shipId, queue.stepFinishesMicros);

  const reserved = JSON.parse(queue.reservedJson) as Bill,
    spent = JSON.parse(queue.spentJson) as Bill,
    { all, origins } = goodsOfQueue(queue);
  for (const [id, n] of Object.entries(step.materialBill)) {
    addBill(reserved, { [id]: n }, -1);
    addBill(spent, { [id]: n });
  }
  if (last) launch(ctx, queue, actor, catalog, spent, berth);
  if (actor.connected) payFitted(ctx, actor.id, fittedIn(step, catalog));
  if (last) {
    const used = takeLot(all, origins, spent);
    if (home)
      fitPartBoxes(ctx, stationId, used, {
        actorId: actor.id,
        causationId: queue.operationId,
      });
    giveBack(ctx, actor, shipId, stationId, reserved, origins, {});
    clearQueueWake(db, shipId);
    db.shipBuildQueue.shipId.delete(shipId);
    return;
  }
  const ends = now + BigInt(steps[queue.currentStep + 1]!.durationMicros);
  db.shipBuildQueue.shipId.update({
    ...queue,
    currentStep: queue.currentStep + 1,
    ...{ stepStartedMicros: now, stepFinishesMicros: ends },
    workSecondsUsed: queue.workSecondsUsed + step.workSeconds,
    reservedJson: JSON.stringify(reserved),
    spentJson: JSON.stringify(spent),
    craftedJson: JSON.stringify(origins),
    revision: queue.revision + 1n,
  });
  scheduleQueueWake(ctx, shipId, ends);
}

const hostOf = (ctx: Context, stationId: string) =>
  ctx.db.stationPlanHost.stationId.find(stationId);

function noPlace(
  ctx: Context,
  { shipId, stationId, targetDocumentJson }: QueueRow,
  catalog: PrefabComponentCatalog,
) {
  const host = hostOf(ctx, stationId);
  if (!host) return "This station has no berths";
  if (!hasPlaceForShip(ctx, host.systemId)) return SYSTEM_FULL;
  const { dock, radiusM } = dockOf(
    readShipPrefab(JSON.parse(targetDocumentJson)),
    catalog,
  );
  return hasFreeBerth(ctx, host, shipId, dock, radiusM)
    ? undefined
    : "The ship is ready, but no berth that fits it is free. It is moored as soon as one is";
}

/** The ship is made, with nothing in its tanks, batteries, magazines and lockers. */
function launch(
  ctx: Context,
  queue: QueueRow,
  actor: Actor,
  catalog: PrefabComponentCatalog,
  spent: Bill,
  berth?: HomeBerth,
) {
  const { db } = ctx,
    { shipId, stationId } = queue,
    { name, commands, catalog: pin } = readNew(queue),
    design = readShipPrefab(JSON.parse(queue.targetDocumentJson)),
    host = hostOf(ctx, stationId),
    pose = berth ?? host!;
  const made = installPrefabShip(
    ctx,
    actor,
    {
      ...{ prefabId: design.id, name },
      pose: {
        ...{ kind: "at", systemId: pose.systemId },
        ...{ x: pose.x, y: pose.y, heading: pose.heading },
      },
    },
    {
      template: trustedPrefabTemplateFor(
        design,
        builtShipCatalog(ctx, pin, design),
      ),
      ...{ reuseIds: [shipId], instanceRevision: REVISION },
      ...{ boardActor: false, refit: true },
    },
  );
  const instance = db.constructionInstance.id.find(shipId);
  if (made.shipId !== shipId || instance?.revision !== REVISION)
    throw Error("The new ship is not the one that was ordered");
  db.shipBuild.insert({
    id: shipBuildId(shipId, REVISION),
    ...{ shipId, blueprintSha256: instance.blueprintSha256, stationId },
    ...{ characterId: actor.id, operationId: queue.operationId },
    commands: JSON.stringify(commands),
    parts: JSON.stringify({
      own: Object.fromEntries(
        Object.entries(spent).filter(([id]) => !!shipPart(id)),
      ),
      ...{ bought: [], back: {} },
    }),
    materialsRevision: queue.materialsRevision,
    credits: 0n,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  settleBuiltJumpDrive(ctx, shipId, undefined, design);
  settleStorage(
    ctx,
    {
      ship: db.ship.id.find(shipId)!,
      deck: db.constructionDeck.id.find(made.deckId)!,
    },
    { kept: [], fresh: socketsOf(design, catalog) },
  );
  settleGuns(ctx, shipId, newShipOrder(design, catalog), catalog);
  fitFirstCrate(ctx, shipId);
  issueStarterSmallCrates(ctx, shipId);
  publishExterior(ctx, shipId, design);
  if (berth) {
    const { stationEntryId, entryId } = berth;
    if (stationEntryId && entryId) {
      coupleAtStation(ctx, actor, {
        stationId,
        stationEntryId,
        shipId,
        entryId,
      });
      if (!shipsActivelyDocked(db, stationId, shipId))
        throw Error("The collar is no longer free");
    }
    return;
  }
  if (!host || !moorShip(ctx, host, shipId, actor.id))
    throw Error("The berth is not free any more");
}

/** What the window needs for a new ship. */
export function newShipAtCounter(
  ctx: Context,
  actor: Actor,
  { stationId }: { stationId: string },
): ShipsAtCounter["newShip"] {
  const { db } = ctx,
    home = atStationBuilder(db, actor.id, stationId),
    host = home
      ? shipMotionOf<ShipMotionRow>(db, stationId)
      : hostOf(ctx, stationId);
  if (!host || (!home && shipBuildMode(db) !== "queue")) return undefined;
  const bay = home ? shipBayDrones(ctx, stationId) : undefined;
  const works = newShipOf(db, actor.id),
    queue = works?.stationId === stationId ? works : undefined;
  let problem =
    works && !queue ? "Your new ship is built at another station" : "";
  try {
    requirePlaceForShip(ctx, actor);
  } catch (error) {
    if (!(error instanceof SenderError)) throw error;
    problem = error.message;
  }
  const building = queue && readNew(queue);
  if (!queue && !problem && bay?.problem) problem = bay.problem;
  const pose = building?.berth ?? host;
  return {
    ...{ x: pose.x, y: pose.y, heading: pose.heading },
    ...(bay && {
      home: {
        droneCount: bay.count,
        droneQuality: bay.quality,
        droneLevel: bay.itemLevel,
        fleet: bay.fleet,
      },
    }),
    catalog: building?.catalog ?? currentComponentCatalog(ctx).revision,
    materialSources: availableMaterialSources(ctx, actor.id, "", stationId),
    problem,
    ...(building
      ? {
          building: {
            shipId: queue.shipId,
            ...{ startId: building.startId, name: building.name },
            done: newShipDone(
              building.commands,
              JSON.parse(queue.stepsJson),
              queue.currentStep,
            ),
          },
        }
      : {}),
  };
}
