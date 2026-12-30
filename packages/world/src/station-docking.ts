/**
 * Ships at station berths (issue #490): traffic control gives a berth or a place in the queue, the
 * clamps take a ship over for the last metres, hold it, and let it go again. The rules are pure, in
 * `@sidereal/sim/station-docking`; everything is checked again here when it is used.
 *
 * Only the pilot in the seat asks, cancels or undocks. Each ship has at most one claim and each berth
 * at most one ship. `station_berth_claim.phase` says what happens; `stepStationBerths` moves it on.
 */
import { SenderError } from "spacetimedb/server";
import { rememberArrival } from "./port-recovery";
import { arrivalCheck } from "./pirate-arrival";
import { wakeShip } from "./ship-rest";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { requireMovable } from "./own-station";
import type world from "./index";
import {
  berthOpensToSpace,
  type StationPlan,
} from "@sidereal/content/station-plan";
import {
  STATION_DOCKING,
  assignBerth,
  berthRefusal,
  berthFrame,
  berthHoldsShip,
  berthOffers,
  captureProblem,
  clampMove,
  clampPose,
  collarOpen,
  fitBerth,
  inCollar,
  motionInStation,
  motionInWorld,
  releaseMove,
  shipBerths,
  stationToWorld,
  type BerthFit,
  type BerthFrame,
  type ShipDockProfile,
  type StationMotion,
  type StationPose,
  worldToStation,
} from "@sidereal/sim/station-docking";
import {
  PAD,
  PAD_SECONDS,
  inOwnHangar,
  padStairs,
  padStand,
} from "@sidereal/sim/station-pad";
import {
  berthBoarding,
  shipToStation,
} from "@sidereal/sim/station-berth-floor";
import { cannotFlyYet } from "@sidereal/sim/ship-new";
import { ATTACKER_BERTH_TEXT } from "@sidereal/sim/station-defence";
import { hatchFront } from "@sidereal/sim/station-airlock";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { inDoorwayLane, type evaExitThrough } from "@sidereal/sim/eva";
import { activeCharacterFor } from "./active-character";
import { freeDeckSpot } from "./character-death";
import { floorPastCrates } from "./crate-ways";
import { isDead } from "./combat-damage";
import { constructionPilotCanControl } from "./construction-pilot";
import { constructionPilotRepository } from "./construction-pilot-authority";
import { resolveBoardingAuthority } from "./eva";
import { GATE_HOLD_TEXT, isShipLockedInTransit } from "./gate-hold";
import {
  checkReceipt,
  shipsDockedTo,
  updateShipWorldPose,
  writeReceipt,
  releaseSticks,
  zeroShipPilotInputs,
} from "./eva-docking";
import { flightComputerOnline } from "./flight-computer";
import { flightComputerRefusal } from "./pilot-intent-guard";
import { HOME_PAD_PLAN, coreOfPad } from "@sidereal/content/home-pad";
import { padPowered } from "./home-pad-power";
import { recordLifecycleEvent } from "./lifecycle";
import {
  commandDoor,
  logicDoorOpen,
  openExteriorDoors,
  shipPrefabBinding,
  type ShipPrefabBinding,
} from "./ship-logic";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import {
  berthClaimOf,
  berthTraffic,
  berthedShips,
  shipDockingProfile,
  type BerthClaim,
  belowKey,
  keepsPad,
} from "./station-berths";
import {
  distanceToStation,
  placeInStationRoom,
  placeOnStation,
  returnToShip,
  stationKnownTo,
} from "./station-plan-host";
import { shipBelowChanged } from "./ship-place";
import { keepHangarFloor, layHangarFloor } from "./hangar-floor";
import { endHangarPasses, guestKey } from "./station-hangars";
import { shipMayLeaveCargoBay } from "./station-cargo";
import { stationStructureFor } from "./station-plans";
import { dropBerthClaim, saveBerthClaim } from "./station-sight-changes";
import { stationPeople } from "./station-visit";
import { visibleShipIds } from "./shared-world-views";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
type Motion = ShipMotionRow;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

/** Claims looked at in one world step. */
const CLAIMS_PER_STEP = 128;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const now = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const seconds = (ctx: Context, since: bigint) => Number(now(ctx) - since) / 1e6;
export const planOf = (db: unknown, host: Host) =>
  stationStructureFor(db, host)?.plan;
const poseOf = ({ x, y, heading }: Host): StationPose => ({ x, y, heading });

// ------------------------------------------------------------------ who may ask

/** The pilot in the seat of a flying ship. */
function pilotOf(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) throw new SenderError("You are dead");
  const seat = ctx.db.constructionPilotSeat.characterId.find(actor.id);
  if (
    seat?.shipId !== actor.shipId ||
    // The seat, access and lease rules of the helm. A radio call needs no engine power, whose
    // reading a busy server may have let grow older than the helm's 100 ms.
    !constructionPilotCanControl(
      {
        ...constructionPilotRepository(ctx, actor.id),
        hasOperationalFlight: () => true,
      },
      actor.id,
    )
  )
    throw new SenderError("Take the pilot seat first");
  const motion = shipMotionOf(ctx.db, actor.shipId);
  const binding = shipPrefabBinding(ctx.db, actor.shipId);
  if (!motion || !binding) throw new SenderError("This ship cannot dock here");
  return { actor, shipId: actor.shipId, motion, binding };
}

// ------------------------------------------------------------------ claims

