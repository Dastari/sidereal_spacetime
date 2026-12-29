/**
 * E at a hatch of a station (issues #490 and #772): out into space in a sealed suit, or in from
 * there. This only starts the cycle; `station-hatches.ts` runs it. The parked ship stays the ship
 * they return to; they board it by its own airlock.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  HATCH_USE_TEXT,
  STATION_AIRLOCK,
  chamberSpot,
  cargoExit,
  bayPoint,
  hatchFromInside,
  hatchFromOutside,
  hatchUse,
} from "@sidereal/sim/station-airlock";
import { rotate } from "@sidereal/sim/eva";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { bayAvailable, departureReserve } from "./station-bays";
import { activeCharacterFor } from "./active-character";
import { GATE_HOLD_TEXT } from "./gate-hold";
import { isDead } from "./combat-damage";
import { berthClaimOf } from "./station-berths";
import {
  guideIn,
  hatchRow,
  hatchState,
  clearHatch,
  notOutside,
  peopleAt,
  startCycle,
  stepIntoSpace,
} from "./station-hatches";
import {
  placeOnStation,
  requireFree,
  stationKnownTo,
} from "./station-plan-host";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const BUSY = "The airlock is in use. Wait a moment";

export function useStationAirlock(ctx: Context, args: { stationId: string }) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    host = db.stationPlanHost.stationId.find(args.stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) fail("You are dead");
  if (!host || !plan || !stationKnownTo(db, host, ctx.sender))
    throw new SenderError("No such station");
  const { stationId } = host,
    visit = db.stationVisit.characterId.find(actor.id),
    body = db.evaBody.characterId.find(actor.id);
  const checkUse = (berthId: string, shipId: string) => {
    const use = hatchUse(hatchState(ctx, stationId, berthId));
    if (use === "free") return;
    const own = berthClaimOf(db, shipId);
    if (
      use === "ship" &&
      own?.stationId === stationId &&
      own.berthId === berthId
    )
      fail(
        own.phase === "docked"
          ? "Your ship is docked here. Walk through"
          : "Your ship is at this hatch. Wait until it is still",
      );
    fail(HATCH_USE_TEXT[use]);
  };

  if (body) {
    const hatch =
      body.systemId === host.systemId && hatchFromOutside(plan, host, body);
    if (!hatch) throw new SenderError("Float to the airlock first");
    checkUse(hatch.id, actor.shipId);
    if (Math.hypot(body.vx, body.vy) > STATION_AIRLOCK.maxSpeedMs)
      fail("Slow down first");
    if (
      db.evaTetherLink.id.find(actor.id) ||
      [...db.evaTetherLink.by_target.filter(["eva_body", actor.id])].length
    )
      fail("Let go of the tether first");
    const row = hatchRow(ctx, stationId, hatch.id);
    if (row?.phase === "space") {
      if (row.direction === "in" && row.characterId !== actor.id) fail(BUSY);
      if (row.direction !== "in") guideIn(ctx, row, actor.id);
      return;
    }
    if (row?.phase === "venting") {
      // Whoever asked first is carried in; the others may follow through the open door.
      if (row.characterId === actor.id) return;
      fail(BUSY);
    }
    if (!row || row.phase === "open") clearHatch(ctx, host, plan, hatch);
    const { chamber, doorway } = peopleAt(ctx, host, plan, hatch);
    if (row?.phase === "filling" || chamber.length || doorway.length)
      fail(BUSY);
    startCycle(ctx, stationId, hatch.id, "in", actor.id);
    return;
  }

  if (visit?.stationId !== stationId)
    throw new SenderError("Go to the airlock first");
  const exit =
    !visit.hangarId &&
    !visit.linkId &&
    cargoExit(plan, { deck: visit.deck, x: actor.localX, y: actor.localY });
  if (exit) {
    requireFree(ctx, actor);
    const person = { body: actor, visit };
    if (notOutside(ctx, person)) fail("Check your suit and return ship first");
    if (!bayAvailable(ctx, host, exit.bay))
      fail("Bay closed or busy. Use the suit airlock");
    const dir = rotate(exit.bay.frame.out, host.heading);
    stepIntoSpace(
      ctx,
      host,
      person,
      stationToWorld(host, bayPoint(exit.bay, exit.side, 0.35)),
      [dir[0] * STATION_AIRLOCK.driftMs, dir[1] * STATION_AIRLOCK.driftMs],
      dir,
    );
    departureReserve(ctx, actor.id);
    return;
  }
  const found = hatchFromInside(plan, {
    deck: visit.deck,
    x: actor.localX,
    y: actor.localY,
  });
  if (!found) throw new SenderError("Go to the airlock first");
  const { hatch, place } = found,
    row = hatchRow(ctx, stationId, hatch.id);
  checkUse(hatch.id, visit.returnShipId);
  if (row && row.phase !== "open") {
    if (place === "chamber") return;
    fail(BUSY);
  }
  requireFree(ctx, actor);
  const why = notOutside(ctx, { body: actor, visit });
  if (why === "gate") fail(GATE_HOLD_TEXT);
  if (why === "ship") fail("Your ship is not there any more");
  if (why)
    fail(
      "Put on your own sealed space suit first, or have your ship dock here",
    );
  // A page from before this rule asks from in front of the hatch.
  if (
    place !== "chamber" &&
    !placeOnStation(
      ctx,
      actor.id,
      stationId,
      chamberSpot(plan, hatch, [actor.localX, actor.localY]),
    )
  )
    fail("There is no room in the airlock");
  clearHatch(ctx, host, plan, hatch);
  const { chamber, doorway } = peopleAt(ctx, host, plan, hatch);
  if (doorway.length) fail("Somebody stands in the door");
  if (chamber.some((person) => notOutside(ctx, person)))
    fail("Somebody in the airlock has no sealed space suit on");
  startCycle(ctx, stationId, hatch.id, "out", actor.id);
}
