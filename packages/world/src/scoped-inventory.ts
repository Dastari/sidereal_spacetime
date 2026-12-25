import {
  SCOPED_INVENTORY_LIMITS,
  checkScopedInventoryRootAccess,
  planScopedCargoEquip,
  planScopedInventoryTransfer,
  type InventoryActorAccess,
  type InventoryRootScope,
  type ScopedCharacterInventory,
  type ScopedContainer,
  type ScopedEquipIntent,
  type ScopedInventoryRejection,
  type ScopedItem,
  type ScopedTransferRequest,
  type TransferReceipt,
} from "@sidereal/sim/scoped-inventory";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import type {
  StationActorRole,
  StationAdmissionSource,
} from "@sidereal/sim/station-hosting";

type Point3 = readonly [number, number, number];
/** Read only from the authenticated actor and current accepted construction row. */
export interface CargoActor {
  id: string;
  principal: string;
  admitted: boolean;
  connected: boolean;
  shipId: string;
  localX: number;
  localY: number;
  supportedHeightM: number;
  supportedStanding: boolean;
}
export interface CargoVisit {
  characterId: string;
  visitId: string;
  instanceId: string;
  deckId: string;
}
export interface CargoInstance {
  id: string;
  ownerPrincipal: string;
  workspaceId: string;
  gameOwned?: boolean;
  revision: bigint;
}
/** A future crew admission adapter must mint this only alongside accepted physical
 * entry. Inventory capabilities alone cannot create this proof or a location. */
export interface AcceptedCrewVisit {
  visitId: string;
  characterId: string;
  instanceId: string;
  expiresMicros: bigint;
  revoked: boolean;
}
/** Server-derived station visitor admission for a hosted static non-flight station (#246). */
export interface AcceptedStationVisit {
  stationId: string;
  constructionInstanceId: string;
  visitId: string;
  characterId: string;
  role: StationActorRole;
  admittedVia: StationAdmissionSource;
}
export interface CargoGrant {
  principal: string;
  resourceId: string;
  capability: "instance.spawn" | "inventory.transfer";
  expiresMicros: bigint;
  revoked: boolean;
}
export interface CargoGeometry {
  instanceRevision: bigint;
  frame: DeckCollisionFrame;
  /** Server-qualified native standing support, when different from the nominal plane. */
  supportHeightAt?: (x: number, y: number) => number;
}
/** The ctx.db adapter must perform these indexed reads in the current reducer or
 * view transaction. No callback may resolve actor, position or grants from args. */
export interface CargoAccessReader {
  principal: string;
  nowMicros: bigint;
  actor(): CargoActor | undefined;
  visit(characterId: string): CargoVisit | undefined;
  instance(instanceId: string): CargoInstance | undefined;
  grants(principal: string): Iterable<CargoGrant>;
  /** Derived from durable gameplay binding and the accepted owner/deck/admission. */
  ownedGameVisit?(visit: CargoVisit): boolean;
  /** Derived from server-side station visitor admission for a hosted static non-flight station (#246). */
  acceptedStationVisit?(visit: CargoVisit): AcceptedStationVisit | undefined;
  /** Optional station container transfer policy check (blocks free take/place on read_only/purchase/lessee_only/staff_only). */
  stationContainerTransferCheck?(params: {
    containerId: string;
    intent: "take" | "place";
    actorId: string;
    visit: CargoVisit;
  }): ScopedInventoryRejection | { ok: true };
  /** Optional station container inspection visibility check (enforces room and locker/staff visibility). */
  stationContainerInspectCheck?(params: {
    containerId: string;
    actorId: string;
    visit: CargoVisit;
  }): boolean;
  acceptedCrewVisit(visitId: string): AcceptedCrewVisit | undefined;
  geometry(instanceId: string, deckId: string): CargoGeometry | undefined;
}
const reject = (
  code: ScopedInventoryRejection["error"]["code"],
  message: string,
): ScopedInventoryRejection => ({ ok: false, error: { code, message } });
function collect<T>(rows: Iterable<T>, limit: number): T[] | undefined {
  const result: T[] = [];
  for (const row of rows) {
    if (result.length === limit) return;
    result.push(row);
  }
  return result;
}
/** Current owner review policy retains its existing workspace instance.spawn
 * grant. Crew access additionally needs BOTH accepted entry and inventory grant.
 * There is deliberately no reducer here that fabricates crew visits. */
