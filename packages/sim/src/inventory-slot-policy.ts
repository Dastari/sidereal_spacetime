/**
 * Pure server-authoritative opt-in container slot compatibility and capacity rules (#244 Phase 1).
 *
 * Containers without a `ContainerSlotPolicy` retain their standard free-grid behavior unchanged.
 * Policy-backed containers enforce per-slot compatibility, 1 item UUID per slot, quantity 1 per
 * slot, and non-straddling slot placement across stocking, take, return, and equip-swap paths.
 */
import { CHARACTER_EQUIPMENT_SLOTS } from "@sidereal/content/character-components";
import {
  RACK_KINDS,
  rackKindOf,
  type RackKind,
} from "@sidereal/content/rack-kinds";
import {
  itemSize,
  stackLimit,
  type GridDefinition,
  type GridItem,
} from "./inventory";

export const CONTAINER_SLOT_POLICY_SCHEMA =
  "sidereal.container-slot-policy.v1" as const;
export const MAX_POLICY_SLOTS = 40;

export type InventorySlotSizeClass = "long" | "compact" | "any";

export type HandheldDisplayFixtureKind =
  "display-case" | "equipment-locker" | "equipment-cubby";

export interface ContainerSlotSpec {
  readonly slotId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly sizeClass?: InventorySlotSizeClass;
  readonly allowedDefinitionIds?: readonly string[];
  readonly allowedCategories?: readonly string[];
  readonly allowedEquipSlots?: readonly string[];
  /** The kinds of weapon or tool the hooks here are made for. */
  readonly allowedKinds?: readonly RackKind[];
  readonly allowNestedStorage?: boolean;
  readonly allowReservoir?: boolean;
}

export interface ContainerSlotPolicy {
  readonly schema: typeof CONTAINER_SLOT_POLICY_SCHEMA;
  readonly fixtureKind: string;
  readonly maxItemsPerSlot: 1;
  /** One thing in each place. A shelf also takes a stack. */
  readonly maxQuantityPerSlot: number;
  /** A place takes loose rounds up to this weight instead, and part of a stack goes in or out. */
  readonly maxKgPerSlot?: number;
  /** A suit stand changes only these body slots, and any other it holds something
   * for. Without it the whole outfit changes places. */
  readonly swapSlots?: readonly string[];
  readonly allowedDefinitionIds?: readonly string[];
  readonly allowedCategories?: readonly string[];
  readonly allowedEquipSlots?: readonly string[];
  readonly allowNestedStorage?: boolean;
  readonly allowReservoir?: boolean;
  readonly slots: readonly ContainerSlotSpec[];
}

export interface SlotPolicyViolation {
  readonly ok: false;
  readonly code: "slot-incompatible" | "slot-capacity" | "slot-policy-invalid";
  readonly message: string;
}

export type SlotPolicyCheckResult = { readonly ok: true } | SlotPolicyViolation;

export interface SlotStockPlacement {
  readonly slotId: string;
  readonly definitionId: string;
  readonly x: number;
  readonly y: number;
  readonly rotated: boolean;
}

export interface DisplayFixturePreset {
  readonly width: number;
  readonly height: number;
  readonly maxMassKg: number;
  readonly policy: ContainerSlotPolicy;
}

export const SUIT_LOCKER_KINDS = [
  "suit-locker-glass",
  "suit-locker-open",
  "suit-mannequin",
] as const;
export type SuitLockerKind = (typeof SUIT_LOCKER_KINDS)[number];

export function isSuitLockerKind(value: string): value is SuitLockerKind {
  return SUIT_LOCKER_KINDS.some((kind) => kind === value);
}

/** One matching place per body slot. Only the back slot can hold a storage tree. */
export function buildSuitLockerPolicy(
  fixtureKind: SuitLockerKind,
): DisplayFixturePreset {
  const slots = CHARACTER_EQUIPMENT_SLOTS.map((slotId, index) => ({
    slotId,
    x: (index % 4) * 3,
    y: Math.floor(index / 4) * 4,
    width: 3,
    height: 4,
    allowedEquipSlots: [slotId],
    allowNestedStorage: slotId === "back",
  }));
  return {
    width: 12,
    height: 12,
    maxMassKg: 100,
    policy: {
      schema: CONTAINER_SLOT_POLICY_SCHEMA,
      fixtureKind,
      maxItemsPerSlot: 1,
      maxQuantityPerSlot: 1,
      slots,
    },
  };
}

