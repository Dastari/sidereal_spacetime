import { technologyOf, wreckTechnology } from "@sidereal/content/technology";
import { SALVAGE } from "@sidereal/content/economy-private";
/**
 * When a ship is lost (#422): it has no working reactor, and nobody of its crew is alive to get one
 * going again. Until then it is disabled, and a patch by hand brings it back.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { shipPart, shipPartItemId } from "@sidereal/content/ship-part-items";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import { WARSHIP_LOOT_LEVEL, warshipLootTable } from "@sidereal/sim/mining";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import type world from "./index";
import { lootSeed } from "./lasting-secret";
import {
  handleShipDestruction,
  isDead,
  isShipDestroyed,
  prefabBindingOf,
} from "./combat-damage";
import { takeRoundsOff } from "./crew-ship-rounds";
import type { LifecycleCause } from "./lifecycle";
import { payShipDestroyed } from "./progression";
import { PIRATE_BASES } from "./pirate-bases";
import { layCargo } from "./salvage";
import { shedPart } from "./scrap";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { noteShipWounds } from "./ship-wounds";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Somebody who belongs aboard, awake and alive; also outside in a suit. */
function crewLives(ctx: Pick<ReadContext, "db">, shipId: string) {
  for (const person of ctx.db.character?.by_ship?.filter(shipId) ?? [])
    if (person.connected && !isDead(ctx, person.id)) return true;
  return false;
}

export function isShipLost(ctx: Pick<ReadContext, "db">, shipId: string) {
  return (
    (isShipDestroyed(ctx, shipId) && !crewLives(ctx, shipId)) ||
    // Its computer captain has given up (#1224).
    ctx.db.pirateShip?.shipId.find(shipId)?.stage === "beaten" ||
    ctx.db.freighter?.shipId.find(shipId)?.stage === "beaten" ||
    ctx.db.patrolShip?.shipId.find(shipId)?.stage === "beaten"
  );
}

/**
 * An undamaged part of a ship that can be taken whole out of its wreck. The server picks it; the rest is
 * scrap, and so is a part that is no goods or too large.
 */
export function wholePart(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  mounts: readonly { id: string; component: string }[],
) {
  const { gridWidth, gridHeight } = SALVAGE_LIMITS;
  return mounts
    .flatMap(({ id, component }) => {
      const itemId = shipPartItemId(component),
        hit = ctx.db.shipComponentDamage.id.find(`${shipId}|mount:${id}`);
      if (
        technologyOf(component) > wreckTechnology() ||
        !shipPart(itemId) ||
        (hit && hit.hp < hit.maxHp)
      )
        return [];
      const { width, height } = inventoryDefinition(itemId);
      return width <= gridWidth && height <= gridHeight
        ? [{ id, itemId, order: constructionHash(shipId + id) }]
        : [];
    })
    .sort((a, b) => (a.order < b.order ? -1 : 1))[0];
}

/** The pilot whose ship hit this one last, while that is not long ago. */
export function lastAttackerOf(ctx: Context, shipId: string) {
  const hit = ctx.db.shipDefense?.shipId.find(shipId);
  if (!hit?.attacker || hit.untilMicros < ctx.timestamp.microsSinceUnixEpoch)
    return undefined;
  return ctx.db.station.shipId.find(hit.attacker)?.occupantId;
}

/**
 * After a hit on a ship, and after a death aboard: once nobody can save it, those who shot it down
 * get their experience and the wreck with its loose cargo is there for all. The hull stays its
 * owner's, who can still come back to it.
 */
export function settleShipLoss(
  ctx: Context,
  shipId: string,
  cause: LifecycleCause,
) {
  const instance = ctx.db.constructionInstance?.id.find(shipId),
    binding = instance && prefabBindingOf(instance);
  if (!binding || !isShipLost(ctx, shipId)) return;
  // Its core goes, and everybody near sees that. One whose captain only gave up drifts off whole.
  if (isShipDestroyed(ctx, shipId)) noteShipWounds(ctx, shipId, true);
  // Nobody learns anything from a supply ship that did no harm (#1441), or from a patrol.
  if (
    !ctx.db.freighter?.shipId.find(shipId) &&
    !ctx.db.patrolShip?.shipId.find(shipId)
  )
    payShipDestroyed(
      ctx,
      shipId,
      cause.actorId ?? lastAttackerOf(ctx, shipId),
      binding.doc.sizeClass,
    );
  // Players' ships leave their own cargo; a pirate carries guns and armour too, a gun platform nothing.
  const pirate = ctx.db.pirateShip?.shipId.find(shipId),
    gear = PIRATE_BASES.find(({ id }) => id === pirate?.baseId)?.gear,
    whole = pirate ? wholePart(ctx, shipId, binding.doc.mounts) : undefined,
    at = pirate && shipMotionOf(ctx.db, shipId);
  // Its rounds fill crates of their own, so that they leave room for the rest.
  if (at)
    layCargo(
      ctx,
      {
        ...{ shipId, systemId: at.systemId, x: at.x, y: at.y },
        name: `${ctx.db.ship.id.find(shipId)?.name ?? "Ship"} ammunition`,
        theme: binding.doc.theme,
        besideM: (shipPrefabBinding(ctx.db, shipId)?.eva.radiusM ?? 20) + 12,
      },
      takeRoundsOff(ctx, shipId).flatMap((rounds) => {
        const count = Math.floor(rounds.count * SALVAGE.rounds);
        return count ? [{ ...rounds, count }] : [];
      }),
    );
  handleShipDestruction(
    ctx,
    shipId,
    cause,
    pirate
      ? JSON.stringify(
          warshipLootTable(
            lootSeed(ctx.db, shipId),
            gear ?? { level: WARSHIP_LOOT_LEVEL, share: SALVAGE.gear },
          ),
        )
      : undefined,
    pirate ? (gear?.level ?? WARSHIP_LOOT_LEVEL) : undefined,
    whole ? [whole.itemId] : [],
  );
  // Nobody mends it, so what still hangs on it comes down as scrap.
  const ship = pirate && shipPrefabBinding(ctx.db, shipId);
  if (ship)
    for (const { id, component } of ship.doc.mounts)
      if (whole?.id !== id)
        shedPart(ctx, shipId, ship, "mount:" + id, component);
}