export const freshClaim = (
  ctx: Context,
  shipId: string,
  characterId: string,
  stationId: string,
  wantedBerthId: string,
): BerthClaim => ({
  shipId,
  stationId,
  berthKey: `hold/${shipId}`,
  berthId: "",
  wantedBerthId,
  entryId: "",
  kind: "",
  characterId,
  phase: "hold",
  collarM: 0,
  shiftM: 0,
  fromX: 0,
  fromY: 0,
  fromVx: 0,
  fromVy: 0,
  fromHeading: 0,
  fromOmega: 0,
  toX: 0,
  toY: 0,
  toHeading: 0,
  moveSeconds: 0,
  collarOut: false,
  doorOpened: false,
  queuedMicros: now(ctx),
  phaseMicros: now(ctx),
  expiresMicros: 0n,
  revision: 1n,
});
export function reserve(
  ctx: Context,
  claim: BerthClaim,
  fit: BerthFit,
): BerthClaim {
  return {
    ...claim,
    berthKey: `${claim.stationId}/${fit.berthId}`,
    berthId: fit.berthId,
    entryId: fit.entryId,
    kind: fit.kind,
    phase: "assigned",
    collarM: fit.collarM,
    shiftM: fit.shiftM,
    toX: fit.pose.x,
    toY: fit.pose.y,
    toHeading: fit.pose.heading,
    phaseMicros: now(ctx),
    expiresMicros: now(ctx) + STATION_DOCKING.reservationMicros,
  };
}
function save(ctx: Context, claim: BerthClaim, change: Partial<BerthClaim>) {
  const row = { ...claim, ...change, revision: claim.revision + 1n };
  saveBerthClaim(ctx.db, row);
  wakeShip(ctx.db, claim.shipId);
  return row;
}
function dropClaim(ctx: Context, shipId: string) {
  dropBerthClaim(ctx.db, shipId);
  wakeShip(ctx.db, shipId);
}
/** Reservations and places in the queue end by themselves: "gone" when this one just did. */
function pilotWaits(
  ctx: Context,
  claim: BerthClaim,
  distance: number,
): "here" | "absent" | "gone" {
  const D = STATION_DOCKING,
    time = now(ctx),
    pilot = ctx.db.character.id.find(claim.characterId),
    here = !!pilot?.connected && pilot.shipId === claim.shipId,
    limit =
      claim.phase === "assigned" ? claim.phaseMicros + D.reservationMicros : 0n;
  // For an absent pilot the end comes closer; it moves back when they return.
  let ends = claim.expiresMicros;
  if (here) ends = limit;
  else if (!ends || ends > time + D.absentMicros) ends = time + D.absentMicros;
  const over =
    here && distance <= D.reservationKeepM
      ? limit > 0n && time >= claim.phaseMicros + D.reservationMaxMicros
      : ends > 0n && time >= ends;
  if (over) {
    dropClaim(ctx, claim.shipId);
    return "gone";
  }
  if (ends !== claim.expiresMicros)
    saveBerthClaim(ctx.db, { ...claim, expiresMicros: ends });
  return here ? "here" : "absent";
}
export const fitOf = (
  plan: StationPlan,
  claim: Pick<BerthClaim, "berthId">,
  ship: ShipDockProfile,
) => {
  const result = fitBerth(plan, claim.berthId, ship);
  return result.ok ? result.fit : undefined;
};

/** Another ship stands where this one would be held, with or without a reservation. */
export function obstructed(
  ctx: Context,
  host: Host,
  fit: BerthFit,
  shipId: string,
  radiusM: number,
) {
  const [x, y] = stationToWorld(poseOf(host), [fit.pose.x, fit.pose.y]);
  let seen = 0;
  for (const other of shipMotionsIn(ctx.db, host.systemId)) {
    if (++seen > 128) break;
    if (other.shipId === shipId) continue;
    const distance = Math.hypot(other.x - x, other.y - y);
    if (distance > 80) continue;
    // A neighbour held at its own berth is in its own slot.
    if (berthHoldsShip(berthClaimOf(ctx.db, other.shipId)?.phase ?? ""))
      continue;
    const size = shipPrefabBinding(ctx.db, other.shipId)?.eva.radiusM ?? 10;
    if (distance < 0.6 * (radiusM + size)) return true;
  }
  return false;
}

/** The station has marked this ship as an attacker. A ship at its berth may stay and leave. */
const isAttacker = (ctx: Context, stationId: string, shipId: string) =>
  (ctx.db.stationAttacker?.id.find(`${stationId}/${shipId}`)?.untilMicros ??
    0n) > now(ctx);

/** The own hangar of a ship that is put there and does not fly in: that has room, whoever has the pad. */
function hangarFor(plan: StationPlan, ship: ShipDockProfile) {
  const none = new Set<string>(),
    berthId = berthOffers(plan, ship, { taken: none, closed: none }).find(
      ({ kind, state }) => kind === "pad" && state === "free",
    )?.berthId;
  return berthId ? fitOf(plan, { berthId }, ship) : undefined;
}
/** The first berth this claim can have now, or undefined. */
function chooseBerth(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  claim: BerthClaim,
  ship: ShipDockProfile,
  radiusM: number,
  /** Where the ship is, for the nearest. */
  from?: { x: number; y: number },
): BerthFit | undefined {
  const at = from && worldToStation(poseOf(host), [from.x, from.y]),
    // In front of the berth: one behind a wall is not near.
    farM = (berthId: string) => {
      const berth = plan.berths.find(({ id }) => id === berthId);
      if (!at || !berth) return 0;
      const f = berthFrame(plan, berth);
      return Math.hypot(
        ...([0, 1] as const).map(
          (i) => f.at[i] + f.out[i] * STATION_DOCKING.clearedM - at[i],
        ),
      );
    };
  let offers = berthOffers(
    plan,
    ship,
    berthTraffic(ctx.db, host.stationId, claim.shipId),
  );
  for (;;) {
    const berthId = assignBerth(offers, claim.wantedBerthId, farM);
    if (!berthId) return;
    const fit = fitOf(plan, { berthId }, ship);
    if (fit && !obstructed(ctx, host, fit, claim.shipId, radiusM)) return fit;
    offers = offers.filter((offer) => offer.berthId !== berthId);
  }
}

/** Whether a ship of this shape finds a berth here now. */
export function hasFreeBerth(
  ctx: Context,
  host: Host,
  shipId: string,
  ship: ShipDockProfile,
  radiusM: number,
) {
  const plan = planOf(ctx.db, host),
    claim = freshClaim(ctx, shipId, "", host.stationId, "");
  return (
    !!plan &&
    !!(
      hangarFor(plan, ship) ??
      chooseBerth(ctx, host, plan, claim, ship, radiusM)
    )
  );
}

