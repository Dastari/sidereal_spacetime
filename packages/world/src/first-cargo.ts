import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { isPlayerCargoSizeClass } from "@sidereal/content/cargo-containers";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { FIRST_CRATES } from "@sidereal/sim/first-crate";
import { gridStorageOf } from "./grid-storage";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { crateOnGrid } from "./ship-stores-fit";

type Context = ReducerCtx<InferSchema<typeof world>>;

// A system cargo receipt, outside the rolling history of any player's commands.
// It belongs to the ship even after unloading, selling or moving the crate.
const receiptId = (shipId: string) => "first-crate:" + shipId;

export function needsFirstCrate({ db }: Context, shipId: string) {
  if (
    db.shipCargoReceipt.id.find(receiptId(shipId)) ||
    db.gameShipAccess.shipId.find(shipId)?.lifecycle !== "active"
  )
    return false;
  const binding = shipPrefabBinding(db, shipId);
  return !!binding && prefabCargoGrids(binding.doc).length > 0;
}

const choices = [
  ...FIRST_CRATES,
  { sizeClass: "cargo-crate-flat", label: "Flat crate" },
  { sizeClass: "cargo-crate-half", label: "Half crate" },
  { sizeClass: "cargo-crate-quarter", label: "Quarter crate" },
] as const;

/** After the fittings, returned rounds and existing cargo have their places. */
export function fitFirstCrate(ctx: Context, shipId: string) {
  if (!needsFirstCrate(ctx, shipId)) return;
  const { db } = ctx;
  const existing = gridStorageOf(db, shipId).find(
    ({ crate }) =>
      isPlayerCargoSizeClass(crate.sizeClass) &&
      cargoContainerSpec(crate.sizeClass)?.freightKind === "dry" &&
      !db.inventoryContainerSlotPolicy.containerId.find(crate.id),
  );
  const containerId =
    existing?.crate.id ??
    crateOnGrid(ctx, shipId, choices, false, true) ??
    crateOnGrid(ctx, shipId, choices, true, true);
  if (!containerId) return { status: "no room" };
  db.shipCargoReceipt.insert({
    id: receiptId(shipId),
    actorId: "",
    operationId: receiptId(shipId),
    request: JSON.stringify(["first-crate", shipId]),
    containerId,
    revision: existing?.crate.revision ?? 1n,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  return { status: existing ? "existing" : "placed", containerId };
}
