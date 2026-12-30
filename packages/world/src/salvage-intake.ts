/** Cargo collection (#3031). The projector releases its claim when a load
 * touches the deck or reaches a local crate. Only a change of phase writes a new trajectory. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { numberSetting, useIntake } from "./salvage-doorway";
import {
  hullSurfaceAt,
  shipToWorld,
  evaSolids,
  worldToShip,
  type P2,
  type ShipPose,
  type EvaShipModel,
} from "@sidereal/sim/eva";
import {
  inChamber,
  inDoorway,
  type LogicChamber,
  type LogicDoor,
} from "@sidereal/sim/ship-logic-model";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import {
  stationHullModel,
  stationChamberModels,
} from "@sidereal/sim/station-hull";
import {
  stationPlatformModel,
  stationStrutModel,
} from "@sidereal/sim/station-guns";
import {
  blocked,
  distance,
  DRONE_CENTER_CARRY_H,
  DRONE_LOAD_CARRY_H,
  pullPosition,
  pullPosition3D,
  receivingDoor,
  routeAround,
  xy,
  type InnerDoor,
  type PullPath,
  type PullPoint,
  type Wall,
} from "@sidereal/sim/salvage-route";
import { isDead, isShipDestroyed, suitExposureFor } from "./combat-damage";
import { evaModelFor } from "./eva";
import { isShipInTheLight } from "./gate-hold";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import {
  logicDeviceState,
  logicDoorOpen,
  logicDoorOpenSince,
  logicChangedAt,
  shipPrefabBinding,
  signalShipLogic,
  type ShipPrefabBinding,
} from "./ship-logic";
import { atShipConsole, mayAboard } from "./ship-crew-access";
import { berthClaimOf } from "./station-berths";
import { poseOf, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { isShipActivelyDocked, isShipLockedInTransit } from "./transit-gate";
import { propertyAllows } from "./station-lock-rights";
import {
  stageParcel,
  receivingCrate,
  parcelCrates,
  collectPile,
  deleteEmptySalvageContainer,
} from "./salvage";
import { outsideHull } from "./scrap";
import {
  batchSize,
  batchTime,
  batchIdle,
  deckFrame,
  insidePath,
  floorPlace,
  nearestFloorPlace,
  looseParcel,
  type FloorPlace,
} from "./salvage-staging";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { mountWithoutPower } from "./ship-mount-activation";
import { wakeShipPower } from "./ship-rest";
import { prefabPowerReady, shipPowerExpired } from "./ship-power";

/** A carried crate or wrapped item is the load itself. It uses the
 * whole-load landing transaction, even when empty. */
export const routePile = (id: string) => useIntake() && !id.startsWith("load:");

type Context = ReducerCtx<InferSchema<typeof world>>;
type Route = NonNullable<
  ReturnType<Context["db"]["salvageIntake"]["salvageId"]["find"]>
>;
type Job = Pick<Route, "salvageId" | "shipId" | "characterId"> & {
  mountId: string;
};
const clearanceSetting = numberSetting(
  "clearance",
  "Hull clearance",
  "m",
  1.6,
  1.5,
  1.6,
  1,
);
// Clamp persisted settings written before the narrower safe range.
const clearance = () => Math.min(1.6, Math.max(1.5, clearanceSetting()));
const speed = numberSetting("speed", "Tow speed", "m/s", 34, 1, 100);
const insideSpeed = numberSetting(
  "inside-speed",
  "Carry through inner doors",
  "m/s",
  5,
  1,
  34,
);
const liftGap = numberSetting(
  "lift-gap",
  "Time between parcel lifts",
  "s",
  0.35,
  0.05,
  2,
);
const lift = numberSetting("lift", "Take hold and lift", "s", 0.8, 0.1, 5);
// The rendered leaves take 0.7 s for a full stroke.
const doorTravel = numberSetting(
  "opening",
  "Wait for cargo door leaves",
  "s",
  0.8,
  0.7,
  5,
);
const height = numberSetting("height", "Carrying height", "m", 1.2, 0.5, 1.5);
const unload = numberSetting(
  "unload",
  "Cross threshold and set down",
  "s",
  1.8,
  0.4,
  10,
);
const closeDelay = numberSetting(
  "close",
  "Close after last load",
  "s",
  3,
  1,
  30,
);
const crewDelay = numberSetting(
  "crew",
  "Keep inner door open after refill",
  "s",
  3,
  1,
  30,
);
const timeout = numberSetting(
  "timeout",
  "Release a waiting load after",
  "s",
  60,
  5,
  600,
);
const plansPerTick = numberSetting(
  "plans-per-tick",
  "Indoor routes planned per tick",
  "routes",
  4,
  1,
  64,
  0,
);
const BLOCKED_PAUSE_MIN_MICROS = 1_000_000n;
const BLOCKED_PAUSE_MAX_MICROS = 10_000_000n;
type BlockedPlan = {
  frame: DeckCollisionFrame;
  key: string;
  retryAt: bigint;
  pauseMicros: bigint;
};
const blockedPlans = new Map<string, BlockedPlan>();
let planTickMicros = -1n;
let plansUsedThisTick = 0;

function hasPlanSlot(now: bigint): boolean {
  if (planTickMicros !== now) {
    planTickMicros = now;
    plansUsedThisTick = 0;
  }
  return plansUsedThisTick < plansPerTick();
}

function takePlanSlot(now: bigint): boolean {
  if (!hasPlanSlot(now)) return false;
  plansUsedThisTick++;
  return true;
}

function forgetBlocked(salvageId: string) {
  blockedPlans.delete(salvageId);
  blockedPlans.delete(salvageId + ":pre-in");
  blockedPlans.delete(salvageId + ":pre-in-alt");
  blockedPlans.delete(salvageId + ":pre-out");
  blockedPlans.delete(salvageId + ":redirect");
  blockedPlans.delete(salvageId + ":exit");
}

function planInsideWay(
  ctx: Context,
  planKey: string,
  shipId: string,
  from: P2,
  way: InnerDoor[],
  dest: P2,
  knownFrame?: DeckCollisionFrame,
):
  | { status: "ok"; legs: P2[] }
  | { status: "blocked" }
  | { status: "deferred" } {
  const frame = knownFrame ?? deckFrame(ctx, shipId);
  if (!frame) return { status: "blocked" };
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const key =
    `${from[0]},${from[1]}->${dest[0]},${dest[1]}|` +
    way.map((d) => d.id).join(",");
  const prev = blockedPlans.get(planKey);
  if (prev && prev.frame === frame && prev.key === key && now < prev.retryAt)
    return { status: "blocked" };
  if (!takePlanSlot(now)) return { status: "deferred" };
  const legs = insidePath(ctx, shipId, from, way, dest, frame);
  if (legs) {
    blockedPlans.delete(planKey);
    return { status: "ok", legs };
  }
  const nextPause =
    prev && prev.frame === frame && prev.key === key
      ? prev.pauseMicros * 2n > BLOCKED_PAUSE_MAX_MICROS
        ? BLOCKED_PAUSE_MAX_MICROS
        : prev.pauseMicros * 2n
      : BLOCKED_PAUSE_MIN_MICROS;
  if (blockedPlans.size >= 512) blockedPlans.clear();
  blockedPlans.set(planKey, {
    frame,
    key,
    retryAt: now + nextPause,
    pauseMicros: nextPause,
  });
  return { status: "blocked" };
}
const micros = (s: number) => BigInt(Math.round(s * 1e6));
const point = ([x, y]: P2, h: number, s: number): PullPoint => ({ x, y, h, s });
const keyOf = (shipId: string, doorId: string) => shipId + "/" + doorId;
export const unavailable = (
  ctx: Context,
  id: string,
  b?: ShipPrefabBinding | null,
) =>
  !!berthClaimOf(ctx.db, id) ||
  isShipActivelyDocked(ctx.db, id) ||
  isShipLockedInTransit(ctx.db, id) ||
  isShipDestroyed(
    ctx,
    id,
    b ? { doc: b.doc, catalog: b.catalog.revision } : undefined,
  );

const rocks = new Map<number, EvaShipModel>();
function rockModel(radius: number) {
  let model = rocks.get(radius);
  if (!model) {
    const r = radius / Math.cos(Math.PI / 32);
    model = evaSolids([
      {
        id: "giant",
        outer: Array.from({ length: 32 }, (_, i): P2 => [
          r * Math.cos((i * Math.PI) / 16),
          r * Math.sin((i * Math.PI) / 16),
        ]),
      },
    ]);
    if (rocks.size >= 32) rocks.clear();
    rocks.set(radius, model);
  }
  return model;
}