/** A free berth with a way in on foot for a ship that need not fly there, as a claim that nobody has
 * made yet. */
export function berthReadyFor(
  ctx: Context,
  host: Host,
  shipId: string,
  characterId: string,
): BerthClaim | undefined {
  const plan = planOf(ctx.db, host),
    binding = shipPrefabBinding(ctx.db, shipId);
  if (!plan || !binding || isAttacker(ctx, host.stationId, shipId)) return;
  const claim = freshClaim(ctx, shipId, characterId, host.stationId, ""),
    ship = shipDockingProfile(binding),
    fit =
      hangarFor(plan, ship) ??
      chooseBerth(ctx, host, plan, claim, ship, binding.eva.radiusM);
  return fit && reserve(ctx, claim, fit);
}
/** Put a ship in this system at its berth at once: a new one, or one that was towed. Returns the berth,
 * or undefined when none is free that fits it. */
export function moorShip(
  ctx: Context,
  host: Host,
  shipId: string,
  characterId: string,
): string | undefined {
  const motion = shipMotionOf(ctx.db, shipId),
    claim = motion && berthReadyFor(ctx, host, shipId, characterId);
  if (!claim) return;
  // What it had asked for elsewhere is over.
  saveBerthClaim(ctx.db, {
    ...claim,
    // Below, the pad stays free.
    ...(claim.kind === "pad" && { berthKey: belowKey(shipId) }),
    phase: "docked",
    expiresMicros: 0n,
  });
  hold(
    ctx,
    host,
    motion,
    still({ x: claim.toX, y: claim.toY, heading: claim.toHeading }),
  );
  if (claim.kind === "pad") cameDown(ctx, planOf(ctx.db, host)!, claim);
  wakeShip(ctx.db, shipId);
  return claim.berthId;
}

// ------------------------------------------------------------------ reducers

/** The operator brings a docked ship into its own hangar, with everything aboard, before its berth closes. */
export function bringBelow(
  ctx: Context,
  args: { operationId: string; shipId: string },
) {
  const kind = "ship-below",
    request = JSON.stringify({ shipId: args.shipId });
  requireShipOperator(ctx);
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const claim = berthClaimOf(ctx.db, args.shipId),
    binding = shipPrefabBinding(ctx.db, args.shipId),
    host = claim && ctx.db.stationPlanHost.stationId.find(claim.stationId),
    plan = host && planOf(ctx.db, host);
  if (claim?.phase !== "docked" || !binding || !plan)
    throw new SenderError("This ship is not docked at a station");
  if (claim.kind === "pad") fail("This ship is in its own hangar already");
  if (!hangarFor(plan, shipDockingProfile(binding)))
    fail("No landing pad here takes this ship");
  if (!clearWay(ctx, plan, claim, binding)) fail("Someone is in its door");
  if (claim.kind === "cargo" && !shipMayLeaveCargoBay(ctx, args.shipId))
    fail("A crate is in the beams");
  zeroShipPilotInputs(ctx, args.shipId, "Brought below");
  commandDoor(ctx, binding, claim.entryId, "close");
  moorShip(ctx, host, args.shipId, claim.characterId);
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      before: claim,
      after: berthClaimOf(ctx.db, args.shipId),
    }),
    createdMicros: now(ctx),
  });
}

/** Ask traffic control for a berth. An empty `berthId` means any that fits. */
export function requestStationBerth(
  ctx: Context,
  args: { stationId: string; berthId: string; operationId: string },
) {
  const { actor, shipId, motion, binding } = pilotOf(ctx);
  const request = JSON.stringify({ kind: "station_berth_request", ...args });
  if (checkReceipt(ctx, actor.id, args.operationId, request)) return;
  if (!flightComputerOnline(ctx, shipId))
    fail(
      flightComputerRefusal(
        ctx,
        shipId,
        "Docking requires a working ship computer",
      ),
    );
  if (isShipLockedInTransit(ctx.db, shipId)) fail(GATE_HOLD_TEXT);
  requireMovable(ctx.db, shipId);
  const host = ctx.db.stationPlanHost.stationId.find(args.stationId);
  const plan = host && planOf(ctx.db, host);
  if (!host || !plan || !stationKnownTo(ctx.db, host, ctx.sender))
    throw new SenderError("No such station");
  if (
    motion.systemId !== host.systemId ||
    distanceToStation(ctx.db, host, motion) > STATION_DOCKING.requestRangeM
  )
    fail("Fly closer to the station first");
  if (host.planId === HOME_PAD_PLAN.id) {
    const core = coreOfPad(host.stationId);
    if (ctx.db.ownStation.shipId.find(core)?.characterId !== actor.id)
      fail("No such station");
    if (!padPowered(ctx.db, core)) fail("Restore station power before landing");
  }
  if (isAttacker(ctx, args.stationId, shipId)) fail(ATTACKER_BERTH_TEXT);
  if (shipsDockedTo(ctx.db, shipId)) fail("Undock from the other ship first");
  const old = berthClaimOf(ctx.db, shipId);
  if (old && old.phase !== "hold" && old.phase !== "assigned")
    fail("Your ship is still at its berth");
  const ship = shipDockingProfile(binding);
  const refusal = berthRefusal(plan, ship, args.berthId);
  if (refusal) fail(refusal);
  arrivalCheck(ctx, actor.id, host, motion);
  let claim = freshClaim(ctx, shipId, actor.id, host.stationId, args.berthId);
  // Asking again keeps the place in the queue.
  if (old?.phase === "hold" && old.stationId === host.stationId)
    claim = { ...claim, queuedMicros: old.queuedMicros };
  const fit = chooseBerth(
    ...([ctx, host, plan, claim] as const),
    shipDockingProfile(binding),
    binding.eva.radiusM,
    motion,
  );
  if (fit) claim = reserve(ctx, claim, fit);
  else {
    let waiting = 0;
    for (const other of ctx.db.stationBerthClaim.by_station.filter(
      host.stationId,
    ))
      if (other.phase === "hold" && other.shipId !== shipId) waiting++;
    if (waiting >= STATION_DOCKING.holdLimit)
      fail("Too many ships are waiting. Try again later");
  }
  saveBerthClaim(
    ctx.db,
    old ? { ...claim, revision: old.revision + 1n } : claim,
  );
  wakeShip(ctx.db, shipId);
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    request,
    shipId,
    claim.revision,
  );
}