export const WEAPON_RACK_KIND = "weapon-rack";
export const GOODS_SHELF_KIND = "goods-shelf";
/** A stack on a shelf may be as large as the largest of the game. */
export const SHELF_STACK = 999;
/** One place in a row: its size in cells, and what may go there. */
export type PlaceSpec = Omit<ContainerSlotSpec, "slotId" | "x" | "y">;

/** Places in rows, as they are on the furniture. */
export function buildPlacesPolicy(
  fixtureKind: string,
  rows: readonly (readonly PlaceSpec[])[],
  maxQuantityPerSlot = 1,
): Omit<DisplayFixturePreset, "maxMassKg"> {
  let width = 0,
    y = 0;
  const slots: ContainerSlotSpec[] = [];
  for (const row of rows) {
    let x = 0;
    for (const place of row) {
      slots.push({ slotId: `place-${slots.length + 1}`, x, y, ...place });
      x += place.width;
    }
    width = Math.max(width, x);
    y += Math.max(...row.map(({ height }) => height));
  }
  const policy: ContainerSlotPolicy = {
    schema: CONTAINER_SLOT_POLICY_SCHEMA,
    fixtureKind,
    maxItemsPerSlot: 1,
    maxQuantityPerSlot,
    slots,
  };
  validateContainerSlotPolicy(policy, { width, height: y });
  return { width, height: y, policy };
}
/** A place on a rack takes these kinds of weapon, and is as large as the largest. */
export function rackPlace(
  kinds: readonly RackKind[],
  /** Guns stand on end, muzzle up. */
  upright = false,
): PlaceSpec {
  const width = Math.max(...kinds.map((kind) => RACK_KINDS[kind].width)),
    height = Math.max(...kinds.map((kind) => RACK_KINDS[kind].height));
  return {
    ...(upright ? { width: height, height: width } : { width, height }),
    allowedKinds: kinds,
  };
}
/** The hooks of a rack in rows, one kind of weapon for each. */
export function buildWeaponRackPolicy(
  rows: readonly (readonly RackKind[])[],
  upright = false,
): DisplayFixturePreset {
  const rack = buildPlacesPolicy(
    WEAPON_RACK_KIND,
    rows.map((row) => row.map((kind) => rackPlace([kind], upright))),
  );
  return { ...rack, maxMassKg: 20 * rack.policy.slots.length };
}
/** "Long guns only", or nothing for a place that takes anything. */
export function slotRule(slot: ContainerSlotSpec): string | undefined {
  if (!slot.allowedKinds) return undefined;
  const words = slot.allowedKinds.map((kind) => RACK_KINDS[kind].many),
    last = words.pop()!,
    text = words.length ? `${words.join(", ")} and ${last}` : last;
  return `${text[0]!.toUpperCase()}${text.slice(1)} only`;
}

const VALID_ID_RE = /^[a-zA-Z0-9:._-]{1,80}$/;

function validStringList(list: unknown): list is readonly string[] {
  return (
    Array.isArray(list) &&
    list.length > 0 &&
    list.length <= 256 &&
    list.every(
      (entry) =>
        typeof entry === "string" && entry.length > 0 && entry.length <= 128,
    )
  );
}

/** Deterministic size class from pinned grid footprint: max side >= 3 -> "long", <= 2 -> "compact". */
export function classifySlotItemSize(
  definition: Pick<GridDefinition, "width" | "height">,
): Exclude<InventorySlotSizeClass, "any"> {
  return Math.max(definition.width, definition.height) >= 3
    ? "long"
    : "compact";
}