/** Only test obstacles that reach into the sweep. Station access matches EVA. */
function obstacles(
  ctx: Context,
  pose: ShipMotionRow,
  characterId: string,
  reach: number,
) {
  const walls: Wall[] = [];
  const owner = ctx.db.character.id.find(characterId)!.owner;
  const add = (model: EvaShipModel, other: ShipPose) => {
    const [x, y] = worldToShip(pose, [other.x, other.y]);
    if (Math.hypot(x, y) <= reach + model.radiusM && model.hull.length)
      walls.push({
        model,
        pose: { ...other, x, y, heading: other.heading - pose.heading },
      });
  };
  for (const other of shipMotionsIn(ctx.db, pose.systemId)) {
    if (other.shipId === pose.shipId || isShipInTheLight(ctx.db, other.shipId))
      continue;
    const model = evaModelFor(ctx.db, other.shipId);
    if (model) add(model, other);
  }
  // Known giant asteroid bounds are indexed by system. Keep the load
  // outside a circumscribed polygon, without sampling ore or hidden caves.
  for (const rock of ctx.db.giantAsteroid?.by_system.filter(pose.systemId) ??
    []) {
    if (Math.hypot(rock.x - pose.x, rock.y - pose.y) > reach + rock.radius)
      continue;
    add(rockModel(rock.radius), {
      x: rock.x,
      y: rock.y,
      heading: 0,
      vx: 0,
      vy: 0,
      omega: 0,
    });
  }
  for (const host of ctx.db.stationPlanHost.by_system.filter(pose.systemId)) {
    if (!stationKnownTo(ctx.db, host, owner)) continue;
    const station = stationStructureFor(ctx.db, host);
    if (!station) continue;
    const at = poseOf(host);
    add(stationHullModel(station), at);
    add(stationPlatformModel(station), at);
    add(stationStrutModel(station), at);
    for (const model of stationChamberModels(station).values()) add(model, at);
  }
  return walls;
}

function destination(
  ctx: Context,
  b: ShipPrefabBinding,
  salvageId: string,
  throughDoor?: string,
  planned?: string,
) {
  const parcel = planned !== undefined || looseParcel(ctx, salvageId);
  const id =
    planned ??
    (parcel
      ? parcelCrates(ctx, b.shipId, salvageId).get(salvageId)
      : undefined);
  const crate = parcel
    ? id && ctx.db.shipCargoContainer.id.find(id)
    : receivingCrate(ctx, b.shipId, salvageId);
  if (!crate) return null;
  const spec = crate && cargoContainerSpec(crate.sizeClass);
  const size =
    crate && spec && cargoFootprintForRotation(spec, crate.quarterTurns);
  const target = receivingDoor(
    b.doc,
    b.eva,
    b.logic,
    crate && size
      ? [crate.x + size.width / 2, crate.y + size.height / 2]
      : undefined,
    b.catalog,
    throughDoor,
  );
  return (
    target && {
      ...target,
      crateId: crate?.id,
      topM: crate && spec ? crate.baseZM + spec.heightM : 0,
    }
  );
}

// A failed command rolls its transaction back. Memoize only the pure
// geometric refusal, invalidating on any change to the sweep or its walls.
const refused = new Map<
  string,
  { start: P2; end: P2; r: number; walls: Wall[] }
>();
function plan(salvageId: string, walls: Wall[], start: P2, end: P2, r: number) {
  const old = refused.get(salvageId);
  if (
    old &&
    old.r === r &&
    old.start[0] === start[0] &&
    old.start[1] === start[1] &&
    old.end[0] === end[0] &&
    old.end[1] === end[1] &&
    walls.length === old.walls.length &&
    walls.every(({ model, pose }, i) => {
      const wall = old.walls[i];
      return (
        model === wall.model &&
        pose.x === wall.pose.x &&
        pose.y === wall.pose.y &&
        pose.heading === wall.pose.heading
      );
    })
  )
    return;
  const path = routeAround(walls, start, end, r);
  if (!path) {
    if (refused.size >= 16) refused.clear();
    refused.set(salvageId, { start, end, r, walls });
  }
  return path;
}

const noCrate = "Make room in a cargo crate.";
const noFloor = "Clear a metre of floor inside the cargo door.";
const blockedInside = "Clear the way to the receiving crate.";
const closedWay = "Open the inner door to the receiving crate.";
export function startIntake(
  ctx: Context,
  job: Job,
  b: ShipPrefabBinding,
  pose: ShipMotionRow,
  pile: { x: number; y: number },
  mount: P2,
  droneSpeed?: number,
  droneSlot?: number,
) {
  const { shipId, salvageId, mountId, characterId } = job;
  if (unavailable(ctx, shipId)) return "Ship unavailable for salvage";
  const target = destination(ctx, b, salvageId);
  if (target === null) return noCrate;
  const entry = target?.entry;
  const lock =
    target && logicDeviceState(ctx.db, b, target.chamber.controllerId);
  if (
    lock?.kind === "airlock-controller" &&
    lock.phase === "pressurised" &&
    target?.way.some((d) => logicDoorOpen(ctx.db, b, d.id) === false)
  )
    return closedWay;
  const start = worldToShip(pose, [pile.x, pile.y]),
    r = clearance();
  const end: P2 = entry
    ? [
        entry.hatch[0] + entry.normal[0] * (r + 1),
        entry.hatch[1] + entry.normal[1] * (r + 1),
      ]
    : mount;
  const walls = obstacles(
    ctx,
    pose,
    characterId,
    Math.max(Math.hypot(...start), b.eva.radiusM) + r * 2,
  );
  // A roof intake lifts above the roof before it crosses the ship outline.
  if (entry)
    walls.unshift({
      model: evaModelFor(ctx.db, shipId) ?? b.eva,
      pose: { ...pose, x: 0, y: 0, heading: 0 },
    });
  const way = plan(salvageId, walls, start, end, r);
  if (!way) return "No clear path to the hold";
  const isDrone = droneSpeed !== undefined;
  const h = entry
    ? isDrone
      ? DRONE_LOAD_CARRY_H
      : height()
    : Math.max(0, ...b.eva.hull.map((part) => part.roofM)) + r;
  let seconds = lift();
  const points = [point(start, 0, 0), point(start, h, seconds)];
  for (let i = 1; i < way.length; i++) {
    seconds += distance(way[i - 1], way[i]) / (droneSpeed ?? speed());
    points.push(point(way[i], h, seconds));
  }
  const path: PullPath = {
    shipId,
    mountId,
    kind: isDrone ? "drone" : "beam",
    doorId: entry?.id ?? "",
    phase: "approach",
    points,
    ...(isDrone ? { carrying: true, slot: droneSlot ?? 0, salvageId } : {}),
  };
  const startMicros = ctx.timestamp.microsSinceUnixEpoch,
    endMicros = startMicros + micros(seconds);
  ctx.db.salvageIntake.insert({
    salvageId,
    shipId,
    characterId,
    doorId: path.doorId,
    revision: b.revision,
    startMicros,
    endMicros,
    path: JSON.stringify(path),
    notice: "",
    transfer: "",
  });
  return endMicros;
}

export function intakePosition(route: Route, pose: ShipPose, now: bigint) {
  const { points } = JSON.parse(route.path) as PullPath;
  return shipToWorld(
    pose,
    pullPosition(points, Number(now - route.startMicros) / 1e6),
  );
}
export function dropIntake(ctx: Context, salvageId: string) {
  forgetBlocked(salvageId);
  if (ctx.db.salvageIntake?.salvageId.find(salvageId))
    ctx.db.salvageIntake.salvageId.delete(salvageId);
}

/**
 * Shared early break-off handler for tractor beams and salvage drones.
 * Decides purely from where the parcel really is (its drawn place):
 * - outside the hull, or in the doorway of a door that is not open -> stays
 *   outside, placed just clear of the hull (one write);
 * - in the doorway while the door is still open, or inside the chamber/hold ->
 *   finished onto the nearest free floor place inside that room, in reach on
 *   foot, only if the actor is still allowed to stow there; otherwise moved
 *   just outside the door.
 * Always clears the doorway before returning so a door never closes through a
 * parcel, and triggers immediate `return_air` if the last staging spot filled.
 */
