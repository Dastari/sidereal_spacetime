import { SenderError } from "spacetimedb/server";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { planLiquidTransfer } from "@sidereal/sim/inventory";
import {
  SCOPED_INVENTORY_LIMITS,
  checkScopedInventoryRootAccess,
  type InventoryRootScope,
  type ScopedContainer,
  type ScopedItem,
} from "@sidereal/sim/scoped-inventory";
import { assertCargoStackMass } from "./construction-cargo-carriers";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { transaction } from "./inventory";
import {
  qualifyCargoAccessPoint,
  resolveCargoAccess,
} from "./scoped-inventory";
import { readCargo, writeScopedReceipt } from "./scoped-inventory-authority";

type Context = Parameters<typeof transaction>[0];

export interface TransferLiquidArgs {
  sourceContainerId: string;
  destinationContainerId: string;
  litres: number;
  expectedSourceRevision: bigint;
  expectedDestinationRevision: bigint;
  expectedCharacterRevision: bigint;
  operationId: string;
}

function fail(message: string): never {
  throw new SenderError(message);
}

function collect<T>(rows: Iterable<T>, limit: number): T[] | undefined {
  const result: T[] = [];
  for (const row of rows) {
    if (result.length === limit) return;
    result.push(row);
  }
  return result;
}

function pathToRoot(
  id: string,
  containers: Map<string, ScopedContainer>,
  items: Map<string, ScopedItem>,
  pocketsId: string,
): ScopedContainer[] {
  const result: ScopedContainer[] = [];
  let currentId = id;
  while (true) {
    if (
      result.length > SCOPED_INVENTORY_LIMITS.depth ||
      result.some((r) => r.id === currentId)
    )
      fail("Container cycle or nesting limit");
    const c = containers.get(currentId);
    if (!c || c.lifecycle !== "active") fail("Reservoir container unavailable");
    result.push(c);
    if (!c.parentItemId) return result;
    const parent = items.get(c.parentItemId);
    if (!parent) fail("Container parent item missing");
    currentId = parent.equipmentSlot ? pocketsId : parent.containerId;
  }
}

