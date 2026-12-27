import {
  definitionResolver,
  automaticStorage,
  CARRY_LIMIT,
  firstInventoryPlacement,
  PAYLOAD_LIMIT,
  validateInventory,
  INVENTORY_LIMITS,
  type GridContainer,
  type GridDefinition,
  type GridDefinitions,
  type DefinitionResolver,
  type GridItem,
} from "./inventory";
import {
  checkDefinitionCompatibleWithSlot,
  fitDefinitionInSlot,
  isSuitLockerKind,
  planSlotPolicyStock,
  placeRefusal,
  validateContainerAgainstSlotPolicy,
  type ContainerSlotPolicy,
} from "./inventory-slot-policy";
import { planBackpackEquip } from "./backpack-swap";
import { afterStackMove, planStackMove } from "./stack-move";
import {
  deckLineOfSight,
  type DeckCollisionFrame,
} from "./construction-collision";
import { inside } from "./layout-geometry";

/** First shared-storage slice: complete bounded working set, never truncated.
 * The authority adapter supplies carried inventory + complete selected root trees. */
export const SCOPED_INVENTORY_LIMITS = Object.freeze({
  ...INVENTORY_LIMITS,
  // One for each item when every item names its own pinned definition.
  definitions: INVENTORY_LIMITS.items,
  grants: 64,
  receipts: 256,
  depth: 6,
  reachM: 1.8,
});
type Point3 = readonly [number, number, number];
export type InventoryRootScope =
  | { kind: "character"; characterId: string }
  | {
      kind: "instance";
      instanceId: string;
      deckId: string;
      placedObjectId: string;
      instanceRevision: bigint;
      accessPointM: Point3;
    };
export interface ScopedContainer extends GridContainer {
  name?: string;
  revision: bigint;
  /** Root-only ownership. Nested contents follow the actual containment tree. */
  scope?: InventoryRootScope;
  lifecycle: "active" | "removed";
  /** Optional server-authoritative slot compatibility and capacity policy (#244 Phase 1). */
  slotPolicy?: ContainerSlotPolicy;
}
export interface ScopedItem extends GridItem {
  revision: bigint;
  equippedByCharacterId?: string;
}
export interface ScopedCharacterInventory {
  characterId: string;
  pocketsId: string;
  revision: bigint;
  carryLimitKg: number;
}
export interface TransferReceipt {
  actorId: string;
  operationId: string;
  request: string;
  itemId: string;
  sourceContainerId: string;
  destinationContainerId: string;
  resultingItemRevision: bigint;
}
export interface ScopedInventoryState {
  items: readonly ScopedItem[];
  containers: readonly ScopedContainer[];
  character: ScopedCharacterInventory;
  /** Actor-scoped durable receipts, or an exact indexed receipt lookup. */
  receipts: readonly TransferReceipt[];
  /** From the server, for the part of a stack that goes into a magazine or out of it. */
  newItemId?: string;
}
/** These are server-resolved facts, NEVER fields copied from the move request.
 * This slice uses an explicit inventory grant; owning a ship or room label is
 * not a substitute. The compiler frame includes current closed doors. */
export interface InventoryActorAccess {
  actorId: string;
  admitted: boolean;
  connected: boolean;
  supportedStanding: boolean;
  instanceId: string;
  deckId: string;
  instanceRevision: bigint;
  interactionPointM: Point3;
  nowMicros: bigint;
  /** Current exact game-owned binding, resolved only by server access adapter. */
  ownedGameVisit?: boolean;
  grants: readonly {
    actorId: string;
    instanceId: string;
    capability: "inventory.transfer";
    expiresMicros: bigint;
    revoked: boolean;
  }[];
  geometry?: { instanceRevision: bigint; frame: DeckCollisionFrame };
}
export interface ScopedTransferRequest {
  operationId: string;
  itemId: string;
  expectedItemRevision: bigint;
  sourceContainerId: string;
  expectedSourceRevision: bigint;
  destinationContainerId: string;
  expectedDestinationRevision: bigint;
  expectedCharacterRevision: bigint;
  x: number;
  y: number;
  rotated: boolean;
}
export interface ScopedEquipRequest {
  operationId: string;
  itemId: string;
  expectedItemRevision: bigint;
  sourceContainerId: string;
  expectedSourceRevision: bigint;
  expectedCharacterRevision: bigint;
}
export type SuitLockerRequest = Omit<
  ScopedEquipRequest,
  "itemId" | "expectedItemRevision"
>;
/** The exchange discriminator is set by the dedicated server reducer. */
export type ScopedEquipIntent =
  ScopedEquipRequest | (SuitLockerRequest & { exchangeSuit: true });
export type ScopedInventoryErrorCode =
  | "invalid-request"
  | "invalid-state"
  | "budget"
  | "not-admitted"
  | "unsupported-pose"
  | "missing-item"
  | "missing-container"
  | "removed-container"
  | "wrong-owner"
  | "wrong-instance"
  | "wrong-deck"
  | "grant-denied"
  | "geometry-stale"
  | "out-of-reach"
  | "line-of-sight"
  | "liquid-container"
  | "revision-conflict"
  | "replay-conflict"
  | "inventory-invalid"
  | "slot-incompatible"
  | "slot-capacity";