export function releaseIntake(
  ctx: Context,
  salvageId: string,
  includeReleased = false,
) {
  const route = ctx.db.salvageIntake?.salvageId.find(salvageId);
  if (!route) return;
  if (onDeck(route)) {
    dropIntake(ctx, salvageId);
    return;
  }
  if (!includeReleased && route.transfer) {
    const transfer = JSON.parse(route.transfer) as Transfer;
    if (transfer.droneReleased) return;
  }
  const pile = ctx.db.salvageContainer.id.find(salvageId);
  const pose = shipMotionOf(ctx.db, route.shipId);
  if (!pile || pile.shipId || !pose) {
    dropIntake(ctx, salvageId);
    return;
  }
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const b = shipPrefabBinding(ctx.db, route.shipId);
  const path = JSON.parse(route.path) as PullPath;
  const localAt = pullPosition(
    path.points,
    Number(now - route.startMicros) / 1e6,
  );
  const entry = b?.eva.entries.find((e) => e.id === route.doorId);
  const door = b?.logic?.doors.find((d) => d.doorId === route.doorId);
  const chamber =
    entry && b?.logic?.chambers.find((c) => c.room === entry.room);
  const hullModel = (b && evaModelFor(ctx.db, route.shipId)) ?? b?.eva;
  const atDoor = !!door && inDoorway(door, localAt, 0.5);
  const doorOpen =
    !!b && !!route.doorId && logicDoorOpen(ctx.db, b, route.doorId) === true;
  const inRoom = !!chamber && inChamber(chamber, localAt);
  const insideHull =
    !!hullModel && hullSurfaceAt(hullModel, localAt) !== undefined;
  const mayFinishInside = atDoor ? doorOpen : inRoom;

  if (
    mayFinishInside &&
    looseParcel(ctx, salvageId) &&
    b &&
    chamber &&
    !unavailable(ctx, route.shipId, b)
  ) {
    const actor = ctx.db.character.id.find(route.characterId);
    const allowed =
      !!actor &&
      mayAboard(
        { db: ctx.db, sender: actor.owner },
        actor.id,
        route.shipId,
        "cargo",
        now,
      ) &&
      (!door ||
        propertyAllows(
          { db: ctx.db, sender: actor.owner },
          route.shipId,
          "door",
          door.deviceId,
          actor,
          now,
        ));
    if (allowed) {
      const transfer = route.transfer
        ? (JSON.parse(route.transfer) as Transfer)
        : undefined;
      const frame = deckFrame(ctx, route.shipId);
      const spot =
        frame &&
        nearestFloorPlace(ctx, b, chamber, localAt, frame, transfer?.floor);
      if (spot) {
        const canAutoDeliver =
          useIntake() &&
          parcelCrates(ctx, route.shipId, salvageId).has(salvageId);
        const id = stageParcel(
          ctx,
          salvageId,
          route.shipId,
          spot.deckId,
          spot.at,
        );
        dropIntake(ctx, salvageId);
        if (canAutoDeliver) {
          ctx.db.salvageIntake.insert({
            ...route,
            salvageId: id,
            endMicros: now,
            notice: "",
            path: JSON.stringify({
              ...path,
              phase: "inside",
              points: [point(spot.at, 0, 0)],
            }),
            transfer: JSON.stringify({
              controllerId: transfer?.controllerId ?? chamber.controllerId,
              way: transfer?.way ?? [],
              dest: transfer?.dest ?? spot.at,
              topM: transfer?.topM ?? 0,
              delivering: false,
              floor: spot,
              crateId: transfer?.crateId,
            }),
          });
        }
        if (
          path.kind !== "drone" &&
          ctx.db.salvageDoor.key.find(keyOf(route.shipId, route.doorId)) &&
          !floorPlace(ctx, b, chamber, undefined, frame)
        )
          signalShipLogic(
            ctx,
            route.shipId,
            chamber.controllerId,
            "return_air",
          );
        return;
      }
    }
  }

  // Otherwise stays outside, placed just clear of the hull (one write if moved).
  const needsOutsidePush = atDoor || inRoom || insideHull;
  let saveLocal: P2 = localAt;
  if (needsOutsidePush) {
    if (entry) {
      const r = clearance();
      saveLocal = [
        entry.hatch[0] + entry.normal[0] * (r + 1),
        entry.hatch[1] + entry.normal[1] * (r + 1),
      ];
    } else if (hullModel) {
      saveLocal = outsideHull(hullModel, localAt);
    }
  }
  const [wx, wy] =
    saveLocal === localAt
      ? intakePosition(route, pose, now)
      : shipToWorld(pose, saveLocal);
  if (Math.hypot(wx - pile.x, wy - pile.y) > 1e-6) {
    const { cellX, cellY } = spatialCell({ x: wx, y: wy });
    ctx.db.salvageContainer.id.update({
      ...pile,
      x: wx,
      y: wy,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
    });
  }
  dropIntake(ctx, salvageId);
}

/** Reattach surviving floor-parcel intake rows after an in-place refit or prefab upgrade. */
export function rebindFloorIntakes(
  ctx: Context,
  shipId: string,
  jobs: readonly Route[],
) {
  if (!jobs.length) return;
  const b = shipPrefabBinding(ctx.db, shipId);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const job of jobs) {
    if (!job.salvageId.startsWith("floor:")) continue;
    forgetBlocked(job.salvageId);
    const pile = ctx.db.salvageContainer.id.find(job.salvageId);
    if (!pile || pile.shipId !== shipId || !b?.logic) continue;
    const oldTransfer = job.transfer
      ? (JSON.parse(job.transfer) as Transfer)
      : undefined;
    const oldPath = JSON.parse(job.path) as PullPath;
    let doorId = job.doorId;
    let controllerId = oldTransfer?.controllerId ?? "";
    const doorValid = b.logic.doors.some((d) => d.doorId === doorId);
    const controllerValid = b.logic.chambers.some(
      (c) => c.controllerId === controllerId,
    );
    if (!doorValid || !controllerValid) {
      const target = receivingDoor(b.doc, b.eva, b.logic, undefined, b.catalog);
      if (!target) continue;
      doorId = target.entry.id;
      controllerId = target.chamber.controllerId;
    }
    const nextTransfer: Transfer = {
      controllerId,
      way: [],
      dest: oldTransfer?.dest ?? [pile.x, pile.y],
      topM: oldTransfer?.topM ?? 0,
      delivering: false,
      floor: oldTransfer?.floor
        ? { ...oldTransfer.floor, deckId: pile.deckId, at: [pile.x, pile.y] }
        : { deckId: pile.deckId, x: 0, y: 0, at: [pile.x, pile.y] },
      crateId: oldTransfer?.crateId,
    };
    ctx.db.salvageIntake.insert({
      ...job,
      doorId,
      revision: b.revision,
      endMicros: now,
      notice: "",
      path: JSON.stringify({
        ...oldPath,
        doorId,
        phase: "inside",
        points: [point([pile.x, pile.y], 0, 0)],
      }),
      transfer: JSON.stringify(nextTransfer),
    });
  }
}

const DOOR_PERSON_CLEARANCE_M = 0.8; // 0.5 m load footprint half-width + 0.3 m
const stepOutOfCargoDoor = "Step out of the cargo door";

function personInCargoDoor(
  ctx: Context,
  shipId: string,
  door: LogicDoor,
): boolean {
  for (const c of ctx.db.character.by_ship.filter(shipId)) {
    if (
      c.connected &&
      !isDead(ctx, c.id) &&
      !ctx.db.evaBody.characterId.find(c.id) &&
      inDoorway(door, [c.localX, c.localY], DOOR_PERSON_CLEARANCE_M)
    )
      return true;
  }
  for (const body of ctx.db.evaBody.by_anchor.filter(shipId)) {
    if (body.phase !== "local") continue;
    const c = ctx.db.character.id.find(body.characterId);
    if (
      c?.connected &&
      !isDead(ctx, c.id) &&
      inDoorway(door, [body.localX, body.localY], DOOR_PERSON_CLEARANCE_M)
    )
      return true;
  }
  return false;
}

function unsafe(ctx: Context, shipId: string, chamber: LogicChamber) {
  for (const c of ctx.db.character.by_ship.filter(shipId)) {
    if (
      c.connected &&
      inChamber(chamber, [c.localX, c.localY]) &&
      !ctx.db.evaBody.characterId.find(c.id) &&
      !isDead(ctx, c.id) &&
      suitExposureFor(ctx, c.id) !== "none"
    )
      return true;
  }
  return false;
}

function broken(ctx: Context, b: ShipPrefabBinding, doorId: string) {
  const door = b.logic?.doors.find((d) => d.doorId === doorId);
  const state = door && logicDeviceState(ctx.db, b, door.deviceId);
  return (
    state?.kind !== "door" ||
    state.locked ||
    ctx.db.shipComponentDamage.id.find(b.shipId + "|mount:" + doorId)?.state ===
      "destroyed"
  );
}

