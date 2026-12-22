/**
 * E at an outside airlock of a station (issue #490): out into space in a sealed suit, or in from
 * there. The parked ship stays the ship they return to; they board it by its own airlock.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import {
  STATION_AIRLOCK,
  airlockCrossing,
  airlockFromInside,
  airlockFromOutside,
} from "@sidereal/sim/station-airlock";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { headingOf, rotate } from "@sidereal/sim/eva";
import { activeCharacterFor } from "./active-character";
import { saveCharacter } from "./character-place";
import { isDead } from "./combat-damage";
import {
  clearControls,
  placeOnStation,
  requireFree,
  stationKnownTo,
} from "./station-plan-host";
import { floatFree, leaveSuit, ownedDeckAccess } from "./eva";
import { onStationLeave } from "./station-hooks";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
const fail = (message: string): never => {
  throw new SenderError(message);
};

/** What they wear keeps them alive outside. An open visor shuts by itself when the air goes. */
function suitReady(ctx: Context, characterId: string) {
  const worn = [...ctx.db.inventoryItem.by_character.filter(characterId)]
    .filter(({ equipmentSlot }) => equipmentSlot)
    .map((item) => ({ slot: item.equipmentSlot, id: item.definitionId }));
  const integrity =
    ctx.db.evaSuit.characterId.find(characterId)?.sealIntegrity ?? 1;
  return (
    evaSuitCheck(worn).ready && integrity >= EVA_SUIT_RESOURCES.minSealIntegrity
  );
}

export function useStationAirlock(ctx: Context, args: { stationId: string }) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    host = db.stationPlanHost.stationId.find(args.stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) fail("You are dead");
  if (!host || !plan || !stationKnownTo(db, host, ctx.sender))
    throw new SenderError("No such station");
  const visit = db.stationVisit.characterId.find(actor.id),
    body = db.evaBody.characterId.find(actor.id);

  if (body) {
    const lock =
      body.systemId === host.systemId && airlockFromOutside(plan, host, body);
    if (!lock) throw new SenderError("Float to the airlock first");
    if (Math.hypot(body.vx, body.vy) > STATION_AIRLOCK.maxSpeedMs)
      fail("Slow down first");
    if (
      db.evaTetherLink.id.find(actor.id) ||
      [...db.evaTetherLink.by_target.filter(["eva_body", actor.id])].length
    )
      fail("Let go of the tether first");
    const { deck, stand } = airlockCrossing(plan, lock);
    leaveSuit(ctx, actor.id);
    if (
      !placeOnStation(ctx, actor.id, host.stationId, {
        deck,
        x: stand[0],
        y: stand[1],
      })
    )
      fail("There is no room in the airlock");
    return;
  }

  if (visit?.stationId !== host.stationId)
    throw new SenderError("Go to the airlock first");
  const lock = airlockFromInside(plan, {
    deck: visit.deck,
    x: actor.localX,
    y: actor.localY,
  });
  if (!lock) throw new SenderError("Go to the airlock first");
  requireFree(ctx, actor);
  if (!suitReady(ctx, actor.id)) fail("Put on a sealed space suit first");
  // The ship they come back to is also where the rescue beacon takes them.
  const home = { ...actor, shipId: visit.returnShipId },
    access = ownedDeckAccess(ctx, home, visit.returnShipId);
  if (!access) throw new SenderError("Your ship is not there any more");
  const { float, out } = airlockCrossing(plan, lock),
    [x, y] = stationToWorld(host, float),
    [ox, oy] = rotate(out, host.heading);
  onStationLeave(ctx, actor.id, host.stationId);
  // Test gear from the armoury has just gone back; throwing undoes that too.
  if (!suitReady(ctx, actor.id))
    fail("The test suit stays here. Put on your own space suit first");
  db.stationVisit.characterId.delete(actor.id);
  saveCharacter(ctx, {
    ...db.character.id.find(actor.id)!,
    shipId: visit.returnShipId,
    localX: visit.returnX,
    localY: visit.returnY,
    sprinting: false,
  });
  clearControls(ctx, actor.id);
  floatFree(ctx, actor, {
    systemId: host.systemId,
    x,
    y,
    vx: ox * STATION_AIRLOCK.driftMs,
    vy: oy * STATION_AIRLOCK.driftMs,
    heading: headingOf([ox, oy]),
    shipId: visit.returnShipId,
    deckId: access.deck.id,
  });
}