/** Give up a reservation or a place in the queue. */
export function cancelStationBerth(
  ctx: Context,
  args: { operationId: string },
) {
  const { actor, shipId } = pilotOf(ctx);
  const request = JSON.stringify({ kind: "station_berth_cancel" });
  if (checkReceipt(ctx, actor.id, args.operationId, request)) return;
  const claim = berthClaimOf(ctx.db, shipId);
  if (claim) {
    if (claim.phase !== "hold" && claim.phase !== "assigned")
      fail("Your ship is still at its berth");
    dropClaim(ctx, shipId);
  }
  writeReceipt(ctx, actor.id, args.operationId, request, shipId, 0n);
}

/** Leave the berth: doors shut, collar back, pushed out. */
export function leaveStationBerth(ctx: Context, args: { operationId: string }) {
  const { actor, shipId, binding } = pilotOf(ctx);
  const request = JSON.stringify({ kind: "station_berth_leave" });
  if (checkReceipt(ctx, actor.id, args.operationId, request)) return;
  const claim = berthClaimOf(ctx.db, shipId);
  if (claim?.phase !== "docked")
    throw new SenderError("Your ship is not docked");
  if (!flightComputerOnline(ctx, shipId))
    fail(
      flightComputerRefusal(
        ctx,
        shipId,
        "Departure requires a working ship computer",
      ),
    );
  const host = ctx.db.stationPlanHost.stationId.find(claim.stationId);
  const plan = host && planOf(ctx.db, host);
  if (
    host &&
    plan &&
    claim.kind !== "cargo" &&
    !clearWay(ctx, plan, claim, binding)
  )
    fail(
      claim.kind === "pad"
        ? "Someone is on the stairs"
        : "Someone is in the collar",
    );
  if (host?.planId === HOME_PAD_PLAN.id) {
    const core = ctx.db.ownStation.shipId.find(coreOfPad(host.stationId));
    if (!core || (core.padReserveSpent && !padPowered(ctx.db, core.shipId)))
      fail("Restore station power to recharge the pad");
  }
  const below = claim.kind === "pad" ? stillBelow(ctx, claim) : "";
  if (below) fail(below);
  if (claim.kind === "cargo" && !shipMayLeaveCargoBay(ctx, shipId))
    fail(
      "A crate is in the beams or on the crane. Wait for set-down or cancel and wait for its return",
    );
  const open = cannotFlyYet(binding.doc, binding.catalog);
  if (open) fail(`This ship cannot fly yet. ${open}`);
  const { revision } = save(ctx, claim, {
    phase: "releasing",
    collarOut: false,
    phaseMicros: now(ctx),
  });
  commandDoor(ctx, binding, claim.entryId, "close");
  recordLifecycleEvent(
    ctx,
    { objectId: shipId, objectKind: "ship" },
    "object.updated",
    { causationId: `undock:${args.operationId}`, actorId: actor.id },
    {
      action: "ship.left-station",
      stationId: claim.stationId,
      berthId: claim.berthId,
    },
  );
  writeReceipt(ctx, actor.id, args.operationId, request, shipId, revision);
}

/** Nobody is left behind down there without a word. Who is dead or offline comes out in front of the lock
 * by itself when the ship goes up (`clearHangar`). */
function stillBelow(ctx: Context, claim: BerthClaim): string {
  const names = [...stationPeople(ctx, claim.stationId, claim.shipId)].flatMap(
      ({ body, visit }) =>
        visit.hangarId && body.connected && !isDead(ctx, body.id)
          ? [body.name]
          : [],
    ),
    more = names.length - 2;
  if (!names.length) return "";
  return `${
    more > 0
      ? `${names.slice(0, 2).join(", ")} and ${more} more are`
      : `${names.join(" and ")} ${more === 0 ? "are" : "is"}`
  } still in your hangar`;
}
/** Nobody is between the ship and the station. Who is dead or offline there does not hold the ship: they
 * lie inside of the hatch from now on, or outside the lock of the hangar. */
function clearWay(
  ctx: Context,
  plan: StationPlan,
  claim: BerthClaim,
  binding: ShipPrefabBinding,
) {
  const between = peopleBetween(ctx, plan, claim, binding);
  if (between.some(({ connected, id }) => connected && !isDead(ctx, id)))
    return false;
  const berth = plan.berths.find(({ id }) => id === claim.berthId)!,
    [x, y] = hatchFront(plan, berth);
  for (const { id } of between)
    if (claim.kind === "pad") clearHangar(ctx, plan, claim, id);
    else
      placeOnStation(ctx, id, claim.stationId, {
        deck: stationDockDeck(plan),
        x,
        y,
      });
  return !peopleBetween(ctx, plan, claim, binding).length;
}
/** The same for a ship whose own door shuts at its berth. */
export function clearBerthWay(ctx: Context, binding: ShipPrefabBinding) {
  const claim = berthClaimOf(ctx.db, binding.shipId),
    host = claim && ctx.db.stationPlanHost.stationId.find(claim.stationId),
    plan = host && planOf(ctx.db, host);
  return !!plan && clearWay(ctx, plan, claim, binding);
}
function peopleBetween(
  ctx: Context,
  plan: StationPlan,
  claim: BerthClaim,
  binding: ShipPrefabBinding,
): Actor[] {
  const berth = shipBerths(plan).find(({ id }) => id === claim.berthId);
  const entry = binding.eva.entries.find(({ id }) => id === claim.entryId);
  if (!berth || !entry) return [];
  const pose = { x: claim.toX, y: claim.toY, heading: claim.toHeading };
  if (claim.kind === "pad") {
    const stairs = padStairs(pose, entry, padStand(binding.eva));
    return [...stationPeople(ctx, claim.stationId, claim.shipId)]
      .filter(({ visit, x, y }) => visit.hangarId && stairs.heightM([x, y]) > 0)
      .map(({ body }) => body);
  }
  const f = berthFrame(plan, berth),
    dock = stationDockDeck(plan),
    door = shipToStation(pose, entry.hatch);
  return [...stationPeople(ctx, claim.stationId)]
    .filter(
      ({ deck, x, y }) =>
        deck === dock &&
        (Math.hypot(x - door[0], y - door[1]) < 1.6 ||
          inCollar(f, { ...claim, kind: berth.kind }, [x, y], 0.5)),
    )
    .map(({ body }) => body);
}

