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
import { silencerFor } from "@sidereal/content/silencers";
import { isTestCopy } from "./armoury";
import { transaction } from "./inventory";
import { detachCarried, returnToBags } from "./item-fitting";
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
      const silencerSource = detachCarried(ctx, a.actor.id, silencer.id);
      ctx.db.itemRoll.itemId.update({
        ...row,
        silencerId: silencer.id,
        silencerSource,
      });
      note(silencer.id, gun.id, "on");
      return;
    }
    const id = row.silencerId || fail("It has no silencer");
    const containerId = returnToBags(
      ctx,
      a,
      id,
      kind.id,
      "silencer",
      row.silencerSource,
    );
    ctx.db.itemRoll.itemId.update({
      ...row,
      silencerId: "",
      silencerSource: "",
    });
    note(id, containerId, "off");
  });
}
