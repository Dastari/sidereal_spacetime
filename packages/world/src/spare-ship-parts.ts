/** Ship parts that nobody has built in: in containers on the cargo grid of an own ship that is docked here,
 * and what waits at the freight counter. For work at a station that uses one up (the research desk). */
import type {
  Infer,
  InferSchema,
  ReducerCtx,
  ViewCtx,
} from "spacetimedb/server";
import { shipPart } from "@sidereal/content/ship-part-items";
import { freightShopName } from "@sidereal/content/station-shops";
import {
  bumpContainerRevision,
  resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { containerName, gridStorageOf } from "./grid-storage";
import type { character } from "./character-tables";
import type world from "./index";
import { spendItemUnit } from "./medkit-use";
import { ownShipsHere } from "./ship-cargo-sale";
import { takeFreight } from "./station-freight";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = Infer<typeof character.rowType>;
export interface SparePart {
  /** Of the item, or of the row at the freight counter. */
  readonly id: string;
  readonly definitionId: string;
  readonly place: string;
  /** Undefined at the freight counter. */
  readonly shipId?: string;
}

export function spareShipParts(
  ctx: Pick<ReadContext, "db">,
  actor: Actor,
  stationId: string,
): SparePart[] {
  const { db } = ctx,
    host = db.stationPlanHost.stationId.find(stationId);
  return [
    ...ownShipsHere(ctx, actor, stationId).flatMap((shipId) =>
      gridStorageOf(db, shipId).flatMap(({ container }) =>
        [...db.inventoryItem.by_container.filter(container.id)].flatMap(
          ({ id, definitionId }) =>
            shipPart(definitionId)
              ? [
                  {
                    id,
                    definitionId,
                    shipId,
                    place: containerName(db, container),
                  },
                ]
              : [],
        ),
      ),
    ),
    ...[...db.stationFreight.by_character.filter(actor.id)].flatMap((row) =>
      row.stationId === stationId && shipPart(row.definitionId)
        ? [
            {
              ...{ id: row.id, definitionId: row.definitionId },
              place: freightShopName(host?.planId ?? ""),
            },
          ]
        : [],
    ),
  ];
}
/** One of them is gone. */
export function useSparePart(
  ctx: Context,
  actor: Actor,
  { id, shipId }: SparePart,
  causationId: string,
) {
  const { db } = ctx;
  if (!shipId) return takeFreight(ctx, db.stationFreight.id.find(id)!, 1);
  const item = db.inventoryItem.id.find(id)!,
    now = ctx.timestamp.microsSinceUnixEpoch,
    access = resolveContainerAccess(ctx, actor, item.containerId, now);
  db.inventoryItemMembership.itemId.delete(id);
  spendItemUnit(ctx, item, { causationId, actorId: actor.id }, "research");
  bumpContainerRevision(ctx, access, now, new Set());
  markShipFlightDirty(ctx, shipId);
}
