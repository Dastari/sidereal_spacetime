import { mayAboard } from "./ship-crew-access";
/** Drone Foreman (#1465): the repair drones of a ship work on another one that is docked with it,
 * when its owner agrees. What they fix first aboard is in `repair-bay`. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { DRONE_FOREMAN, abilityKey, hasTalent, showCue } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { shipsActivelyDocked } from "./eva-docking";
import { hasRepairBay } from "./repair-bay";
import { wakeShipPower } from "./ship-rest";
import { leaveAll, pactsOf } from "./skill-pacts";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

function fail(message: string): never {
  throw new SenderError(message);
}
/** How long the other owner can think about it. */
const ASKS_MS = 30_000;

/** Offer the drones of the ship you are aboard to a docked one, or call them back with "". */
export function sendRepairDrones(ctx: Context, args: { shipId: string }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Character unavailable");
  const { shipId } = actor;
  if (
    !mayAboard(
      ctx,
      actor.id,
      shipId,
      "machines",
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    fail("Machine and repair access required");
  if (!args.shipId) {
    leaveAll(ctx, DRONE_FOREMAN, shipId);
    ctx.db.abilityCue.key.delete(abilityKey(actor.id, DRONE_FOREMAN));
    return;
  }
  if (!hasTalent(ctx.db, actor.id, DRONE_FOREMAN))
    fail("Learn Drone Foreman first");
  if (!hasRepairBay(ctx.db, shipId)) fail("Your ship has no repair bay");
  const other = ctx.db.ship.id.find(args.shipId);
  if (!other || !shipsActivelyDocked(ctx.db, shipId, other.id))
    fail("That ship is not docked with yours");
  // Between two ships of one owner there is nobody to ask.
  if (other.owner.isEqual(ctx.sender)) return lend(ctx, actor, actor, other.id);
  const owner = activeCharacterFor(ctx.db, other.owner);
  if (!owner?.connected) fail("Its owner is not here");
  showCue(ctx, actor.id, DRONE_FOREMAN, ASKS_MS, owner.id);
}
/** The owner of a docked ship said yes. */
export function takeDrones(ctx: Context, giver: Actor, taker: Actor) {
  const other = [...ctx.db.ship.by_owner.filter(taker.owner)].find(({ id }) =>
    shipsActivelyDocked(ctx.db, giver.shipId, id),
  );
  if (!other) fail("The ships are no longer docked");
  lend(ctx, giver, taker, other.id);
}
function lend(ctx: Context, giver: Actor, taker: Actor, otherShipId: string) {
  const { shipId } = giver;
  if (
    !mayAboard(
      { db: ctx.db, sender: giver.owner },
      giver.id,
      shipId,
      "machines",
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    fail("Machine and repair access required");
  leaveAll(ctx, DRONE_FOREMAN, shipId);
  ctx.db.skillPact.insert({
    key: JSON.stringify([DRONE_FOREMAN, shipId, otherShipId]),
    kind: DRONE_FOREMAN,
    ...{ shipId, otherShipId, note: "", used: false },
    ...{ characterId: giver.id, otherId: taker.id },
  });
  wakeShipPower(ctx.db, shipId);
}
/** Whether drones still work for the other ship: docked, and who sent them is aboard theirs. */
export const lendHolds = (
  ctx: Context,
  pact: ReturnType<typeof pactsOf>[number],
) => {
  const giver = ctx.db.character.id.find(pact.characterId);
  return (
    !!giver?.connected &&
    giver.shipId === pact.shipId &&
    shipsActivelyDocked(ctx.db, pact.shipId, pact.otherShipId) &&
    mayAboard(
      { db: ctx.db, sender: giver.owner },
      giver.id,
      pact.shipId,
      "machines",
      ctx.timestamp.microsSinceUnixEpoch,
    ) &&
    hasTalent(ctx.db, pact.characterId, DRONE_FOREMAN)
  );
};
