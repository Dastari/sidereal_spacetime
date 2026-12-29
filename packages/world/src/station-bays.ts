/** A force curtain has no cycling chamber. Traffic control checks the crossing
 * from space. The fixed apron beside a pad has no public door, so its walkers
 * retain their suit, return ship and outside view throughout. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { HOME_PAD_PLAN, coreOfPad } from "@sidereal/content/home-pad";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { EVA, headingOf, rotate } from "@sidereal/sim/eva";
import {
  STATION_AIRLOCK,
  bayPoint,
  hatchOffsets,
  suitBays,
  type SuitBay,
} from "@sidereal/sim/station-airlock";
import { stationToWorld, worldToStation } from "@sidereal/sim/station-docking";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import type world from "./index";
import { closeVisor, isDead } from "./combat-damage";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { leaveSuit, nearbyShips } from "./eva";
import { padPowered } from "./home-pad-power";
import { hatchState, suitReady } from "./station-hatches";
import { placeOnStation, stationKnownTo } from "./station-plan-host";
import { stationStructureFor } from "./station-plans";
import { stationPower } from "./station-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Host = NonNullable<ReturnType<Db["stationPlanHost"]["stationId"]["find"]>>;
type Body = NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>;

function admits(ctx: Context, host: Host, bay: SuitBay, body: Body) {
  const { db } = ctx,
    { stationId, planId } = host,
    { characterId, exitShipId } = body;
  if (
    !bayAvailable(ctx, host, bay) ||
    !db.character.id.find(characterId)?.connected ||
    isDead(ctx, characterId) ||
    !suitReady(ctx, characterId) ||
    db.evaTetherLink.id.find(characterId) ||
    [...db.evaTetherLink.by_target.filter(["eva_body", characterId])].length
  )
    return false;
  if (planId === HOME_PAD_PLAN.id) {
    const core = coreOfPad(stationId);
    if (
      db.ownStation.shipId.find(core)?.characterId !== characterId ||
      !padPowered(db, core)
    )
      return false;
  }
  if (
    (db.stationAttacker?.id.find(stationId + "/" + exitShipId)?.untilMicros ??
      0n) > ctx.timestamp.microsSinceUnixEpoch
  )
    return false;
  // Only the normal approach check can clear an outstanding watch check.
  const start =
    planId === "keystone" &&
    db.characterBackground?.characterId.find(characterId);
  if (start && start.pirateStart && !start.watchCleared) return false;
  return true;
}

/** A curtain is the station's pressure boundary. As on the rest of the
 * dock deck there is no separately vented chamber or pressure timer. */
export function bayAvailable(ctx: Context, host: Host, bay: SuitBay) {
  const { db } = ctx,
    { stationId } = host;
  if (hatchState(ctx, stationId, bay.berth.id)) return false;
  const status = db.stationState?.stationId.find(stationId);
  if (
    status?.level === "evacuation" ||
    status?.danger.includes(bay.berth.room) ||
    status?.closed.some((c) => c.place === bay.berth.room) ||
    stationPower(ctx, stationId).room(bay.berth.room).level !== "mains"
  )
    return false;
  for (const delivery of db.stationDeliveryShip?.by_station.filter(stationId) ??
    [])
    if (delivery.berthId === bay.berth.id) return false;
  const cargo = stationStructureFor(db, host)?.plan.cargoBays?.find(
    (c) => c.berth === bay.berth.id,
  );
  for (const lift of cargo?.lifts ?? []) {
    const phase = db.stationLiftState.id.find(stationId + "/" + lift)?.phase;
    if (phase && phase !== "idle" && phase !== "open") return false;
  }
  const [x, y] = stationToWorld(host, bay.frame.at);
  return !nearbyShips(db, host.systemId, x, y).some(({ motion, model }) => {
    const { side, out } = hatchOffsets(
      bay.frame,
      worldToStation(host, [motion.x, motion.y]),
    );
    const radius = model.radiusM + EVA.bodyRadiusM;
    return (
      Math.abs(side) < bay.halfM + radius &&
      out < radius &&
      out > -bay.depthM - radius
    );
  });
}

const reserve = defineSetting({
  id: "station-bay:suit-reserve",
  group: "Station hangar",
  name: "Minimum suit supply when walking out",
  unit: "%",
  base: 2,
  min: 1,
  max: 100,
});

/** Only a small emergency supply for getting clear, never a full service.
 * A powerless suit must have air even if the curtain closes behind it. */
export function departureReserve(ctx: Context, characterId: string) {
  const suit = ctx.db.evaSuit.characterId.find(characterId);
  if (!suit) return;
  const fraction = reserve.read(economyFactors()) / 100;
  ctx.db.evaSuit.characterId.update({
    ...suit,
    oxygenLitres: Math.max(
      fraction * EVA_SUIT_RESOURCES.maxOxygenLitres,
      suit.oxygenLitres,
    ),
    powerJ: Math.max(fraction * EVA_SUIT_RESOURCES.maxPowerJ, suit.powerJ),
    propellantKg: Math.max(
      fraction * EVA_SUIT_RESOURCES.maxPropellantKg,
      suit.propellantKg,
    ),
    omega: 0,
    facingActive: false,
    lastExposureMicros: 0n,
    revision: suit.revision + 1n,
  });
}

