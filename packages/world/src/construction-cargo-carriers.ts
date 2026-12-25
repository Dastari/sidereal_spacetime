import { SenderError } from "spacetimedb/server";
import { CARGO_CARRIER_REVISION } from "@sidereal/content/cargo-carriers";
import { inventoryMass } from "@sidereal/sim/inventory";
import {
  carrierInterface,
  requireSecuredCargoAssembly,
  type SecuredCargoAssembly,
} from "@sidereal/sim/cargo-carrier-assembly";
import {
  applyCargoCarrierCollision,
  type CargoCollisionBinding,
} from "@sidereal/sim/cargo-carrier-collision";
import {
  validateCargoStack,
  type CargoGrid,
  type CargoPlacement,
  type CargoPoint,
} from "@sidereal/sim/construction-cargo";
import {
  readCargo,
  readCargoBase,
  type moveScopedCargo,
} from "./scoped-inventory-authority";
import {
  type CargoGridDatabase,
  type CargoGridRow,
  type CargoPlacementRow,
} from "./construction-cargo-grid";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { cargoCarrierAccessPoint } from "@sidereal/sim/cargo-carrier-access";
export { cargoCarrierAccessPoint } from "@sidereal/sim/cargo-carrier-access";

type BaseContext = Parameters<typeof moveScopedCargo>[0];
type AssemblyRow = Omit<SecuredCargoAssembly, "carrierSize" | "lifecycle"> & {
  carrierSize: string;
  lifecycle: string;
};
interface AssemblyTable {
  containerId: {
    find(id: string): AssemblyRow | undefined | null;
    update(row: AssemblyRow): unknown;
  };
  insert(row: AssemblyRow): unknown;
  by_instance: { filter(id: string): Iterable<AssemblyRow> };
}
export type CargoCarrierContext = Omit<BaseContext, "db"> & {
  db: BaseContext["db"] &
    CargoGridDatabase & {
      constructionCargoAssembly: AssemblyTable;
      constructionCargoGrid: CargoGridDatabase["constructionCargoGrid"] & {
        insert(row: CargoGridRow): unknown;
        by_instance: { filter(id: string): Iterable<CargoGridRow> };
      };
    };
};
type InventoryReadContext = Parameters<typeof readCargo>[0];
export type CargoCarrierReadContext = Omit<InventoryReadContext, "db"> & {
  db: InventoryReadContext["db"] & {
    constructionCargoAssembly: {
      containerId: Pick<AssemblyTable["containerId"], "find">;
      by_instance: AssemblyTable["by_instance"];
    };
    constructionCargoPlacement: {
      containerId: Pick<
        CargoGridDatabase["constructionCargoPlacement"]["containerId"],
        "find"
      >;
      by_grid: CargoGridDatabase["constructionCargoPlacement"]["by_grid"];
    };
    constructionCargoGrid: {
      id: Pick<CargoGridDatabase["constructionCargoGrid"]["id"], "find">;
    };
  };
};
function fail(message: string): never {
  throw new SenderError(message);
}
const bounded = <T>(rows: Iterable<T>, limit: number): T[] => {
  const out: T[] = [];
  for (const row of rows) {
    if (out.length >= limit) fail("Cargo carrier work budget exceeded");
    out.push(row);
  }
  return out;
};
export function cargoAssembly(row: AssemblyRow): SecuredCargoAssembly {
  if (
    !["oneMetre", "twoMetre"].includes(row.carrierSize) ||
    !["active", "detached"].includes(row.lifecycle)
  )
    fail("Unsupported persisted carrier assembly");
  const value = row as SecuredCargoAssembly;
  requireSecuredCargoAssembly(value);
  return value;
}
function source(ctx: CargoCarrierReadContext, containerId: string) {
  const raw = ctx.db.constructionCargoAssembly.containerId.find(containerId);
  if (!raw) return;
  const assembly = cargoAssembly(raw),
    root = ctx.db.inventoryContainer.id.find(containerId),
    membership = ctx.db.inventoryContainerScope.containerId.find(containerId);
  if (
    !root ||
    root.parentItemId ||
    root.kind !== "grid" ||
    root.carried ||
    !membership ||
    membership.rootKind !== "instance" ||
    membership.rootContainerId !== containerId ||
    membership.lifecycle !== "active" ||
    membership.instanceId !== assembly.instanceId ||
    membership.deckId !== assembly.deckId ||
    membership.placedObjectId !== assembly.placedObjectId
  )
    fail("Cargo carrier root binding mismatch");
  return { assembly, root, membership };
}
/** Indexed bounded inventory read, including nested bags and liquid mass. */
export function cargoCarrierPayloadMass(
  ctx: CargoCarrierReadContext,
  containerId: string,
) {
  const reader = readCargoBase(ctx),
    containers = bounded(reader.containersForRoot(containerId), 152),
    items = bounded(reader.itemsForRoot(containerId), 128);
  if (!containers.some((c) => c.id === containerId && !c.parentItemId))
    fail("Cargo root is unavailable");
  for (const container of containers) {
    if (container.kind !== "liquid") continue;
    const density = reader.liquidDensity[container.liquidType];
    if (
      !Number.isFinite(container.capacityLitres) ||
      container.capacityLitres < 0 ||
      !Number.isFinite(container.amountLitres) ||
      container.amountLitres < 0 ||
      container.amountLitres > container.capacityLitres ||
      (container.amountLitres > 0 &&
        (!Number.isFinite(density) || density! <= 0))
    )
      fail("Invalid authoritative liquid mass");
  }
  const mass = inventoryMass(
    { containers, items },
    reader.definitions,
    reader.liquidDensity,
  ).containerMass(containerId);
  if (!Number.isFinite(mass) || mass < 0)
    fail("Invalid authoritative cargo mass");
  return mass;
}
function placement(
  ctx: CargoCarrierReadContext,
  p: CargoPlacementRow,
): CargoPlacement {
  const s = source(ctx, p.containerId);
  if (
    !s ||
    s.assembly.instanceId !== p.instanceId ||
    s.assembly.deckId !== p.deckId ||
    carrierInterface(s.assembly.carrierSize).id !== p.interfaceId ||
    p.interfaceRevision !== CARGO_CARRIER_REVISION
  )
    fail("Cargo placement binding is stale");
  return {
    containerId: p.containerId,
    interfaceId: p.interfaceId,
    origin: [p.originX, p.originY, p.originZ],
    quarterTurns: p.quarterTurns,
    payloadMassKg: cargoCarrierPayloadMass(ctx, p.containerId),
    secured: s.assembly.upperFrameLocked,
  };
}
/** Call after a scoped transfer inside its reducer transaction. A failure must
 * propagate so inventory, revisions and the receipt all roll back together. */