/** Called before logic timers, including the tick on which the outer door would open. */
export function stepSalvageDoors(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.salvageDoor.iter()]) {
    const { shipId, controllerId, doorId, key } = row;
    const b = shipPrefabBinding(ctx.db, shipId);
    const chamber = b?.logic?.chambers.find(
      (c) => c.controllerId === controllerId,
    );
    const lock = b && logicDeviceState(ctx.db, b, controllerId);
    const forget = () => ctx.db.salvageDoor.key.delete(key);
    if (
      !b ||
      b.revision !== row.revision ||
      !chamber ||
      lock?.kind !== "airlock-controller" ||
      lock.phase === "pressurising" ||
      lock.phase === "pressurised"
    ) {
      forget();
      continue;
    }
    const stop =
      !useIntake() ||
      unavailable(ctx, shipId, b) ||
      broken(ctx, b, doorId) ||
      unsafe(ctx, shipId, chamber);
    const jobs = [...ctx.db.salvageIntake.by_ship.filter(shipId)].filter(
      (r) => r.doorId === doorId,
    );
    const dronesAtDoor = [
      ...(ctx.db.shipSalvageDrone?.by_ship.filter(shipId) ?? []),
    ].filter((d) => d.returnDoorId === doorId && d.returnPath !== "");
    const batch = jobs.filter(onDeck);
    const busy = jobs.length > batch.length || dronesAtDoor.length > 0;
    // Even with another pile approaching, restore air at the limit. A
    // parcel already crossing the threshold or a drone inside/exiting must finish first.
    const full = batchFull(batch, now);
    const crossing =
      jobs.some((r) => !onDeck(r) && JSON.parse(r.path).phase === "inside") ||
      dronesAtDoor.length > 0;
    if (!stop && full && !crossing) {
      signalShipLogic(ctx, shipId, controllerId, "return_air");
      continue;
    }
    if (!stop && busy) {
      if (row.closeMicros)
        ctx.db.salvageDoor.key.update({ ...row, closeMicros: 0n });
      continue;
    }
    if (!stop && lock.phase === "vacuum" && !row.closeMicros) {
      ctx.db.salvageDoor.key.update({
        ...row,
        closeMicros: now + micros(batch.length ? batchIdle() : closeDelay()),
      });
      continue;
    }
    if (!stop && lock.phase === "vacuum" && now < row.closeMicros) continue;
    // Never close a door through a parcel or an exiting drone: if we are aborting
    // the cycle while crossing the doorway, clear the threshold first.
    if (stop) {
      const door = b.logic?.doors.find((d) => d.doorId === doorId);
      const entry = b.eva.entries.find((e) => e.id === doorId);
      if (door) {
        for (const r of jobs) {
          if (onDeck(r)) continue;
          const p = JSON.parse(r.path) as PullPath;
          if (p.phase !== "inside") continue;
          const localAt = pullPosition(
            p.points,
            Number(now - r.startMicros) / 1e6,
          );
          if (!inDoorway(door, localAt, 0.5)) continue;
          releaseIntake(ctx, r.salvageId);
          if (ctx.db.shipSalvageBeam?.salvageId.find(r.salvageId))
            ctx.db.shipSalvageBeam.salvageId.delete(r.salvageId);
          if (ctx.db.shipSalvageDrone?.salvageId.find(r.salvageId))
            ctx.db.shipSalvageDrone.salvageId.delete(r.salvageId);
        }
        if (entry) {
          for (const d of dronesAtDoor) {
            const p = JSON.parse(d.returnPath) as PullPath;
            if (p.phase !== "exit") continue;
            const [lx, ly, lh] = pullPosition3D(
              p.points,
              Number(now - d.returnStartMicros) / 1e6,
            );
            if (!inDoorway(door, [lx, ly], 0.5)) continue;
            ctx.db.shipSalvageDrone.salvageId.update({
              ...d,
              continueAfterReturn: false,
              returnStartMicros: now,
              returnEndMicros: now,
              returnPath: JSON.stringify({
                ...p,
                phase: "exit_hold",
                points: [point(entry.inside, lh, 0)],
              }),
            });
          }
        }
      }
    }
    signalShipLogic(ctx, shipId, controllerId, "return_air");
    const after = logicDeviceState(ctx.db, b, controllerId);
    if (after?.kind !== "airlock-controller" || after.phase !== "vacuum")
      forget();
  }
}

const onDeck = (route: Route) => route.salvageId.startsWith("floor:");
const batchFull = (batch: Route[], now: bigint) =>
  batch.length >= batchSize() ||
  batch.some((r) => now >= r.endMicros + micros(batchTime()));

type Transfer = {
  controllerId: string;
  way: InnerDoor[];
  dest: P2;
  topM: number;
  delivering?: boolean;
  floor?: FloorPlace;
  crateId?: string;
  /** Set once a carrying salvage drone drops a remote non-floor load inside the bay and begins exiting before return_air. */
  droneReleased?: boolean;
  /** Drone trip item cap preserved while the released load finishes pressurisation & stowage. */
  tripCap?: number;
};

function carryInside(
  ctx: Context,
  route: Route,
  path: PullPath,
  transfer: Transfer,
  departMicros = ctx.timestamp.microsSinceUnixEpoch,
  knownFrame?: DeckCollisionFrame,
): "ok" | "blocked" | "deferred" {
  const { points } = path,
    last = points[points.length - 1];
  let s = Number(departMicros - route.startMicros) / 1e6,
    from = xy(last);
  const planned = planInsideWay(
    ctx,
    route.salvageId,
    route.shipId,
    from,
    transfer.way,
    transfer.dest,
    knownFrame,
  );
  if (planned.status !== "ok") return planned.status;
  const { legs } = planned;
  points.push(point(from, last.h, s));
  if (transfer.floor) {
    s += lift();
    points.push(point(from, height(), s));
  }
  const pace = insideSpeed();
  for (const to of legs) {
    s += distance(from, to) / pace;
    points.push(point(to, Math.max(height(), last.h, transfer.topM), s));
    from = to;
  }
  points.push(point(from, transfer.topM, s + lift()));
  ctx.db.salvageIntake.salvageId.update({
    ...route,
    notice: "",
    path: JSON.stringify(path),
    transfer: JSON.stringify({ ...transfer, delivering: true }),
    endMicros: route.startMicros + micros(s + lift()),
  });
  return "ok";
}

/** Once on deck, freight belongs to the ship. Its hoist needs power and
 * a safe way to storage, independent of the original operator or the helm. */
export function deliverFreight(ctx: Context, limit: number) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const jobs = [...(ctx.db.salvageIntake?.iter() ?? [])].filter(onDeck);
  if (!jobs.length) return 0;
  // The first two points keep a parcel on its own tile until its
  // scheduled lift. Rebuild the queue from these paths after a restart,
  // so a new or redirected parcel cannot take an existing lift time.
  const gap = micros(liftGap());
  const nextLift = new Map<string, bigint>();
  const queue = jobs
    .sort(
      (a, b) =>
        Number(a.startMicros - b.startMicros) ||
        a.salvageId.localeCompare(b.salvageId),
    )
    .map((route) => {
      const transfer = JSON.parse(route.transfer) as Transfer;
      const path = JSON.parse(route.path) as PullPath;
      const key = keyOf(route.shipId, route.doorId);
      if (transfer.delivering && path.points[1]) {
        const next = route.startMicros + micros(path.points[1].s) + gap;
        if (next > (nextLift.get(key) ?? now)) nextLift.set(key, next);
      }
      return { route, transfer, path, key };
    });
  const plans = new Map<string, Map<string, string>>();
  const frames = new Map<string, DeckCollisionFrame | undefined>();
  const bindings = new Map<string, ShipPrefabBinding | null>();
  const powered = new Map<string, boolean>();
  const locks = new Map<string, ReturnType<typeof logicDeviceState>>();
  const targets = new Map<string, ReturnType<typeof destination>>();
  const frameOf = (id: string) => {
    if (!frames.has(id)) frames.set(id, deckFrame(ctx, id));
    return frames.get(id);
  };
  let moved = 0;
  for (const { route, transfer, path, key } of queue) {
    if (moved >= limit) break;
    const { shipId, salvageId, characterId, doorId } = route;
    const pile = ctx.db.salvageContainer.id.find(salvageId);
    if (!pile || pile.shipId !== shipId) {
      dropIntake(ctx, salvageId);
      continue;
    }
    const origin: P2 = [pile.x, pile.y];
    const paused = (notice: string) => {
      if (route.notice === notice && !transfer.delivering) return;
      ctx.db.salvageIntake.salvageId.update({
        ...route,
        notice,
        endMicros: now,
        path: JSON.stringify({ ...path, points: [point(origin, 0, 0)] }),
        transfer: JSON.stringify({ ...transfer, delivering: false }),
      });
    };
    let b = bindings.get(shipId);
    if (b === undefined) {
      const raw = shipPrefabBinding(ctx.db, shipId);
      b =
        raw &&
        !isShipDestroyed(ctx, shipId, {
          doc: raw.doc,
          catalog: raw.catalog.revision,
        }) &&
        !isShipLockedInTransit(ctx.db, shipId) &&
        useIntake()
          ? raw
          : null;
      bindings.set(shipId, b);
    }
    if (!b) {
      paused("Load on deck. Waiting for the ship.");
      continue;
    }
    let hasPower = powered.get(shipId);
    if (hasPower === undefined) {
      hasPower = prefabPowerReady(ctx, shipId);
      if (!hasPower && shipPowerExpired(ctx, shipId))
        wakeShipPower(ctx.db, shipId);
      powered.set(shipId, hasPower);
    }
    if (!hasPower) {
      paused("Load on deck. Waiting for power.");
      continue;
    }
    const lockKey = shipId + "/" + transfer.controllerId;
    let lock = locks.get(lockKey);
    if (lock === undefined && !locks.has(lockKey)) {
      lock = logicDeviceState(ctx.db, b, transfer.controllerId);
      locks.set(lockKey, lock);
    }
    if (lock?.kind !== "airlock-controller" || lock.phase !== "pressurised") {
      // Only stepSalvageDoors owns the automatic refill. A parcel
      // already aboard must never reverse a cycle started by the crew.
      if (
        transfer.delivering ||
        lock?.kind !== "airlock-controller" ||
        (lock.phase === "vacuum" &&
          !ctx.db.salvageDoor.key.find(keyOf(shipId, doorId)))
      )
        paused("Load on deck. Waiting for air.");
      continue;
    }
    if (
      transfer.delivering &&
      transfer.way.some((d) => logicDoorOpen(ctx.db, b, d.id) === false)
    ) {
      paused(closedWay);
      continue;
    }
    if (
      transfer.delivering &&
      now < route.endMicros &&
      b.revision === route.revision
    )
      continue;
    // Fast skip for a parcel already known blocked on this exact deck snapshot.
    if (!transfer.delivering && route.notice === blockedInside) {
      const prev = blockedPlans.get(salvageId);
      if (
        prev &&
        now < prev.retryAt &&
        prev.frame === frameOf(shipId) &&
        prev.key.startsWith(`${origin[0]},${origin[1]}->`)
      )
        continue;
    }
    // Spread route planning across ticks before computing crates/destinations.
    if (!transfer.delivering && !hasPlanSlot(now)) continue;
    let plan = plans.get(shipId);
    if (!plan) {
      plan = parcelCrates(ctx, shipId);
      plans.set(shipId, plan);
    }
    const id = plan.get(salvageId);
    if (!id) {
      paused(noCrate);
      continue;
    }
    const targetKey = `${shipId}/${doorId}/${id}`;
    let target = targets.get(targetKey);
    if (target === undefined && !targets.has(targetKey)) {
      target = destination(ctx, b, salvageId, doorId, id);
      targets.set(targetKey, target);
    }
    if (
      !target ||
      target.way.some((d) => logicDoorOpen(ctx.db, b, d.id) === false)
    ) {
      paused(closedWay);
      continue;
    }
    const { way, dest, topM, crateId } = target;
    if (
      !transfer.delivering ||
      route.revision !== b.revision ||
      transfer.crateId !== crateId ||
      distance(dest, transfer.dest) > 1e-6 ||
      topM !== transfer.topM
    ) {
      const depart = nextLift.get(key) ?? now;
      const result = carryInside(
        ctx,
        { ...route, revision: b.revision },
        { ...path, points: [point(origin, 0, 0)] },
        { ...transfer, way, dest, topM, crateId },
        depart,
        frameOf(shipId),
      );
      if (result === "ok") nextLift.set(key, depart + gap);
      else if (result === "blocked") paused(blockedInside);
      continue;
    }
    const delivery = collectPile(
      ctx,
      salvageId,
      shipId,
      { causationId: "ship-hold:" + salvageId, actorId: characterId },
      limit - moved,
      id,
    );
    moved += delivery.moved;
    if (
      !ctx.db.salvageContainer.id.find(salvageId) ||
      deleteEmptySalvageContainer(ctx, salvageId)
    )
      dropIntake(ctx, salvageId);
    else paused(noCrate);
  }
  return moved;
}