/** Validate a slot policy structurally against a container's grid bounds. Throws on invalid policy. */
export function validateContainerSlotPolicy(
  policy: ContainerSlotPolicy,
  containerBounds: { readonly width: number; readonly height: number },
): void {
  if (
    !policy ||
    policy.schema !== CONTAINER_SLOT_POLICY_SCHEMA ||
    typeof policy.fixtureKind !== "string" ||
    !VALID_ID_RE.test(policy.fixtureKind)
  ) {
    throw new Error("Invalid container slot policy schema or fixtureKind");
  }
  if (
    policy.maxItemsPerSlot !== 1 ||
    !Number.isInteger(policy.maxQuantityPerSlot) ||
    policy.maxQuantityPerSlot < 1 ||
    policy.maxQuantityPerSlot > SHELF_STACK ||
    (policy.maxKgPerSlot !== undefined && !(policy.maxKgPerSlot > 0))
  ) {
    throw new Error("Container slot policy requires 1 item UUID per slot");
  }
  if (policy.swapSlots !== undefined && !validStringList(policy.swapSlots)) {
    throw new Error("Invalid container slot policy swapSlots");
  }
  if (
    policy.allowedDefinitionIds !== undefined &&
    !validStringList(policy.allowedDefinitionIds)
  ) {
    throw new Error("Invalid container slot policy allowedDefinitionIds");
  }
  if (
    policy.allowedCategories !== undefined &&
    !validStringList(policy.allowedCategories)
  ) {
    throw new Error("Invalid container slot policy allowedCategories");
  }
  if (
    policy.allowedEquipSlots !== undefined &&
    !validStringList(policy.allowedEquipSlots)
  ) {
    throw new Error("Invalid container slot policy allowedEquipSlots");
  }
  if (
    !Array.isArray(policy.slots) ||
    policy.slots.length < 1 ||
    policy.slots.length > MAX_POLICY_SLOTS
  ) {
    throw new Error(
      `Container slot policy must define 1-${MAX_POLICY_SLOTS} slots`,
    );
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < policy.slots.length; i++) {
    const slot = policy.slots[i];
    if (
      !slot ||
      typeof slot.slotId !== "string" ||
      !VALID_ID_RE.test(slot.slotId) ||
      seenIds.has(slot.slotId)
    ) {
      throw new Error("Duplicate or invalid slotId in container slot policy");
    }
    seenIds.add(slot.slotId);
    if (
      !Number.isInteger(slot.x) ||
      !Number.isInteger(slot.y) ||
      !Number.isInteger(slot.width) ||
      !Number.isInteger(slot.height) ||
      slot.x < 0 ||
      slot.y < 0 ||
      slot.width < 1 ||
      slot.height < 1 ||
      slot.x + slot.width > containerBounds.width ||
      slot.y + slot.height > containerBounds.height
    ) {
      throw new Error(`Slot ${slot.slotId} exceeds container grid bounds`);
    }
    if (
      slot.sizeClass !== undefined &&
      slot.sizeClass !== "long" &&
      slot.sizeClass !== "compact" &&
      slot.sizeClass !== "any"
    ) {
      throw new Error(`Invalid sizeClass on slot ${slot.slotId}`);
    }
    if (
      slot.allowedDefinitionIds !== undefined &&
      !validStringList(slot.allowedDefinitionIds)
    ) {
      throw new Error(`Invalid allowedDefinitionIds on slot ${slot.slotId}`);
    }
    if (
      slot.allowedCategories !== undefined &&
      !validStringList(slot.allowedCategories)
    ) {
      throw new Error(`Invalid allowedCategories on slot ${slot.slotId}`);
    }
    if (
      slot.allowedEquipSlots !== undefined &&
      !validStringList(slot.allowedEquipSlots)
    ) {
      throw new Error(`Invalid allowedEquipSlots on slot ${slot.slotId}`);
    }
    if (
      slot.allowedKinds !== undefined &&
      !(
        validStringList(slot.allowedKinds) &&
        (slot.allowedKinds as readonly string[]).every((kind) =>
          Object.hasOwn(RACK_KINDS, kind),
        )
      )
    ) {
      throw new Error(`Invalid allowedKinds on slot ${slot.slotId}`);
    }
    for (let j = 0; j < i; j++) {
      const other = policy.slots[j];
      if (
        slot.x < other.x + other.width &&
        slot.x + slot.width > other.x &&
        slot.y < other.y + other.height &&
        slot.y + slot.height > other.y
      ) {
        throw new Error(`Slots ${other.slotId} and ${slot.slotId} overlap`);
      }
    }
  }
}

/** A suit locker stored before a body slot existed gains that place. The others stay put. */
function completeSuitLocker(policy: ContainerSlotPolicy): ContainerSlotPolicy {
  if (!isSuitLockerKind(policy.fixtureKind)) return policy;
  const missing = buildSuitLockerPolicy(policy.fixtureKind).policy.slots.filter(
    ({ slotId }) => !policy.slots.some((slot) => slot.slotId === slotId),
  );
  return missing.length
    ? { ...policy, slots: [...policy.slots, ...missing] }
    : policy;
}

