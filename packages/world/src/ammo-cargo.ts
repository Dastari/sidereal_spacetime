import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { AMMO_MAGAZINE_KIND } from "@sidereal/sim/ship-ammo-store";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";

type Schema = InferSchema<typeof world>;
type Db = ViewCtx<Schema>["db"];

/** Only the former upgrade packer's loose dry roots. Mounted magazines also
 * use this policy, but have a mount binding instead of a cargo placement. */
export function legacyAmmoGrid(db: Db, id: string) {
  const policy = db.inventoryContainerSlotPolicy?.containerId.find(id);
  if (policy?.fixtureKind !== AMMO_MAGAZINE_KIND) return;
  const crate = db.shipCargoContainer.id.find(id);
  if (!crate || crate.shipId !== policy.instanceId) return;
  const spec = cargoContainerSpec(crate.sizeClass);
  if (spec?.freightKind !== "dry") return;
  const root = db.inventoryContainer.id.find(id);
  const scope = db.inventoryContainerScope.containerId.find(id);
  if (
    !root ||
    root.kind !== "grid" ||
    root.parentItemId ||
    root.characterId ||
    root.carried ||
    root.shipId !== crate.shipId ||
    scope?.rootKind !== "instance" ||
    scope.rootCharacterId ||
    scope.rootContainerId !== id ||
    scope.instanceId !== crate.shipId ||
    scope.placedObjectId !== `cargo:${id}` ||
    scope.deckId !== crate.deckId ||
    root.width > spec.gridWidth ||
    root.height > spec.gridHeight ||
    root.maxMassKg > spec.maxMassKg
  )
    return;
  return {
    crate,
    scope,
    root,
    grid: {
      width: spec.gridWidth,
      height: spec.gridHeight,
      maxMassKg: spec.maxMassKg,
    },
  };
}

/** The old rows were packed from (0,0) inside this same grid. Expand the
 * bounds without touching goods, pins, seals, access points or lifecycle. */
export function restoreAmmoGrid(ctx: ReducerCtx<Schema>, id: string) {
  const old = legacyAmmoGrid(ctx.db, id);
  if (!old) return;
  const { crate, scope, root, grid } = old;
  const revision =
    (scope.revision > crate.revision ? scope.revision : crate.revision) + 1n;
  ctx.db.inventoryContainerSlotPolicy.containerId.delete(id);
  ctx.db.inventoryContainer.id.update({ ...root, ...grid });
  ctx.db.inventoryContainerScope.containerId.update({ ...scope, revision });
  ctx.db.shipCargoContainer.id.update({
    ...crate,
    revision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