export function assertCargoStackMass(
  ctx: CargoCarrierReadContext,
  rootContainerIds: readonly string[],
) {
  const grids = new Set<string>();
  for (const id of rootContainerIds) {
    const p = ctx.db.constructionCargoPlacement.containerId.find(id);
    if (p?.gridId) grids.add(p.gridId);
    else if (p) {
      const s = source(ctx, id);
      if (!s) fail("Detached cargo assembly missing");
      const d = carrierInterface(s.assembly.carrierSize);
      if (cargoCarrierPayloadMass(ctx, id) + d.tareMassKg > d.maxGrossMassKg)
        fail("Detached cargo assembly gross load exceeded");
    }
  }
  for (const id of grids) {
    const gridRow = ctx.db.constructionCargoGrid.id.find(id);
    if (!gridRow) fail("Carrier cargo grid missing");
    const rows = bounded(
      ctx.db.constructionCargoPlacement.by_grid.filter(id),
      256,
    );
    const result = validateCargoStack(
      JSON.parse(gridRow.gridJson) as CargoGrid,
      [carrierInterface("oneMetre"), carrierInterface("twoMetre")],
      rows.map((p) => placement(ctx, p)),
    );
    if (!result.valid)
      fail(
        "Cargo stack mass/support rejected: " +
          result.diagnostics.map((d) => d.code).join(","),
      );
  }
}

/** The crates on carriers of a deck, as they stand now. */
export function cargoCarriersOn(
  ctx: Pick<CargoCarrierReadContext, "db">,
  shipId: string,
  deckId: string,
): CargoCollisionBinding[] {
  const assemblies = bounded(
    ctx.db.constructionCargoAssembly.by_instance.filter(shipId),
    256,
  ).filter((a) => a.deckId === deckId);
  return assemblies.flatMap((raw) => {
    const a = cargoAssembly(raw),
      p = ctx.db.constructionCargoPlacement.containerId.find(a.containerId);
    return p
      ? [
          {
            assembly: a,
            placement: {
              containerId: p.containerId,
              interfaceId: p.interfaceId,
              origin: [p.originX, p.originY, p.originZ] as CargoPoint,
              quarterTurns: p.quarterTurns,
              payloadMassKg: 0,
              secured: a.upperFrameLocked,
            },
            revision: p.revision,
          },
        ]
      : [];
  });
}
/** Actual dynamic physics overlay; caller appends it after native doors/refit
 * attachments. No cache can ignore these independent placement revisions. */
export const cargoCarrierCollision = (
  ctx: Pick<CargoCarrierReadContext, "db">,
  frame: DeckCollisionFrame,
): DeckCollisionFrame =>
  applyCargoCarrierCollision(
    frame,
    cargoCarriersOn(ctx, frame.shipId, frame.deckId),
  );