export function advanceIntake(
  ctx: Context,
  route: Route,
  b: ShipPrefabBinding,
  pose: ShipMotionRow,
) {
  const { shipId, doorId, characterId } = route,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const released = route.transfer
    ? !!(JSON.parse(route.transfer) as Transfer).droneReleased
    : false;
  const actor = ctx.db.character.id.find(characterId),
    seat = ctx.db.station.shipId.find(shipId);
  if (
    !useIntake() ||
    b.revision !== route.revision ||
    unavailable(ctx, shipId, b) ||
    (doorId && broken(ctx, b, doorId)) ||
    (!released &&
      (!actor ||
        !seat?.operational ||
        isDead(ctx, characterId) ||
        ctx.db.evaBody.characterId.find(characterId) ||
        (seat.occupantId !== characterId &&
          !atShipConsole(
            { db: ctx.db, sender: actor.owner },
            characterId,
            shipId,
            "cargo",
            now,
          ))))
  )
    return "drop";
  if (doorId && !released) {
    const door = b.logic?.doors.find((d) => d.doorId === doorId);
    if (
      !door ||
      !actor ||
      !propertyAllows(
        { db: ctx.db, sender: actor.owner },
        shipId,
        "door",
        door.deviceId,
        actor,
        now,
      )
    )
      return "drop";
  }
  const path = JSON.parse(route.path) as PullPath;
  const { points, phase } = path;
  if (phase === "inside") {
    if (!doorId) return now >= route.endMicros ? "ready" : "wait";
    // If someone steps into the cargo door opening before the load reaches
    // the hatch, hold outside before the hatch instead of passing through them.
    const outerDoor = b.logic?.doors.find((d) => d.doorId === doorId);
    if (
      outerDoor &&
      !onDeck(route) &&
      personInCargoDoor(ctx, shipId, outerDoor)
    ) {
      const entry = b.eva.entries.find((e) => e.id === doorId);
      const chamber =
        entry && b.logic?.chambers.find((c) => c.room === entry.room);
      const localAt = pullPosition(
        points,
        Number(now - route.startMicros) / 1e6,
      );
      const hullModel = evaModelFor(ctx.db, shipId) ?? b.eva;
      if (
        (!chamber || !inChamber(chamber, localAt)) &&
        !inDoorway(outerDoor, localAt, 0.5) &&
        hullSurfaceAt(hullModel, localAt) === undefined
      ) {
        const holdPoint = point(localAt, points[0]?.h ?? height(), 0);
        ctx.db.salvageIntake.salvageId.update({
          ...route,
          notice: stepOutOfCargoDoor,
          transfer: "",
          startMicros: now,
          endMicros: now,
          path: JSON.stringify({ ...path, phase: "hold", points: [holdPoint] }),
        });
        return "wait";
      }
    }
    // Local deliveries finish with the lock open. A remote crate needs a
    // second leg through the restored chamber and its real inner opening.
    if (!route.transfer) {
      if (!logicDoorOpen(ctx.db, b, doorId)) return "drop";
      if (now < route.endMicros) return "wait";
      if (!looseParcel(ctx, route.salvageId)) return "ready";
      // A crew member can fill or move the crate during the crossing.
      // Commit only to a complete slot in this chamber.
      const target = destination(ctx, b, route.salvageId, doorId);
      if (!target || target.way.length) return "drop";
      const last = points[points.length - 1];
      if (distance(xy(last), target.dest) > 1e-6 || last.h !== target.topM) {
        const from0 = xy(last);
        const planned = planInsideWay(
          ctx,
          route.salvageId + ":redirect",
          shipId,
          from0,
          [],
          target.dest,
        );
        if (planned.status === "deferred") return "wait";
        if (planned.status === "blocked") return "drop";
        const h = Math.max(height(), last.h, target.topM);
        const pace = insideSpeed();
        let s = lift();
        const nextPoints = [point(from0, last.h, 0), point(from0, h, s)];
        let cur = from0;
        for (const to of planned.legs) {
          s += distance(cur, to) / pace;
          nextPoints.push(point(to, h, s));
          cur = to;
        }
        s += lift();
        nextPoints.push(point(cur, target.topM, s));
        ctx.db.salvageIntake.salvageId.update({
          ...route,
          startMicros: now,
          endMicros: now + micros(s),
          path: JSON.stringify({
            ...path,
            points: nextPoints,
          }),
        });
        return "wait";
      }
      return { crateId: target.crateId };
    }
    const transfer = JSON.parse(route.transfer) as Transfer;
    const lock = logicDeviceState(ctx.db, b, transfer.controllerId);
    if (lock?.kind !== "airlock-controller") return "drop";
    if (!transfer.delivering) {
      if (now < route.endMicros)
        return lock.phase === "vacuum" &&
          logicDoorOpen(ctx.db, b, doorId) === true
          ? "wait"
          : "drop";
      if (transfer.floor) {
        const chamber = b.logic?.chambers.find(
          (c) => c.controllerId === transfer.controllerId,
        );
        const frame = chamber && deckFrame(ctx, shipId);
        if (
          !chamber ||
          !frame ||
          lock.phase !== "vacuum" ||
          !looseParcel(ctx, route.salvageId) ||
          !parcelCrates(ctx, shipId, route.salvageId).has(route.salvageId) ||
          !floorPlace(ctx, b, chamber, transfer.floor, frame)
        )
          return "drop";
        const id = stageParcel(
          ctx,
          route.salvageId,
          shipId,
          transfer.floor.deckId,
          transfer.floor.at,
        );
        ctx.db.salvageIntake.insert({
          ...route,
          salvageId: id,
          endMicros: now,
        });
        // Start refilling on the last free spot for tractor beams. For salvage drones,
        // keep the outer door open so the drone can exit through the open door first;
        // stepSalvageDoors triggers return_air as soon as the drone clears the doorway.
        if (
          path.kind !== "drone" &&
          ctx.db.salvageDoor.key.find(keyOf(shipId, doorId)) &&
          !floorPlace(ctx, b, chamber, undefined, frame)
        )
          signalShipLogic(ctx, shipId, transfer.controllerId, "return_air");
        return "landed";
      }
      if (now - route.endMicros > micros(timeout())) return "drop";
      if (lock.phase === "vacuum") {
        if (path.kind === "drone") {
          if (!transfer.droneReleased) {
            const job = ctx.db.shipSalvageDrone?.salvageId.find(
              route.salvageId,
            );
            ctx.db.salvageIntake.salvageId.update({
              ...route,
              endMicros: now,
              transfer: JSON.stringify({
                ...transfer,
                droneReleased: true,
                tripCap: Math.max(1, job?.loadItems ?? 1),
              }),
            });
            return "released";
          }
          // Keep the outer door open until the released drone finishes exiting the doorway!
          const droneExiting = [
            ...(ctx.db.shipSalvageDrone?.by_ship.filter(shipId) ?? []),
          ].some((d) => d.returnDoorId === doorId && d.returnPath !== "");
          if (droneExiting) return "wait";
        }
        if (ctx.db.salvageDoor.key.find(keyOf(shipId, doorId)))
          signalShipLogic(ctx, shipId, transfer.controllerId, "return_air");
        return "wait";
      }
      if (lock.phase !== "pressurised") return "wait";
    }
    if (
      lock.phase !== "pressurised" ||
      transfer.way.some((d) => logicDoorOpen(ctx.db, b, d.id) === false)
    )
      return "drop";
    if (transfer.delivering && now < route.endMicros) return "wait";
    if (transfer.delivering) return "ready";
    const carried = carryInside(ctx, route, path, transfer);
    return carried === "blocked" ? "drop" : "wait";
  }
  const last = points[points.length - 1],
    front = xy(last);
  const elapsed = Number(now - route.startMicros) / 1e6;
  const at = pullPosition(points, elapsed),
    next = points.find((p) => p.s > elapsed);
  const r = clearance();
  const to = next ? xy(next) : front;
  if (
    blocked(
      obstacles(
        ctx,
        pose,
        characterId,
        Math.max(Math.hypot(...at), Math.hypot(...to)) + r,
      ),
      at,
      to,
      r,
    )
  )
    return "drop";
  if (now < route.endMicros) return "wait";
  const update = (
    phase: PullPath["phase"],
    points: PullPoint[],
    notice: string,
    transfer = "",
  ) => {
    ctx.db.salvageIntake.salvageId.update({
      ...route,
      notice,
      transfer,
      startMicros: now,
      endMicros: now + micros(points[points.length - 1].s),
      path: JSON.stringify({ ...path, phase, points }),
    });
  };
  const wait = (notice: string) => {
    if (phase === "hold" && elapsed >= timeout()) return "drop";
    if (phase !== "hold") update("hold", [point(front, last.h, 0)], notice);
    else if (route.notice !== notice)
      ctx.db.salvageIntake.salvageId.update({ ...route, notice });
    return "wait";
  };
  const duration = unload(),
    inside = [point(front, last.h, 0)];
  if (doorId) {
    const entry = b.eva.entries.find((e) => e.id === doorId);
    const chamber = b.logic?.chambers.find((c) => c.room === entry?.room);
    if (!entry || !chamber) return "drop";
    if (unsafe(ctx, shipId, chamber))
      return wait("Seal suits or leave the hold.");
    const door = b.logic?.doors.find((d) => d.doorId === doorId);
    if (door && personInCargoDoor(ctx, shipId, door))
      return wait(stepOutOfCargoDoor);
    const { controllerId } = chamber,
      key = keyOf(shipId, doorId);
    const lock = logicDeviceState(ctx.db, b, controllerId);
    if (lock?.kind !== "airlock-controller") return "drop";
    const jobs = [...ctx.db.salvageIntake.by_ship.filter(shipId)].filter(
      (r) => r.doorId === doorId,
    );
    const droneExiting = [
      ...(ctx.db.shipSalvageDrone?.by_ship.filter(shipId) ?? []),
    ].some((d) => d.returnDoorId === doorId && d.returnPath !== "");
    const batch = jobs.filter(onDeck);
    if (
      droneExiting ||
      (lock.phase === "pressurised" && batch.length) ||
      batchFull(batch, now) ||
      jobs.some(
        (other) =>
          !onDeck(other) &&
          (JSON.parse(other.path) as PullPath).phase === "inside",
      )
    )
      return wait("Waiting for the previous load.");
    if (lock.phase === "pressurised") {
      // A manual return takes priority over every load, including one
      // waiting on the tick the inner door opens. No timer writes needed.
      const restored = logicChangedAt(ctx.db, b, controllerId);
      if (restored && now < restored + micros(crewDelay()))
        return wait("Waiting for the crew to leave the hold.");
      if (!ctx.db.salvageDoor.key.find(key)) {
        // Spread route planning and cold deck builds across ticks when several
        // ships arrive at once.
        if (route.notice !== blockedInside && !hasPlanSlot(now)) return "wait";
        const target = destination(ctx, b, route.salvageId, doorId);
        if (target === null) return wait(noCrate);
        if (target?.entry.id !== doorId) return "drop";
        if (target.way.some((d) => logicDoorOpen(ctx.db, b, d.id) === false))
          return wait(closedWay);
        const frame = deckFrame(ctx, shipId);
        const stage =
          target.way.length > 0 && looseParcel(ctx, route.salvageId);
        const floor = stage
          ? floorPlace(ctx, b, chamber, undefined, frame)
          : undefined;
        if (stage && floor === undefined) return wait(noFloor);
        // Check the way inside before opening the outer door, so a blocked
        // inside never vents the air again and again.
        const at = floor?.at ?? target.landing;
        let pre = planInsideWay(
          ctx,
          route.salvageId + ":pre-in",
          shipId,
          entry.inside,
          [],
          at,
          frame,
        );
        if (pre.status === "blocked" && target.way.length && !stage) {
          const spot = floorPlace(ctx, b, chamber, undefined, frame);
          if (spot)
            pre = planInsideWay(
              ctx,
              route.salvageId + ":pre-in-alt",
              shipId,
              entry.inside,
              [],
              spot.at,
              frame,
            );
        }
        if (pre.status === "deferred") return "wait";
        if (pre.status === "blocked") return wait(blockedInside);
        if (target.way.length) {
          const fromOut = floor?.at ?? pre.legs.at(-1) ?? at;
          const out = planInsideWay(
            ctx,
            route.salvageId + ":pre-out",
            shipId,
            fromOut,
            target.way,
            target.dest,
            frame,
          );
          if (out.status === "deferred") return "wait";
          if (out.status === "blocked") return wait(blockedInside);
        }
        ctx.db.salvageDoor.insert({
          shipId,
          key,
          doorId,
          controllerId,
          revision: b.revision,
          closeMicros: 0n,
        });
        signalShipLogic(ctx, shipId, controllerId, "open_outer");
      }
      return wait("Cycling the cargo door.");
    }
    if (lock.phase !== "vacuum") return wait("Cycling the cargo door.");
    if (!ctx.db.salvageDoor.key.find(key))
      return wait("Waiting for the crew to finish using the airlock.");
    const opened = logicDoorOpenSince(ctx.db, b, doorId);
    if (opened === undefined)
      return broken(ctx, b, doorId) ? "drop" : wait("Cycling the cargo door.");
    if (now < opened + micros(doorTravel()))
      return wait("Cycling the cargo door.");
    const target = destination(ctx, b, route.salvageId, doorId);
    if (target === null) return wait(noCrate);
    if (target?.entry.id !== doorId) return "drop";
    const { landing, way, dest, topM, crateId } = target;
    const frame = deckFrame(ctx, shipId);
    const stage = way.length > 0 && looseParcel(ctx, route.salvageId);
    const floor = stage
      ? floorPlace(ctx, b, chamber, undefined, frame)
      : undefined;
    if (stage && floor === undefined) {
      signalShipLogic(ctx, shipId, controllerId, "return_air");
      return wait(noFloor);
    }
    // During a single handover the centre of a grid may be occupied
    // by a fitted drive. Hover over a clear place until air returns.
    const at = floor?.at ?? landing;
    let planned = planInsideWay(
      ctx,
      route.salvageId,
      shipId,
      entry.inside,
      [],
      at,
      frame,
    );
    if (planned.status === "blocked" && way.length && !stage) {
      const spot = floorPlace(ctx, b, chamber, undefined, frame);
      if (spot)
        planned = planInsideWay(
          ctx,
          route.salvageId,
          shipId,
          entry.inside,
          [],
          spot.at,
          frame,
        );
    }
    if (planned.status === "deferred") return "wait";
    if (planned.status === "blocked") {
      signalShipLogic(ctx, shipId, controllerId, "return_air");
      return wait(blockedInside);
    }
    const { legs } = planned;
    inside.push(
      point(entry.hatch, last.h, duration * 0.35),
      point(entry.inside, last.h, duration * 0.45),
    );
    const lengths = legs.map((to, i) =>
      distance(i ? legs[i - 1] : entry.inside, to),
    );
    const length = lengths.reduce((a, b) => a + b, 0);
    let travelled = 0;
    for (const [i, to] of legs.entries()) {
      travelled += lengths[i];
      inside.push(
        point(
          to,
          way.length ? last.h : Math.max(last.h, topM),
          duration * (0.45 + 0.4 * (length ? travelled / length : 1)),
        ),
      );
    }
    if (way.length) {
      if (floor) inside.push(point(floor.at, 0, duration));
      update(
        "inside",
        inside,
        "",
        JSON.stringify({
          controllerId,
          way,
          dest,
          topM,
          floor: floor ?? undefined,
          crateId,
        }),
      );
      return "wait";
    }
    inside.push(point(landing, topM, duration));
  } else inside.push(point(front, 0, duration));
  update("inside", inside, "");
  return "wait";
}