export function resolveCargoRight(reader: CargoAccessReader) {
  const actor = reader.actor();
  if (
    !actor?.admitted ||
    !actor.connected ||
    actor.principal !== reader.principal
  )
    return reject("not-admitted", "An admitted connected actor is required");
  const visit = reader.visit(actor.id);
  if (
    !visit ||
    visit.characterId !== actor.id ||
    actor.shipId !== visit.instanceId
  )
    return reject("wrong-instance", "Accepted construction entry is required");
  const instance = reader.instance(visit.instanceId);
  if (!instance) return reject("wrong-instance", "Instance unavailable");
  const gameOwned = reader.ownedGameVisit?.(visit) === true;
  const rawStationVisit = reader.acceptedStationVisit?.(visit);
  const stationVisit =
    rawStationVisit &&
    rawStationVisit.visitId === visit.visitId &&
    rawStationVisit.characterId === actor.id &&
    rawStationVisit.constructionInstanceId === instance.id
      ? rawStationVisit
      : undefined;
  const grants = collect(
    gameOwned || stationVisit ? [] : reader.grants(reader.principal),
    SCOPED_INVENTORY_LIMITS.grants,
  );
  if (!grants) return reject("budget", "Relevant grant budget exceeded");
  const active = grants.filter(
    (g) =>
      g.principal === reader.principal &&
      !g.revoked &&
      g.expiresMicros > reader.nowMicros,
  );
  const ownerGrant =
    !instance.gameOwned &&
    instance.ownerPrincipal === reader.principal &&
    active.find(
      (g) =>
        g.resourceId === instance.workspaceId &&
        g.capability === "instance.spawn",
    );
  const entry = reader.acceptedCrewVisit(visit.visitId);
  const crewGrant =
    entry &&
    !entry.revoked &&
    entry.expiresMicros > reader.nowMicros &&
    entry.visitId === visit.visitId &&
    entry.characterId === actor.id &&
    entry.instanceId === instance.id &&
    active.find(
      (g) =>
        g.resourceId === instance.id && g.capability === "inventory.transfer",
    );
  const grant = ownerGrant || crewGrant;
  if (!grant && !gameOwned && !stationVisit)
    return reject(
      "grant-denied",
      "Current review or accepted crew access required",
    );
  return { actor, visit, instance, gameOwned, stationVisit, grant };
}
/** Which crates of the viewer's deck they may look into once they stand beside one, or undefined
 * for none. Does not read the position, so a view on it does not run at every step. */
