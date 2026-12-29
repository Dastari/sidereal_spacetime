import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { ENTRY_BEAM_MS } from "@sidereal/sim/body";
import { activeCharacterFor } from "./active-character";
import type world from "./index";
import { startEffect } from "./item-effects";

/** A page goes through Play only once. Discard its receipt on disconnect. */
export const rosterArrival = table(
  { name: "roster_arrival", public: false },
  { connectionId: t.string().primaryKey() },
);

/** Browsing already switches the active character. Only a completed handoff
 * asks for the visual cue. An old tab cannot put it on a different body. */
export function arriveFromRoster(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  { characterId }: { characterId: string },
) {
  const connectionId = ctx.connectionId?.toHexString();
  if (!connectionId || ctx.db.rosterArrival.connectionId.find(connectionId))
    return;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || actor.id !== characterId) return;
  ctx.db.rosterArrival.insert({ connectionId });
  // Selection can precede Play by minutes. Start the grace period at the handoff.
  const session = ctx.db.activeCharacterSession.owner.find(actor.owner);
  if (
    session?.characterId === actor.id &&
    session.updatedMicros !== ctx.timestamp.microsSinceUnixEpoch
  )
    ctx.db.activeCharacterSession.owner.update({
      ...session,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  // Use the ordinary, short-lived effects on visible bodies. The room pass
  // and the personal view withdraw them with the body, even mid-flight.
  startEffect(
    ctx,
    "arrival",
    { id: actor.id, drone: false },
    { id: actor.id, weaponId: "" },
    { lastsMs: ENTRY_BEAM_MS, pauseMs: ENTRY_BEAM_MS },
  );
}