type DroneJob = NonNullable<
  ReturnType<Context["db"]["shipSalvageDrone"]["salvageId"]["find"]>
>;

function droneBayHeights(
  b: ShipPrefabBinding,
  bayAt: P2,
  bayHOverride?: number,
  bayAnchorZM?: number,
) {
  const maxRoofM = Math.max(0, ...b.eva.hull.map((part) => part.roofM));
  const bayRoofM = hullSurfaceAt(b.eva, bayAt) ?? maxRoofM;
  const bayBaseZM = bayAnchorZM ?? bayRoofM;
  const bayH = bayHOverride ?? Math.max(1.8, bayBaseZM + 1.1);
  // Clear open vertical bay door leaves (LG leaves reach anchorZ/16 + 2.26 m; MD + 1.70 m,
  // plus mounted tile height via anchorZM) before descending straight vertically into the lift opening.
  const overHullH = Math.max(2.4, maxRoofM + 2.5, bayBaseZM + 3.0, bayH + 1.0);
  return { overHullH, bayH };
}

function buildReturnBayPath(
  job: Pick<DroneJob, "shipId" | "mountId" | "slot" | "salvageId">,
  b: ShipPrefabBinding,
  bayAt: P2,
  from: P2,
  fromH: number,
  speedMs: number,
  bayHOverride?: number,
  bayAnchorZM?: number,
): { path: PullPath; durationS: number } {
  const { overHullH, bayH } = droneBayHeights(
    b,
    bayAt,
    bayHOverride,
    bayAnchorZM,
  );
  const vSpeed = Math.max(2.5, speedMs * 0.6);
  const cSpeed = Math.max(2.0, speedMs);
  const s1 = Math.max(0.4, Math.abs(overHullH - fromH) / vSpeed);
  const s2 = s1 + Math.max(0.3, distance(from, bayAt) / cSpeed);
  const s3 = s2 + Math.max(0.4, Math.abs(overHullH - bayH) / vSpeed);
  const points: PullPoint[] = [
    point(from, fromH, 0),
    point(from, overHullH, s1),
    point(bayAt, overHullH, s2),
    point(bayAt, bayH, s3),
  ];
  return {
    path: {
      shipId: job.shipId,
      mountId: job.mountId,
      kind: "drone",
      doorId: "",
      phase: "return_bay",
      carrying: false,
      slot: job.slot,
      salvageId: job.salvageId,
      points,
    },
    durationS: s3,
  };
}