function foot(
  body: Body,
  host: Host,
  bay: SuitBay,
  side: number,
  out: number,
  phase: string,
  speed = 0,
) {
  const [x, y] = stationToWorld(host, bayPoint(bay, side, out)),
    dir = rotate(bay.frame.out, host.heading);
  return {
    ...body,
    x,
    y,
    vx: dir[0] * speed,
    vy: dir[1] * speed,
    phase,
    refVx: 0,
    refVy: 0,
    refShipId: "",
    anchorShipId: "",
    localX: 0,
    localY: 0,
    localHeading: 0,
    forward: 0,
    strafe: 0,
    turn: 0,
    walking: false,
    revision: body.revision + 1n,
  };
}

/** Sweep the line of the mouth, including when a single fast step passes
 * right over the apron. The hull step has already dealt with the jambs. */
export function crossBay(
  ctx: Context,
  before: Body,
  body: Body,
  nearby: readonly Host[],
) {
  const { db } = ctx;
  if (body.x === before.x && body.y === before.y) return;
  for (const host of nearby) {
    const station = stationStructureFor(db, host);
    if (!station) continue;
    const to = worldToStation(host, [body.x, body.y]),
      from = worldToStation(host, [before.x, before.y]);
    for (const bay of suitBays(station.plan)) {
      const end = hatchOffsets(bay.frame, to),
        start = hatchOffsets(bay.frame, from);
      if (start.out < 0 || end.out > EVA.bodyRadiusM || end.out >= start.out)
        continue;
      const fraction = Math.min(1, start.out / (start.out - end.out));
      const side = start.side + (end.side - start.side) * fraction;
      if (Math.abs(side) > bay.halfM + 0.001) continue;
      if (admits(ctx, host, bay, body)) {
        if (end.out > 0) return;
        if (bay.berth.kind === "pad" && bay.apronM >= 1) {
          closeVisor(ctx, body.characterId);
          return foot(body, host, bay, side, -0.45, "bay");
        }
        if (bay.berth.kind === "cargo") {
          const [x, y] = bayPoint(bay, side, -0.65);
          if (
            placeOnStation(ctx, body.characterId, host.stationId, {
              deck: bay.deck,
              x,
              y,
              exact: true,
            })
          ) {
            leaveSuit(ctx, body.characterId);
            return;
          }
        }
      }
      return foot(body, host, bay, side, EVA.bodyRadiusM + 0.0001, "curtain");
    }
  }
}

/** Walking on the strip of fixed floor in front of a lift. Never follow
 * the plate down, never use the ship's claim, even during a change of traffic. */
export function walkApron(
  ctx: Context,
  body: Body,
  input: { dx: number; dy: number },
  tick: bigint,
) {
  for (const host of ctx.db.stationPlanHost.by_system.filter(body.systemId)) {
    const station = stationStructureFor(ctx.db, host);
    if (
      !station ||
      stationDistanceM(host, body, station) > 1 ||
      !stationKnownTo(ctx.db, host, body.owner)
    )
      continue;
    const here = worldToStation(host, [body.x, body.y]);
    for (const bay of suitBays(station.plan)) {
      if (!bay.apronM) continue;
      const start = hatchOffsets(bay.frame, here);
      if (
        start.out > 0.001 ||
        start.out < -bay.apronM ||
        Math.abs(start.side) > bay.halfM + 0.002
      )
        continue;
      const { dx, dy } = input,
        step =
          (WALK_SPEED_MPS * EVA.tickSeconds) / Math.max(1, Math.hypot(dx, dy));
      const next = hatchOffsets(
        bay.frame,
        worldToStation(host, [body.x + dx * step, body.y + dy * step]),
      );
      const side = Math.max(-bay.halfM, Math.min(bay.halfM, next.side));
      const out = Math.max(-bay.apronM + EVA.bodyRadiusM, next.out);
      if (out >= 0) {
        closeVisor(ctx, body.characterId);
        departureReserve(ctx, body.characterId);
        return {
          ...foot(
            body,
            host,
            bay,
            side,
            EVA.bodyRadiusM + 0.01,
            "free",
            STATION_AIRLOCK.driftMs,
          ),
          heading: headingOf(rotate(bay.frame.out, host.heading)),
          serverTick: tick,
        };
      }
      const moving = Math.hypot(side - start.side, out - start.out) > 1e-6;
      if (!moving && !body.walking) return;
      return {
        ...foot(body, host, bay, side, out, "bay"),
        walking: moving,
        heading: moving ? headingOf([dx, dy]) : body.heading,
        serverTick: tick,
      };
    }
  }
  // An operator removed the plan during the visit.
  departureReserve(ctx, body.characterId);
  return {
    ...body,
    phase: "free",
    walking: false,
    serverTick: tick,
    revision: body.revision + 1n,
  };
}
