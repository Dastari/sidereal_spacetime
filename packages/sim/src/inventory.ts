import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
/** Pure bounded inventory placement and mass rules. A drag is an intent, never
 * a persistent item location; every instance has one container or equipment slot. */
export interface GridItem {
  id: string;
  definitionId: string;
  containerId: string;
  equipmentSlot: string;
  x: number;
  y: number;
  rotated: boolean;
  quantity?: number;
  grade?: number;
}
export interface GridContainer {
  id: string;
  parentItemId: string;
  kind: string;
  width: number;
  height: number;
  maxMassKg: number;
  capacityLitres: number;
  amountLitres: number;
  liquidType: string;
  /** True only on the root grid of a loose dry cargo crate. */
  dryCargo?: boolean;
  /** Of the rules for its places only what counts for its stacks. */
  slotPolicy?: { readonly maxKgPerSlot?: number } | null;
}
export interface GridDefinition {
  id: string;
  width: number;
  height: number;
  massKg: number;
  equipSlot?: string;
  maxStack?: number;
  category?: string;
  twoHanded?: boolean;
  pose?: "pistol" | "rifle";
  role?: string;
  tags?: readonly string[];
  storage?: { width: number; height: number; maxMassKg: number };
  reservoir?: { capacityLitres: number; liquidType: string };
}
export type InventoryLocation = Pick<
  GridItem,
  "containerId" | "equipmentSlot" | "x" | "y" | "rotated"
>;
export interface InventorySnapshot {
  items: readonly GridItem[];
  containers: readonly GridContainer[];
}
/** The most one change may touch: two of the largest crates (192 cells each), the pockets, and
 * the bags in them. A smaller number would lock a crate that is only full. */
export const INVENTORY_LIMITS = Object.freeze({ items: 1024, containers: 512 });
const MAX_DEPTH = 6;
type StackDefinition = Pick<GridDefinition, "id" | "maxStack" | "massKg">;
type StackContainer = Pick<GridContainer, "slotPolicy" | "dryCargo">;
const shells = new Set(
  SHIP_AMMO_DEFINITIONS.filter((d) => (d.maxStack ?? 1) > 1).map((d) => d.id),
);
export const denseShells = (
  container: StackContainer | undefined,
  id: string,
) =>
  !!container?.dryCargo && container.slotPolicy === undefined && shells.has(id);

/** Crated shells retain their old 200 kg packing density on any free cargo
 * grid. Carried packs keep the portable limit. A missile is always one item. */
export function cargoStackLimit(d: StackDefinition) {
  return shells.has(d.id) && (d.maxStack ?? 1) > 1 && d.massKg > 0
    ? Math.max(1, Math.ceil(200 / d.massKg - 1e-9))
    : (d.maxStack ?? 1);
}

export function stackLimit(
  container: StackContainer | undefined,
  d: StackDefinition,
) {
  const { maxStack = 1, massKg } = d;
  const kg = container?.slotPolicy?.maxKgPerSlot;
  if (kg && maxStack > 1) return Math.max(1, Math.ceil(kg / massKg - 1e-9));
  return container?.dryCargo && container.slotPolicy === undefined
    ? cargoStackLimit(d)
    : maxStack;
}
export function itemSize(item: GridItem, definition: GridDefinition) {
  return item.rotated
    ? { width: definition.height, height: definition.width }
    : { width: definition.width, height: definition.height };
}
/**
 * Definitions are either a catalogue (looked up by `definitionId`) or a resolver of each
 * instance's pinned definition (X-2: two instances of one item may pin different revisions).
 */