function buildDroneExitPath(
  ctx: Context,
  job: Pick<DroneJob, "shipId" | "mountId" | "slot" | "salvageId">,
  b: ShipPrefabBinding,
  doorId: string,
  from: P2,
  fromH: number,
  speedMs: number,
):
  | { status: "ok"; path: PullPath; durationS: number }
  | { status: "blocked" | "deferred" } {
  const entry = b.eva.entries.find((e) => e.id === doorId);
  if (!entry) return { status: "blocked" };
  const r = clearance();
  const front: P2 = [
    entry.hatch[0] + entry.normal[0] * (r + 1),
    entry.hatch[1] + entry.normal[1] * (r + 1),
  ];
  let legs: P2[];
  if (distance(from, entry.inside) <= 0.15) {
    legs = [entry.inside];
  } else {
    const planned = planInsideWay(
      ctx,
      job.salvageId + ":exit",
      job.shipId,
      from,
      [],
      entry.inside,
    );
    if (planned.status !== "ok") return { status: planned.status };
    legs = planned.legs;
  }
  let s = 0;
  const points: PullPoint[] = [point(from, fromH, 0)];
  if (Math.abs(fromH - DRONE_CENTER_CARRY_H) > 0.02) {
    s += 0.35;
    points.push(point(from, DRONE_CENTER_CARRY_H, s));
  }
  const pace = Math.min(5, Math.max(2.0, speedMs));
  let cur: P2 = from;
  for (const to of legs) {
    const seg = distance(cur, to);
    if (seg > 1e-4) {
      s += seg / pace;
      points.push(point(to, DRONE_CENTER_CARRY_H, s));
      cur = to;
    }
  }
  const doorPace = pace;
  const d1 = distance(cur, entry.hatch);
  const d2 = distance(entry.hatch, front);
  const crossTotal = Math.max(0.6, (d1 + d2) / doorPace);
  const ratio = d1 + d2 > 1e-4 ? d1 / (d1 + d2) : 0.4;
  s += crossTotal * ratio;
  points.push(point(entry.hatch, DRONE_CENTER_CARRY_H, s));
  s += crossTotal * (1 - ratio);
  points.push(point(front, DRONE_CENTER_CARRY_H, s));
  return {
    status: "ok",
    path: {
      shipId: job.shipId,
      mountId: job.mountId,
      kind: "drone",
      doorId,
      phase: "exit",
      carrying: false,
      slot: job.slot,
      salvageId: job.salvageId,
      points,
    },
    durationS: s,
  };
}

/**
 * Inspect where a carrying salvage drone currently is on its intake route
 * before `releaseIntake` / `dropIntake` deletes the intake row.
 */
export function inspectDroneIntake(
  ctx: Context,
  route: Route,
  b: ShipPrefabBinding,
  now: bigint,
): {
  localAt: P2;
  loadH: number;
  insideChamber: boolean;
  doorId: string;
} {
  const path = JSON.parse(route.path) as PullPath;
  const elapsed = Number(now - route.startMicros) / 1e6;
  const [lx, ly, lh] = pullPosition3D(path.points, elapsed);
  const entry = b.eva.entries.find((e) => e.id === route.doorId);
  const chamber = entry && b.logic?.chambers.find((c) => c.room === entry.room);
  const transfer = route.transfer
    ? (JSON.parse(route.transfer) as Transfer)
    : undefined;
  // For single-handover inner deliveries, the drone stayed inside the cargo bay
  // (at the chamber interior point, clear of the doorway wall) while the ship's
  // indoor hoist moved the cargo through inner doors.
  if (transfer?.delivering && !transfer.floor && entry && chamber) {
    const door = b.logic?.doors.find((d) => d.doorId === route.doorId);
    const stay =
      path.points.find(
        (p) =>
          inChamber(chamber, [p.x, p.y]) &&
          (!door || !inDoorway(door, [p.x, p.y], 0.25)),
      ) ?? point(entry.inside, 0, 0);
    return {
      localAt: xy(stay),
      loadH: 0,
      insideChamber: true,
      doorId: route.doorId,
    };
  }
  const localAt: P2 = [lx, ly];
  const insideChamber = !!chamber && inChamber(chamber, localAt);
  return { localAt, loadH: lh, insideChamber, doorId: route.doorId };
}

/**
 * Transition an empty salvage drone into its post-drop return sequence:
 * - If inside a cargo bay (`doorId !== ""` and `!alreadyOutside`): enter `exit_hold`,
 *   immediately advancing to `exit` if the outer cargo door is already open & clear.
 * - If outside or using roof intake (`alreadyOutside || !doorId`): fly up over the
 *   hull directly to the drone bay (`return_bay`).
 */