export interface ScopedInventoryRejection {
  ok: false;
  error: { code: ScopedInventoryErrorCode; message: string };
}
export interface ScopedTransferPlan {
  ok: true;
  replay: boolean;
  receipt: TransferReceipt;
  /** Write these changes + the receipt in ONE authoritative transaction. */
  itemUpdates: readonly ScopedItem[];
  /** Part of a stack got its own place, and a stack that was put to another one is gone. */
  itemInserts?: readonly ScopedItem[];
  itemRemovals?: readonly string[];
  /** The stack that the moved rounds were put to. */
  mergedInto?: string;
  containerUpdates: readonly ScopedContainer[];
  characterUpdate?: ScopedCharacterInventory;
  /** Descendant identity list for adapter scope-index maintenance, not new IDs. */
  movedItemIds: readonly string[];
  movedContainerIds: readonly string[];
  clearHotbarItemIds: readonly string[];
  clearCombatAim: boolean;
  destinationRoot: InventoryRootScope;
}
export interface ScopedEquipPlan {
  ok: true;
  replay: boolean;
  receipt: TransferReceipt;
  /** Write these changes + the receipt in ONE authoritative transaction. */
  itemUpdates: readonly ScopedItem[];
  containerUpdates: readonly ScopedContainer[];
  characterUpdate?: ScopedCharacterInventory;
  /** Incoming equipped item + post-swap nested subtree belonging to character root. */
  equippedItemIds: readonly string[];
  equippedContainerIds: readonly string[];
  /** Previously equipped item + post-swap nested subtree displaced back into source cargo root (empty if none or stowed carried). */
  displacedToSourceItemIds: readonly string[];
  displacedToSourceContainerIds: readonly string[];
  clearHotbarItemIds: readonly string[];
  clearCombatAim: boolean;
  characterRoot: InventoryRootScope;
  sourceRoot: InventoryRootScope;
  /** Resolved body slot, "suit" for an outfit exchange, or empty on replay. */
  equippedSlot: string;
}
class Reject extends Error {
  constructor(
    readonly code: ScopedInventoryErrorCode,
    message: string,
  ) {
    super(message);
  }
}
function demand(
  value: unknown,
  code: ScopedInventoryErrorCode,
  message: string,
): asserts value {
  if (!value) throw new Reject(code, message);
}
const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128;
const validRevision = (value: unknown): value is bigint =>
  typeof value === "bigint" && value >= 1n && value < (1n << 64n) - 1n;
const point = (p: Point3) =>
  p.length === 3 && p.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6);
const requestKey = (r: ScopedTransferRequest) =>
  JSON.stringify([
    "scoped-inventory-transfer-v1",
    r.operationId,
    r.itemId,
    String(r.expectedItemRevision),
    r.sourceContainerId,
    String(r.expectedSourceRevision),
    r.destinationContainerId,
    String(r.expectedDestinationRevision),
    String(r.expectedCharacterRevision),
    r.x,
    r.y,
    r.rotated,
  ]);

/** Closed segment intersection, including touching/collinear blocker edges. */
function edgesMeet(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
) {
  const cross = (
    p: readonly number[],
    q: readonly number[],
    r: readonly number[],
  ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const on = (
    p: readonly number[],
    q: readonly number[],
    r: readonly number[],
  ) =>
    Math.abs(cross(p, q, r)) <= 1e-9 &&
    r[0] >= Math.min(p[0], q[0]) - 1e-9 &&
    r[0] <= Math.max(p[0], q[0]) + 1e-9 &&
    r[1] >= Math.min(p[1], q[1]) - 1e-9 &&
    r[1] <= Math.max(p[1], q[1]) + 1e-9;
  return (
    (cross(a, b, c) * cross(a, b, d) < 0 &&
      cross(c, d, a) * cross(c, d, b) < 0) ||
    on(a, b, c) ||
    on(a, b, d) ||
    on(c, d, a) ||
    on(c, d, b)
  );
}
function canSee(frame: DeckCollisionFrame, from: Point3, to: Point3) {
  const a: [number, number] = [from[0], from[1]],
    b: [number, number] = [to[0], to[1]];
  if (
    !deckLineOfSight(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: a },
      { shipId: frame.shipId, deckId: frame.deckId, position: b },
    )
  )
    return false;
  // Structural LOS already handles wall thickness. It only tests obstacle
  // endpoints, so explicitly reject crossing a placed-object footprint as well.
  return !frame.obstacles.some(
    (o) =>
      inside(a, o.vertices) ||
      inside(b, o.vertices) ||
      o.vertices.some((v, i) =>
        edgesMeet(a, b, v, o.vertices[(i + 1) % o.vertices.length]),
      ),
  );
}
function rootAccess(scope: InventoryRootScope, access: InventoryActorAccess) {
  if (scope.kind === "character") {
    demand(
      scope.characterId === access.actorId,
      "wrong-owner",
      "Carried storage belongs to another character",
    );
    return;
  }
  demand(
    scope.instanceId === access.instanceId,
    "wrong-instance",
    "Container is in another instance",
  );
  demand(
    scope.deckId === access.deckId,
    "wrong-deck",
    "Container is on another deck",
  );
  demand(
    access.ownedGameVisit === true ||
      access.grants.some(
        (g) =>
          g.actorId === access.actorId &&
          g.instanceId === scope.instanceId &&
          g.capability === "inventory.transfer" &&
          !g.revoked &&
          g.expiresMicros > access.nowMicros,
      ),
    "grant-denied",
    "Current instance inventory grant required",
  );
  const geometry = access.geometry;
  demand(
    geometry &&
      geometry.instanceRevision === access.instanceRevision &&
      scope.instanceRevision === access.instanceRevision &&
      geometry.frame.shipId === scope.instanceId &&
      geometry.frame.deckId === scope.deckId,
    "geometry-stale",
    "Current authoritative deck geometry required",
  );
  demand(
    point(scope.accessPointM) && point(access.interactionPointM),
    "invalid-state",
    "Invalid inventory access point",
  );
  demand(
    Math.hypot(
      ...scope.accessPointM.map((v, i) => v - access.interactionPointM[i]),
    ) <= SCOPED_INVENTORY_LIMITS.reachM,
    "out-of-reach",
    "Move within reach of the container access point",
  );
  demand(
    canSee(geometry.frame, access.interactionPointM, scope.accessPointM),
    "line-of-sight",
    "Container access is obstructed",
  );
}

/** Shared view/reducer root gate. Views must resolve these same server facts;
 * subscription filters and selection do not authorize contents. */
export function checkScopedInventoryRootAccess(
  scope: InventoryRootScope,
  access: InventoryActorAccess,
): { ok: true } | ScopedInventoryRejection {
  try {
    demand(
      access.admitted && access.connected,
      "not-admitted",
      "Current admitted character required",
    );
    demand(
      access.supportedStanding,
      "unsupported-pose",
      "Supported standing pose required",
    );
    demand(
      typeof access.nowMicros === "bigint" &&
        access.nowMicros >= 0n &&
        point(access.interactionPointM),
      "invalid-state",
      "Invalid authoritative access state",
    );
    demand(
      access.grants.length <= SCOPED_INVENTORY_LIMITS.grants,
      "budget",
      "Relevant grant budget exceeded",
    );
    rootAccess(scope, access);
    return { ok: true };
  } catch (error) {
    if (error instanceof Reject)
      return { ok: false, error: { code: error.code, message: error.message } };
    throw error;
  }
}