/** Traffic control closes or opens a berth. A ship that is already there may stay and leave. */
export function setStationBerthClosed(
  ctx: Context,
  args: {
    operationId: string;
    stationId: string;
    berthId: string;
    closed: boolean;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-station-berth-closed",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const host = db.stationPlanHost.stationId.find(args.stationId),
    plan = host && planOf(ctx.db, host);
  if (!plan || !shipBerths(plan).some(({ id }) => id === args.berthId))
    throw new SenderError("Unknown berth");
  const key = `${args.stationId}/${args.berthId}`,
    old = db.stationBerthState.key.find(key);
  const row = {
    key,
    stationId: args.stationId,
    berthId: args.berthId,
    closed: args.closed,
    revision: (old?.revision ?? 0n) + 1n,
    updatedMicros: now(ctx),
  };
  if (old) db.stationBerthState.key.update(row);
  else db.stationBerthState.insert(row);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      before: old?.closed ?? false,
      after: row.closed,
    }),
    createdMicros: now(ctx),
  });
}

// ------------------------------------------------------------------ world step

/** After the physics step: move, hold and release ships, then serve the queues. */
export function stepStationBerths(ctx: Context) {
  if (!ctx.db.stationBerthClaim) return;
  // Ships that lie at rest come last: however many are parked, the others keep moving.
  const atRest = (c: BerthClaim) =>
      Number(
        c.phase === "docked" &&
          c.collarOut &&
          (c.kind === "cargo" || c.doorOpened) &&
          !(c.kind === "pad" && keepsPad(c)),
      ),
    claims = [...ctx.db.stationBerthClaim.iter()]
      .sort((a, b) => atRest(a) - atRest(b) || (a.shipId < b.shipId ? -1 : 1))
      .slice(0, CLAIMS_PER_STEP);
  if (!claims.length) return;
  const waiting: BerthClaim[] = [];
  for (const claim of claims) {
    const host = ctx.db.stationPlanHost.stationId.find(claim.stationId);
    const plan = host && planOf(ctx.db, host);
    const motion = shipMotionOf(ctx.db, claim.shipId);
    const binding = shipPrefabBinding(ctx.db, claim.shipId);
    if (!plan || !motion || !binding || motion.systemId !== host.systemId) {
      dropClaim(ctx, claim.shipId);
      continue;
    }
    if (
      (claim.phase === "hold" || claim.phase === "assigned") &&
      (isAttacker(ctx, claim.stationId, claim.shipId) ||
        (host.planId === HOME_PAD_PLAN.id &&
          !padPowered(ctx.db, coreOfPad(host.stationId))))
    ) {
      dropClaim(ctx, claim.shipId);
      continue;
    }
    if (claim.phase === "hold") {
      if (
        distanceToStation(ctx.db, host, motion) >
        STATION_DOCKING.requestRangeM * 1.5
      )
        dropClaim(ctx, claim.shipId);
      else if (pilotWaits(ctx, claim, Infinity) === "here") waiting.push(claim);
    } else stepClaim(ctx, host, plan, claim, motion, binding);
  }
  waiting.sort((a, b) =>
    a.queuedMicros === b.queuedMicros
      ? a.shipId < b.shipId
        ? -1
        : 1
      : a.queuedMicros < b.queuedMicros
        ? -1
        : 1,
  );
  // Twice a second is soon enough for ships that wait.
  if (!waiting.length || !stepStarts(now(ctx), 500_000n)) return;
  for (const claim of waiting) {
    const host = ctx.db.stationPlanHost.stationId.find(claim.stationId)!;
    const binding = shipPrefabBinding(ctx.db, claim.shipId)!;
    const fit = chooseBerth(
      ...([ctx, host, planOf(ctx.db, host)!, claim] as const),
      shipDockingProfile(binding),
      binding.eva.radiusM,
      shipMotionOf(ctx.db, claim.shipId),
    );
    if (fit) save(ctx, claim, reserve(ctx, claim, fit));
  }
}