export type DefinitionResolver = (
  item: Pick<GridItem, "id" | "definitionId">,
) => GridDefinition | undefined;
export type GridDefinitions = readonly GridDefinition[] | DefinitionResolver;
export function definitionResolver(
  definitions: GridDefinitions,
): DefinitionResolver {
  if (typeof definitions === "function") return definitions;
  const byId = new Map(definitions.map((d) => [d.id, d]));
  return (item) => byId.get(item.definitionId);
}
export function inventoryMass(
  snapshot: InventorySnapshot,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
) {
  // Weighing has no budget: a full crate, or a ship with many, is still weighed.
  const defs = definitionResolver(definitions),
    items = new Map(snapshot.items.map((item) => [item.id, item]));
  const inside = new Map<string, GridItem[]>(),
    parts = new Map<string, GridContainer[]>();
  const add = <T>(lists: Map<string, T[]>, id: string, row: T) => {
    const list = lists.get(id);
    if (list) list.push(row);
    else lists.set(id, [row]);
  };
  for (const item of snapshot.items) add(inside, item.containerId, item);
  for (const c of snapshot.containers) add(parts, c.parentItemId, c);
  const memo = new Map<string, number>();
  const itemMass = (id: string, path: string[] = []): number => {
    if (path.includes(id) || path.length > MAX_DEPTH)
      throw new Error("Container cycle or nesting limit");
    if (memo.has(id)) return memo.get(id)!;
    const item = items.get(id),
      definition = item && defs(item);
    if (!item || !definition)
      throw new Error("Unknown item definition or instance");
    const qty = item.quantity ?? 1;
    if (!Number.isInteger(qty) || qty < 1)
      throw new Error("Invalid item stack quantity");
    let mass = definition.massKg * qty;
    for (const container of parts.get(id) ?? [])
      mass += containerMass(container, [...path, id]);
    memo.set(id, mass);
    return mass;
  };
  const containerMass = (
    container: GridContainer,
    path: string[] = [],
  ): number =>
    container.kind === "liquid"
      ? container.amountLitres * (liquidDensity[container.liquidType] ?? 0)
      : (inside.get(container.id) ?? []).reduce(
          (sum, item) => sum + itemMass(item.id, path),
          0,
        );
  for (const item of snapshot.items) itemMass(item.id);
  return {
    itemMass: (id: string) => itemMass(id),
    containerMass: (id: string) => {
      const c = snapshot.containers.find((c) => c.id === id);
      if (!c) throw new Error("Unknown container");
      return containerMass(c);
    },
  };
}
/** Why `validateInventory` refuses for weight. */
export const PAYLOAD_LIMIT = "Container payload limit exceeded",
  CARRY_LIMIT = "Character carry limit exceeded";