/** Pure validated transaction plan. Reads/authorization precede receipt replay;
 * stale grants/deck/LOS cannot make an old request an access bypass. No mutation
 * occurs on failure. Adapter must never accept a client-supplied plan/snapshot. */
export function planScopedInventoryTransfer(
  state: ScopedInventoryState,
  request: ScopedTransferRequest,
  access: InventoryActorAccess,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
): ScopedTransferPlan | ScopedInventoryRejection {
  try {
    // A pinned-definition resolver (X-2) is checked on the definitions the working set uses.
    const catalogue: readonly (GridDefinition | undefined)[] =
      typeof definitions === "function"
        ? state.items.map((i) => definitions(i))
        : definitions;
    demand(
      state.items.length <= SCOPED_INVENTORY_LIMITS.items &&
        state.containers.length <= SCOPED_INVENTORY_LIMITS.containers &&
        catalogue.length <= SCOPED_INVENTORY_LIMITS.definitions &&
        state.receipts.length <= SCOPED_INVENTORY_LIMITS.receipts &&
        access.grants.length <= SCOPED_INVENTORY_LIMITS.grants,
      "budget",
      "Inventory working set exceeds its admission budget",
    );
    demand(
      validId(request.operationId) &&
        validId(request.itemId) &&
        validId(request.sourceContainerId) &&
        validId(request.destinationContainerId) &&
        [
          request.expectedItemRevision,
          request.expectedSourceRevision,
          request.expectedDestinationRevision,
          request.expectedCharacterRevision,
        ].every(validRevision) &&
        Number.isInteger(request.x) &&
        Number.isInteger(request.y) &&
        typeof request.rotated === "boolean",
      "invalid-request",
      "Invalid inventory transfer request",
    );
    demand(
      access.admitted &&
        access.connected &&
        access.actorId === state.character.characterId,
      "not-admitted",
      "Current admitted character required",
    );
    demand(
      access.supportedStanding,
      "unsupported-pose",
      "Finish traversal or leave the seat before transferring items",
    );
    demand(
      typeof access.nowMicros === "bigint" &&
        access.nowMicros >= 0n &&
        point(access.interactionPointM),
      "invalid-state",
      "Invalid authoritative access state",
    );
    const items = new Map(state.items.map((i) => [i.id, i])),
      containers = new Map(state.containers.map((c) => [c.id, c]));
    demand(
      items.size === state.items.length &&
        containers.size === state.containers.length &&
        (typeof definitions === "function" ||
          catalogue.length === new Set(catalogue.map((d) => d?.id)).size),
      "invalid-state",
      "Duplicate inventory identity or definition",
    );
    demand(
      state.items.every((i) => validId(i.id) && validRevision(i.revision)) &&
        state.containers.every(
          (c) =>
            validId(c.id) &&
            validRevision(c.revision) &&
            Number.isFinite(c.maxMassKg) &&
            c.maxMassKg >= 0,
        ) &&
        validRevision(state.character.revision) &&
        Number.isFinite(state.character.carryLimitKg) &&
        state.character.carryLimitKg >= 0 &&
        catalogue.every(
          (d) =>
            !!d &&
            validId(d.id) &&
            Number.isInteger(d.width) &&
            d.width > 0 &&
            Number.isInteger(d.height) &&
            d.height > 0 &&
            Number.isFinite(d.massKg) &&
            d.massKg >= 0,
        ) &&
        Object.values(liquidDensity).every((v) => Number.isFinite(v) && v > 0),
      "invalid-state",
      "Invalid inventory definition or revision",
    );
    const pathToRoot = (id: string): ScopedContainer[] => {
      const result: ScopedContainer[] = [];
      while (true) {
        demand(
          result.length <= SCOPED_INVENTORY_LIMITS.depth &&
            !result.some((r) => r.id === id),
          "inventory-invalid",
          "Container cycle or nesting limit",
        );
        const c = containers.get(id);
        demand(c, "missing-container", "Container unavailable");
        demand(
          c.lifecycle === "active",
          "removed-container",
          "Container is no longer active",
        );
        result.push(c);
        if (!c.parentItemId) {
          demand(
            c.scope &&
              (c.scope.kind === "character" || c.scope.kind === "instance"),
            "invalid-state",
            "Root container scope missing",
          );
          return result;
        }
        demand(
          !c.scope,
          "invalid-state",
          "Nested container cannot override root ownership",
        );
        const parent = items.get(c.parentItemId);
        demand(parent, "invalid-state", "Container parent item missing");
        if (parent.equipmentSlot) {
          demand(
            parent.equippedByCharacterId === access.actorId,
            "wrong-owner",
            "Equipped container belongs to another character",
          );
          id = state.character.pocketsId;
        } else id = parent.containerId;
      }
    };
    const sourcePath = pathToRoot(request.sourceContainerId),
      destinationPath = pathToRoot(request.destinationContainerId);
    const source = sourcePath[0],
      destination = destinationPath[0],
      destinationRoot = destinationPath[destinationPath.length - 1].scope!;
    rootAccess(sourcePath[sourcePath.length - 1].scope!, access);
    rootAccess(destinationRoot, access);
    demand(
      source.kind === "grid" && destination.kind === "grid",
      "liquid-container",
      "Solid item transfers require non-liquid containers",
    );
    const key = requestKey(request),
      priorReceipt = state.receipts.find(
        (r) =>
          r.actorId === access.actorId && r.operationId === request.operationId,
      );
    if (priorReceipt) {
      demand(
        priorReceipt.request === key,
        "replay-conflict",
        "Operation ID was used for another request",
      );
      return {
        ok: true,
        replay: true,
        receipt: priorReceipt,
        itemUpdates: [],
        containerUpdates: [],
        movedItemIds: [],
        movedContainerIds: [],
        clearHotbarItemIds: [],
        clearCombatAim: false,
        destinationRoot,
      };
    }

    demand(
      source.revision === request.expectedSourceRevision &&
        destination.revision === request.expectedDestinationRevision &&
        state.character.revision === request.expectedCharacterRevision,
      "revision-conflict",
      "Inventory changed; refresh before retrying",
    );
    const item = items.get(request.itemId);
    demand(item, "missing-item", "Item unavailable");
    const equipped = !!item.equipmentSlot;
    demand(
      equipped
        ? item.equippedByCharacterId === access.actorId &&
            request.sourceContainerId === state.character.pocketsId
        : item.containerId === request.sourceContainerId,
      "wrong-owner",
      "Item is not in the requested source",
    );
    demand(
      item.revision === request.expectedItemRevision,
      "revision-conflict",
      "Inventory changed; refresh before retrying",
    );
    const movedItemIds: string[] = [],
      movedContainerIds: string[] = [];
    const descend = (id: string, depth: number) => {
      demand(
        depth <= SCOPED_INVENTORY_LIMITS.depth && !movedItemIds.includes(id),
        "inventory-invalid",
        "Container cycle or nesting limit",
      );
      movedItemIds.push(id);
      for (const child of state.containers.filter(
        (c) => c.parentItemId === id,
      )) {
        demand(
          child.lifecycle === "active" && !child.scope,
          "invalid-state",
          "Moved nested container is inactive or overrides root ownership",
        );
        movedContainerIds.push(child.id);
        for (const member of state.items.filter(
          (i) => i.containerId === child.id,
        ))
          descend(member.id, depth + 1);
      }
    };
    descend(item.id, 0);
    demand(
      !movedContainerIds.includes(destination.id),
      "inventory-invalid",
      "A container item cannot contain itself",
    );
    const nextItem: ScopedItem = {
      ...item,
      containerId: destination.id,
      equipmentSlot: "",
      equippedByCharacterId: undefined,
      x: request.x,
      y: request.y,
      rotated: request.rotated,
      revision: item.revision + 1n,
    };
    const quantity = item.quantity ?? 1,
      to = {
        containerId: destination.id,
        x: request.x,
        y: request.y,
        rotated: request.rotated,
      },
      planned = planStackMove(state, item, to, {
        definitions,
        liquidDensity,
        pocketsId: state.character.pocketsId,
        carryLimitKg: state.character.carryLimitKg,
      }),
      part =
        planned && (planned.ontoId || planned.quantity < quantity)
          ? planned
          : undefined;
    demand(
      part?.quantity !== 0,
      "inventory-invalid",
      "No room for more of them there, or they are too heavy to carry",
    );
    demand(
      !part || part.ontoId || state.newItemId,
      "invalid-state",
      "No identity for the part of a stack",
    );
    const nextSnapshotItems: readonly ScopedItem[] = part
      ? afterStackMove(state.items, item, to, part, state.newItemId ?? "").map(
          (i) =>
            i.id === state.newItemId
              ? { ...i, revision: 1n }
              : i === items.get(i.id)
                ? i
                : { ...i, revision: i.revision + 1n },
        )
      : state.items.map((i) => (i.id === item.id ? nextItem : i));
    // writeStackMove copies the source pin after validation. Use it for both
    // payload and slot checks while the new stack has no registry entry.
    const defs = definitionResolver(definitions);
    const resolveDef: DefinitionResolver =
      part && !part.ontoId
        ? (i) => defs(i.id === state.newItemId ? item : i)
        : defs;
    try {
      validateInventory(
        {
          items: nextSnapshotItems,
          containers: state.containers,
        },
        resolveDef,
        liquidDensity,
        state.character.pocketsId,
        state.character.carryLimitKg,
      );
    } catch (error) {
      throw new Reject(
        "inventory-invalid",
        {
          [PAYLOAD_LIMIT]: `Too heavy: this storage holds at most ${destination.maxMassKg} kg`,
          [CARRY_LIMIT]: "Too heavy to carry",
        }[(error as Error).message] ??
          "Transfer violates placement, nesting, payload or carry limits",
      );
    }
    const parentItemIds = new Set(
      state.containers.filter((c) => c.parentItemId).map((c) => c.parentItemId),
    );
    const closed =
      destination.slotPolicy &&
      placeRefusal(destination.slotPolicy, request.x, request.y);
    if (closed) throw new Reject("slot-incompatible", closed);
    for (const target of new Set([source, destination])) {
      if (!target.slotPolicy) continue;
      const check = validateContainerAgainstSlotPolicy(
        target,
        target.slotPolicy,
        nextSnapshotItems.filter((i) => i.containerId === target.id),
        resolveDef,
        parentItemIds,
      );
      if (!check.ok) {
        throw new Reject(
          check.code === "slot-policy-invalid" ? "invalid-state" : check.code,
          check.message,
        );
      }
    }
    const changedContainers = new Map(
      [
        ...sourcePath,
        ...destinationPath,
        ...movedContainerIds.map((id) => containers.get(id)!),
      ].map((c) => [c.id, c]),
    );
    const containerUpdates = [...changedContainers.values()].map((c) => ({
      ...c,
      revision: c.revision + 1n,
    }));
    const characterUpdate = {
      ...state.character,
      revision: state.character.revision + 1n,
    };
    const receipt: TransferReceipt = {
      actorId: access.actorId,
      operationId: request.operationId,
      request: key,
      itemId: item.id,
      sourceContainerId: source.id,
      destinationContainerId: destination.id,
      resultingItemRevision: nextItem.revision,
    };
    if (part) {
      const left = nextSnapshotItems.some((i) => i.id === item.id),
        inserted = nextSnapshotItems.filter((i) => i.id === state.newItemId);
      return {
        ok: true,
        replay: false,
        receipt,
        itemUpdates: nextSnapshotItems.filter(
          (i) => items.has(i.id) && i !== items.get(i.id),
        ),
        itemInserts: inserted,
        itemRemovals: left ? [] : [item.id],
        ...(part.ontoId ? { mergedInto: part.ontoId } : {}),
        containerUpdates,
        characterUpdate,
        movedItemIds: inserted.map((i) => i.id),
        movedContainerIds: [],
        clearHotbarItemIds: left ? [] : [item.id],
        clearCombatAim: false,
        destinationRoot,
      };
    }
    return {
      ok: true,
      replay: false,
      receipt,
      itemUpdates: [nextItem],
      containerUpdates,
      characterUpdate,
      movedItemIds,
      movedContainerIds,
      clearHotbarItemIds:
        destinationRoot.kind === "instance" ? movedItemIds : [],
      clearCombatAim: item.equipmentSlot === "hand",
      destinationRoot,
    };
  } catch (error) {
    if (error instanceof Reject)
      return { ok: false, error: { code: error.code, message: error.message } };
    return {
      ok: false,
      error: {
        code: "invalid-state",
        message: "Invalid bounded inventory state",
      },
    };
  }
}

