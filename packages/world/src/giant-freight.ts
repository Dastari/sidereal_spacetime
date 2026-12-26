/** Put a real, unclaimed freight crate just inside a damaged ship's hatch.
 * Its items, rolls, source, container and salvage id never change. A spacewalker
 * reaches through the hatch without gaining passenger or helm rights. */
import {
  SenderError,
  type InferSchema,
  type ViewCtx,
  type ReducerCtx,
} from "spacetimedb/server";
import { shipToWorld } from "@sidereal/sim/eva";
import { SALVAGE_LIMITS } from "@sidereal/sim/salvage";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Pile = NonNullable<ReturnType<Db["salvageContainer"]["id"]["find"]>>;
const ATTACHED = "hatch_freight";
const KEPT = (1n << 63n) - 1n;

export function fitFreight(
  ctx: Context,
  shipId: string,
  deckId: string,
  freight: { id: string; revision: string },
) {
  const { db } = ctx,
    pile = db.salvageContainer.id.find(freight.id),
    ship = shipMotionOf(db, shipId);
  if (
    !pile ||
    !ship ||
    pile.kind !== "loot_crate" ||
    pile.shipId ||
    pile.systemId !== ship.systemId ||
    pile.revision.toString() !== freight.revision ||
    pile.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch ||
    db.freighter.shipId.find(pile.sourceId)?.stage !== "beaten" ||
    db.shipSalvageBeam.salvageId.find(pile.id) ||
    db.shipSalvageDrone.salvageId.find(pile.id) ||
    [...db.tractorBeamLink.by_target.filter(["salvage_container", pile.id])]
      .length ||
    ![...db.inventoryItem.by_container.filter(pile.containerId)].length
  )
    throw new SenderError("Choose an available crate from a lost shipment");
  const entries = shipPrefabBinding(db, shipId)?.eva.entries;
  const entry = entries?.find((e) => !e.airlock) ?? entries?.[0];
  if (!entry) throw new SenderError("No exterior hatch for freight");
  const [x, y] = entry.hatch;
  db.salvageContainer.id.update({
    ...pile,
    kind: ATTACHED,
    shipId,
    deckId,
    x,
    y,
    cellX: 0n,
    cellY: 0n,
    revision: pile.revision + 1n,
    expiresMicros: KEPT,
  });
  db.salvageExpirySchedule.salvageId.update({
    salvageId: pile.id,
    expiresMicros: KEPT,
  });
}

/** Undo releases only what remains. The backing grid keeps its original
 * world coordinates throughout, so undo never recreates anything. */
export function releaseFreight(ctx: Context, shipId: string) {
  const { db } = ctx;
  for (const pile of [...db.salvageContainer.by_ship.filter(shipId)]) {
    if (pile.kind !== ATTACHED) continue;
    const { localX: x, localY: y } = db.inventoryContainer.id.find(
      pile.containerId,
    )!;
    const cell = spatialCell({ x, y }),
      expiresMicros =
        ctx.timestamp.microsSinceUnixEpoch + SALVAGE_LIMITS.shipWreckTtlMicros;
    db.salvageContainer.id.update({
      ...pile,
      kind: "loot_crate",
      shipId: "",
      deckId: "",
      x,
      y,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      revision: pile.revision + 1n,
      expiresMicros,
    });
    db.salvageExpirySchedule.salvageId.update({
      salvageId: pile.id,
      expiresMicros,
    });
  }
}

/** Same transform for the view and the transaction. Never trust an old projected position. */
export function hatchFreight(
  db: ViewCtx<InferSchema<typeof world>>["db"],
  pile: Pile,
) {
  if (pile.kind !== ATTACHED) return;
  const ship = shipMotionOf(db, pile.shipId);
  if (!ship || ship.systemId !== pile.systemId) return;
  const [x, y] = shipToWorld(ship, [pile.x, pile.y]);
  return { ...pile, shipId: "", deckId: "", x, y };
}
