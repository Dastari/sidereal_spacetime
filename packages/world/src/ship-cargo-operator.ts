/**
 * Operator-only ship cargo stocking (deployment identity, like the ship-wipe reducers).
 *
 * Binds an authoritative, ship-owned cargo container to a storage socket of a trusted prefab
 * ship (e.g. Wren's hold crate) when none exists yet, then inserts NEW item instances (fresh
 * UUIDs) into it. It never moves, rewrites or deletes existing items, containers or characters,
 * so it is purely additive; replaying the same operation ID is a no-op. Access afterwards is the
 * normal scoped-cargo authority: the owner stands at the qualified approach point and transfers
 * items into carried inventory, then equips them with `equip_inventory_item`.
 *
 * `issueSocketStock` runs the same plan and commit inside the prefab spawner's issuing
 * transaction (a pin's `issueStock`, e.g. the EVA suit in a new Wren r8's suit locker).
 */
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { KITCHEN_CUPBOARD_DESIGN } from "@sidereal/content/wayfarer-authored-gameplay";
import { furnishingState } from "./ship-furnishings-tables";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  itemDefinitions,
  commitPin,
  type PinnedItemDefinitions,
} from "./item-definitions";
import { EXTINGUISHER, FIRE_HOLDER } from "@sidereal/sim/ship-fire";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import {
  PREFAB_DECK_ID,
  isPrefabConstruction,
} from "@sidereal/sim/prefab-construction";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabCargoSockets,
  type PrefabCargoSocket,
} from "@sidereal/sim/prefab-cargo-sockets";
import { packArmorIssue } from "@sidereal/sim/armor-issue";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import {
  buildHandheldDisplayPolicy,
  buildSuitLockerPolicy,
  isSuitLockerKind,
  parseContainerSlotPolicy,
  planSlotPolicyStock,
  validateContainerSlotPolicy,
  type ContainerSlotPolicy,
  type HandheldDisplayFixtureKind,
} from "@sidereal/sim/inventory-slot-policy";
import { type InventoryDefinition } from "@sidereal/content/inventory";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { uniqueQuality } from "@sidereal/content/item-rolls";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { constructionCollision } from "./construction-doors";
import { furnitureName } from "@sidereal/content/furniture-names";
import { REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { markShipFlightDirty } from "./construction-flight-dirty";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Grid of an operator-bound socket container (same bounds as the lab supply crates). */
export const STOCKED_CARGO_GRID = { width: 14, height: 14, maxMassKg: 500 };
export const STOCKED_CARGO_DEFINITION_REVISION = "prefab-socket-cargo-v1";
// A new medium hold can be fitted for four missile crates (1,440 kg) or two heavy
// torpedoes. Existing bindings, wall lockers and ordinary stock keep their own limits.
const SHIP_AMMO_HOLD_KG = 1500;
const SHIP_AMMO_IDS = new Set(SHIP_AMMO_DEFINITIONS.map((d) => d.id));
const MAX_STOCK_ITEMS = 64;
/** Prefab walking datum: native floor top above the deck elevation (see prefab-ship-authority). */
const PREFAB_STANDING_OFFSET_M = 6 / 32;

export interface StockShipCargoArgs {
  operationId: string;
  dryRun: boolean;
  characterId: string;
  shipId: string;
  socketKey: string;
  containerName: string;
  definitionIdsJson: string;
}

function fail(message: string): never {
  throw new SenderError(message);
}

export interface StockSlottedShipCargoArgs extends StockShipCargoArgs {
  fixtureKind: string;
}

const VALID_HANDHELD_FIXTURE_KINDS = new Set<HandheldDisplayFixtureKind>([
  "display-case",
  "equipment-locker",
  "equipment-cubby",
]);

function resolveDisplayPreset(fixtureKind: string) {
  if (isSuitLockerKind(fixtureKind)) return buildSuitLockerPolicy(fixtureKind);
  if (
    !VALID_HANDHELD_FIXTURE_KINDS.has(fixtureKind as HandheldDisplayFixtureKind)
  ) {
    fail("Unknown display fixture kind: " + fixtureKind);
  }
  return buildHandheldDisplayPolicy(fixtureKind as HandheldDisplayFixtureKind);
}

function parseDefinitionIds(
  json: string,
  defs: PinnedItemDefinitions,
  allowEmpty = false,
) {
  let ids: unknown;
  try {
    ids = JSON.parse(json);
  } catch {
    fail("definitionIdsJson must be a JSON array of item definition ids");
  }
  if (
    !Array.isArray(ids) ||
    (!allowEmpty && !ids.length) ||
    ids.length > MAX_STOCK_ITEMS ||
    !ids.every((id) => typeof id === "string")
  )
    fail(
      `definitionIdsJson must list ${allowEmpty ? 0 : 1}-${MAX_STOCK_ITEMS} definition ids`,
    );
  // From a crate anyone could take a second one, and nobody would know whose it is.
  const unique = (ids as string[]).find((id) => uniqueQuality(id));
  if (unique)
    fail(`${unique} is a Unique: give it with operator_issue_rolled_item`);
  // Existence and instantiability come from the registry (current revision) or the seed.
  for (const id of ids as string[])
    try {
      defs.preview(id);
    } catch (e) {
      fail(
        "Unknown or retired item definition: " +
          id +
          (e instanceof Error ? ` (${e.message})` : ""),
      );
    }
  return ids as string[];
}

type ConstructionInstanceRow = NonNullable<
  ReturnType<Context["db"]["constructionInstance"]["id"]["find"]>
>;
type ConstructionDeckRow = NonNullable<
  ReturnType<Context["db"]["constructionDeck"]["id"]["find"]>
>;

/** The prefab deck and storage socket `socketKey` of a game-owned prefab ship instance. */
function prefabStorageSocket(
  ctx: Context,
  instance: ConstructionInstanceRow,
  socketKey: string,
) {
  const document = JSON.parse(instance.documentJson) as unknown;
  if (!isPrefabConstruction(document))
    fail("Storage sockets are only defined for trusted prefab ships");
  const prefab = readShipPrefab(document.prefab.document);
  const catalog = prefabComponentCatalogFor(document.prefab.catalog);
  const deck = [
    ...ctx.db.constructionDeck.by_instance.filter(instance.id),
  ].find((d) => d.sourceDeckId === PREFAB_DECK_ID);
  if (!deck) fail("Prefab deck not found");
  const socket = prefabCargoSockets(
    prefab,
    0,
    catalog,
    furnishingState(ctx.db, instance.id).overrides,
  ).find((s) => s.key === socketKey);
  if (!socket) fail("Unknown storage socket: " + socketKey);
  return { deck, socket };
}

const LOOSE_CRATE = "cargo:";

/** The socket an operator names: a fixed storage socket, or `cargo:<id>` for a loose crate aboard. */
function stockTarget(
  ctx: Context,
  instance: ConstructionInstanceRow,
  key: string,
): {
  deck: ConstructionDeckRow;
  socket: PrefabCargoSocket;
  crate?: { root: ContainerRow; scope: ScopeRow };
} {
  if (!key.startsWith(LOOSE_CRATE))
    return prefabStorageSocket(ctx, instance, key);
  const id = key.slice(LOOSE_CRATE.length),
    root = ctx.db.inventoryContainer.id.find(id),
    scope = ctx.db.inventoryContainerScope.containerId.find(id);
  if (
    !root ||
    root.kind !== "grid" ||
    !scope ||
    scope.placedObjectId !== key ||
    scope.rootContainerId !== id ||
    scope.rootKind !== "instance" ||
    scope.instanceId !== instance.id ||
    scope.lifecycle !== "active"
  )
    fail("Unknown loose crate aboard this ship: " + key);
  const deck = ctx.db.constructionDeck.id.find(scope.deckId);
  if (!deck) fail("Crate deck not found");
  // A crate that exists keeps its own place and access point; only the key and design are read.
  const socket: PrefabCargoSocket = {
    key,
    designId: scope.definitionRevision,
    room: "",
    centreM: [root.localX, root.localY],
    facing: "fore",
    approachesM: [],
  };
  return { deck, socket, crate: { root, scope } };
}

/** Where one stands to reach into a storage. */
function standingApproach(
  ctx: Context,
  instance: ConstructionInstanceRow,
  deck: ConstructionDeckRow,
  socket: PrefabCargoSocket,
): [number, number, number] | undefined {
  const z = deck.elevation + PREFAB_STANDING_OFFSET_M,
    geometry = {
      instanceRevision: instance.revision,
      frame: constructionCollision(ctx, instance, deck.id),
      supportHeightAt: () => z,
    },
    found = socket.approachesM.find(([x, y]) =>
      qualifyCargoAccessPoint(
        {
          kind: "instance",
          instanceId: instance.id,
          deckId: deck.id,
          placedObjectId: `${instance.id}:${deck.id}:${socket.key}`,
          instanceRevision: instance.revision,
          accessPointM: [x, y, z],
        },
        geometry,
      ),
    );
  return found && [found[0], found[1], z];
}

interface SlottedStockTarget {
  readonly width: number;
  readonly height: number;
  readonly maxMassKg: number;
  readonly policy: ContainerSlotPolicy;
}

/**
 * Plans NEW items into the container bound to a storage socket (a new container, with a standing
 * approach qualified against current collision, when none is bound yet). Pure reads; throws,
 * rolling back, on any failed check. Enforces any existing or opt-in container slot policy.
 */
function planSocketStock(
  ctx: Context,
  instance: ConstructionInstanceRow,
  deck: ConstructionDeckRow,
  socket: PrefabCargoSocket,
  definitionIds: readonly string[],
  defs: PinnedItemDefinitions,
  display?: SlottedStockTarget,
  crate?: { root: ContainerRow; scope: ScopeRow },
) {
  const placedObjectId = crate
    ? crate.scope.placedObjectId
    : `${instance.id}:${deck.id}:${socket.key}`;

  // Reuse the bound container, or qualify a new one's approach against current collision.
  const binding =
    ctx.db.instanceInventoryBinding.placedObjectId.find(placedObjectId);
  const root =
    crate?.root ??
    (binding && ctx.db.inventoryContainer.id.find(binding.containerId));
  const rootScope =
    crate?.scope ??
    (binding &&
      ctx.db.inventoryContainerScope.containerId.find(binding.containerId));
  if (
    binding &&
    (!root ||
      !rootScope ||
      rootScope.rootKind !== "instance" ||
      rootScope.lifecycle !== "active" ||
      rootScope.instanceId !== instance.id)
  )
    fail("Bound storage container is incomplete");
  // A gun or suit locker has its places from the start (#654). One from before keeps its box.
  const slottedTarget =
    display ?? (root ? undefined : FITTED_STORAGE[socket.designId]);
  const existingPolicyRow =
    root && ctx.db.inventoryContainerSlotPolicy?.containerId.find(root.id);
  const existingPolicy =
    root && existingPolicyRow
      ? parseContainerSlotPolicy(existingPolicyRow.policyJson, root)
      : undefined;
  if (slottedTarget) {
    validateContainerSlotPolicy(slottedTarget.policy, slottedTarget);
    if (root) {
      if (
        !existingPolicy &&
        !isSuitLockerKind(slottedTarget.policy.fixtureKind)
      )
        fail(
          "Existing storage container has no slot policy; cannot attach a display policy retroactively",
        );
      if (
        existingPolicy &&
        existingPolicy.fixtureKind !== slottedTarget.policy.fixtureKind
      )
        fail(
          `Existing container slot policy (${existingPolicy.fixtureKind}) does not match ${slottedTarget.policy.fixtureKind}`,
        );
    }
  }
  const activePolicy = existingPolicy ?? slottedTarget?.policy;
  let accessPoint: [number, number, number];
  if (rootScope)
    accessPoint = [rootScope.accessX, rootScope.accessY, rootScope.accessZ];
  else {
    const found = standingApproach(ctx, instance, deck, socket);
    if (!found) fail("Storage socket has no qualified standing approach");
    accessPoint = found;
  }
  const ammoHold =
    socket.designId === "cargo.standard.medium" &&
    definitionIds.length > 0 &&
    definitionIds.every((id) => SHIP_AMMO_IDS.has(id));
  // Empty half-metre furnishing crates match the equivalent floor freight.
  // Stocked mission kits and dedicated ordnance holds keep their issue policy.
  const quarter = CARGO_CONTAINER_SPECS["cargo-crate-quarter"];
  const grid =
    socket.designId === "cargo.standard.medium" && !definitionIds.length
      ? {
          width: quarter.gridWidth,
          height: quarter.gridHeight,
          maxMassKg: quarter.maxMassKg,
        }
      : STOCKED_CARGO_GRID;
  // An explicit suit-display conversion replaces an empty grid with the
  // fixed mannequin layout. The checks below reject occupied/nested roots.
  const shape =
    slottedTarget && !existingPolicy ? slottedTarget : (root ?? grid);
  const width = shape.width,
    height = shape.height,
    maxMassKg =
      root?.maxMassKg ??
      slottedTarget?.maxMassKg ??
      (ammoHold ? SHIP_AMMO_HOLD_KG : grid.maxMassKg);

  // Existing contents: footprints of top-level items, totals for budgets and mass.
  const members = root
    ? [...ctx.db.inventoryItemMembership.by_root.filter(root.id)]
    : [];
  const existing = members
    .map((m) => ctx.db.inventoryItem.id.find(m.itemId))
    .filter((i): i is NonNullable<typeof i> => !!i);
  const nestedContainers = root
    ? [...ctx.db.inventoryContainerScope.by_root.filter(root.id)].length
    : 1;
  if (root && slottedTarget && !existingPolicy) {
    if (
      root.kind !== "grid" ||
      root.parentItemId ||
      members.length ||
      nestedContainers !== 1
    )
      fail("A suit display requires an empty storage socket");
    validateContainerSlotPolicy(slottedTarget.policy, { width, height });
  }
  // Each requested ID is one unit. Pack new rounds by type, without changing
  // existing stacks, and charge one footprint and one UUID per resulting crate.
  const newDefinitions: (InventoryDefinition & { quantity: number })[] = [];
  for (const id of definitionIds) {
    const stack =
      !activePolicy && SHIP_AMMO_IDS.has(id)
        ? newDefinitions.find(
            (d) => d.id === id && d.quantity < (d.maxStack ?? 1),
          )
        : undefined;
    if (stack) stack.quantity++;
    else newDefinitions.push({ ...defs.preview(id), quantity: 1 });
  }
  const newStorage = newDefinitions.filter((d) => d.storage).length;
  if (existing.length + newDefinitions.length > SCOPED_INVENTORY_LIMITS.items)
    fail("Container item budget exceeded");
  if (nestedContainers + newStorage > SCOPED_INVENTORY_LIMITS.containers)
    fail("Container budget exceeded");
  const massKg =
    existing.reduce(
      (sum, i) => sum + defs.item(i).massKg * (i.quantity ?? 1),
      0,
    ) + newDefinitions.reduce((sum, d) => sum + d.massKg * d.quantity, 0);
  if (massKg > maxMassKg + 1e-8) fail("Container mass limit exceeded");

  let items: PlannedStockItem[];

  if (activePolicy) {
    const existingTopLevel = existing.filter(
      (i) => root && i.containerId === root.id,
    );
    const slotPlan = planSlotPolicyStock(
      { width, height },
      activePolicy,
      existingTopLevel,
      newDefinitions,
      (item) => defs.item(item),
    );
    if (!slotPlan.ok) fail(slotPlan.code + ": " + slotPlan.message);
    items = slotPlan.placements.map((p) => ({
      definitionId: p.definitionId,
      x: p.x,
      y: p.y,
      rotated: p.rotated,
      quantity: 1,
      slotId: p.slotId,
    }));
  } else {
    const occupied = existing
      .filter((i) => root && i.containerId === root.id)
      .map((i) => {
        const d = defs.item(i);
        return {
          locker: 0,
          x: i.x,
          y: i.y,
          width: i.rotated ? d.height : d.width,
          height: i.rotated ? d.width : d.height,
        };
      });
    // Largest first for a dense deterministic packing; ties keep the request order.
    const ordered = newDefinitions
      .map((d, index) => ({ ...d, index }))
      .sort(
        (a, b) => b.width * b.height - a.width * a.height || a.index - b.index,
      );
    let placements: ReturnType<typeof packArmorIssue>["placements"];
    try {
      placements = packArmorIssue(
        ordered,
        width,
        height,
        1,
        occupied,
      ).placements;
    } catch {
      fail("No room for these items in the storage container");
    }
    items = ordered.map((d, i) => ({
      definitionId: d.id,
      quantity: d.quantity,
      x: placements[i].x,
      y: placements[i].y,
      rotated: false,
    }));
  }

  return {
    placedObjectId,
    root,
    rootScope,
    accessPoint,
    width,
    height,
    maxMassKg,
    massKg,
    items,
    newSlotPolicy: !existingPolicy ? slottedTarget?.policy : undefined,
  };
}

/** A NEW item planned into a ship root container. `id` is filled in on insertion. */
export interface PlannedStockItem {
  definitionId: string;
  x: number;
  y: number;
  rotated: boolean;
  quantity: number;
  slotId?: string;
  id?: string;
}
type ContainerRow = NonNullable<
  ReturnType<Context["db"]["inventoryContainer"]["id"]["find"]>
>;
type ScopeRow = NonNullable<
  ReturnType<Context["db"]["inventoryContainerScope"]["containerId"]["find"]>
>;

/** Inserts planned items with fresh UUIDs, their definition pins, memberships and nested storage. */
export function insertShipStock(
  ctx: Context,
  defs: PinnedItemDefinitions,
  container: ContainerRow,
  scopeBase: Omit<ScopeRow, "containerId" | "rootContainerId" | "revision">,
  items: PlannedStockItem[],
  /** Where they come from, on their pins. */
  source?: string,
) {
  for (const item of items) {
    const id = ctx.newUuidV4().toString();
    if (
      ctx.db.inventoryItem.id.find(id) ||
      ctx.db.inventoryContainer.id.find(id)
    )
      fail("Item identity exists");
    item.id = id;
    const definition = defs.stage(id, item.definitionId);
    ctx.db.inventoryItem.insert({
      grade: 1,
      id,
      characterId: "",
      definitionId: item.definitionId,
      containerId: container.id,
      equipmentSlot: "",
      x: item.x,
      y: item.y,
      rotated: item.rotated,
      quantity: item.quantity,
    });
    commitPin(ctx, defs, id, source);
    ctx.db.inventoryItemMembership.insert({
      itemId: id,
      revision: 1n,
      containerId: container.id,
      rootContainerId: container.id,
      rootCharacterId: "",
    });
    const storage = definition.storage;
    if (storage) {
      const child = ctx.newUuidV4().toString();
      ctx.db.inventoryContainer.insert({
        ...container,
        id: child,
        parentItemId: id,
        name: definition.name + " storage",
        width: storage.width,
        height: storage.height,
        maxMassKg: storage.maxMassKg,
      });
      ctx.db.inventoryContainerScope.insert({
        ...scopeBase,
        containerId: child,
        rootContainerId: container.id,
        revision: 1n,
      });
    }
  }
}

/** Commits a `planSocketStock` plan: container binding (if new), items, nested storage. */
function commitSocketStock(
  ctx: Context,
  instance: ConstructionInstanceRow,
  deck: ConstructionDeckRow,
  socket: PrefabCargoSocket,
  plan: ReturnType<typeof planSocketStock>,
  name: string,
  defs: PinnedItemDefinitions,
) {
  const { placedObjectId, accessPoint, rootScope } = plan;
  let root = plan.root;
  const scopeBase = {
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: instance.id,
    deckId: deck.id,
    placedObjectId,
    instanceRevision: instance.revision,
    definitionRevision:
      rootScope?.definitionRevision ?? STOCKED_CARGO_DEFINITION_REVISION,
    accessX: accessPoint[0],
    accessY: accessPoint[1],
    accessZ: accessPoint[2],
    lifecycle: "active",
  };
  if (!root) {
    const id = ctx.newUuidV4().toString();
    if (ctx.db.inventoryContainer.id.find(id))
      fail("Container identity exists");
    root = {
      id,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name,
      width: plan.width,
      height: plan.height,
      maxMassKg: plan.maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: instance.id,
      localX: socket.centreM[0],
      localY: socket.centreM[1],
      carried: false,
    };
    ctx.db.inventoryContainer.insert(root);
    ctx.db.inventoryContainerScope.insert({
      ...scopeBase,
      containerId: id,
      rootContainerId: id,
      revision: 1n,
    });
    ctx.db.instanceInventoryBinding.insert({
      placedObjectId,
      containerId: id,
      instanceId: instance.id,
      deckId: deck.id,
      definitionRevision: STOCKED_CARGO_DEFINITION_REVISION,
    });
  } else
    ctx.db.inventoryContainerScope.containerId.update({
      ...rootScope!,
      revision: rootScope!.revision + 1n,
    });
  if (plan.newSlotPolicy) {
    if (root.width !== plan.width || root.height !== plan.height) {
      root = { ...root, width: plan.width, height: plan.height };
      ctx.db.inventoryContainer.id.update(root);
    }
    ctx.db.inventoryContainerSlotPolicy.insert({
      containerId: root.id,
      instanceId: instance.id,
      fixtureKind: plan.newSlotPolicy.fixtureKind,
      policyJson: JSON.stringify(plan.newSlotPolicy),
      revision: 1n,
    });
  }
  insertShipStock(ctx, defs, root, scopeBase, plan.items);
  markShipFlightDirty(ctx, instance.id);
  return root.id;
}

/**
 * Issue-time stock, inside the prefab spawner's issuing transaction (a pin's `issueStock`): binds
 * a storage socket of the freshly installed ship and fills it with NEW items. Same checks and
 * packing as the operator stock, no operator ledger row. Returns the container id.
 */
export function issueSocketStock(
  ctx: Context,
  shipId: string,
  socketKey: string,
  containerName: string,
  definitionIdsJson: string,
) {
  const name = containerName.trim();
  if (!name || name.length > 40) fail("Container name must be 1-40 characters");
  const defs = itemDefinitions(ctx);
  const definitionIds = parseDefinitionIds(definitionIdsJson, defs);
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    fail("Game-owned construction instance required");
  const { deck, socket } = prefabStorageSocket(ctx, instance, socketKey);
  const plan = planSocketStock(
    ctx,
    instance,
    deck,
    socket,
    definitionIds,
    defs,
  );
  return commitSocketStock(ctx, instance, deck, socket, plan, name, defs);
}

/** Trusted issuing/replacement helper: allocate an EMPTY, collision-qualified socket container.
 * Operator stocking still requires a nonempty item list. Reusing a valid binding is a no-op.
 * Undefined only for a tank that nobody can stand beside: the ship is as good without its place. */
export function issueEmptySocketStorage(
  ctx: Context,
  shipId: string,
  socketKey: string,
  containerName: string,
) {
  const name = containerName.trim();
  if (!name || name.length > 40) fail("Container name must be 1-40 characters");
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    fail("Game-owned construction instance required");
  const { deck, socket } = prefabStorageSocket(ctx, instance, socketKey),
    defs = itemDefinitions(ctx);
  if (
    (socket.mountId || socket.designId === FIRE_HOLDER) &&
    !standingApproach(ctx, instance, deck, socket)
  )
    return undefined;
  const stock =
    socket.designId === FIRE_HOLDER &&
    !ctx.db.instanceInventoryBinding.placedObjectId.find(
      `${shipId}:${deck.id}:${socket.key}`,
    )
      ? [EXTINGUISHER]
      : [];
  const plan = planSocketStock(ctx, instance, deck, socket, stock, defs);
  if (plan.root) return plan.root.id;
  return commitSocketStock(ctx, instance, deck, socket, plan, name, defs);
}

/** Furniture that became a storage after ships with it were issued: each of them gets it, also one that
 * its owner has changed. */
const LATER_STORAGE: ReadonlySet<string> = new Set([
  FIRE_HOLDER,
  "cabin.finds",
  KITCHEN_CUPBOARD_DESIGN,
]);
/** The storage that a ship of today comes with and this one has not: the place for a canister at each
 * tank, the furniture that holds things since then, and the lockers and benches of a plan that it was
 * raised to, or of anything new (`every`). What nobody can stand beside gets none. */
export function issueMissingStorage(
  ctx: Context,
  shipId: string,
  every = false,
) {
  const { db } = ctx,
    instance = db.constructionInstance.id.find(shipId),
    binding = instance && shipPrefabBinding(db, shipId),
    deck =
      binding &&
      [...db.constructionDeck.by_instance.filter(shipId)].find(
        (d) => d.sourceDeckId === PREFAB_DECK_ID,
      );
  if (!deck || instance?.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE) return;
  const all =
    every ||
    REGISTERED_PREFAB_PINS.some(
      (p) =>
        p.issueEmptyStorage && p.blueprintSha256 === instance.blueprintSha256,
    );
  for (const socket of prefabCargoSockets(
    binding.doc,
    0,
    binding.catalog,
    furnishingState(db, shipId).overrides,
  ))
    if (
      (all || socket.mountId || LATER_STORAGE.has(socket.designId)) &&
      !db.instanceInventoryBinding.placedObjectId.find(
        `${shipId}:${deck.id}:${socket.key}`,
      ) &&
      standingApproach(ctx, instance, deck, socket)
    )
      issueEmptySocketStorage(
        ctx,
        shipId,
        socket.key,
        furnitureName(socket.designId),
      );
}

/** Plans and (unless dryRun) commits the stock. Throws, rolling back, on any failed check. */
export function stockShipCargo(ctx: Context, args: StockShipCargoArgs) {
  requireShipOperator(ctx);
  const kind = args.dryRun ? "stock-ship-cargo-dry-run" : "stock-ship-cargo";
  const request = JSON.stringify({
    characterId: args.characterId,
    shipId: args.shipId,
    socketKey: args.socketKey,
    containerName: args.containerName,
    definitionIdsJson: args.definitionIdsJson,
  });
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const name = args.containerName.trim();
  if (!name || name.length > 40) fail("Container name must be 1-40 characters");
  const defs = itemDefinitions(ctx);
  const definitionIds = parseDefinitionIds(args.definitionIdsJson, defs);

  // The ship must be the character's active game-owned prefab ship.
  const actor = ctx.db.character.id.find(args.characterId);
  if (!actor) fail("Character not found");
  const access = ctx.db.gameShipAccess.shipId.find(args.shipId);
  if (
    !access ||
    access.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    access.owner.toHexString() !== actor.owner.toHexString()
  )
    fail("Ship is not the character's active game ship");
  const instance = ctx.db.constructionInstance.id.find(args.shipId);
  if (!instance || instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    fail("Game-owned construction instance required");
  const { deck, socket, crate } = stockTarget(ctx, instance, args.socketKey);
  const plan = planSocketStock(
    ctx,
    instance,
    deck,
    socket,
    definitionIds,
    defs,
    undefined,
    crate,
  );
  const summary = {
    characterId: actor.id,
    characterName: actor.name,
    shipId: instance.id,
    socketKey: socket.key,
    placedObjectId: plan.placedObjectId,
    containerId: plan.root?.id ?? "",
    createdContainer: !plan.root,
    accessPointM: plan.accessPoint,
    massKg: plan.massKg,
    maxMassKg: plan.maxMassKg,
    items: plan.items,
  };
  if (args.dryRun) {
    ctx.db.shipOperatorOperation.insert({
      operationId: args.operationId,
      principal: ctx.sender,
      kind,
      request,
      summaryJson: archiveJson(summary),
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    return;
  }
  const containerId = commitSocketStock(
    ctx,
    instance,
    deck,
    socket,
    plan,
    name,
    defs,
  );
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ ...summary, containerId }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/**
 * Trusted server-side helper: bind a storage socket with an opt-in handheld display slot policy
 * (`display-case`, `equipment-locker`, `equipment-cubby`) and stock 0..N compatible items.
 */
export function issueSlottedSocketStock(
  ctx: Context,
  shipId: string,
  socketKey: string,
  containerName: string,
  fixtureKind: HandheldDisplayFixtureKind,
  definitionIdsJson: string,
) {
  const name = containerName.trim();
  if (!name || name.length > 40) fail("Container name must be 1-40 characters");
  const preset = resolveDisplayPreset(fixtureKind);
  const defs = itemDefinitions(ctx);
  const definitionIds = parseDefinitionIds(definitionIdsJson, defs, true);
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    fail("Game-owned construction instance required");
  const { deck, socket } = prefabStorageSocket(ctx, instance, socketKey);
  const plan = planSocketStock(
    ctx,
    instance,
    deck,
    socket,
    definitionIds,
    defs,
    preset,
  );
  return commitSocketStock(ctx, instance, deck, socket, plan, name, defs);
}

/**
 * Operator-only, opt-in slotted container binding & stocking (#244 Phase 1).
 * Uses server-authored handheld and suit display presets. An empty bound socket
 * can opt into a suit display with the preset grid while preserving the container identity.
 */
export function stockSlottedShipCargo(
  ctx: Context,
  args: StockSlottedShipCargoArgs,
) {
  requireShipOperator(ctx);
  const kind = args.dryRun
    ? "stock-slotted-ship-cargo-dry-run"
    : "stock-slotted-ship-cargo";
  const request = JSON.stringify({
    characterId: args.characterId,
    shipId: args.shipId,
    socketKey: args.socketKey,
    containerName: args.containerName,
    fixtureKind: args.fixtureKind,
    definitionIdsJson: args.definitionIdsJson,
  });
  if (priorOperation(ctx.db, ctx.sender, args.operationId, kind, request))
    return;
  const name = args.containerName.trim();
  if (!name || name.length > 40) fail("Container name must be 1-40 characters");
  const preset = resolveDisplayPreset(args.fixtureKind);
  const defs = itemDefinitions(ctx);
  const definitionIds = parseDefinitionIds(args.definitionIdsJson, defs, true);

  const actor = ctx.db.character.id.find(args.characterId);
  if (!actor) fail("Character not found");
  const access = ctx.db.gameShipAccess.shipId.find(args.shipId);
  if (
    !access ||
    access.characterId !== actor.id ||
    access.lifecycle !== "active" ||
    access.owner.toHexString() !== actor.owner.toHexString()
  )
    fail("Ship is not the character's active game ship");
  const instance = ctx.db.constructionInstance.id.find(args.shipId);
  if (!instance || instance.workspaceId !== GAME_OWNED_TEMPLATE_NAMESPACE)
    fail("Game-owned construction instance required");
  const { deck, socket } = prefabStorageSocket(ctx, instance, args.socketKey);
  const plan = planSocketStock(
    ctx,
    instance,
    deck,
    socket,
    definitionIds,
    defs,
    preset,
  );
  const summary = {
    characterId: actor.id,
    characterName: actor.name,
    shipId: instance.id,
    socketKey: socket.key,
    fixtureKind: preset.policy.fixtureKind,
    placedObjectId: plan.placedObjectId,
    containerId: plan.root?.id ?? "",
    createdContainer: !plan.root,
    accessPointM: plan.accessPoint,
    massKg: plan.massKg,
    items: plan.items,
  };
  if (args.dryRun) {
    ctx.db.shipOperatorOperation.insert({
      operationId: args.operationId,
      principal: ctx.sender,
      kind,
      request,
      summaryJson: archiveJson(summary),
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    return;
  }
  const containerId = commitSocketStock(
    ctx,
    instance,
    deck,
    socket,
    plan,
    name,
    defs,
  );
  ctx.db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ ...summary, containerId }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