export function validateInventory(
  snapshot: InventorySnapshot,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
  pocketsId: string,
  carryLimitKg: number,
) {
  if (
    snapshot.items.length > INVENTORY_LIMITS.items ||
    snapshot.containers.length > INVENTORY_LIMITS.containers
  )
    throw new Error("Inventory budget exceeded");
  const defs = definitionResolver(definitions),
    containers = new Map(snapshot.containers.map((c) => [c.id, c]));
  const itemIds = new Set(snapshot.items.map((i) => i.id));
  if (
    itemIds.size !== snapshot.items.length ||
    containers.size !== snapshot.containers.length
  )
    throw new Error("Duplicate inventory identity");
  const slots = new Set<string>();
  const parentItemIds = new Set<string>();
  for (const container of snapshot.containers) {
    if (container.parentItemId) {
      if (!itemIds.has(container.parentItemId))
        throw new Error("Container has no parent item");
      parentItemIds.add(container.parentItemId);
    }
    if (container.kind !== "grid" && container.kind !== "liquid")
      throw new Error("Unknown storage kind");
    if (
      container.kind === "grid" &&
      (!Number.isInteger(container.width) ||
        !Number.isInteger(container.height) ||
        container.width < 1 ||
        container.height < 1 ||
        container.width > 16 ||
        container.height > 16)
    )
      throw new Error("Invalid grid bounds");
    if (
      container.kind === "liquid" &&
      (!Number.isFinite(container.amountLitres) ||
        !Number.isFinite(container.capacityLitres) ||
        container.amountLitres < 0 ||
        container.amountLitres > container.capacityLitres ||
        ((container.liquidType !== "" || container.amountLitres > 0) &&
          !(container.liquidType in liquidDensity)))
    )
      throw new Error("Invalid reservoir contents");
  }
  const placed = new Map<
    string,
    { x: number; y: number; width: number; height: number }[]
  >();
  for (const item of snapshot.items) {
    const definition = defs(item);
    if (!definition) throw new Error("Unknown item definition");
    const qty = item.quantity ?? 1;
    const maxStack = definition.maxStack ?? 1;
    if (!Number.isInteger(maxStack) || maxStack < 1)
      throw new Error("Invalid item stack limit");
    if (!Number.isInteger(qty) || qty < 1)
      throw new Error("Invalid item stack quantity");
    if (qty > stackLimit(containers.get(item.containerId), definition))
      throw new Error("Item stack quantity exceeds limit");
    if (qty > 1 && parentItemIds.has(item.id))
      throw new Error("Container or reservoir items cannot stack");
    if (Boolean(item.containerId) === Boolean(item.equipmentSlot))
      throw new Error("Item must have exactly one location");
    if (item.equipmentSlot) {
      if (qty > 1) throw new Error("Split stack before equipping");
      if (item.equipmentSlot !== definition.equipSlot)
        throw new Error("Item does not fit this equipment slot");
      if (slots.has(item.equipmentSlot))
        throw new Error("Equipment slot occupied");
      slots.add(item.equipmentSlot);
      continue;
    }
    const container = containers.get(item.containerId);
    if (!container || container.kind !== "grid")
      throw new Error("Items require a grid container");
    const size = itemSize(item, definition);
    if (
      !Number.isInteger(item.x) ||
      !Number.isInteger(item.y) ||
      item.x < 0 ||
      item.y < 0 ||
      item.x + size.width > container.width ||
      item.y + size.height > container.height
    )
      throw new Error("Item extends outside the container");
    const before = placed.get(item.containerId) ?? [];
    if (
      before.some(
        (other) =>
          item.x < other.x + other.width &&
          item.x + size.width > other.x &&
          item.y < other.y + other.height &&
          item.y + size.height > other.y,
      )
    )
      throw new Error("Inventory items overlap");
    before.push({ x: item.x, y: item.y, ...size });
    placed.set(item.containerId, before);
  }
  const mass = inventoryMass(snapshot, definitions, liquidDensity);
  for (const container of snapshot.containers)
    if (mass.containerMass(container.id) > container.maxMassKg + 1e-8)
      throw new Error(PAYLOAD_LIMIT);
  const carried =
    mass.containerMass(pocketsId) +
    snapshot.items
      .filter((i) => i.equipmentSlot)
      .reduce((sum, item) => sum + mass.itemMass(item.id), 0);
  if (carried > carryLimitKg + 1e-8) throw new Error(CARRY_LIMIT);
  return carried;
}
export function placeInventoryItem(
  snapshot: InventorySnapshot,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
  pocketsId: string,
  carryLimitKg: number,
  itemId: string,
  location: InventoryLocation,
) {
  if (!snapshot.items.some((item) => item.id === itemId))
    throw new Error("Item unavailable");
  const result = {
    ...snapshot,
    items: snapshot.items.map((item) =>
      item.id === itemId ? { ...item, ...location } : item,
    ),
  };
  validateInventory(
    result,
    definitions,
    liquidDensity,
    pocketsId,
    carryLimitKg,
  );
  return result.items;
}
/**
 * Where a thing may go when the player has not chosen a place: the worn pack,
 * the pockets, then any other worn bag. Never a bag that is packed inside
 * another one: whoever looks for the thing would not find it (#652).
 */
