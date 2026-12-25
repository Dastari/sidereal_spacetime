/**
 * The way home that always works (#248, #422): a ship is towed to the berths of the first star system,
 * from any other one and from anywhere in it, with everybody and everything aboard. Only for ships that cannot leave by themselves
 * (`sim/ship-tow`), asked again when it comes. A hit or a shot of the ship ends it, so it never comes
 * sooner than `TOW_MICROS` after a fight, and everybody who sees the ship knows that it waits.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import {
  towRefusal,
  towUndecided,
  type TowFacts,
} from "@sidereal/sim/ship-tow";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { shipPrefabBinding } from "./ship-logic";
import { zeroShipPilotInputs } from "./eva-docking";
import { isShipLockedInTransit } from "./gate-hold";
import { recordLifecycleEvent } from "./lifecycle";
import { shipMotionOf } from "./ship-motion";
import { isShipDestroyed } from "./combat-damage";
import { resolveShipFlightDefinition } from "./construction-flight-resolver";
import { currentShipPower } from "./ship-power";
import { devicesOf } from "./ship-running";
import { visibleShipIds } from "./shared-world-views";
import { freeBerth } from "./shared-world";
import {
  gateLeadsOut,
  isShipActivelyDocked,
  relocateShip,
  shipHeldBack,
} from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export const TOW_MICROS = 180_000_000n;
/** Tried again after this time while the ship cannot go or no berth is free. */
const AGAIN_MICROS = 10_000_000n;

function factsOf(ctx: Context, shipId: string, systemId: string): TowFacts {
  const { db } = ctx,
    owner = db.ship.id.find(shipId)!.owner,
    flight = resolveShipFlightDefinition(
      {
        binding: (id) => db.constructionFlightBinding.shipId.find(id),
        constructionInstanceExists: (id) =>
          !!db.constructionInstance.id.find(id),
        currentInstanceRevision: (id) =>
          db.constructionInstance.id.find(id)?.revision,
        fittings: (id) => db.constructionFlightFitting.by_ship.filter(id),
        compiled: (id) => db.constructionFlightCompiled.shipId.find(id),
        dirty: (id) => !!db.constructionFlightDirty.shipId.find(id),
      },
      shipId,
    ),
    damage = new Map(
      [...db.shipComponentDamage.by_ship.filter(shipId)].map((row) => [
        row.objectId,
        row,
      ]),
    ),
    devices = new Map(devicesOf(db, shipId).map((row) => [row.id, row])),
    works = (mountId: string) => (damage.get(mountId)?.hp ?? 1) > 0;
  return {
    // At home every ship that can fly is at home already.
    gate: systemId === HOME_SYSTEM || gateLeadsOut(db, systemId, owner),
    destroyed: isShipDestroyed(ctx, shipId),
    pending: !!db.constructionFlightDirty.shipId.find(shipId),
    flies:
      flight.status === "ready" &&
      flight.computer.powered &&
      flight.envelope.forward > 0 &&
      flight.envelope.angularPositive > 0 &&
      flight.envelope.angularNegative > 0,
    switchedOff: [...db.shipDeviceSwitch.by_ship.filter(shipId)].some(
      ({ enabled, deviceId }) => {
        const device = devices.get(deviceId);
        return !enabled && !!device && works(device.mountId);
      },
    ),
    overloaded:
      !!currentShipPower(ctx, shipId)?.brownout &&
      ![...damage.values()].some(
        ({ componentId, hp, maxHp }) =>
          hp < maxHp && /^(reactor|battery|capacitor)\./.test(componentId),
      ) &&
      ![...(db.shipServiceRoute?.by_ship?.filter(shipId) ?? [])].some(
        (route) => route.severed && route.networkKind === "power",
      ) &&
      ![...(db.shipServiceFeedthrough?.by_ship?.filter(shipId) ?? [])].some(
        (ft) => ft.severed && ft.networkKind === "power",
      ),
  };
}