function stepClaim(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  claim: BerthClaim,
  motion: Motion,
  binding: ShipPrefabBinding,
) {
  const D = STATION_DOCKING;
  const berth = shipBerths(plan).find(({ id }) => id === claim.berthId);
  if (!berth) {
    dropClaim(ctx, claim.shipId);
    return;
  }
  const f = berthFrame(plan, berth);
  const target: StationPose = {
    x: claim.toX,
    y: claim.toY,
    heading: claim.toHeading,
  };
  const ship = motionInStation(host, motion);
  const distance = Math.hypot(ship.x - target.x, ship.y - target.y);
  const elapsed = seconds(ctx, claim.phaseMicros);
  switch (claim.phase) {
    case "assigned": {
      if (ctx.db.stationBerthState.key.find(claim.berthKey)?.closed) {
        // Back to the head of the queue; another berth may be free at once.
        save(ctx, claim, {
          ...freshClaim(
            ctx,
            claim.shipId,
            claim.characterId,
            claim.stationId,
            "",
          ),
          queuedMicros: claim.queuedMicros,
        });
        return;
      }
      if (pilotWaits(ctx, claim, distance) !== "here") return;
      const fit = fitOf(plan, claim, shipDockingProfile(binding));
      if (!fit) {
        dropClaim(ctx, claim.shipId);
        return;
      }
      const transit = ctx.db.shipTransit?.shipId.find(claim.shipId);
      if (
        (transit && transit.reason === "") ||
        shipsDockedTo(ctx.db, claim.shipId) ||
        isShipLockedInTransit(ctx.db, claim.shipId) ||
        captureProblem(f, fit, ship) ||
        !flightComputerOnline(ctx, claim.shipId)
      )
        return;
      zeroShipPilotInputs(ctx, claim.shipId);
      save(ctx, claim, {
        phase: "clamping",
        phaseMicros: now(ctx),
        fromX: ship.x,
        fromY: ship.y,
        fromVx: ship.vx,
        fromVy: ship.vy,
        fromHeading: ship.heading,
        fromOmega: ship.omega,
        // A reservation may predate a change to the ship or the berth fit.
        // Clamp to the pose we just validated, with the matching bridge.
        entryId: fit.entryId,
        toX: fit.pose.x,
        toY: fit.pose.y,
        toHeading: fit.pose.heading,
        collarM: fit.collarM,
        shiftM: fit.shiftM,
        moveSeconds: clampMove(ship, fit.pose).seconds,
      });
      return;
    }
    case "clamping": {
      const pose = clampPose(
        {
          from: {
            x: claim.fromX,
            y: claim.fromY,
            vx: claim.fromVx,
            vy: claim.fromVy,
            heading: claim.fromHeading,
            omega: claim.fromOmega,
          },
          to: { ...target, vx: 0, vy: 0, omega: 0 },
          seconds: claim.moveSeconds,
        },
        elapsed,
      );
      hold(ctx, host, motion, pose);
      if (elapsed < claim.moveSeconds) return;
      const pad = claim.kind === "pad";
      save(ctx, claim, {
        phase: pad ? "sinking" : "docked",
        phaseMicros: now(ctx),
      });
      if (pad) return;
      arrived(ctx, claim);
      return;
    }
    case "sinking": {
      hold(ctx, host, motion, still(target));
      if (elapsed < PAD_SECONDS) return;
      // The hatch is shut: from here on the ship is nowhere in space.
      save(ctx, claim, { phase: "docked", phaseMicros: now(ctx) });
      cameDown(ctx, plan, claim);
      arrived(ctx, claim);
      return;
    }
    case "rising": {
      hold(ctx, host, motion, still(target));
      if (elapsed < PAD_SECONDS) return;
      releaseSticks(ctx, claim.shipId);
      save(ctx, claim, { phase: "departing", phaseMicros: now(ctx) });
      return;
    }
    case "docked": {
      hold(ctx, host, motion, still(target));
      // The pad is up again under its hatch: the next ship may have it.
      if (claim.kind === "pad" && keepsPad(claim) && elapsed >= PAD.moveSeconds)
        claim = save(ctx, claim, { berthKey: belowKey(claim.shipId) });
      if (!claim.collarOut) {
        if (collarOpen(claim.phase, elapsed))
          save(ctx, claim, { collarOut: true });
        return;
      }
      // Both doors open together, once. Later the crew may shut theirs.
      // A cargo door opens to space: that is for the crew to do.
      if (
        claim.kind !== "cargo" &&
        !claim.doorOpened &&
        commandDoor(ctx, binding, claim.entryId, "open")
      )
        save(ctx, claim, { doorOpened: true });
      return;
    }
    case "releasing": {
      if (logicDoorOpen(ctx.db, binding, claim.entryId)) {
        // A body in the doorway keeps the door open, and so the ship here.
        hold(ctx, host, motion, still(target));
        if (!commandDoor(ctx, binding, claim.entryId, "close"))
          save(ctx, claim, { phaseMicros: now(ctx) });
        return;
      }
      if (claim.kind === "pad") {
        if (elapsed >= D.collarSeconds) riseWhenFree(ctx, host, plan, claim);
        return;
      }
      const push = releaseMove(f, target),
        t = elapsed - D.collarSeconds;
      // Only a collar pushes. From a cargo bay that would be into the next lane.
      const free = berthOpensToSpace(berth.kind);
      hold(
        ctx,
        host,
        motion,
        t > 0 && !free ? clampPose(push, t) : still(target),
      );
      if (t >= (free ? 0 : push.seconds)) {
        // "Undock for me" flies on from here.
        releaseSticks(ctx, claim.shipId);
        save(ctx, claim, { phase: "departing", phaseMicros: now(ctx) });
      }
      return;
    }
    case "departing":
      // A pad is free as soon as its ship is out of the mouth of the bay.
      if (
        distance >
        (claim.kind === "pad"
          ? Math.hypot(berth.at[0] - target.x, berth.at[1] - target.y) +
            binding.eva.radiusM
          : D.clearedM)
      )
        dropClaim(ctx, claim.shipId);
      return;
    default:
      dropClaim(ctx, claim.shipId);
  }
}
function cameDown(ctx: Context, plan: StationPlan, claim: BerthClaim) {
  shipBelowChanged(ctx.db, claim.shipId);
  layHangarFloor(ctx, plan, claim);
  // A walk through the workshop ends the station visit. Preserve this
  // owner's choice until launch, including when several ships are below.
  if (
    plan.id === HOME_PAD_PLAN.id &&
    ctx.db.ownStation.shipId.find(coreOfPad(claim.stationId))?.characterId ===
      claim.characterId &&
    ctx.db.ship.id
      .find(claim.shipId)
      ?.owner.isEqual(ctx.db.character.id.find(claim.characterId)!.owner)
  ) {
    const { shipId, characterId } = claim;
    const id = guestKey(shipId, characterId),
      row = { id, shipId, characterId, chosenMicros: now(ctx) };
    if (ctx.db.hangarGuest.id.find(id)) ctx.db.hangarGuest.id.update(row);
    else ctx.db.hangarGuest.insert(row);
  }
}
/** Up to the bay as soon as no other ship has it or stands in it. */
function riseWhenFree(
  ctx: Context,
  host: Host,
  plan: StationPlan,
  claim: BerthClaim,
) {
  const berthKey = `${claim.stationId}/${claim.berthId}`,
    binding = shipPrefabBinding(ctx.db, claim.shipId),
    fit = binding && fitOf(plan, claim, shipDockingProfile(binding));
  if (
    (ctx.db.stationBerthClaim.berthKey.find(berthKey) ?? claim).shipId !==
      claim.shipId ||
    (fit && obstructed(ctx, host, fit, claim.shipId, binding.eva.radiusM))
  )
    return;
  // Never strand a ship mid-cycle. A captured landing finishes on reserve.
  // On the way out spend the one ascent only when the plate is free.
  if (plan.id === HOME_PAD_PLAN.id) {
    const core = ctx.db.ownStation.shipId.find(coreOfPad(host.stationId));
    if (!core) return;
    if (!padPowered(ctx.db, core.shipId)) {
      if (core.padReserveSpent) return;
      ctx.db.ownStation.shipId.update({ ...core, padReserveSpent: true });
    }
  }
  closeHangar(ctx, plan, claim);
  save(ctx, claim, { phase: "rising", berthKey, phaseMicros: now(ctx) });
  shipBelowChanged(ctx.db, claim.shipId);
}
function closeHangar(ctx: Context, plan: StationPlan, claim: BerthClaim) {
  clearHangar(ctx, plan, claim);
  keepHangarFloor(ctx, plan, claim);
  endHangarPasses(ctx, claim.shipId);
}
/** The ship is no more: its hangar is emptied before its rows go. */
export function giveUpHangar(ctx: Context, shipId: string) {
  const claim = berthClaimOf(ctx.db, shipId),
    host = claim && ctx.db.stationPlanHost.stationId.find(claim.stationId),
    plan = host && planOf(ctx.db, host);
  if (!plan || !inOwnHangar(claim.kind, claim.phase)) return;
  closeHangar(ctx, plan, claim);
}
/** Whoever is still in the hangar, or only this one, stands outside its lock from now on. */
export function clearHangar(
  ctx: Context,
  plan: StationPlan,
  claim: BerthClaim,
  characterId?: string,
) {
  const hangar = plan.berths.find(({ id }) => id === claim.berthId)?.hangar,
    way = plan.doors.find(({ a, b }) => a === hangar || b === hangar);
  if (!way) return;
  for (const { body, visit } of [
    ...stationPeople(ctx, claim.stationId, claim.shipId),
  ])
    if (visit.hangarId && (!characterId || body.id === characterId))
      placeInStationRoom(
        ctx,
        body.id,
        claim.stationId,
        way.a === hangar ? way.b : way.a,
      );
}
function arrived(ctx: Context, claim: BerthClaim) {
  rememberArrival(ctx, claim.characterId, claim.stationId);
  recordLifecycleEvent(
    ctx,
    { objectId: claim.shipId, objectKind: "ship" },
    "object.updated",
    {
      causationId: `dock:${claim.shipId}:${claim.phaseMicros}`,
      actorId: claim.characterId,
    },
    {
      action: "ship.docked-at-station",
      stationId: claim.stationId,
      berthId: claim.berthId,
    },
  );
}
const still = (pose: StationPose): StationMotion => ({
  ...pose,
  vx: 0,
  vy: 0,
  omega: 0,
});
/** Put the ship there, without a write when it already is. */
function hold(ctx: Context, host: Host, motion: Motion, at: StationMotion) {
  const pose = motionInWorld(host, at);
  if (
    pose.x !== motion.x ||
    pose.y !== motion.y ||
    pose.vx !== motion.vx ||
    pose.vy !== motion.vy ||
    pose.heading !== motion.heading ||
    pose.omega !== motion.omega
  )
    updateShipWorldPose(ctx, motion, pose);
}