export function automaticStorage(
  { items, containers }: InventorySnapshot,
  pocketsId: string | undefined,
): string[] {
  const worn = new Map(
    items.filter((i) => i.equipmentSlot).map((i) => [i.id, i.equipmentSlot]),
  );
  const rank = (c: GridContainer) =>
    worn.get(c.parentItemId) === "back" ? 0 : c.id === pocketsId ? 1 : 2;
  return containers
    .filter(
      (c) =>
        c.kind === "grid" && (c.id === pocketsId || worn.has(c.parentItemId)),
    )
    .sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1))
    .map((c) => c.id);
}
/** Finds a legal complete move, including payload/nesting/carry checks. */
export function firstInventoryPlacement(
  snapshot: InventorySnapshot,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
  pocketsId: string,
  carryLimitKg: number,
  itemId: string,
  containerId: string,
): InventoryLocation | undefined {
  const container = snapshot.containers.find((c) => c.id === containerId);
  if (!container || container.kind !== "grid") return;
  const defs = definitionResolver(definitions);
  const item = snapshot.items.find((i) => i.id === itemId),
    definition = item && defs(item);
  if (!item || !definition) return;
  const occupied = snapshot.items
    .filter((i) => i.containerId === containerId && i.id !== itemId)
    .map((i) => ({
      item: i,
      size: itemSize(i, defs(i)!),
    }));
  for (const rotated of [item.rotated, !item.rotated])
    for (let y = 0; y < container.height; y++)
      for (let x = 0; x < container.width; x++) {
        const width = rotated ? definition.height : definition.width,
          height = rotated ? definition.width : definition.height;
        if (
          x + width > container.width ||
          y + height > container.height ||
          occupied.some(
            (o) =>
              x < o.item.x + o.size.width &&
              x + width > o.item.x &&
              y < o.item.y + o.size.height &&
              y + height > o.item.y,
          )
        )
          continue;
        const location = { containerId, equipmentSlot: "", x, y, rotated };
        try {
          placeInventoryItem(
            snapshot,
            definitions,
            liquidDensity,
            pocketsId,
            carryLimitKg,
            itemId,
            location,
          );
          return location;
        } catch {}
      }
}

export interface LiquidTransferPlan {
  source: GridContainer;
  destination: GridContainer;
  containers: GridContainer[];
  transferredLitres: number;
  carriedMassKg: number;
}

/** Pure validated liquid transfer between two liquid reservoirs in a snapshot. */
export function planLiquidTransfer(
  snapshot: InventorySnapshot,
  definitions: GridDefinitions,
  liquidDensity: Readonly<Record<string, number>>,
  pocketsId: string,
  carryLimitKg: number,
  sourceContainerId: string,
  destinationContainerId: string,
  litres: number,
): LiquidTransferPlan {
  if (!Number.isFinite(litres) || litres <= 0)
    throw new Error("Transfer volume must be a positive finite number");
  if (sourceContainerId === destinationContainerId)
    throw new Error("Source and destination reservoirs must be distinct");
  const source = snapshot.containers.find((c) => c.id === sourceContainerId);
  const destination = snapshot.containers.find(
    (c) => c.id === destinationContainerId,
  );
  if (!source || !destination)
    throw new Error("Reservoir container unavailable");
  if (source.kind !== "liquid" || destination.kind !== "liquid")
    throw new Error("Liquid transfers require liquid reservoir containers");
  if (
    !Number.isFinite(source.amountLitres) ||
    !Number.isFinite(source.capacityLitres) ||
    !Number.isFinite(destination.amountLitres) ||
    !Number.isFinite(destination.capacityLitres)
  )
    throw new Error("Invalid reservoir contents");
  if (!(source.liquidType in liquidDensity))
    throw new Error("Unknown source liquid type");
  const destinationLiquidType =
    destination.amountLitres === 0 && !destination.liquidType
      ? source.liquidType
      : destination.liquidType;
  if (destinationLiquidType !== source.liquidType)
    throw new Error("Cannot mix different liquid types");
  if (litres > source.amountLitres + 1e-9)
    throw new Error("Insufficient liquid in source reservoir");
  const transferredLitres = Math.min(litres, source.amountLitres);
  const freeCapacity = destination.capacityLitres - destination.amountLitres;
  if (transferredLitres > freeCapacity + 1e-9)
    throw new Error("Destination reservoir capacity exceeded");
  const nextSource: GridContainer = {
    ...source,
    amountLitres: Math.max(0, source.amountLitres - transferredLitres),
  };
  const nextDestination: GridContainer = {
    ...destination,
    liquidType: destinationLiquidType,
    amountLitres: Math.min(
      destination.capacityLitres,
      destination.amountLitres + transferredLitres,
    ),
  };
  const containers = snapshot.containers.map((c) =>
    c.id === source.id
      ? nextSource
      : c.id === destination.id
        ? nextDestination
        : c,
  );
  const carriedMassKg = validateInventory(
    { ...snapshot, containers },
    definitions,
    liquidDensity,
    pocketsId,
    carryLimitKg,
  );
  return {
    source: nextSource,
    destination: nextDestination,
    containers,
    transferredLitres,
    carriedMassKg,
  };
}