export function inspectableCargo(
  reader: CargoInventoryReader,
): ((rootContainerId: string) => boolean) | undefined {
  const right = resolveCargoRight(reader);
  if ("ok" in right) return;
  const { actor, visit } = right;
  return (containerId) =>
    reader.stationContainerInspectCheck?.({
      containerId,
      actorId: actor.id,
      visit,
    }) !== false;
}
/** The right to the cargo, and a body that stands where it can use it. */
export function resolveCargoAccess(
  reader: CargoAccessReader,
): InventoryActorAccess | ScopedInventoryRejection {
  const right = resolveCargoRight(reader);
  if ("ok" in right) return right;
  const { actor, visit, instance, gameOwned, stationVisit, grant } = right;
  if (!actor.supportedStanding)
    return reject("unsupported-pose", "Supported standing pose required");
  const geometry = reader.geometry(instance.id, visit.deckId);
  if (
    !geometry ||
    geometry.instanceRevision !== instance.revision ||
    geometry.frame.shipId !== instance.id ||
    geometry.frame.deckId !== visit.deckId
  )
    return reject(
      "geometry-stale",
      "Current qualified collision frame required",
    );
  if (
    ![actor.localX, actor.localY, actor.supportedHeightM].every(
      Number.isFinite,
    ) ||
    Math.abs(
      actor.supportedHeightM -
        (geometry.supportHeightAt?.(actor.localX, actor.localY) ??
          geometry.frame.elevationM),
    ) > 0.05 ||
    !canOccupyDeck(
      geometry.frame,
      {
        shipId: instance.id,
        deckId: visit.deckId,
        position: [actor.localX, actor.localY],
      },
      0.3,
    )
  )
    return reject(
      "unsupported-pose",
      "Actor must stand on qualified free floor",
    );
  return {
    actorId: actor.id,
    admitted: true,
    connected: true,
    supportedStanding: true,
    instanceId: instance.id,
    deckId: visit.deckId,
    instanceRevision: instance.revision,
    interactionPointM: [actor.localX, actor.localY, actor.supportedHeightM],
    nowMicros: reader.nowMicros,
    ownedGameVisit: gameOwned,
    grants: grant
      ? [
          {
            actorId: actor.id,
            instanceId: instance.id,
            capability: "inventory.transfer",
            expiresMicros: grant.expiresMicros,
            revoked: false,
          },
        ]
      : stationVisit
        ? [
            {
              actorId: actor.id,
              instanceId: instance.id,
              capability: "inventory.transfer",
              expiresMicros: reader.nowMicros + 1_000_000n,
              revoked: false,
            },
          ]
        : [],
    geometry,
  };
}
/** Qualify an authored approach point against real floor support and current
 * object/wall collision; visual centers and placement origins are not sockets. */
export function qualifyCargoAccessPoint(
  scope: Extract<InventoryRootScope, { kind: "instance" }>,
  geometry: CargoGeometry,
): boolean {
  const p: Point3 = scope.accessPointM;
  return (
    scope.instanceRevision === geometry.instanceRevision &&
    p.every(Number.isFinite) &&
    geometry.frame.shipId === scope.instanceId &&
    geometry.frame.deckId === scope.deckId &&
    Math.abs(
      p[2] -
        (geometry.supportHeightAt?.(p[0], p[1]) ?? geometry.frame.elevationM),
    ) <= 0.05 &&
    canOccupyDeck(
      geometry.frame,
      {
        shipId: scope.instanceId,
        deckId: scope.deckId,
        position: [p[0], p[1]],
      },
      0.3,
    )
  );
}

/** All methods run synchronously in ONE enclosing SpacetimeDB reducer. Adapters
 * must update original payload + revision sidecar together. No partial-write
 * catch, deferred commit, UUID allocation, or client-submitted plans. */
export interface CargoInventoryReader extends CargoAccessReader {
  characterInventory(characterId: string): ScopedCharacterInventory | undefined;
  rootForContainer(containerId: string): string | undefined;
  containersForRoot(rootContainerId: string): Iterable<ScopedContainer>;
  itemsForRoot(rootContainerId: string): Iterable<ScopedItem>;
  receipt(actorId: string, operationId: string): TransferReceipt | undefined;
  definitions: Parameters<typeof planScopedInventoryTransfer>[3];
  liquidDensity: Parameters<typeof planScopedInventoryTransfer>[4];
}

export interface CargoRepository extends CargoInventoryReader {
  writeItem(item: ScopedItem): void;
  /** Rounds that go into a magazine or out of it (`stack-move.ts`). */
  newItemId?(): string;
  /** After the rows of `writeItem`: a part with a place of its own, or a stack that is gone. */
  writeStack?(change: {
    fromId: string;
    inserted: readonly ScopedItem[];
    mergedInto?: string;
    removed: boolean;
  }): void;
  writeContainer(container: ScopedContainer): void;
  writeCharacter(character: ScopedCharacterInventory): void;
  /** Updates descendant membership sidecars and legacy character compatibility
   * indices without replacing payload/energy rows or changing physical nesting. */
  writeRootMembership(
    itemIds: readonly string[],
    containerIds: readonly string[],
    rootContainerId: string,
    scope: InventoryRootScope,
  ): void;
  clearHotbar(characterId: string, itemIds: readonly string[]): void;
  clearAim(characterId: string): void;
  insertReceipt(receipt: TransferReceipt): void;
}
export type CargoTransferResult =
  | ScopedInventoryRejection
  | { ok: true; replay: boolean; receipt: TransferReceipt };