const equipRequestKey = (r: ScopedEquipIntent) =>
  "exchangeSuit" in r
    ? JSON.stringify([
        "scoped-suit-exchange-v1",
        r.operationId,
        r.sourceContainerId,
        String(r.expectedSourceRevision),
        String(r.expectedCharacterRevision),
      ])
    : JSON.stringify([
        "scoped-inventory-equip-v1",
        r.operationId,
        r.itemId,
        String(r.expectedItemRevision),
        r.sourceContainerId,
        String(r.expectedSourceRevision),
        String(r.expectedCharacterRevision),
      ]);

/**
 * Pure validated atomic equip/swap plan from a reachable ship/instance cargo container
 * directly into an actor's equipment slot. Never spills to the floor, never leaves
 * partial staging in pockets/backpack on failure, and enforces identical grants, reach,
 * LOS, CAS, capacity, mass, and replay guarantees as `planScopedInventoryTransfer`.
 */
export function planScopedCargoEquip(
  state: ScopedInventoryState,
  request: ScopedEquipIntent,
  access: InventoryActorAccess,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
): ScopedEquipPlan | ScopedInventoryRejection {
  try {
    const resolveDef = definitionResolver(definitions);
    const catalogue: readonly (GridDefinition | undefined)[] =
      typeof definitions === "function"
        ? state.items.map((i) => definitions(i))
        : definitions;
    demand(
      state.items.length <= SCOPED_INVENTORY_LIMITS.items &&
        state.containers.length <= SCOPED_INVENTORY_LIMITS.containers &&
        catalogue.length <= SCOPED_INVENTORY_LIMITS.definitions &&
        state.receipts.length <= SCOPED_INVENTORY_LIMITS.receipts &&
        access.grants.length <= SCOPED_INVENTORY_LIMITS.grants,
      "budget",
      "Inventory working set exceeds its admission budget",
    );
    demand(
      validId(request.operationId) &&
        ("exchangeSuit" in request ||
          (validId(request.itemId) &&
            validRevision(request.expectedItemRevision))) &&
        validId(request.sourceContainerId) &&
        [
          request.expectedSourceRevision,
          request.expectedCharacterRevision,
        ].every(validRevision),
      "invalid-request",
      "Invalid scoped cargo equip request",
    );
    demand(
      access.admitted &&
        access.connected &&
        access.actorId === state.character.characterId,
      "not-admitted",
      "Current admitted character required",
    );
    demand(
      access.supportedStanding,
      "unsupported-pose",
      "Finish traversal or leave the seat before equipping items from cargo",
    );
    demand(
      typeof access.nowMicros === "bigint" &&
        access.nowMicros >= 0n &&
        point(access.interactionPointM),
      "invalid-state",
      "Invalid authoritative access state",
    );
    const items = new Map(state.items.map((i) => [i.id, i])),
      containers = new Map(state.containers.map((c) => [c.id, c]));
    demand(
      items.size === state.items.length &&
        containers.size === state.containers.length &&
        (typeof definitions === "function" ||
          catalogue.length === new Set(catalogue.map((d) => d?.id)).size),
      "invalid-state",
      "Duplicate inventory identity or definition",
    );
    demand(
      state.items.every((i) => validId(i.id) && validRevision(i.revision)) &&
        state.containers.every(
          (c) =>
            validId(c.id) &&
            validRevision(c.revision) &&
            Number.isFinite(c.maxMassKg) &&
            c.maxMassKg >= 0,
        ) &&
        validRevision(state.character.revision) &&
        Number.isFinite(state.character.carryLimitKg) &&
        state.character.carryLimitKg >= 0 &&
        catalogue.every(
          (d) =>
            !!d &&
            validId(d.id) &&
            Number.isInteger(d.width) &&
            d.width > 0 &&
            Number.isInteger(d.height) &&
            d.height > 0 &&
            Number.isFinite(d.massKg) &&
            d.massKg >= 0,
        ) &&
        Object.values(liquidDensity).every((v) => Number.isFinite(v) && v > 0),
      "invalid-state",
      "Invalid inventory definition or revision",
    );
    const pathToRoot = (id: string): ScopedContainer[] => {
      const result: ScopedContainer[] = [];
      while (true) {
        demand(
          result.length <= SCOPED_INVENTORY_LIMITS.depth &&
            !result.some((r) => r.id === id),
          "inventory-invalid",
          "Container cycle or nesting limit",
        );
        const c = containers.get(id);
        demand(c, "missing-container", "Container unavailable");
        demand(
          c.lifecycle === "active",
          "removed-container",
          "Container is no longer active",
        );
        result.push(c);
        if (!c.parentItemId) {
          demand(
            c.scope &&
              (c.scope.kind === "character" || c.scope.kind === "instance"),
            "invalid-state",
            "Root container scope missing",
          );
          return result;
        }
        demand(
          !c.scope,
          "invalid-state",
          "Nested container cannot override root ownership",
        );
        const parent = items.get(c.parentItemId);
        demand(parent, "invalid-state", "Container parent item missing");
        if (parent.equipmentSlot) {
          demand(
            parent.equippedByCharacterId === access.actorId,
            "wrong-owner",
            "Equipped container belongs to another character",
          );
          id = state.character.pocketsId;
        } else id = parent.containerId;
      }
    };
    const sourcePath = pathToRoot(request.sourceContainerId);
    const pocketsPath = pathToRoot(state.character.pocketsId);
    const source = sourcePath[0];
    const sourceRoot = sourcePath[sourcePath.length - 1].scope!;
    const characterRoot = pocketsPath[pocketsPath.length - 1].scope!;
    demand(
      sourceRoot.kind === "instance",
      "wrong-owner",
      "Use personal equip for items already in carried storage",
    );
    demand(
      characterRoot.kind === "character",
      "invalid-state",
      "Character pockets root missing",
    );
    rootAccess(sourceRoot, access);
    rootAccess(characterRoot, access);
    demand(
      source.kind === "grid",
      "liquid-container",
      "Equipping from cargo requires a solid grid container",
    );

    const key = equipRequestKey(request);
    const priorReceipt = state.receipts.find(
      (r) =>
        r.actorId === access.actorId && r.operationId === request.operationId,
    );
    if (priorReceipt) {
      demand(
        priorReceipt.request === key,
        "replay-conflict",
        "Operation ID was used for another request",
      );
      return {
        ok: true,
        replay: true,
        receipt: priorReceipt,
        itemUpdates: [],
        containerUpdates: [],
        equippedItemIds: [],
        equippedContainerIds: [],
        displacedToSourceItemIds: [],
        displacedToSourceContainerIds: [],
        clearHotbarItemIds: [],
        clearCombatAim: false,
        characterRoot,
        sourceRoot,
        equippedSlot: "",
      };
    }

    demand(
      source.revision === request.expectedSourceRevision &&
        state.character.revision === request.expectedCharacterRevision,
      "revision-conflict",
      "Inventory changed; refresh before retrying",
    );
    const changedContainers = new Map<string, ScopedContainer>();
    for (const c of [...sourcePath, ...pocketsPath])
      changedContainers.set(c.id, c);
    if ("exchangeSuit" in request) {
      const exchange = suitLockerLayout(
        state,
        source,
        definitions,
        liquidDensity,
      );
      return finish(
        exchange.items,
        exchange.incoming,
        exchange.outgoing,
        "suit",
      );
    }

    const incoming = items.get(request.itemId);
    demand(incoming, "missing-item", "Item unavailable");
    demand(
      !incoming.equipmentSlot &&
        incoming.containerId === request.sourceContainerId,
      "wrong-owner",
      "Item is not in the requested cargo container",
    );
    demand(
      incoming.revision === request.expectedItemRevision,
      "revision-conflict",
      "Inventory changed; refresh before retrying",
    );
    const def = resolveDef(incoming);
    demand(def?.equipSlot, "inventory-invalid", "Item cannot be equipped");
    const slot = def.equipSlot;
    demand(
      (incoming.quantity ?? 1) === 1,
      "inventory-invalid",
      "Split stack before equipping",
    );

    const previous = state.items.find(
      (i) =>
        i.equipmentSlot === slot && i.equippedByCharacterId === access.actorId,
    );

    let plannedItems: GridItem[];
    let previousContainerId = "";
    const parentItemIds = new Set(
      state.containers.filter((c) => c.parentItemId).map((c) => c.parentItemId),
    );
    const checkPolicyForContainer = (
      target: ScopedContainer,
      candidateItems: readonly GridItem[],
    ) => {
      if (!target.slotPolicy) return { ok: true as const };
      return validateContainerAgainstSlotPolicy(
        target,
        target.slotPolicy,
        candidateItems.filter((i) => i.containerId === target.id),
        resolveDef,
        parentItemIds,
      );
    };

    if (slot === "back") {
      try {
        plannedItems = planBackpackEquip(
          { items: state.items, containers: state.containers },
          definitions,
          liquidDensity,
          state.character.pocketsId,
          state.character.carryLimitKg,
          incoming.id,
          source.id,
        );
      } catch (error) {
        throw new Reject(
          "inventory-invalid",
          error instanceof Error
            ? error.message
            : "Backpack swap cannot be completed safely",
        );
      }
      const policyCheck = checkPolicyForContainer(source, plannedItems);
      if (!policyCheck.ok) {
        throw new Reject(
          policyCheck.code === "slot-policy-invalid"
            ? "invalid-state"
            : policyCheck.code,
          policyCheck.message,
        );
      }
      if (previous) previousContainerId = source.id;
    } else if (!previous) {
      plannedItems = state.items.map((i) =>
        i.id === incoming.id
          ? {
              ...i,
              containerId: "",
              equipmentSlot: slot,
              x: 0,
              y: 0,
              rotated: false,
            }
          : i,
      );
      try {
        validateInventory(
          { items: plannedItems, containers: state.containers },
          definitions,
          liquidDensity,
          state.character.pocketsId,
          state.character.carryLimitKg,
        );
      } catch (error) {
        throw new Reject(
          "inventory-invalid",
          error instanceof Error
            ? error.message
            : "Equip violates carry mass or nesting limits",
        );
      }
      const policyCheck = checkPolicyForContainer(source, plannedItems);
      if (!policyCheck.ok) {
        throw new Reject(
          policyCheck.code === "slot-policy-invalid"
            ? "invalid-state"
            : policyCheck.code,
          policyCheck.message,
        );
      }
    } else {
      const worn = new Set(
        state.items
          .filter((i) => i.equippedByCharacterId === access.actorId)
          .map((i) => i.id),
      );
      const active = new Set(
        state.containers
          .filter((c) => c.lifecycle === "active")
          .map((c) => c.id),
      );
      const carriedGridIds = automaticStorage(
        {
          items: state.items.filter((i) => worn.has(i.id)),
          containers: state.containers,
        },
        state.character.pocketsId,
      ).filter((id) => active.has(id));
      // Not back into a bag that is packed inside another one.
      const packed =
        pathToRoot(source.id).at(-1)!.scope?.kind === "character" &&
        !carriedGridIds.includes(source.id);
      const candidates =
        slot === "hand"
          ? [...carriedGridIds, ...(packed ? [] : [source.id])]
          : [...(packed ? [] : [source.id]), ...carriedGridIds];

      const withIncomingEquipped = state.items.map((i) =>
        i.id === incoming.id
          ? {
              ...i,
              containerId: "",
              equipmentSlot: slot,
              x: 0,
              y: 0,
              rotated: false,
            }
          : i,
      );

      let chosen: GridItem[] | undefined;
      let policyFailure:
        | { readonly code: ScopedInventoryErrorCode; readonly message: string }
        | undefined;
      const previousDef = resolveDef(previous);

      for (const candidateId of candidates) {
        const candidateContainer = containers.get(candidateId);
        if (!candidateContainer) continue;

        if (candidateContainer.slotPolicy) {
          if (!previousDef) continue;
          const previousHasNested = parentItemIds.has(previous.id);
          let anySlotCompatible = false;
          let firstCompatFailure:
            | {
                readonly code: ScopedInventoryErrorCode;
                readonly message: string;
              }
            | undefined;
          for (const spec of candidateContainer.slotPolicy.slots) {
            const compat = checkDefinitionCompatibleWithSlot(
              candidateContainer.slotPolicy,
              spec,
              previousDef,
              previousHasNested,
            );
            if (!compat.ok) {
              firstCompatFailure ??= {
                code:
                  compat.code === "slot-policy-invalid"
                    ? "invalid-state"
                    : compat.code,
                message: compat.message,
              };
              continue;
            }
            if (!fitDefinitionInSlot(spec, previousDef)) {
              firstCompatFailure ??= {
                code: "slot-incompatible",
                message: `Item ${previousDef.id} does not fit slot ${spec.slotId}`,
              };
              continue;
            }
            anySlotCompatible = true;
          }
          if (!anySlotCompatible) {
            policyFailure ??= firstCompatFailure ?? {
              code: "slot-incompatible",
              message: `Item ${previousDef.id} is incompatible with ${candidateContainer.slotPolicy.fixtureKind}`,
            };
            continue;
          }
          // Try the vacated slot first if swapping back into source, then remaining policy slots.
          const candidateLocations: {
            x: number;
            y: number;
            rotated: boolean;
          }[] = [];
          if (candidateId === source.id) {
            candidateLocations.push({
              x: incoming.x,
              y: incoming.y,
              rotated: incoming.rotated,
            });
          }
          for (const spec of candidateContainer.slotPolicy.slots) {
            const fit = fitDefinitionInSlot(spec, previousDef);
            if (!fit) continue;
            candidateLocations.push({
              x: spec.x,
              y: spec.y,
              rotated: fit.rotated,
            });
          }
          for (const loc of candidateLocations) {
            const attempt = withIncomingEquipped.map((i) =>
              i.id === previous.id
                ? {
                    ...i,
                    containerId: candidateId,
                    equipmentSlot: "",
                    x: loc.x,
                    y: loc.y,
                    rotated: loc.rotated,
                  }
                : i,
            );
            const policyCheck = checkPolicyForContainer(
              candidateContainer,
              attempt,
            );
            if (!policyCheck.ok) {
              policyFailure ??= {
                code:
                  policyCheck.code === "slot-policy-invalid"
                    ? "invalid-state"
                    : policyCheck.code,
                message: policyCheck.message,
              };
              continue;
            }
            try {
              validateInventory(
                { items: attempt, containers: state.containers },
                definitions,
                liquidDensity,
                state.character.pocketsId,
                state.character.carryLimitKg,
              );
              chosen = attempt;
              previousContainerId = candidateId;
              break;
            } catch {
              // Continue searching compatible slots.
            }
          }
          if (chosen) break;
          continue;
        }

        // When swapping back into the exact source container, try the vacated slot first.
        if (candidateId === source.id) {
          const directAttempt = withIncomingEquipped.map((i) =>
            i.id === previous.id
              ? {
                  ...i,
                  containerId: source.id,
                  equipmentSlot: "",
                  x: incoming.x,
                  y: incoming.y,
                  rotated: incoming.rotated,
                }
              : i,
          );
          try {
            validateInventory(
              { items: directAttempt, containers: state.containers },
              definitions,
              liquidDensity,
              state.character.pocketsId,
              state.character.carryLimitKg,
            );
            chosen = directAttempt;
            previousContainerId = source.id;
            break;
          } catch {
            // Fall through to firstInventoryPlacement search in source.id.
          }
        }
        const location = firstInventoryPlacement(
          { items: withIncomingEquipped, containers: state.containers },
          definitions,
          liquidDensity,
          state.character.pocketsId,
          state.character.carryLimitKg,
          previous.id,
          candidateId,
        );
        if (location) {
          chosen = withIncomingEquipped.map((i) =>
            i.id === previous.id ? { ...i, ...location } : i,
          );
          previousContainerId = candidateId;
          break;
        }
      }
      if (!chosen) {
        if (policyFailure) {
          throw new Reject(policyFailure.code, policyFailure.message);
        }
        throw new Reject(
          "inventory-invalid",
          "No room or capacity to stow the currently equipped item",
        );
      }
      plannedItems = chosen;
    }

    if (previousContainerId && previousContainerId !== source.id) {
      for (const c of pathToRoot(previousContainerId))
        changedContainers.set(c.id, c);
    }
    return finish(
      plannedItems,
      [incoming],
      previous && previousContainerId === source.id ? [previous] : [],
      slot,
      previous?.equipmentSlot === "hand",
    );

    function finish(
      plannedItems: GridItem[],
      incoming: ScopedItem[],
      outgoing: ScopedItem[],
      equippedSlot: string,
      clearCombatAim = false,
    ): ScopedEquipPlan {
      // Collect post-swap subtrees for root membership updates without pulling transferred contents.
      const descendPost = (roots: ScopedItem[]) => {
        const itemIds: string[] = [];
        const containerIds: string[] = [];
        const walk = (id: string, depth: number) => {
          demand(
            depth <= SCOPED_INVENTORY_LIMITS.depth && !itemIds.includes(id),
            "inventory-invalid",
            "Container cycle or nesting limit",
          );
          itemIds.push(id);
          for (const child of state.containers.filter(
            (c) => c.parentItemId === id,
          )) {
            demand(
              child.lifecycle === "active" && !child.scope,
              "invalid-state",
              "Moved nested container is inactive or overrides root ownership",
            );
            containerIds.push(child.id);
            for (const member of plannedItems.filter(
              (i) => i.containerId === child.id,
            ))
              walk(member.id, depth + 1);
          }
        };
        for (const item of roots) walk(item.id, 0);
        return { itemIds, containerIds };
      };

      const equippedSubtree = descendPost(incoming);
      const displacedToSource = descendPost(outgoing);

      const itemUpdates: ScopedItem[] = [];
      for (const next of plannedItems) {
        const prev = items.get(next.id)!;
        if (
          prev.containerId === next.containerId &&
          prev.equipmentSlot === next.equipmentSlot &&
          prev.x === next.x &&
          prev.y === next.y &&
          prev.rotated === next.rotated
        )
          continue;
        itemUpdates.push({
          ...prev,
          containerId: next.containerId,
          equipmentSlot: next.equipmentSlot,
          equippedByCharacterId: next.equipmentSlot
            ? access.actorId
            : undefined,
          x: next.x,
          y: next.y,
          rotated: next.rotated,
          revision: prev.revision + 1n,
        });
      }

      for (const cid of [
        ...equippedSubtree.containerIds,
        ...displacedToSource.containerIds,
      ]) {
        const c = containers.get(cid);
        if (c) changedContainers.set(c.id, c);
      }
      const containerUpdates = [...changedContainers.values()].map((c) => ({
        ...c,
        revision: c.revision + 1n,
      }));
      const characterUpdate: ScopedCharacterInventory = {
        ...state.character,
        revision: state.character.revision + 1n,
      };
      // One receipt covers the whole set. Use the first moving UUID as its
      // representative, reversing direction for a deposit into an empty display.
      const first = incoming[0] ?? outgoing[0];
      const receipt: TransferReceipt = {
        actorId: access.actorId,
        operationId: request.operationId,
        request: key,
        itemId: first.id,
        sourceContainerId: incoming.length
          ? source.id
          : state.character.pocketsId,
        destinationContainerId: incoming.length
          ? state.character.pocketsId
          : source.id,
        resultingItemRevision: first.revision + 1n,
      };
      return {
        ok: true,
        replay: false,
        receipt,
        itemUpdates,
        containerUpdates,
        characterUpdate,
        equippedItemIds: equippedSubtree.itemIds,
        equippedContainerIds: equippedSubtree.containerIds,
        displacedToSourceItemIds: displacedToSource.itemIds,
        displacedToSourceContainerIds: displacedToSource.containerIds,
        clearHotbarItemIds: displacedToSource.itemIds,
        clearCombatAim,
        characterRoot,
        sourceRoot,
        equippedSlot,
      };
    }
  } catch (error) {
    if (error instanceof Reject)
      return { ok: false, error: { code: error.code, message: error.message } };
    return {
      ok: false,
      error: {
        code: "invalid-state",
        message: "Invalid bounded inventory state",
      },
    };
  }
}