/** Authoritative liquid transfer across both personal/legacy containers and ship-scoped roots. */
export function transferLiquid(ctx: Context, args: TransferLiquidArgs) {
  if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(args.operationId))
    fail("Invalid inventory operation ID");
  const sourceScope = ctx.db.inventoryContainerScope.containerId.find(
    args.sourceContainerId,
  );
  const destScope = ctx.db.inventoryContainerScope.containerId.find(
    args.destinationContainerId,
  );
  const isScoped =
    sourceScope?.rootKind === "instance" || destScope?.rootKind === "instance";

  if (!isScoped) {
    transaction(
      ctx,
      {
        expectedRevision: args.expectedCharacterRevision,
        operationId: args.operationId,
      },
      "liquid-transfer",
      [
        args.sourceContainerId,
        args.destinationContainerId,
        args.litres,
        args.expectedSourceRevision.toString(),
        args.expectedDestinationRevision.toString(),
      ],
      (a) => {
        if (
          !a.canContainer(args.sourceContainerId) ||
          !a.canContainer(args.destinationContainerId)
        )
          fail("Reservoir is out of reach");
        const srcSidecar = ctx.db.inventoryContainerScope.containerId.find(
          args.sourceContainerId,
        );
        const dstSidecar = ctx.db.inventoryContainerScope.containerId.find(
          args.destinationContainerId,
        );
        if (srcSidecar && srcSidecar.revision !== args.expectedSourceRevision)
          fail("Source reservoir revision conflict");
        if (
          dstSidecar &&
          dstSidecar.revision !== args.expectedDestinationRevision
        )
          fail("Destination reservoir revision conflict");
        const planned = planLiquidTransfer(
          a.data,
          a.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          a.pockets!.id,
          a.carryLimitKg,
          args.sourceContainerId,
          args.destinationContainerId,
          args.litres,
        );
        const oldSource = a.data.containers.find(
          (c) => c.id === args.sourceContainerId,
        )!;
        const oldDest = a.data.containers.find(
          (c) => c.id === args.destinationContainerId,
        )!;
        ctx.db.inventoryContainer.id.update({
          ...oldSource,
          amountLitres: planned.source.amountLitres,
          liquidType: planned.source.liquidType,
        });
        ctx.db.inventoryContainer.id.update({
          ...oldDest,
          amountLitres: planned.destination.amountLitres,
          liquidType: planned.destination.liquidType,
        });
      },
    );
    return;
  }

  // Ship-scoped instance path: resolve cargo access, validate roots & approach points,
  // check receipt after auth, verify CAS, validate mass/carry/stack limits, and dirty flight.
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const reader = readCargo(ctx, now);
  const cargoAccess = resolveCargoAccess(reader);
  if ("ok" in cargoAccess)
    fail(`${cargoAccess.error.code}: ${cargoAccess.error.message}`);
  const character = reader.characterInventory(cargoAccess.actorId);
  if (!character || character.characterId !== cargoAccess.actorId)
    fail("Character inventory unavailable");

  const roots = new Set<string>();
  for (const id of [
    character.pocketsId,
    args.sourceContainerId,
    args.destinationContainerId,
  ]) {
    const root = reader.rootForContainer(id);
    if (!root) fail("Reservoir container unavailable");
    roots.add(root);
  }

  const containers: ScopedContainer[] = [];
  const items: ScopedItem[] = [];
  for (const root of roots) {
    const cs = collect(
      reader.containersForRoot(root),
      SCOPED_INVENTORY_LIMITS.containers - containers.length,
    );
    const its = collect(
      reader.itemsForRoot(root),
      SCOPED_INVENTORY_LIMITS.items - items.length,
    );
    if (!cs || !its)
      fail("budget: Complete inventory tree exceeds work budget");
    const rootRow = cs.find((c) => c.id === root && !c.parentItemId && c.scope);
    if (!rootRow || rootRow.lifecycle !== "active")
      fail("invalid-state: Root membership is inconsistent");
    const rootAccess = checkScopedInventoryRootAccess(
      rootRow.scope!,
      cargoAccess,
    );
    if (!rootAccess.ok)
      fail(`${rootAccess.error.code}: ${rootAccess.error.message}`);
    if (
      rootRow.scope!.kind === "instance" &&
      !qualifyCargoAccessPoint(
        rootRow.scope! as Extract<InventoryRootScope, { kind: "instance" }>,
        cargoAccess.geometry!,
      )
    )
      fail(
        "geometry-stale: Container approach point is not qualified free floor",
      );
    // A suit locker of a friend, or what a station does not give away.
    const visit = reader.visit(cargoAccess.actorId);
    if (rootRow.scope!.kind === "instance" && visit)
      for (const intent of ["take", "place"] as const) {
        const check = reader.stationContainerTransferCheck?.({
          ...{ containerId: root, intent, visit },
          actorId: cargoAccess.actorId,
        });
        if (check && !check.ok)
          fail(`${check.error.code}: ${check.error.message}`);
      }
    containers.push(...cs);
    items.push(...its);
  }

  const receiptId = JSON.stringify([
    cargoAccess.actorId,
    "liquid-transfer",
    args.operationId,
  ]);
  const requestKey = JSON.stringify([
    "scoped-liquid-transfer-v1",
    args.operationId,
    args.sourceContainerId,
    args.destinationContainerId,
    args.litres,
    args.expectedSourceRevision.toString(),
    args.expectedDestinationRevision.toString(),
    args.expectedCharacterRevision.toString(),
  ]);
  const prior = ctx.db.scopedInventoryReceipt.id.find(receiptId);
  if (prior) {
    if (prior.request !== requestKey)
      fail("replay-conflict: Operation ID was used for another request");
    return;
  }

  const containerMap = new Map(containers.map((c) => [c.id, c]));
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const srcPath = pathToRoot(
    args.sourceContainerId,
    containerMap,
    itemMap,
    character.pocketsId,
  );
  const dstPath = pathToRoot(
    args.destinationContainerId,
    containerMap,
    itemMap,
    character.pocketsId,
  );
  const src = srcPath[0]!;
  const dst = dstPath[0]!;
  if (
    src.revision !== args.expectedSourceRevision ||
    dst.revision !== args.expectedDestinationRevision ||
    character.revision !== args.expectedCharacterRevision
  )
    fail("revision-conflict: Inventory changed; refresh before retrying");

  let planned: ReturnType<typeof planLiquidTransfer>;
  try {
    planned = planLiquidTransfer(
      { items, containers },
      reader.definitions,
      reader.liquidDensity,
      character.pocketsId,
      character.carryLimitKg,
      args.sourceContainerId,
      args.destinationContainerId,
      args.litres,
    );
  } catch (error) {
    if (error instanceof SenderError) throw error;
    fail(error instanceof Error ? error.message : "Invalid liquid transfer");
  }

  const oldSrcRow = ctx.db.inventoryContainer.id.find(args.sourceContainerId);
  const oldDstRow = ctx.db.inventoryContainer.id.find(
    args.destinationContainerId,
  );
  const oldState = ctx.db.inventoryState.characterId.find(cargoAccess.actorId);
  if (!oldSrcRow || !oldDstRow || !oldState) fail("Inventory changed");

  ctx.db.inventoryContainer.id.update({
    ...oldSrcRow,
    amountLitres: planned.source.amountLitres,
    liquidType: planned.source.liquidType,
  });
  ctx.db.inventoryContainer.id.update({
    ...oldDstRow,
    amountLitres: planned.destination.amountLitres,
    liquidType: planned.destination.liquidType,
  });
  const touchedContainers = new Set<string>([
    ...srcPath.map((c) => c.id),
    ...dstPath.map((c) => c.id),
  ]);
  for (const cid of touchedContainers) {
    const scope = ctx.db.inventoryContainerScope.containerId.find(cid);
    if (!scope) fail("Inventory container changed");
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  }
  ctx.db.inventoryState.characterId.update({
    ...oldState,
    revision: oldState.revision + 1n,
  });
  writeScopedReceipt(ctx, {
    id: receiptId,
    actorId: cargoAccess.actorId,
    operationId: args.operationId,
    request: requestKey,
    itemId: "",
    sourceContainerId: args.sourceContainerId,
    destinationContainerId: args.destinationContainerId,
    resultingItemRevision: src.revision + 1n,
  });

  const affectedRoots = [...roots];
  assertCargoStackMass(ctx, affectedRoots);
  for (const id of affectedRoots) {
    const root = ctx.db.inventoryContainerScope.containerId.find(id);
    if (root?.rootKind === "instance")
      markShipFlightDirty(ctx, root.instanceId);
    if (root?.rootCharacterId)
      markCharacterFlightDirty(ctx, root.rootCharacterId);
  }
}