export function transferScopedCargo(
  repo: CargoRepository,
  request: ScopedTransferRequest,
): CargoTransferResult {
  const access = resolveCargoAccess(repo);
  if ("ok" in access) return access;
  const visit = repo.visit(access.actorId);
  const character = repo.characterInventory(access.actorId);
  if (!character || character.characterId !== access.actorId)
    return reject("invalid-state", "Character inventory unavailable");
  const sourceRootId = repo.rootForContainer(request.sourceContainerId);
  const destinationRootId = repo.rootForContainer(
    request.destinationContainerId,
  );
  const pocketsRootId = repo.rootForContainer(character.pocketsId);
  if (!pocketsRootId || !sourceRootId || !destinationRootId)
    return reject("missing-container", "Container unavailable");
  const roots = new Set<string>([
    pocketsRootId,
    sourceRootId,
    destinationRootId,
  ]);
  const containers: ScopedContainer[] = [],
    items: ScopedItem[] = [];
  const rootRows = new Map<string, ScopedContainer>();
  for (const root of roots) {
    const cs = collect(
      repo.containersForRoot(root),
      SCOPED_INVENTORY_LIMITS.containers - containers.length,
    );
    const its = collect(
      repo.itemsForRoot(root),
      SCOPED_INVENTORY_LIMITS.items - items.length,
    );
    if (!cs || !its)
      return reject("budget", "Complete inventory tree exceeds work budget");
    const rootRow = cs.find((c) => c.id === root && !c.parentItemId && c.scope);
    if (!rootRow)
      return reject("invalid-state", "Root membership is inconsistent");
    if (
      rootRow.scope!.kind === "instance" &&
      !qualifyCargoAccessPoint(
        rootRow.scope! as Extract<InventoryRootScope, { kind: "instance" }>,
        access.geometry!,
      )
    )
      return reject(
        "geometry-stale",
        "Container approach point is not qualified free floor",
      );
    rootRows.set(root, rootRow);
    containers.push(...cs);
    items.push(...its);
  }
  if (repo.stationContainerTransferCheck && visit) {
    const sourceRoot = rootRows.get(sourceRootId);
    if (sourceRoot?.scope?.kind === "instance") {
      const check = repo.stationContainerTransferCheck({
        containerId: sourceRootId,
        intent: "take",
        actorId: access.actorId,
        visit,
      });
      if (!check.ok) return check;
    }
    const destinationRoot = rootRows.get(destinationRootId);
    if (destinationRoot?.scope?.kind === "instance") {
      const check = repo.stationContainerTransferCheck({
        containerId: destinationRootId,
        intent: "place",
        actorId: access.actorId,
        visit,
      });
      if (!check.ok) return check;
    }
  }
  const receipt = repo.receipt(access.actorId, request.operationId);
  const plan = planScopedInventoryTransfer(
    {
      character,
      containers,
      items,
      receipts: receipt ? [receipt] : [],
      newItemId: repo.newItemId?.(),
    },
    request,
    access,
    repo.definitions,
    repo.liquidDensity,
  );
  if (!plan.ok) return plan;
  if (plan.replay) return { ok: true, replay: true, receipt: plan.receipt };
  for (const row of plan.itemUpdates) repo.writeItem(row);
  if (plan.itemInserts)
    repo.writeStack?.({
      fromId: request.itemId,
      inserted: plan.itemInserts,
      mergedInto: plan.mergedInto,
      removed: !!plan.itemRemovals?.length,
    });
  for (const row of plan.containerUpdates) repo.writeContainer(row);
  if (plan.characterUpdate) repo.writeCharacter(plan.characterUpdate);
  repo.writeRootMembership(
    plan.movedItemIds,
    plan.movedContainerIds,
    destinationRootId,
    plan.destinationRoot,
  );
  if (plan.clearHotbarItemIds.length)
    repo.clearHotbar(access.actorId, plan.clearHotbarItemIds);
  if (plan.clearCombatAim) repo.clearAim(access.actorId);
  repo.insertReceipt(plan.receipt);
  return { ok: true, replay: false, receipt: plan.receipt };
}