export function beginDroneReturn(
  ctx: Context,
  job: DroneJob,
  b: ShipPrefabBinding,
  bayAt: P2,
  doorId: string,
  from: P2,
  fromH: number,
  speedMs: number,
  continueAfterReturn: boolean,
  alreadyOutside: boolean,
  bayH?: number,
  bayAnchorZM?: number,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (alreadyOutside || !doorId) {
    const { path, durationS } = buildReturnBayPath(
      job,
      b,
      bayAt,
      from,
      fromH,
      speedMs,
      bayH,
      bayAnchorZM,
    );
    const endMicros = now + micros(durationS);
    ctx.db.shipSalvageDrone.salvageId.update({
      ...job,
      returnPath: JSON.stringify(path),
      returnStartMicros: now,
      returnEndMicros: endMicros,
      returnMicros: endMicros,
      returnDoorId: "",
      returnRevision: b.revision,
      continueAfterReturn,
    });
    return;
  }
  const holdPath: PullPath = {
    shipId: job.shipId,
    mountId: job.mountId,
    kind: "drone",
    doorId,
    phase: "exit_hold",
    carrying: false,
    slot: job.slot,
    salvageId: job.salvageId,
    points: [point(from, fromH, 0)],
  };
  const updated: DroneJob = {
    ...job,
    returnPath: JSON.stringify(holdPath),
    returnStartMicros: now,
    returnEndMicros: now,
    returnDoorId: doorId,
    returnRevision: b.revision,
    continueAfterReturn,
  };
  ctx.db.shipSalvageDrone.salvageId.update(updated);
  // If the outer cargo door is already open and clear, begin exiting right away.
  stepDroneReturn(ctx, updated, b, bayAt, speedMs, bayH, bayAnchorZM);
}

/**
 * Advance an empty salvage drone through `exit_hold` -> `exit` (through the OPEN
 * cargo door) -> `return_bay` (up over the hull to its drone bay).
 * Never crosses a closed door, never vents unsuited crew, never passes through a
 * person in the doorway, and never silently teleports on power/door blocks.
 */
export function stepDroneReturn(
  ctx: Context,
  job: DroneJob,
  b: ShipPrefabBinding,
  bayAt: P2,
  speedMs: number,
  bayH?: number,
  bayAnchorZM?: number,
): "wait" | "docked" | "drop" {
  const { shipId, mountId } = job;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !useIntake() ||
    b.revision !== job.returnRevision ||
    unavailable(ctx, shipId, b) ||
    ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${mountId}`)?.state ===
      "destroyed"
  )
    return "drop";

  const path = JSON.parse(job.returnPath) as PullPath;
  const elapsed = Number(now - job.returnStartMicros) / 1e6;
  const hasPower =
    prefabPowerReady(ctx, shipId) &&
    !mountWithoutPower(ctx, shipId, mountId, "drone bay");

  if (!hasPower) {
    if (shipPowerExpired(ctx, shipId)) wakeShipPower(ctx.db, shipId);
    const [cx, cy, ch] = pullPosition3D(path.points, elapsed);
    if (path.phase === "return_bay" && path.points.length > 1) {
      ctx.db.shipSalvageDrone.salvageId.update({
        ...job,
        continueAfterReturn: false,
        returnStartMicros: now,
        returnEndMicros: now,
        returnPath: JSON.stringify({
          ...path,
          points: [point([cx, cy], ch, 0)],
        }),
      });
    } else if (path.phase === "exit") {
      const doorId = job.returnDoorId;
      const entry = b.eva.entries.find((e) => e.id === doorId);
      const chamber =
        entry && b.logic?.chambers.find((c) => c.room === entry.room);
      const door = b.logic?.doors.find((d) => d.doorId === doorId);
      const cur: P2 = [cx, cy];
      const insideOrDoor =
        (!!chamber && inChamber(chamber, cur)) ||
        (!!door && inDoorway(door, cur, 0.5));
      if (insideOrDoor && entry) {
        const safeAt: P2 =
          door && inDoorway(door, cur, 0.5) ? entry.inside : cur;
        ctx.db.shipSalvageDrone.salvageId.update({
          ...job,
          continueAfterReturn: false,
          returnStartMicros: now,
          returnEndMicros: now,
          returnPath: JSON.stringify({
            ...path,
            phase: "exit_hold",
            points: [point(safeAt, ch, 0)],
          }),
        });
      }
    } else if (job.continueAfterReturn) {
      ctx.db.shipSalvageDrone.salvageId.update({
        ...job,
        continueAfterReturn: false,
      });
    }
    return "wait";
  }

  if (path.phase === "return_bay") {
    // Resuming after a power pause: rebuild smooth over-hull trajectory from held spot.
    if (path.points.length <= 1) {
      const p0 = path.points[0]!;
      const rebuilt = buildReturnBayPath(
        job,
        b,
        bayAt,
        xy(p0),
        p0.h,
        speedMs,
        bayH,
        bayAnchorZM,
      );
      const endMicros = now + micros(rebuilt.durationS);
      ctx.db.shipSalvageDrone.salvageId.update({
        ...job,
        returnPath: JSON.stringify(rebuilt.path),
        returnStartMicros: now,
        returnEndMicros: endMicros,
        returnMicros: endMicros,
      });
      return "wait";
    }
    return now >= job.returnEndMicros ? "docked" : "wait";
  }

  const doorId = job.returnDoorId;
  const entry = b.eva.entries.find((e) => e.id === doorId);
  const chamber = entry && b.logic?.chambers.find((c) => c.room === entry.room);
  const door = b.logic?.doors.find((d) => d.doorId === doorId);
  if (!entry || !chamber || !door) return "drop";

  if (path.phase === "exit") {
    if (
      logicDoorOpen(ctx.db, b, doorId) !== true ||
      broken(ctx, b, doorId) ||
      personInCargoDoor(ctx, shipId, door)
    ) {
      // Never cross or complete exit through a closed/broken door or a person in the opening,
      // even across a coarse tick delta.
      const [cx, cy, ch] = pullPosition3D(path.points, elapsed);
      const cur: P2 = [cx, cy];
      const safeAt: P2 =
        inChamber(chamber, cur) && !inDoorway(door, cur, 0.5)
          ? cur
          : entry.inside;
      ctx.db.shipSalvageDrone.salvageId.update({
        ...job,
        returnStartMicros: now,
        returnEndMicros: now,
        returnPath: JSON.stringify({
          ...path,
          phase: "exit_hold",
          points: [point(safeAt, ch, 0)],
        }),
      });
      return "wait";
    }
    if (now < job.returnEndMicros) return "wait";
    // Drone has cleared the open cargo door and is outside at `front`: fly up over the hull to its bay.
    const last = path.points[path.points.length - 1]!;
    const bayRoute = buildReturnBayPath(
      job,
      b,
      bayAt,
      xy(last),
      last.h,
      speedMs,
      bayH,
      bayAnchorZM,
    );
    const endMicros = now + micros(bayRoute.durationS);
    ctx.db.shipSalvageDrone.salvageId.update({
      ...job,
      returnPath: JSON.stringify(bayRoute.path),
      returnStartMicros: now,
      returnEndMicros: endMicros,
      returnMicros: endMicros,
      returnDoorId: "",
    });
    return "wait";
  }

  // phase === "exit_hold": wait safely inside until outer cargo door is OPEN and clear.
  if (broken(ctx, b, doorId)) return "wait";
  if (unsafe(ctx, shipId, chamber)) return "wait";
  if (personInCargoDoor(ctx, shipId, door)) return "wait";
  const jobs = [...ctx.db.salvageIntake.by_ship.filter(shipId)].filter(
    (r) => r.doorId === doorId,
  );
  if (
    jobs.some(
      (r) =>
        !onDeck(r) &&
        r.salvageId !== job.salvageId &&
        !(r.transfer && (JSON.parse(r.transfer) as Transfer).droneReleased) &&
        (JSON.parse(r.path) as PullPath).phase === "inside",
    )
  )
    return "wait";

  const { controllerId } = chamber;
  const key = keyOf(shipId, doorId);
  const lock = logicDeviceState(ctx.db, b, controllerId);
  if (lock?.kind !== "airlock-controller") return "drop";

  if (lock.phase === "pressurised") {
    const restored = logicChangedAt(ctx.db, b, controllerId);
    if (restored && now < restored + micros(crewDelay())) return "wait";
    // Let any actively moving indoor hoist parcel finish before venting.
    const hoistMoving = jobs.some((r) => {
      if (!onDeck(r) || !r.transfer) return false;
      const t = JSON.parse(r.transfer) as Transfer;
      return !!t.delivering;
    });
    if (hoistMoving) return "wait";
    if (!ctx.db.salvageDoor.key.find(key)) {
      ctx.db.salvageDoor.insert({
        shipId,
        key,
        doorId,
        controllerId,
        revision: b.revision,
        closeMicros: 0n,
      });
      signalShipLogic(ctx, shipId, controllerId, "open_outer");
    }
    return "wait";
  }

  if (lock.phase !== "vacuum") return "wait";
  const opened = logicDoorOpenSince(ctx.db, b, doorId);
  if (opened === undefined || now < opened + micros(doorTravel()))
    return "wait";

  const p0 = path.points[0]!;
  const built = buildDroneExitPath(ctx, job, b, doorId, xy(p0), p0.h, speedMs);
  if (built.status !== "ok") return "wait";
  ctx.db.shipSalvageDrone.salvageId.update({
    ...job,
    returnPath: JSON.stringify(built.path),
    returnStartMicros: now,
    returnEndMicros: now + micros(built.durationS),
    returnDoorId: doorId,
  });
  return "wait";
}