/** The outfit on the stand and the one worn change places, vacancies included.
 * What is in the worn backpack moves into the one that is put on; where the stand
 * has none, the worn one stays on. Into an empty locker everything goes, with
 * the backpack and all that is in it. Nothing is staged in pockets or spilled. */
function suitLockerLayout(
  state: ScopedInventoryState,
  source: ScopedContainer,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
) {
  const policy = source.slotPolicy;
  demand(
    !source.parentItemId && policy && isSuitLockerKind(policy.fixtureKind),
    "slot-incompatible",
    "Select a suit locker or mannequin",
  );
  const resolve = definitionResolver(definitions);
  const incoming = state.items.filter((i) => i.containerId === source.id);
  const offered = new Set(incoming.map((i) => resolve(i)?.equipSlot));
  const outgoing = state.items.filter(
    ({ equipmentSlot: slot }) =>
      slot &&
      slot !== "hand" &&
      (offered.has(slot) ||
        ((!policy.swapSlots || policy.swapSlots.includes(slot)) &&
          (slot !== "back" || !incoming.length))),
  );
  const pack = incoming.find((i) => resolve(i)?.equipSlot === "back"),
    emptied = pack && outgoing.some((i) => i.equipmentSlot === "back");
  const parents = new Set(state.containers.map((c) => c.parentItemId));
  demand(
    incoming.length || outgoing.length,
    "missing-item",
    "No suit pieces to exchange",
  );
  demand(
    incoming.every((i) => !i.equipmentSlot && !i.equippedByCharacterId) &&
      outgoing.every(
        (i) =>
          !i.containerId &&
          i.equippedByCharacterId === state.character.characterId,
      ),
    "wrong-owner",
    "Equipped gear belongs to another character",
  );
  const checkDisplay = (items: GridItem[]) => {
    const check = validateContainerAgainstSlotPolicy(
      source,
      policy,
      items,
      resolve,
      parents,
    );
    if (!check.ok)
      throw new Reject(
        check.code === "slot-policy-invalid" ? "invalid-state" : check.code,
        check.message,
      );
  };
  checkDisplay(incoming);
  for (const i of [...incoming, ...outgoing]) {
    const def = resolve(i);
    const storage = state.containers.filter((c) => c.parentItemId === i.id);
    demand(
      def?.equipSlot &&
        def.equipSlot !== "hand" &&
        !def.reservoir &&
        (!i.equipmentSlot || i.equipmentSlot === def.equipSlot) &&
        (def.equipSlot === "back"
          ? !!def.storage && storage.length === 1 && storage[0].kind === "grid"
          : !def.storage && !storage.length),
      "slot-incompatible",
      "Invalid wearable or backpack storage",
    );
  }
  const stock = planSlotPolicyStock(
    source,
    policy,
    [],
    outgoing.map((i) => resolve(i)!),
    resolve,
  );
  if (!stock.ok)
    throw new Reject(
      stock.code === "slot-policy-invalid" ? "invalid-state" : stock.code,
      stock.message,
    );
  const stored = outgoing.map((item, index) => {
    const { x, y, rotated } = stock.placements[index];
    return {
      ...item,
      containerId: source.id,
      equipmentSlot: "",
      x,
      y,
      rotated,
    };
  });
  checkDisplay(stored);
  const moves = new Map<string, GridItem>(stored.map((i) => [i.id, i]));
  for (const item of incoming)
    moves.set(item.id, {
      ...item,
      containerId: "",
      equipmentSlot: resolve(item)!.equipSlot!,
      x: 0,
      y: 0,
      rotated: false,
    });
  if (emptied) {
    moves.delete(pack.id);
    for (const i of outgoing)
      if (i.equipmentSlot === "back") moves.delete(i.id);
  }
  let items: GridItem[] = state.items.map((i) => moves.get(i.id) ?? i);
  const rules = [
    definitions,
    liquidDensity,
    state.character.pocketsId,
    state.character.carryLimitKg,
  ] as const;
  try {
    if (emptied)
      items = planBackpackEquip(
        { items, containers: state.containers },
        ...rules,
        pack.id,
        source.id,
      );
    validateInventory({ items, containers: state.containers }, ...rules);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    throw new Reject(
      "inventory-invalid",
      /carry limit/i.test(reason)
        ? "This is too heavy with all you carry. Nothing was changed"
        : emptied
          ? "What is in your backpack does not fit into the one on the stand. Nothing was changed"
          : reason || "Invalid suit exchange",
    );
  }
  checkDisplay(items.filter((i) => i.containerId === source.id));
  return { items, incoming, outgoing };
}