export type CargoEquipResult =
  | ScopedInventoryRejection
  | {
      ok: true;
      replay: boolean;
      receipt: TransferReceipt;
      equippedSlot: string;
    };

/**
 * Atomic single-transaction equip/swap from a reachable ship/instance cargo container
 * directly into the actor's equipment slot. Rejects impossible swaps with zero writes.
 */
export function equipScopedCargo(
  repo: CargoRepository,
  request: ScopedEquipIntent,
): CargoEquipResult {
  const access = resolveCargoAccess(repo);
  if ("ok" in access) return access;
  const visit = repo.visit(access.actorId);
  const character = repo.characterInventory(access.actorId);
  if (!character || character.characterId !== access.actorId)
    return reject("invalid-state", "Character inventory unavailable");
  const sourceRoot = repo.rootForContainer(request.sourceContainerId);
  const pocketsRoot = repo.rootForContainer(character.pocketsId);
  if (!sourceRoot || !pocketsRoot)
    return reject("missing-container", "Container unavailable");
  const roots = new Set<string>([pocketsRoot, sourceRoot]);
  const containers: ScopedContainer[] = [],
    items: ScopedItem[] = [];
  let sourceRootRow: ScopedContainer | undefined;
  for (const root of roots) {
    const cs = collect(
      repo.containersForRoot(root),
      SCOPED_INVENTORY_LIMITS.containers - containers.length,
    );
    const its = collect(
      repo.itemsForRoot(root),
      SCOPED_INVENTORY_LIMITS.items - items.length,
    );
    if (!cs || !its)
      return reject("budget", "Complete inventory tree exceeds work budget");
    const rootRow = cs.find((c) => c.id === root && !c.parentItemId && c.scope);
    if (!rootRow)
      return reject("invalid-state", "Root membership is inconsistent");
    if (
      rootRow.scope!.kind === "instance" &&
      !qualifyCargoAccessPoint(
        rootRow.scope! as Extract<InventoryRootScope, { kind: "instance" }>,
        access.geometry!,
      )
    )
      return reject(
        "geometry-stale",
        "Container approach point is not qualified free floor",
      );
    if (
      "exchangeSuit" in request &&
      root === sourceRoot &&
      root !== pocketsRoot &&
      !validInspectedTree(root, cs, its)
    )
      return reject("invalid-state", "Display membership is inconsistent");
    if (root === sourceRoot) sourceRootRow = rootRow;
    containers.push(...cs);
    items.push(...its);
  }
  if (
    repo.stationContainerTransferCheck &&
    visit &&
    sourceRootRow?.scope?.kind === "instance"
  ) {
    const intents =
      "exchangeSuit" in request
        ? (["take", "place"] as const)
        : (["take"] as const);
    for (const intent of intents) {
      const check = repo.stationContainerTransferCheck({
        containerId: sourceRoot,
        intent,
        actorId: access.actorId,
        visit,
      });
      if (!check.ok) return check;
    }
  }
  const receipt = repo.receipt(access.actorId, request.operationId);
  const plan = planScopedCargoEquip(
    { character, containers, items, receipts: receipt ? [receipt] : [] },
    request,
    access,
    repo.definitions,
    repo.liquidDensity,
  );
  if (!plan.ok) return plan;
  if (plan.replay)
    return { ok: true, replay: true, receipt: plan.receipt, equippedSlot: "" };
  for (const row of plan.itemUpdates) repo.writeItem(row);
  for (const row of plan.containerUpdates) repo.writeContainer(row);
  if (plan.characterUpdate) repo.writeCharacter(plan.characterUpdate);
  if (plan.equippedItemIds.length || plan.equippedContainerIds.length)
    repo.writeRootMembership(
      plan.equippedItemIds,
      plan.equippedContainerIds,
      pocketsRoot,
      plan.characterRoot,
    );
  if (
    plan.displacedToSourceItemIds.length ||
    plan.displacedToSourceContainerIds.length
  )
    repo.writeRootMembership(
      plan.displacedToSourceItemIds,
      plan.displacedToSourceContainerIds,
      sourceRoot,
      plan.sourceRoot,
    );
  if (plan.clearHotbarItemIds.length)
    repo.clearHotbar(access.actorId, plan.clearHotbarItemIds);
  if (plan.clearCombatAim) repo.clearAim(access.actorId);
  repo.insertReceipt(plan.receipt);
  return {
    ok: true,
    replay: false,
    receipt: plan.receipt,
    equippedSlot: plan.equippedSlot,
  };
}

