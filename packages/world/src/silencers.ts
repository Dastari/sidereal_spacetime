/**
 * Silencers on guns (`content/silencers.ts`). A fitted one is no item row: its id stands in the row of the gun
 * in `item_roll`, so it goes wherever the gun goes and is never in two places. Taken off, it is the same item
 * again.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import { silencerFor } from "@sidereal/content/silencers";
import {
  automaticStorage,
  firstInventoryPlacement,
} from "@sidereal/sim/inventory";
import { isTestCopy } from "./armoury";
import { transaction } from "./inventory";
import { commitPin } from "./item-definitions";
import { recordLifecycleEvent } from "./lifecycle";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Mutation = Parameters<typeof transaction>[1];
function fail(message: string): never {
  throw new SenderError(message);
}

/** Put a carried silencer on a carried gun, or take the one it has off again: `silencerId` empty. */
export function fitSilencer(
  ctx: Context,
  args: Mutation & { gunId: string; silencerId: string },
) {
  transaction(ctx, args, "fit-silencer", [args.gunId, args.silencerId], (a) => {
    const carried = (id: string) =>
      a.data.items.find(
        (i) =>
          i.id === id &&
          (!!i.equipmentSlot || a.carriedContainer(i.containerId)),
      );
    const gun = carried(args.gunId) ?? fail("Carry the gun first"),
      kind = silencerFor(gun.definitionId) ?? fail("No silencer fits this gun"),
      // Test things vanish with everything on them.
      row = isTestCopy(ctx, gun.id)
        ? fail("A test gun stays as it is")
        : (ctx.db.itemRoll.itemId.find(gun.id) ??
          fail("This old gun has no place for a silencer"));
    const cause = {
      causationId: a.causationId ?? `silencer:${a.actor.id}`,
      actorId: a.actor.id,
    };
    const note = (id: string, frameId: string, now: string) =>
      recordLifecycleEvent(
        ctx,
        { objectId: id, objectKind: "item", definitionRef: kind.id, frameId },
        "object.updated",
        cause,
        { silencer: now, gun: gun.id },
      );
    if (args.silencerId) {
      if (row.silencerId) fail("It has a silencer already");
      const silencer =
        carried(args.silencerId) ?? fail("Carry the silencer first");
      if (silencer.definitionId !== kind.id)
        fail(`This gun takes the ${kind.name.toLowerCase()}`);
      if (isTestCopy(ctx, silencer.id)) fail("Test parts stay at the station");
      ctx.db.inventoryItem.id.delete(silencer.id);
      ctx.db.inventoryItemPin.itemId.delete(silencer.id);
      for (const h of [
        ...ctx.db.inventoryHotbar.by_character.filter(a.actor.id),
      ])
        if (h.itemId === silencer.id)
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
      ctx.db.itemRoll.itemId.update({ ...row, silencerId: silencer.id });
      note(silencer.id, gun.id, "on");
      return;
    }
    const id = row.silencerId || fail("It has no silencer");
    a.defs.stage(id, kind.id);
    const loose = {
      id,
      characterId: a.actor.id,
      definitionId: kind.id,
      containerId: "",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    };
    const spot = automaticStorage(a.data, a.pockets!.id)
      .map((containerId) =>
        firstInventoryPlacement(
          { ...a.data, items: [...a.data.items, loose] },
          a.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          a.pockets!.id,
          CHARACTER_CARRY_LIMIT_KG,
          id,
          containerId,
        ),
      )
      .find(Boolean);
    if (!spot) fail("No room in your bags for the silencer");
    ctx.db.inventoryItem.insert({ ...loose, ...spot });
    commitPin(ctx, a.defs, id);
    ctx.db.itemRoll.itemId.update({ ...row, silencerId: "" });
    note(id, spot.containerId, "off");
  });
}