/** Fail-closed parser for persisted server-side policy JSON. */
export function parseContainerSlotPolicy(
  policyJson: string,
  containerBounds: { readonly width: number; readonly height: number },
): ContainerSlotPolicy {
  let parsed: unknown;
  try {
    parsed = JSON.parse(policyJson);
  } catch {
    throw new Error("Invalid container slot policy JSON");
  }
  const stored = parsed as ContainerSlotPolicy;
  validateContainerSlotPolicy(stored, containerBounds);
  const policy = completeSuitLocker(stored);
  if (policy !== stored) validateContainerSlotPolicy(policy, containerBounds);
  return policy;
}

/** Returns the single slot that completely encloses the placed item rectangle, or undefined. */
export function slotForPlacement(
  policy: ContainerSlotPolicy,
  x: number,
  y: number,
  width: number,
  height: number,
): ContainerSlotSpec | undefined {
  return policy.slots.find(
    (s) =>
      x >= s.x &&
      y >= s.y &&
      x + width <= s.x + s.width &&
      y + height <= s.y + s.height,
  );
}

/** Check whether a pinned item definition is compatible with a specific slot under `policy`. */
export function checkDefinitionCompatibleWithSlot(
  policy: ContainerSlotPolicy,
  slot: ContainerSlotSpec,
  definition: GridDefinition,
  hasNestedContainer = false,
): SlotPolicyCheckResult {
  const allowNested =
    slot.allowNestedStorage ?? policy.allowNestedStorage ?? false;
  if (!allowNested && (definition.storage || hasNestedContainer)) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Slot ${slot.slotId} does not accept nested storage items`,
    };
  }
  const allowReservoir = slot.allowReservoir ?? policy.allowReservoir ?? false;
  if (!allowReservoir && definition.reservoir) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Slot ${slot.slotId} does not accept liquid reservoir items`,
    };
  }
  if (
    policy.allowedDefinitionIds &&
    !policy.allowedDefinitionIds.includes(definition.id)
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} is not allowed in ${policy.fixtureKind}`,
    };
  }
  if (
    slot.allowedDefinitionIds &&
    !slot.allowedDefinitionIds.includes(definition.id)
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} is not allowed in slot ${slot.slotId}`,
    };
  }
  if (
    policy.allowedCategories &&
    (!definition.category ||
      !policy.allowedCategories.includes(definition.category))
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} category is not allowed in ${policy.fixtureKind}`,
    };
  }
  if (
    slot.allowedCategories &&
    (!definition.category ||
      !slot.allowedCategories.includes(definition.category))
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} category is not allowed in slot ${slot.slotId}`,
    };
  }
  if (
    policy.allowedEquipSlots &&
    (!definition.equipSlot ||
      !policy.allowedEquipSlots.includes(definition.equipSlot))
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} equipment slot is not allowed in ${policy.fixtureKind}`,
    };
  }
  if (
    slot.allowedEquipSlots &&
    (!definition.equipSlot ||
      !slot.allowedEquipSlots.includes(definition.equipSlot))
  ) {
    return {
      ok: false,
      code: "slot-incompatible",
      message: `Item ${definition.id} equipment slot is not allowed in slot ${slot.slotId}`,
    };
  }
  if (slot.allowedKinds) {
    const kind = rackKindOf(definition);
    if (!kind || !slot.allowedKinds.includes(kind))
      return {
        ok: false,
        code: "slot-incompatible",
        message: slotRule(slot)!,
      };
  }
  const requiredSize = slot.sizeClass ?? "any";
  if (requiredSize !== "any") {
    const actualSize = classifySlotItemSize(definition);
    if (actualSize !== requiredSize) {
      return {
        ok: false,
        code: "slot-incompatible",
        message: `Slot ${slot.slotId} requires ${requiredSize} stock; ${definition.id} is ${actualSize}`,
      };
    }
  }
  return { ok: true };
}

/**
 * Validates every item currently placed inside a policy-backed container:
 * - policy itself matches container bounds
 * - unique item UUIDs
 * - quantity <= 1 per item
 * - each item lies wholly inside one defined slot
 * - at most 1 item UUID per slot
 * - every item is compatible with its slot
 */
export function validateContainerAgainstSlotPolicy(
  containerBounds: { readonly width: number; readonly height: number },
  policy: ContainerSlotPolicy,
  itemsInContainer: readonly GridItem[],
  resolveDefinition: (
    item: Pick<GridItem, "id" | "definitionId">,
  ) => GridDefinition | undefined,
  nestedParentItemIds?: ReadonlySet<string>,
): SlotPolicyCheckResult {
  try {
    validateContainerSlotPolicy(policy, containerBounds);
  } catch (error) {
    return {
      ok: false,
      code: "slot-policy-invalid",
      message:
        error instanceof Error
          ? error.message
          : "Invalid container slot policy",
    };
  }

  const seenItemIds = new Set<string>();
  const occupiedSlots = new Map<string, string>();

  for (const item of itemsInContainer) {
    if (seenItemIds.has(item.id)) {
      return {
        ok: false,
        code: "slot-capacity",
        message: `Duplicate item identity ${item.id} in slotted container`,
      };
    }
    seenItemIds.add(item.id);

    const qty = item.quantity ?? 1;
    const definition = resolveDefinition(item);
    const most =
      policy.maxKgPerSlot && definition
        ? stackLimit({ slotPolicy: policy }, definition)
        : policy.maxQuantityPerSlot;
    if (!Number.isInteger(qty) || qty < 1 || qty > most) {
      return {
        ok: false,
        code: "slot-capacity",
        message: `Slot policy allows quantity ${most} per slot`,
      };
    }

    if (!definition) {
      return {
        ok: false,
        code: "slot-incompatible",
        message: `Unknown item definition ${item.definitionId}`,
      };
    }

    const size = itemSize(item, definition);
    const slot = slotForPlacement(
      policy,
      item.x,
      item.y,
      size.width,
      size.height,
    );
    if (!slot) {
      return {
        ok: false,
        code: "slot-capacity",
        message: `Item ${item.definitionId} must be placed cleanly inside a single slot`,
      };
    }

    const existingId = occupiedSlots.get(slot.slotId);
    if (existingId !== undefined) {
      return {
        ok: false,
        code: "slot-capacity",
        message: `Slot ${slot.slotId} already holds an item (maximum 1 item per slot)`,
      };
    }
    occupiedSlots.set(slot.slotId, item.id);

    const compat = checkDefinitionCompatibleWithSlot(
      policy,
      slot,
      definition,
      nestedParentItemIds?.has(item.id) ?? false,
    );
    if (!compat.ok) return compat;
  }

  return { ok: true };
}

/** Finds an orientation (unrotated preferred) that fits inside a slot's dimensions. */
export function fitDefinitionInSlot(
  slot: ContainerSlotSpec,
  definition: Pick<GridDefinition, "width" | "height">,
): { readonly rotated: boolean } | undefined {
  if (definition.width <= slot.width && definition.height <= slot.height) {
    return { rotated: false };
  }
  if (definition.height <= slot.width && definition.width <= slot.height) {
    return { rotated: true };
  }
  return undefined;
}

/**
 * Deterministic stocking planner for policy-backed containers:
 * verifies existing items, checks each incoming definition for compatibility and fit, and
 * assigns free slots (1 item UUID per slot) without modifying state on failure.
 */
export function planSlotPolicyStock(
  containerBounds: { readonly width: number; readonly height: number },
  policy: ContainerSlotPolicy,
  existingItems: readonly GridItem[],
  incomingDefinitions: readonly GridDefinition[],
  resolveExistingDefinition: (
    item: Pick<GridItem, "id" | "definitionId">,
  ) => GridDefinition | undefined,
):
  | { readonly ok: true; readonly placements: readonly SlotStockPlacement[] }
  | SlotPolicyViolation {
  const existingCheck = validateContainerAgainstSlotPolicy(
    containerBounds,
    policy,
    existingItems,
    resolveExistingDefinition,
  );
  if (!existingCheck.ok) return existingCheck;

  const occupiedSlotIds = new Set<string>();
  for (const item of existingItems) {
    const def = resolveExistingDefinition(item)!;
    const size = itemSize(item, def);
    const slot = slotForPlacement(
      policy,
      item.x,
      item.y,
      size.width,
      size.height,
    );
    if (slot) occupiedSlotIds.add(slot.slotId);
  }

  const placements: SlotStockPlacement[] = [];
  for (const def of incomingDefinitions) {
    let anyCompatibleSlot = false;
    let chosen: SlotStockPlacement | undefined;
    let firstReason: SlotPolicyViolation | undefined;

    for (const slot of policy.slots) {
      const compat = checkDefinitionCompatibleWithSlot(
        policy,
        slot,
        def,
        false,
      );
      if (!compat.ok) {
        firstReason ??= compat;
        continue;
      }
      const fit = fitDefinitionInSlot(slot, def);
      if (!fit) {
        firstReason ??= {
          ok: false,
          code: "slot-incompatible",
          message: `Item ${def.id} (${def.width}x${def.height}) does not fit slot ${slot.slotId} (${slot.width}x${slot.height})`,
        };
        continue;
      }
      anyCompatibleSlot = true;
      if (occupiedSlotIds.has(slot.slotId)) continue;
      occupiedSlotIds.add(slot.slotId);
      chosen = {
        slotId: slot.slotId,
        definitionId: def.id,
        x: slot.x,
        y: slot.y,
        rotated: fit.rotated,
      };
      break;
    }

    if (!chosen) {
      if (!anyCompatibleSlot) {
        return (
          firstReason ?? {
            ok: false,
            code: "slot-incompatible",
            message: `Item ${def.id} is incompatible with ${policy.fixtureKind}`,
          }
        );
      }
      return {
        ok: false,
        code: "slot-capacity",
        message: `No free compatible slot remaining in ${policy.fixtureKind} for ${def.id}`,
      };
    }
    placements.push(chosen);
  }

  return { ok: true, placements };
}

/**
 * Preset slot-policy builders aligned with #244 equipment display fixtures using HANDHELD_DEFINITIONS IDs:
 * - `display-case`: 3 positions (long & compact), 4x2 each in a 4x6 grid
 * - `equipment-locker`: 4 positions (long), 4x2 each in an 8x4 grid
 * - `equipment-cubby`: 9 positions (compact), 2x2 each in a 6x6 grid
 */
export function buildHandheldDisplayPolicy(
  fixtureKind: HandheldDisplayFixtureKind,
  handheldDefinitionIds: readonly string[],
): DisplayFixturePreset {
  if (!validStringList(handheldDefinitionIds)) {
    throw new Error(
      "handheldDefinitionIds must be a non-empty list of definition IDs",
    );
  }
  const allowedDefinitionIds = [...new Set(handheldDefinitionIds)];

  if (fixtureKind === "display-case") {
    const policy: ContainerSlotPolicy = {
      schema: CONTAINER_SLOT_POLICY_SCHEMA,
      fixtureKind,
      maxItemsPerSlot: 1,
      maxQuantityPerSlot: 1,
      allowedDefinitionIds,
      allowNestedStorage: false,
      allowReservoir: false,
      slots: [
        { slotId: "slot-0", x: 0, y: 0, width: 4, height: 2, sizeClass: "any" },
        { slotId: "slot-1", x: 0, y: 2, width: 4, height: 2, sizeClass: "any" },
        { slotId: "slot-2", x: 0, y: 4, width: 4, height: 2, sizeClass: "any" },
      ],
    };
    return { width: 4, height: 6, maxMassKg: 40, policy };
  }

  if (fixtureKind === "equipment-locker") {
    const policy: ContainerSlotPolicy = {
      schema: CONTAINER_SLOT_POLICY_SCHEMA,
      fixtureKind,
      maxItemsPerSlot: 1,
      maxQuantityPerSlot: 1,
      allowedDefinitionIds,
      allowNestedStorage: false,
      allowReservoir: false,
      slots: [
        {
          slotId: "slot-0",
          x: 0,
          y: 0,
          width: 4,
          height: 2,
          sizeClass: "long",
        },
        {
          slotId: "slot-1",
          x: 4,
          y: 0,
          width: 4,
          height: 2,
          sizeClass: "long",
        },
        {
          slotId: "slot-2",
          x: 0,
          y: 2,
          width: 4,
          height: 2,
          sizeClass: "long",
        },
        {
          slotId: "slot-3",
          x: 4,
          y: 2,
          width: 4,
          height: 2,
          sizeClass: "long",
        },
      ],
    };
    return { width: 8, height: 4, maxMassKg: 60, policy };
  }

  const slots: ContainerSlotSpec[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      slots.push({
        slotId: `slot-${row * 3 + col}`,
        x: col * 2,
        y: row * 2,
        width: 2,
        height: 2,
        sizeClass: "compact",
      });
    }
  }
  const policy: ContainerSlotPolicy = {
    schema: CONTAINER_SLOT_POLICY_SCHEMA,
    fixtureKind,
    maxItemsPerSlot: 1,
    maxQuantityPerSlot: 1,
    allowedDefinitionIds,
    allowNestedStorage: false,
    allowReservoir: false,
    slots,
  };
  return { width: 6, height: 6, maxMassKg: 45, policy };
}