/** Minimal keyed projections, deliberately excluding root owner/visit/grants,
 * private instance document, weapon resources, and containers beyond reach.
 * Caller wraps this in the normal gameView admission gate. This exact-root
 * helper can be driven by a private inspected-target row; not client SQL auth. */
const projectCargoContainer = (
  c: ScopedContainer,
): CargoContainerProjection => ({
  id: c.id,
  parentItemId: c.parentItemId,
  kind: c.kind,
  width: c.width,
  height: c.height,
  maxMassKg: c.maxMassKg,
  revision: c.revision,
  capacityLitres: c.capacityLitres,
  amountLitres: c.amountLitres,
  liquidType: c.liquidType,
  name: c.name ?? "Cargo container",
  placedObjectId: c.scope?.kind === "instance" ? c.scope.placedObjectId : "",
});

/**
 * Project reachable containers for a spatially verified root without reading item rows when the
 * root has no nested containers (#758). Nested containers still validate their parent chain via
 * `validInspectedTree`.
 */
export function inspectSpatiallyVerifiedCargoContainers(
  repo: CargoInventoryReader,
  rootContainerId: string,
  right: Exclude<
    ReturnType<typeof resolveCargoRight>,
    ScopedInventoryRejection
  >,
): CargoContainerProjection[] {
  if (repo.rootForContainer(rootContainerId) !== rootContainerId) return [];
  const { actor, visit, instance } = right;
  if (
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: actor.id,
      visit,
    })
  )
    return [];
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return [];
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    root.scope.instanceId !== visit.instanceId ||
    root.scope.deckId !== visit.deckId ||
    root.scope.instanceRevision !== instance.revision
  )
    return [];
  if (containers.every((c) => c.lifecycle === "active" && !c.parentItemId)) {
    return containers.map(projectCargoContainer);
  }
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return [];
  return containers.map(projectCargoContainer);
}

/**
 * Project reachable containers for an uncached candidate root without reading item rows when the
 * root has no nested containers (#758).
 */
export function inspectScopedCargoContainers(
  repo: CargoInventoryReader,
  rootContainerId: string,
  access = resolveCargoAccess(repo),
): CargoContainerProjection[] {
  if (
    "ok" in access ||
    repo.rootForContainer(rootContainerId) !== rootContainerId
  )
    return [];
  const visit = repo.visit(access.actorId);
  if (
    visit &&
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: access.actorId,
      visit,
    })
  )
    return [];
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return [];
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    !checkScopedInventoryRootAccess(root.scope, access).ok ||
    !qualifyCargoAccessPoint(root.scope, access.geometry!)
  )
    return [];
  if (containers.every((c) => c.lifecycle === "active" && !c.parentItemId)) {
    return containers.map(projectCargoContainer);
  }
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return [];
  return containers.map(projectCargoContainer);
}

/**
 * Project a root container whose spatial reach and access-point qualification were already verified
 * for the current deck/door/crate stamp (#758). Ownership, grants, station inspect policies, active
 * lifecycle, instance/deck/revision binding, and tree integrity are still checked live.
 */