// ------------------------------------------------------------------ walking across

/**
 * Ship to station, asked before a walker would step out into space. "none": this door does not lead to
 * a station. "stay": it does, but not now. "ashore": the walker stands on the station, at the same
 * point of the world.
 */
export function tryStepAshore(
  ctx: Context,
  actor: Actor,
  entry: ReturnType<typeof evaExitThrough> & object,
): "none" | "stay" | "ashore" {
  const claim = berthClaimOf(ctx.db, actor.shipId);
  if (!claim || !berthHoldsShip(claim.phase) || claim.kind === "cargo")
    return "none";
  const pad = claim.kind === "pad";
  // On a pad only one door has stairs. The others stay a wall: outside is a long drop.
  if (pad && entry.id !== claim.entryId) return "stay";
  // The other doors of a ship at a collar open to space.
  if (entry.id !== claim.entryId) return "none";
  if (claim.phase !== "docked" || !claim.collarOut) return "stay";
  const host = ctx.db.stationPlanHost.stationId.find(claim.stationId);
  const plan = host && planOf(ctx.db, host);
  if (!plan) return "stay";
  const [x, y] = shipToStation(
    { x: claim.toX, y: claim.toY, heading: claim.toHeading },
    inDoorwayLane(entry, [actor.localX, actor.localY]),
  );
  const hangar =
    pad &&
    plan.rooms.find(
      ({ id }) =>
        id === plan.berths.find((b) => b.id === claim.berthId)?.hangar,
    );
  return placeOnStation(ctx, actor.id, claim.stationId, {
    deck: hangar ? hangar.deck : stationDockDeck(plan),
    x,
    y,
    hangarId: hangar ? claim.shipId : "",
    exact: true,
  })
    ? "ashore"
    : "stay";
}

