import {
  SenderError,
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { shipToWorld } from "@sidereal/sim/eva";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { giantsIn } from "./giant-asteroids";
import { shipMotionOf } from "./ship-motion";
import { shipPrefabBinding } from "./ship-logic";
import { spaceObserver, visibleShipIds } from "./shared-world-views";
import { atShipConsole } from "./ship-crew-access";
import { canCharacterAccessShipCargo } from "./cargo-containers";
import { consumeInputControl } from "./input-control";
import { canConsumeConstructionPilot } from "./construction-pilot-authority";
import { isDead } from "./combat-damage";
import { currentShipPower } from "./ship-power";
import { unavailable } from "./salvage-intake";
import { berthClaimOf } from "./station-berths";
import { isShipActivelyDocked, isShipLockedInTransit } from "./transit-gate";
import { pilot } from "./ship-mount-activation";
import { assignSalvageDrone } from "./ship-salvage-drone";
import { holdsBoundItem } from "./item-binding";
import { noteShipMining } from "./mining";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
type Pile = NonNullable<
  ReturnType<Context["db"]["salvageContainer"]["id"]["find"]>
>;

// Only orders waiting for a free slot. A launched drone owns the existing exclusive pile claim.
export const derelictOrders = table(
  { name: "derelict_orders" },
  {
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    targets: t.array(t.string()),
    connectionId: t.string(),
    expiresMicros: t.u64(),
    retryMicros: t.u64(),
  },
);

export function droneController(ctx: Context, shipId: string, actor: Actor) {
  const { db } = ctx,
    seat = db.station.shipId.find(shipId),
    now = ctx.timestamp.microsSinceUnixEpoch;
  return (
    actor.connected &&
    actor.shipId === shipId &&
    !isDead(ctx, actor.id) &&
    !db.evaBody.characterId.find(actor.id) &&
    seat?.operational &&
    canCharacterAccessShipCargo(ctx, shipId, actor, now) &&
    (seat.occupantId === actor.id
      ? canConsumeConstructionPilot(ctx, actor.id)
      : atShipConsole(
          { db, sender: actor.owner },
          actor.id,
          shipId,
          "cargo",
          now,
        )) &&
    consumeInputControl(ctx, actor.id) &&
    currentShipPower(ctx, shipId)?.corePowered
  );
}

/** A plan is positive provenance. Empty seats, zero speed and an offline owner are never evidence. */
export function derelictFreight(
  ctx: Context,
  shipId: string,
  actor: Actor,
  target: string,
) {
  const { db } = ctx,
    pose = shipMotionOf(db, shipId);
  if (
    !pose ||
    target === shipId ||
    !giantsIn(db, pose.systemId).some(
      ({ row }) => db.giantAsteroidPlan.id.find(row.id)?.derelictId === target,
    )
  )
    return;
  const wreck = shipMotionOf(db, target),
    view = { db, sender: actor.owner };
  if (
    !wreck ||
    wreck.systemId !== pose.systemId ||
    !withinSpaceDiscovery(pose, wreck) ||
    !db.ship.id.find(target)?.owner.isEqual(ctx.databaseIdentity) ||
    db.gameShipAccess.shipId.find(target) ||
    db.station.shipId.find(target)?.occupantId ||
    [...db.character.by_ship.filter(target)].length ||
    [...db.shieldSector.by_ship.filter(target)].some((s) => s.chargeHp !== 0) ||
    // layContents deliberately wrecks every reactor. The collector needs a
    // working ship, but the attached freight survives on this disabled hull.
    berthClaimOf(db, target) ||
    isShipActivelyDocked(db, target) ||
    isShipLockedInTransit(db, target) ||
    !visibleShipIds(view).includes(target)
  )
    return;
  const origin = spaceObserver(view);
  if (
    !origin?.fromShip ||
    origin.admitted.shipId !== shipId ||
    !origin.seesShip(wreck)
  )
    return;
  const pile = [...db.salvageContainer.by_ship.filter(target)].find(
    (p) => p.kind === "hatch_freight",
  );
  if (
    !pile ||
    pile.systemId !== pose.systemId ||
    pile.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch ||
    ![...db.inventoryItem.by_container.filter(pile.containerId)].some(
      (item) =>
        !item.characterId &&
        !item.equipmentSlot &&
        !holdsBoundItem(ctx, item.id),
    )
  )
    return;
  // Gather just outside the authored hatch. The original remains attached until collectPile
  // moves real items. A failed flight therefore cannot expose, copy or discard the freight.
  const entry = shipPrefabBinding(db, target)?.eva.entries.find(
    (e) => e.hatch[0] === pile.x && e.hatch[1] === pile.y,
  );
  if (!entry) return;
  const [x, y] = shipToWorld(wreck, [
    pile.x + entry.normal[0] * 3,
    pile.y + entry.normal[1] * 3,
  ]);
  if (!origin.sees({ x, y }) || !withinSpaceDiscovery(pose, { x, y })) return;
  return { ...pile, x, y, shipId: "", deckId: "" };
}

export function recheckFreight(
  ctx: Context,
  shipId: string,
  actor: Actor | undefined,
  pile: Pile,
) {
  if (!actor || !droneController(ctx, shipId, actor)) return;
  const freight = derelictFreight(ctx, shipId, actor, pile.shipId);
  return freight?.id === pile.id ? freight : undefined;
}

export function orderDerelictSalvage(
  ctx: Context,
  { shipId, targets }: { shipId: string; targets: string[] },
) {
  if (
    !targets.length ||
    targets.length > 64 ||
    targets.some((id) => !id || id.length > 128)
  )
    throw new SenderError("Invalid ship selection");
  const actor = pilot(ctx, shipId, "cargo"),
    orders = ctx.db.derelictOrders,
    old = orders.shipId.find(shipId);
  const connectionId = ctx.connectionId?.toHexString();
  if (
    !connectionId ||
    connectionId !==
      ctx.db.inputControl.characterId.find(actor.id)?.connectionId ||
    !droneController(ctx, shipId, actor)
  )
    throw new SenderError("Current control of a powered ship required");
  if (old && old.characterId !== actor.id)
    throw new SenderError("Another operator has drone orders pending");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pending = new Set(
    old && old.connectionId === connectionId && old.expiresMicros > now
      ? old.targets
      : [],
  );
  for (const target of new Set(targets)) {
    const pile = derelictFreight(ctx, shipId, actor, target);
    if (pile && !ctx.db.shipSalvageDrone.salvageId.find(pile.id))
      pending.add(target);
  }
  if (!pending.size)
    throw new SenderError("No accessible derelict freight selected");
  if (pending.size > 64) throw new SenderError("Drone queue full");
  const row = {
    shipId,
    characterId: actor.id,
    targets: [...pending],
    connectionId,
    expiresMicros: now + 120_000_000n,
    retryMicros: now,
  };
  if (old) orders.shipId.update(row);
  else orders.insert(row);
  dispatch(ctx, row);
}

type Order = NonNullable<
  ReturnType<Context["db"]["derelictOrders"]["shipId"]["find"]>
>;
function dispatch(ctx: Context, order: Order) {
  const { shipId, characterId, targets } = order,
    { db } = ctx,
    actor = db.character.id.find(characterId),
    now = ctx.timestamp.microsSinceUnixEpoch,
    report = (message: string) => noteShipMining(ctx, shipId, message, now);
  if (
    order.expiresMicros <= now ||
    db.inputControl.characterId.find(characterId)?.connectionId !==
      order.connectionId
  ) {
    db.derelictOrders.shipId.delete(shipId);
    report("Derelict salvage order expired");
    return;
  }
  if (now < order.retryMicros) return;
  if (
    !actor ||
    !droneController(ctx, shipId, actor) ||
    unavailable(ctx, shipId)
  ) {
    db.derelictOrders.shipId.delete(shipId);
    report("Derelict salvage cancelled — control lost");
    return;
  }
  const [target, ...rest] = targets;
  const pile = derelictFreight(ctx, shipId, actor, target);
  if (!pile) report("Derelict salvage cancelled — target unavailable");
  else
    try {
      assignSalvageDrone(ctx, shipId, actor, pile);
      report("Drone collecting derelict freight");
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      if (error.message.includes("All drones are busy")) {
        db.derelictOrders.shipId.update({
          ...order,
          retryMicros: now + 250_000n,
        });
        report("Derelict salvage queued — waiting for a drone");
        return;
      }
      report(error.message);
    }
  if (rest.length) db.derelictOrders.shipId.update({ ...order, targets: rest });
  else db.derelictOrders.shipId.delete(shipId);
}
export function stepDerelictOrders(ctx: Context) {
  for (const row of [...ctx.db.derelictOrders.iter()]) dispatch(ctx, row);
}