export function inspectSpatiallyVerifiedCargo(
  repo: CargoInventoryReader,
  rootContainerId: string,
  right: Exclude<
    ReturnType<typeof resolveCargoRight>,
    ScopedInventoryRejection
  >,
) {
  const empty = {
    containers: [] as CargoContainerProjection[],
    items: [] as CargoItemProjection[],
  };
  if (repo.rootForContainer(rootContainerId) !== rootContainerId) return empty;
  const { actor, visit, instance } = right;
  if (
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: actor.id,
      visit,
    })
  )
    return empty;
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return empty;
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    root.scope.instanceId !== visit.instanceId ||
    root.scope.deckId !== visit.deckId ||
    root.scope.instanceRevision !== instance.revision
  )
    return empty;
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return empty;
  return {
    containers: containers.map((c): CargoContainerProjection => ({
      id: c.id,
      parentItemId: c.parentItemId,
      kind: c.kind,
      width: c.width,
      height: c.height,
      maxMassKg: c.maxMassKg,
      revision: c.revision,
      capacityLitres: c.capacityLitres,
      amountLitres: c.amountLitres,
      liquidType: c.liquidType,
      name: c.name ?? "Cargo container",
      placedObjectId:
        c.scope?.kind === "instance" ? c.scope.placedObjectId : "",
    })),
    items: items.map(
      ({
        id,
        definitionId,
        containerId,
        x,
        y,
        rotated,
        quantity,
        revision,
      }): CargoItemProjection => ({
        id,
        definitionId,
        containerId,
        x,
        y,
        rotated,
        quantity: quantity ?? 1,
        revision,
      }),
    ),
  };
}
/**
 * Policy-backed container IDs for a spatially verified root (#758). Runs the same ownership,
 * grant, station-inspect, lifecycle, deck and revision checks as `inspectSpatiallyVerifiedCargo`,
 * without reading item rows when only the root container carries a slot policy. Nested containers
 * still validate their parent chain through `validInspectedTree`.
 */
export function inspectSpatiallyVerifiedCargoPolicyContainerIds(
  repo: CargoInventoryReader,
  rootContainerId: string,
  right: Exclude<
    ReturnType<typeof resolveCargoRight>,
    ScopedInventoryRejection
  >,
  hasPolicy: (containerId: string) => boolean,
): string[] {
  if (repo.rootForContainer(rootContainerId) !== rootContainerId) return [];
  const { actor, visit, instance } = right;
  if (
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: actor.id,
      visit,
    })
  )
    return [];
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return [];
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    root.scope.instanceId !== visit.instanceId ||
    root.scope.deckId !== visit.deckId ||
    root.scope.instanceRevision !== instance.revision
  )
    return [];
  const policyIds = containers
    .filter((c) => c.lifecycle === "active" && hasPolicy(c.id))
    .map((c) => c.id);
  if (!policyIds.length) return [];
  if (policyIds.every((id) => id === rootContainerId)) return policyIds;
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return [];
  return policyIds;
}

/**
 * Policy-backed container IDs for an uncached candidate root (#758). Runs the same access and
 * spatial qualification checks as `inspectScopedCargo`, without reading item rows when only the
 * root container carries a slot policy.
 */
export function inspectScopedCargoPolicyContainerIds(
  repo: CargoInventoryReader,
  rootContainerId: string,
  hasPolicy: (containerId: string) => boolean,
  access = resolveCargoAccess(repo),
): string[] {
  if (
    "ok" in access ||
    repo.rootForContainer(rootContainerId) !== rootContainerId
  )
    return [];
  const visit = repo.visit(access.actorId);
  if (
    visit &&
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: access.actorId,
      visit,
    })
  )
    return [];
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return [];
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    !checkScopedInventoryRootAccess(root.scope, access).ok ||
    !qualifyCargoAccessPoint(root.scope, access.geometry!)
  )
    return [];
  const policyIds = containers
    .filter((c) => c.lifecycle === "active" && hasPolicy(c.id))
    .map((c) => c.id);
  if (!policyIds.length) return [];
  if (policyIds.every((id) => id === rootContainerId)) return policyIds;
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return [];
  return policyIds;
}