function heldBack(ctx: Context, shipId: string): string | undefined {
  const systemId = shipMotionOf(ctx.db, shipId)?.systemId;
  if (!systemId) return "The ship is nowhere a tow could find it";
  if (
    isShipLockedInTransit(ctx.db, shipId) ||
    [...(ctx.db.transitGateState?.by_active_ship?.filter(shipId) ?? [])].some(
      ({ phase }) =>
        phase === "alignment" || phase === "charging" || phase === "opening",
    )
  )
    return "A jump gate has the ship already";
  const drive = ctx.db.shipJumpDrive?.shipId?.find(shipId);
  if (drive && (drive.phase === "charging" || drive.phase === "opening"))
    return "The ship's jump drive is running";
  if (isShipActivelyDocked(ctx.db, shipId)) return "Undock first";
  return shipHeldBack(ctx, shipId, {
    systemId,
    destinationSystemId: HOME_SYSTEM,
  });
}

/** The owner, aboard, calls the tow or sends it away again. */
export function callShipTow(ctx: Context, { call }: { call: boolean }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    ship = actor && ctx.db.ship.id.find(actor.shipId);
  if (!ship?.owner.isEqual(ctx.sender))
    throw new SenderError("Only the owner aboard can call a tow");
  if (!call) {
    ctx.db.shipTow.shipId.delete(ship.id);
    return;
  }
  if (ctx.db.shipTow.shipId.find(ship.id))
    throw new SenderError("The tow is on its way");
  const wrong =
    heldBack(ctx, ship.id) ??
    towRefusal(factsOf(ctx, ship.id, shipMotionOf(ctx.db, ship.id)!.systemId));
  if (wrong) throw new SenderError(wrong);
  ctx.db.shipTow.insert({
    shipId: ship.id,
    endsMicros: ctx.timestamp.microsSinceUnixEpoch + TOW_MICROS,
  });
}

export function stepShipTows(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.shipTow.iter()]) {
    const { shipId } = row;
    if (now < row.endsMicros) continue;
    const from = shipMotionOf(ctx.db, shipId)?.systemId;
    if (!from || !ctx.db.ship.id.find(shipId)) {
      ctx.db.shipTow.shipId.delete(shipId);
      continue;
    }
    // Repaired or refuelled in the meantime: it can go by itself.
    const facts = factsOf(ctx, shipId, from),
      undecided = towUndecided(facts);
    if (!undecided && towRefusal(facts)) {
      ctx.db.shipTow.shipId.delete(shipId);
      continue;
    }
    const berth =
      undecided || heldBack(ctx, shipId)
        ? undefined
        : freeBerth(
            ctx.db,
            HOME_SYSTEM,
            shipPrefabBinding(ctx.db, shipId)?.eva.radiusM,
            ctx.db.ship.id.find(shipId)?.owner,
          );
    if (!berth) {
      ctx.db.shipTow.shipId.update({ ...row, endsMicros: now + AGAIN_MICROS });
      continue;
    }
    ctx.db.shipTow.shipId.delete(shipId);
    zeroShipPilotInputs(ctx, shipId, "Towed");
    relocateShip(ctx, shipId, HOME_SYSTEM, { ...berth, heading: 0 }, 0);
    recordLifecycleEvent(
      ctx,
      {
        objectId: shipId,
        objectKind: "ship",
        frameId: HOME_SYSTEM,
        adoptAs: "active",
      },
      "object.updated",
      { causationId: `tow:${shipId}:${now}` },
      { event: "ship.towed", originSystemId: from },
    );
  }
}

/** For everybody who sees the ship, and for its own crew. */
export function visibleShipTows(ctx: ReadContext) {
  if (!ctx.db.shipTow.count()) return [];
  return visibleShipIds(ctx).flatMap(
    (shipId) => ctx.db.shipTow.shipId.find(shipId) ?? [],
  );
}
