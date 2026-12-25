/** Who counts as crew of somebody else's ship (#337). No right of its own: a passenger the owner
 * let aboard, to whom the owner also gave the use of the cargo. Either one ends it at once. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { canAccessShipCargo } from "./cargo-containers";
import { acceptedPassengerAccess } from "./construction-passenger-access";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Crew read and switch the machines of the ship. Its lines, its orders and its refit stay with the
 * owner. `nowMicros` is left out in a view, where the world step takes old grants away. */
export const isShipCrew = (
  ctx: ReadContext,
  actor: { id: string; shipId: string },
  shipId: string,
  nowMicros?: bigint,
) =>
  actor.shipId === shipId &&
  ctx.db.constructionPassengerVisit.characterId.find(actor.id)?.shipId ===
    shipId &&
  canAccessShipCargo(ctx, shipId, actor, nowMicros) &&
  acceptedPassengerAccess(ctx, actor.id, nowMicros).readInterior;
