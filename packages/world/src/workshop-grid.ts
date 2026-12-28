/** Public machines draw on the visitor's own grids only. Rebuild the list at the
 * moment of transfer, even if the window has been open since a ship departed. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { itemKey } from "@sidereal/content/material-stock";
import type { Bill } from "@sidereal/content/industry-core";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import type world from "./index";
import { isTestCopy } from "./armoury";
import { crateInStationBeam, crateSealed } from "./cargo-in-beam";
import {
  bumpContainerRevision,
  effectiveCargoRevision,
  type connectedActor,
  type resolveContainerAccess,
} from "./cargo-containers";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { gridStorageOf } from "./grid-storage";
import { spendItemUnit } from "./medkit-use";
import { storedAtStation } from "./station-cargo";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = ReturnType<typeof connectedActor>;
type Access = ReturnType<typeof resolveContainerAccess>;

export function workshopGrids(ctx: Read, actor: Actor, stationId: string) {
  const { db } = ctx;
  const groups = new Map<string, Access[]>();
  // A scheduled reducer has the server as sender. Use the verified order owner.
  const own = db.gameShipAccess.shipId.find(stationId);
  if (
    own &&
    (own.characterId !== actor.id ||
      own.lifecycle !== "active" ||
      !db.ship.id.find(stationId)?.owner.isEqual(actor.owner))
  )
    return groups;
  const ships = own
    ? []
    : [...db.stationBerthClaim.by_station.filter(stationId)]
        .flatMap((claim) => {
          if (
            claim.phase !== "docked" ||
            !db.ship.id.find(claim.shipId)?.owner.isEqual(actor.owner)
          )
            return [];
          const access = db.gameShipAccess.shipId.find(claim.shipId);
          return access?.characterId === actor.id &&
            access.lifecycle === "active"
            ? [claim.shipId]
            : [];
        })
        .sort();
  for (const shipId of [...ships, stationId]) {
    const crates =
      shipId === stationId && !own
        ? storedAtStation(ctx, stationId, actor.owner)
        : gridStorageOf(db, shipId).map((c) => c.crate);
    const valid = crates.flatMap((crate): Access[] => {
      if (
        crate.sizeClass === "ship-part-box" ||
        crateSealed(db, crate.id) ||
        crateInStationBeam(db, crate.id) ||
        db.stationCargoRelease.containerId.find(crate.id) ||
        db.inventoryContainerSlotPolicy.containerId.find(crate.id)
      )
        return [];
      const container = db.inventoryContainer.id.find(crate.id);
      const spec = cargoContainerSpec(crate.sizeClass);
      if (container?.kind !== "grid" || !spec) return [];
      return [
        {
          kind: "cargo",
          container,
          shipId,
          ownerCharacterId: "",
          carried: false,
          revision: effectiveCargoRevision(ctx, crate.id, crate.revision),
          cargoRow: crate,
          slotCount:
            spec.freightKind === "dry"
              ? container.width * container.height
              : spec.slotCount,
        },
      ];
    });
    if (valid.length) groups.set(shipId, valid);
  }
  return groups;
}

function* inputs(ctx: Read, actor: Actor, stationId: string) {
  const { db } = ctx;
  for (const [shipId, crates] of workshopGrids(ctx, actor, stationId))
    for (const access of crates)
      for (const item of [
        ...db.inventoryItem.by_container.filter(access.container.id),
      ]) {
        if (
          item.equipmentSlot ||
          isTestCopy(ctx, item.id) ||
          db.itemBinding.itemId.find(item.id) ||
          db.inventoryItemPin.itemId.find(item.id)?.source.startsWith("lent:")
        )
          continue;
        yield { shipId, access, item };
      }
}

export function workshopStock(
  ctx: Read,
  actor: Actor,
  stationId: string,
  wanted: ReadonlySet<string>,
) {
  const goods: Bill = {};
  for (const { item } of inputs(ctx, actor, stationId)) {
    const id = itemKey(item);
    if (wanted.has(id)) goods[id] = (goods[id] ?? 0) + (item.quantity ?? 1);
  }
  return goods;
}

export function takeWorkshopGoods(
  ctx: Context,
  actor: Actor,
  stationId: string,
  id: string,
  wanted: number,
  causationId: string,
) {
  let left = wanted;
  const touched = new Map<string, Access>();
  for (const { access, item } of inputs(ctx, actor, stationId)) {
    if (itemKey(item) !== id) continue;
    const quantity = item.quantity ?? 1,
      n = Math.min(left, quantity);
    if (n === quantity) ctx.db.inventoryItemMembership.itemId.delete(item.id);
    spendItemUnit(
      ctx,
      item,
      { causationId, actorId: actor.id },
      "factory-loading",
      n,
    );
    touched.set(access.container.id, access);
    left -= n;
    if (!left) break;
  }
  const bumped = new Set<string>();
  for (const access of touched.values()) {
    bumpContainerRevision(
      ctx,
      access,
      ctx.timestamp.microsSinceUnixEpoch,
      bumped,
    );
    if (
      access.shipId !== stationId ||
      ctx.db.gameShipAccess.shipId.find(stationId)
    )
      markShipFlightDirty(ctx, access.shipId);
  }
  return wanted - left;
}