/** Station to ship, asked before each step of a walker on a station. */
export function tryBoardFromStation(
  ctx: Context,
  actor: Actor,
  walk: { dx: number; dy: number },
): boolean {
  const visit = ctx.db.stationVisit?.characterId.find(actor.id);
  if (!visit || visit.stationId !== actor.shipId) return false;
  const host = ctx.db.stationPlanHost.stationId.find(visit.stationId);
  const plan = host && planOf(ctx.db, host);
  if (!plan || (visit.deck !== stationDockDeck(plan) && !visit.hangarId))
    return false;
  const board = berthBoarding(
    berthedShips(ctx.db, visit.stationId, visit.hangarId),
    [actor.localX, actor.localY],
    [walk.dx, walk.dy],
  );
  if (!board) return false;
  const [x, y] = board.point,
    { shipId } = board.ship;
  const boarding = resolveBoardingAuthority(
    ctx,
    { ...actor, shipId: visit.returnShipId },
    shipId,
  );
  if (!boarding.ok) return false;
  const { access } = boarding;
  // Walk on until the ship's own floor holds the body here, so nobody is moved.
  const spot = freeDeckSpot(
    ctx,
    actor,
    access.instance,
    access.deck,
    {
      characterId: actor.id,
      visitId: visit.visitId,
      instanceId: shipId,
      deckId: access.deck.id,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      gantryVisit: "",
      revision: 0n,
    },
    [x, y],
  );
  if (spot?.x === x && spot.y === y)
    return returnToShip(ctx, actor.id, { shipId, x, y, boarding });
  // Only a crate stands there: nobody is shut out of a ship by it.
  const past = floorPastCrates(ctx, access.instance, access.deck.id, [x, y]);
  return (
    !!past &&
    returnToShip(ctx, actor.id, { shipId, x: past[0], y: past[1], boarding })
  );
}

// ------------------------------------------------------------------ views

/** Berths that are closed, reserved or in use at the stations of the viewer's system. */
export function visibleStationBerths(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    admission = actor && ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission) return [];
  const rows = [],
    aboard = ctx.db.stationVisit.characterId.find(actor.id)?.stationId;
  let ships: ReadonlySet<string> | undefined;
  for (const host of ctx.db.stationPlanHost.by_system.filter(
    admission.systemId,
  )) {
    if (!stationKnownTo(ctx.db, host, ctx.sender)) continue;
    /** Aboard the station its boards name the ships; from outside only who sees them (#1786). */
    const named = (shipId: string) =>
      aboard === host.stationId ||
      (ships ??= new Set(visibleShipIds(ctx))).has(shipId);
    const used = new Set<string>(),
      kept = new Map<string, BerthClaim>();
    for (const claim of ctx.db.stationBerthClaim.by_station.filter(
      host.stationId,
    )) {
      if (!claim.berthId) continue;
      // Nobody learns of a ship in its own hangar. Its people have `own_station_berth`.
      if (inOwnHangar(claim.kind, claim.phase)) {
        if (keepsPad(claim)) kept.set(claim.berthId, claim);
        continue;
      }
      used.add(claim.berthId);
      rows.push({
        key: `${host.stationId}/${claim.berthId}`,
        stationId: host.stationId,
        berthId: claim.berthId,
        state: claim.phase,
        // A reservation names nobody.
        shipId:
          claim.phase !== "assigned" && named(claim.shipId) ? claim.shipId : "",
        collarM: claim.collarM,
        shiftM: claim.shiftM,
        phaseMicros: claim.phaseMicros,
        revision: claim.revision,
      });
    }
    // An empty pad that nobody can have yet.
    for (const [berthId, { phaseMicros, revision }] of kept)
      if (!used.has(berthId)) {
        used.add(berthId);
        rows.push({
          key: `${host.stationId}/${berthId}`,
          stationId: host.stationId,
          berthId,
          state: "returning",
          shipId: "",
          collarM: 0,
          shiftM: 0,
          phaseMicros,
          revision,
        });
      }
    // The ship of a delivery: the berth is spoken for, and nobody can go aboard.
    for (const row of ctx.db.stationDeliveryShip?.by_station.filter(
      host.stationId,
    ) ?? [])
      if (row.berthId && !used.has(row.berthId)) {
        used.add(row.berthId);
        rows.push({
          key: `${host.stationId}/${row.berthId}`,
          stationId: host.stationId,
          berthId: row.berthId,
          state: "assigned",
          shipId: "",
          collarM: 0,
          shiftM: 0,
          phaseMicros: row.sentMicros,
          revision: 1n,
        });
      }
    if (
      host.planId === HOME_PAD_PLAN.id &&
      !used.has("P1") &&
      !padPowered(ctx.db, coreOfPad(host.stationId))
    ) {
      used.add("P1");
      rows.push({
        key: host.stationId + "/P1",
        stationId: host.stationId,
        berthId: "P1",
        state: "closed",
        shipId: "",
        collarM: 0,
        shiftM: 0,
        phaseMicros: 0n,
        revision: host.revision,
      });
    }
    for (const row of ctx.db.stationBerthState.by_station.filter(
      host.stationId,
    ))
      if (row.closed && !used.has(row.berthId))
        rows.push({
          key: row.key,
          stationId: row.stationId,
          berthId: row.berthId,
          state: "closed",
          shipId: "",
          collarM: 0,
          shiftM: 0,
          phaseMicros: row.updatedMicros,
          revision: row.revision,
        });
  }
  return rows;
}

/** The visits of the ship the viewer is on, and of their own ships. */
export function ownStationBerths(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const ships = new Set([actor.shipId]);
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (ships.size > 64) break;
    ships.add(ship.id);
  }
  return [...ships].flatMap((shipId) => {
    const claim = berthClaimOf(ctx.db, shipId);
    if (!claim) return [];
    let queue = 0;
    if (claim.phase === "hold")
      for (const other of ctx.db.stationBerthClaim.by_station.filter(
        claim.stationId,
      ))
        if (other.phase === "hold" && other.queuedMicros <= claim.queuedMicros)
          queue++;
    return [
      {
        shipId,
        stationId: claim.stationId,
        berthId: claim.berthId,
        entryId: claim.entryId,
        phase: claim.phase,
        kind: claim.kind,
        collarOut: claim.collarOut,
        queue,
        collarM: claim.collarM,
        shiftM: claim.shiftM,
        toX: claim.toX,
        toY: claim.toY,
        toHeading: claim.toHeading,
        moveSeconds: claim.moveSeconds,
        phaseMicros: claim.phaseMicros,
        expiresMicros: claim.expiresMicros,
        revision: claim.revision,
        wantedBerthId: claim.wantedBerthId,
      },
    ];
  });
}