export function inspectScopedCargo(
  repo: CargoInventoryReader,
  rootContainerId: string,
  /** The same for every root of one read, so a caller with many roots resolves it once. */
  access = resolveCargoAccess(repo),
) {
  const empty = {
    containers: [] as CargoContainerProjection[],
    items: [] as CargoItemProjection[],
  };
  if (
    "ok" in access ||
    repo.rootForContainer(rootContainerId) !== rootContainerId
  )
    return empty;
  const visit = repo.visit(access.actorId);
  if (
    visit &&
    repo.stationContainerInspectCheck &&
    !repo.stationContainerInspectCheck({
      containerId: rootContainerId,
      actorId: access.actorId,
      visit,
    })
  )
    return empty;
  const containers = collect(
    repo.containersForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.containers,
  );
  if (!containers) return empty;
  const root = containers.find(
    (c) => c.id === rootContainerId && !c.parentItemId,
  );
  if (
    root?.scope?.kind !== "instance" ||
    root.lifecycle !== "active" ||
    !checkScopedInventoryRootAccess(root.scope, access).ok ||
    !qualifyCargoAccessPoint(root.scope, access.geometry!)
  )
    return empty;
  const items = collect(
    repo.itemsForRoot(rootContainerId),
    SCOPED_INVENTORY_LIMITS.items,
  );
  if (!items || !validInspectedTree(rootContainerId, containers, items))
    return empty;
  return {
    containers: containers.map((c): CargoContainerProjection => ({
      id: c.id,
      parentItemId: c.parentItemId,
      kind: c.kind,
      width: c.width,
      height: c.height,
      maxMassKg: c.maxMassKg,
      revision: c.revision,
      capacityLitres: c.capacityLitres,
      amountLitres: c.amountLitres,
      liquidType: c.liquidType,
      name: c.name ?? "Cargo container",
      placedObjectId:
        c.scope?.kind === "instance" ? c.scope.placedObjectId : "",
    })),
    items: items.map(
      ({
        id,
        definitionId,
        containerId,
        x,
        y,
        rotated,
        quantity,
        revision,
      }): CargoItemProjection => ({
        id,
        definitionId,
        containerId,
        x,
        y,
        rotated,
        quantity: quantity ?? 1,
        revision,
      }),
    ),
  };
}
export interface CargoContainerProjection {
  name: string;
  placedObjectId: string;
  capacityLitres: number;
  amountLitres: number;
  liquidType: string;
  id: string;
  parentItemId: string;
  kind: string;
  width: number;
  height: number;
  maxMassKg: number;
  revision: bigint;
}
export interface CargoItemProjection {
  id: string;
  definitionId: string;
  containerId: string;
  x: number;
  y: number;
  rotated: boolean;
  quantity: number;
  revision: bigint;
}

/** Fail closed on an incomplete/stale membership migration; never expose another
 * carried tree merely because one sidecar points at a reachable root. */
function validInspectedTree(
  rootId: string,
  containers: readonly ScopedContainer[],
  items: readonly ScopedItem[],
): boolean {
  const cs = new Map(containers.map((c) => [c.id, c])),
    its = new Map(items.map((i) => [i.id, i]));
  if (cs.size !== containers.length || its.size !== items.length) return false;
  for (const container of containers) {
    if (container.lifecycle !== "active") return false;
    const seen = new Set<string>();
    let current: ScopedContainer | undefined = container;
    while (current && current.id !== rootId) {
      if (
        seen.has(current.id) ||
        seen.size >= SCOPED_INVENTORY_LIMITS.depth ||
        current.scope ||
        !current.parentItemId
      )
        return false;
      seen.add(current.id);
      const parent = its.get(current.parentItemId);
      current = parent && cs.get(parent.containerId);
    }
    if (!current || current.parentItemId) return false;
  }
  return items.every(
    (item) =>
      !item.equipmentSlot &&
      !item.equippedByCharacterId &&
      cs.has(item.containerId),
  );
}
