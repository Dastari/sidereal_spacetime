import type { Identity } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const NO_TRIP_DEADLINE = 0xffffffffffffffffn;
const ownerGrace = defineSetting({
  id: "crew:owner-reconnect",
  group: "Ship crew",
  name: "Time for an owner to reconnect before linked trips end",
  unit: "s",
  base: 180,
  min: 1,
  max: 3600,
});

/** An actual sign-out withdraws the grant immediately. Only transport or
 * session loss uses the grace period. Extra socket closes cannot extend it,
 * and a late login cannot revive an expired grant before the next sweep. */
export function ownerPresenceChanged(
  ctx: Context,
  owner: Identity,
  online: boolean,
) {
  const grants = ctx.db.constructionPassengerGrant;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const g of [...(grants?.by_owner?.filter(owner) ?? [])]) {
    if (
      !g.oneVisit ||
      !g.endWithOwner ||
      g.expiresMicros <= now ||
      (g.expiresMicros === NO_TRIP_DEADLINE) === online
    )
      continue;
    const expiresMicros = online
      ? NO_TRIP_DEADLINE
      : now + BigInt(ownerGrace.read(economyFactors())) * 1_000_000n;
    grants.id.update({ ...g, expiresMicros });
  }
}

/** SpacetimeDB seeds each reducer's random stream with its timestamp.
 * Simultaneous callers can draw identical UUIDs. Probe the shared primary
 * key inside the transaction. The first unused draw is enough (#3019). */
export function freshPassengerGrantId(ctx: Context) {
  const grants = ctx.db.constructionPassengerGrant;
  let id = ctx.newUuidV4().toString();
  if (!grants.id.find(id)) return id;
  for (let left = grants.count(); left > 0n; left--) {
    id = ctx.newUuidV4().toString();
    if (!grants.id.find(id)) return id;
  }
  throw new SenderError("Could not issue a fresh invitation");
}
