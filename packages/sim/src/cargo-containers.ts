/**
 * Pure deterministic multi-size cargo container placement and transfer rules (#186).
 *
 * No database or world-adapter dependencies: validates size classes, rotated deck
 * footprints, AABB non-overlap, slot/mass/stacking capacity and atomic transfer plans.
 */
import {
  CARGO_CONTAINER_SPECS,
  isCargoContainerSizeClass,
  type CargoContainerSpec,
} from "@sidereal/content/cargo-containers";

export type {
  CargoContainerMountKind,
  CargoContainerSizeClass,
  CargoContainerSpec,
} from "@sidereal/content/cargo-containers";
export {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_CONTAINER_SPECS,
  isCargoContainerSizeClass,
} from "@sidereal/content/cargo-containers";

export type CargoValidationErrorCode =
  | "invalid_size_class"
  | "invalid_rotation"
  | "invalid_coordinates"
  | "invalid_bounds"
  | "out_of_bounds"
  | "overlap"
  | "same_container"
  | "invalid_container_kind"
  | "item_not_found"
  | "invalid_quantity"
  | "cannot_split_nested_container"
  | "mass_limit_exceeded"
  | "carry_limit_exceeded"
  | "invalid_merge_target"
  | "stack_limit_exceeded"
  | "no_slot_capacity"
  | "invalid_placement";

export type CargoValidationResult<T> =
  | ({ readonly ok: true } & T)
  | {
      readonly ok: false;
      readonly code: CargoValidationErrorCode;
      readonly message: string;
    };

export interface PlacedCargoFootprint {
  readonly id: string;
  readonly deckId: string;
  readonly sizeClass: string;
  readonly x: number;
  readonly y: number;
  readonly quarterTurns: number;
}

export interface DeckCargoGridBounds {
  readonly minX: number;
  readonly minY: number;
  /** Exclusive upper X bound in grid cells. */
  readonly maxX: number;
  /** Exclusive upper Y bound in grid cells. */
  readonly maxY: number;
}

export interface CargoGridPlacementInput {
  /** Existing container UUID to ignore when validating a move/rotate. */
  readonly containerId?: string;
  readonly deckId: string;
  readonly sizeClass: string;
  readonly x: number;
  readonly y: number;
  readonly quarterTurns: number;
  readonly bounds: DeckCargoGridBounds;
  readonly existing: readonly PlacedCargoFootprint[];
}

export interface CargoGridPlacementSuccess {
  readonly spec: CargoContainerSpec;
  readonly footprint: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface CargoTransferItemState {
  readonly id: string;
  readonly definitionId: string;
  readonly x: number;
  readonly y: number;
  readonly rotated: boolean;
  readonly quantity: number;
  readonly width: number;
  readonly height: number;
  readonly unitMassKg: number;
  readonly nestedMassKg?: number;
  readonly maxStack?: number;
}

export interface CargoTransferContainerState {
  readonly id: string;
  readonly kind: string;
  readonly width: number;
  readonly height: number;
  readonly maxMassKg: number;
  readonly slotCount?: number;
  readonly items: readonly CargoTransferItemState[];
  readonly currentMassKg?: number;
}

export interface CargoTransferCarryCheck {
  readonly currentCarriedMassKg: number;
  readonly carryLimitKg: number;
  readonly sourceCarried: boolean;
  readonly destinationCarried: boolean;
}

export interface CargoTransferValidationInput {
  readonly itemId: string;
  readonly quantity: number;
  readonly source: CargoTransferContainerState;
  readonly destination: CargoTransferContainerState;
  readonly targetX?: number;
  readonly targetY?: number;
  readonly targetRotated?: boolean;
  readonly mergeTargetItemId?: string;
  readonly carryCheck?: CargoTransferCarryCheck;
}

export type CargoTransferMode =
  "move" | "split" | "merge-all" | "merge-partial";

export interface CargoTransferPlan {
  readonly mode: CargoTransferMode;
  readonly mergeTargetItemId?: string;
  readonly placement?: {
    readonly x: number;
    readonly y: number;
    readonly rotated: boolean;
  };
  readonly remainingSourceQuantity: number;
  readonly destinationQuantity: number;
  readonly transferMassKg: number;
  readonly destinationMassKg: number;
}

const MASS_EPSILON = 1e-8;

function fail(
  code: CargoValidationErrorCode,
  message: string,
): {
  readonly ok: false;
  readonly code: CargoValidationErrorCode;
  readonly message: string;
} {
  return { ok: false, code, message };
}

/** Resolve canonical cargo container spec by size class, or undefined if unknown. */
export function cargoContainerSpec(
  sizeClass: string,
): CargoContainerSpec | undefined {
  return isCargoContainerSizeClass(sizeClass)
    ? CARGO_CONTAINER_SPECS[sizeClass]
    : undefined;
}

/** Compute integer cell footprint width/height after quarter-turn rotation (0..3). */
export function cargoFootprintForRotation(
  spec: Pick<CargoContainerSpec, "footprintCellsX" | "footprintCellsY">,
  quarterTurns: number,
): { readonly width: number; readonly height: number } | undefined {
  if (!Number.isInteger(quarterTurns) || quarterTurns < 0 || quarterTurns > 3)
    return undefined;
  return quarterTurns % 2 === 1
    ? { width: spec.footprintCellsY, height: spec.footprintCellsX }
    : { width: spec.footprintCellsX, height: spec.footprintCellsY };
}

function aabbOverlaps(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/** Validate deck placement bounds and AABB non-overlap against existing cargo containers. */
export function validateCargoGridPlacement(
  input: CargoGridPlacementInput,
): CargoValidationResult<CargoGridPlacementSuccess> {
  const spec = cargoContainerSpec(input.sizeClass);
  if (!spec)
    return fail(
      "invalid_size_class",
      `Unknown cargo container size class: ${input.sizeClass}`,
    );
  const rotated = cargoFootprintForRotation(spec, input.quarterTurns);
  if (!rotated)
    return fail(
      "invalid_rotation",
      "Cargo container quarterTurns must be an integer 0..3",
    );
  if (
    !Number.isInteger(input.x) ||
    !Number.isInteger(input.y) ||
    !Number.isFinite(input.x) ||
    !Number.isFinite(input.y)
  )
    return fail(
      "invalid_coordinates",
      "Cargo container grid coordinates must be finite integers",
    );
  const { bounds } = input;
  if (
    !Number.isInteger(bounds.minX) ||
    !Number.isInteger(bounds.minY) ||
    !Number.isInteger(bounds.maxX) ||
    !Number.isInteger(bounds.maxY) ||
    bounds.minX >= bounds.maxX ||
    bounds.minY >= bounds.maxY
  )
    return fail("invalid_bounds", "Deck cargo grid bounds are invalid");
  if (
    input.x < bounds.minX ||
    input.y < bounds.minY ||
    input.x + rotated.width > bounds.maxX ||
    input.y + rotated.height > bounds.maxY
  )
    return fail(
      "out_of_bounds",
      "Cargo container footprint extends outside deck cargo bounds",
    );
  for (const other of input.existing) {
    if (other.deckId !== input.deckId) continue;
    if (input.containerId && other.id === input.containerId) continue;
    const otherSpec = cargoContainerSpec(other.sizeClass);
    const otherSize =
      otherSpec && cargoFootprintForRotation(otherSpec, other.quarterTurns);
    if (!otherSpec || !otherSize)
      return fail(
        "invalid_size_class",
        `Existing cargo container ${other.id} has invalid size class or rotation`,
      );
    if (
      aabbOverlaps(
        input.x,
        input.y,
        rotated.width,
        rotated.height,
        other.x,
        other.y,
        otherSize.width,
        otherSize.height,
      )
    )
      return fail(
        "overlap",
        `Cargo container footprint overlaps existing container ${other.id}`,
      );
  }
  return {
    ok: true,
    spec,
    footprint: {
      x: input.x,
      y: input.y,
      width: rotated.width,
      height: rotated.height,
    },
  };
}

function itemGridDims(
  item: Pick<CargoTransferItemState, "width" | "height" | "rotated">,
) {
  return item.rotated
    ? { width: item.height, height: item.width }
    : { width: item.width, height: item.height };
}

function computeContainerMassKg(
  container: CargoTransferContainerState,
): number {
  if (
    container.currentMassKg !== undefined &&
    Number.isFinite(container.currentMassKg)
  )
    return container.currentMassKg;
  let total = 0;
  for (const item of container.items)
    total += item.unitMassKg * item.quantity + (item.nestedMassKg ?? 0);
  return total;
}

function occupiedCellCount(items: readonly CargoTransferItemState[]): number {
  let cells = 0;
  for (const item of items) {
    const dims = itemGridDims(item);
    cells += dims.width * dims.height;
  }
  return cells;
}

/** Validate atomic full or partial stack transfer between two grid containers. */
export function validateCargoTransfer(
  input: CargoTransferValidationInput,
): CargoValidationResult<CargoTransferPlan> {
  const { source, destination } = input;
  if (source.id === destination.id)
    return fail(
      "same_container",
      "Source and destination containers must be distinct",
    );
  if (source.kind !== "grid" || destination.kind !== "grid")
    return fail(
      "invalid_container_kind",
      "Cargo transfers require grid containers",
    );
  if (
    !Number.isInteger(destination.width) ||
    !Number.isInteger(destination.height) ||
    destination.width < 1 ||
    destination.height < 1 ||
    !Number.isFinite(destination.maxMassKg) ||
    destination.maxMassKg < 0
  )
    return fail("invalid_bounds", "Destination container bounds are invalid");
  const item = source.items.find((i) => i.id === input.itemId);
  if (!item)
    return fail("item_not_found", "Item not found in source container");
  if (
    !Number.isInteger(item.quantity) ||
    item.quantity < 1 ||
    !Number.isInteger(input.quantity) ||
    input.quantity < 1 ||
    input.quantity > item.quantity
  )
    return fail(
      "invalid_quantity",
      `Transfer quantity must be an integer between 1 and ${item.quantity}`,
    );
  const nestedMass = item.nestedMassKg ?? 0;
  const fullMove = input.quantity === item.quantity;
  if (!fullMove && nestedMass > 0)
    return fail(
      "cannot_split_nested_container",
      "Items with nested containers cannot be partially split",
    );
  const maxStack = item.maxStack ?? 1;
  if (!Number.isInteger(maxStack) || maxStack < 1)
    return fail("stack_limit_exceeded", "Invalid item stack limit");
  if (input.quantity > maxStack)
    return fail(
      "stack_limit_exceeded",
      `Transfer quantity exceeds max stack (${maxStack})`,
    );

  const transferMassKg =
    item.unitMassKg * input.quantity + (fullMove ? nestedMass : 0);
  const destMassBefore = computeContainerMassKg(destination);
  const destinationMassKg = destMassBefore + transferMassKg;
  if (destinationMassKg > destination.maxMassKg + MASS_EPSILON)
    return fail(
      "mass_limit_exceeded",
      `Destination container mass limit (${destination.maxMassKg} kg) exceeded`,
    );
  if (input.carryCheck) {
    const {
      currentCarriedMassKg,
      carryLimitKg,
      sourceCarried,
      destinationCarried,
    } = input.carryCheck;
    if (
      !sourceCarried &&
      destinationCarried &&
      currentCarriedMassKg + transferMassKg > carryLimitKg + MASS_EPSILON
    )
      return fail(
        "carry_limit_exceeded",
        `Character carry limit (${carryLimitKg} kg) exceeded`,
      );
  }

  const remainingSourceQuantity = item.quantity - input.quantity;

  // Explicit merge target requested.
  if (input.mergeTargetItemId) {
    if (nestedMass > 0 || maxStack <= 1)
      return fail("invalid_merge_target", "Item cannot stack into target");
    const target = destination.items.find(
      (i) => i.id === input.mergeTargetItemId,
    );
    if (!target || target.definitionId !== item.definitionId)
      return fail(
        "invalid_merge_target",
        "Merge target not found or definition mismatch",
      );
    if ((target.nestedMassKg ?? 0) > 0)
      return fail(
        "invalid_merge_target",
        "Cannot merge into an item with nested storage",
      );
    const destinationQuantity = target.quantity + input.quantity;
    if (destinationQuantity > maxStack)
      return fail(
        "stack_limit_exceeded",
        `Combined stack exceeds max stack (${maxStack})`,
      );
    return {
      ok: true,
      mode: fullMove ? "merge-all" : "merge-partial",
      mergeTargetItemId: target.id,
      remainingSourceQuantity,
      destinationQuantity,
      transferMassKg,
      destinationMassKg,
    };
  }

  const slotCap =
    destination.slotCount ?? destination.width * destination.height;
  const destOccupiedCells = occupiedCellCount(destination.items);
  const itemCells = item.width * item.height;

  const fitsAt = (x: number, y: number, rotated: boolean): boolean => {
    const w = rotated ? item.height : item.width;
    const h = rotated ? item.width : item.height;
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x + w > destination.width ||
      y + h > destination.height
    )
      return false;
    if (destOccupiedCells + itemCells > slotCap) return false;
    for (const other of destination.items) {
      const dims = itemGridDims(other);
      if (aabbOverlaps(x, y, w, h, other.x, other.y, dims.width, dims.height))
        return false;
    }
    return true;
  };

  // Explicit target grid cell provided.
  if (input.targetX !== undefined && input.targetY !== undefined) {
    const rotated = input.targetRotated ?? item.rotated;
    // If a compatible stackable item occupies the exact target cell, merge when capacity allows.
    if (maxStack > 1 && nestedMass === 0) {
      const atTarget = destination.items.find(
        (other) =>
          other.definitionId === item.definitionId &&
          (other.nestedMassKg ?? 0) === 0 &&
          other.x === input.targetX &&
          other.y === input.targetY,
      );
      if (atTarget) {
        const destinationQuantity = atTarget.quantity + input.quantity;
        if (destinationQuantity > maxStack)
          return fail(
            "stack_limit_exceeded",
            `Combined stack exceeds max stack (${maxStack})`,
          );
        return {
          ok: true,
          mode: fullMove ? "merge-all" : "merge-partial",
          mergeTargetItemId: atTarget.id,
          remainingSourceQuantity,
          destinationQuantity,
          transferMassKg,
          destinationMassKg,
        };
      }
    }
    if (!fitsAt(input.targetX, input.targetY, rotated))
      return fail(
        "invalid_placement",
        "Item does not fit at the requested destination coordinates",
      );
    return {
      ok: true,
      mode: fullMove ? "move" : "split",
      placement: { x: input.targetX, y: input.targetY, rotated },
      remainingSourceQuantity,
      destinationQuantity: input.quantity,
      transferMassKg,
      destinationMassKg,
    };
  }

  // Auto-stack into an existing compatible stack when auto-placing.
  if (maxStack > 1 && nestedMass === 0) {
    const mergeable = destination.items.find(
      (other) =>
        other.definitionId === item.definitionId &&
        (other.nestedMassKg ?? 0) === 0 &&
        other.quantity + input.quantity <= maxStack,
    );
    if (mergeable) {
      return {
        ok: true,
        mode: fullMove ? "merge-all" : "merge-partial",
        mergeTargetItemId: mergeable.id,
        remainingSourceQuantity,
        destinationQuantity: mergeable.quantity + input.quantity,
        transferMassKg,
        destinationMassKg,
      };
    }
  }

  // Auto-place in the first available grid slot.
  const rotations =
    input.targetRotated !== undefined
      ? [input.targetRotated]
      : item.width === item.height
        ? [false]
        : [item.rotated, !item.rotated];
  for (const rotated of rotations)
    for (let y = 0; y < destination.height; y++)
      for (let x = 0; x < destination.width; x++)
        if (fitsAt(x, y, rotated))
          return {
            ok: true,
            mode: fullMove ? "move" : "split",
            placement: { x, y, rotated },
            remainingSourceQuantity,
            destinationQuantity: input.quantity,
            transferMassKg,
            destinationMassKg,
          };

  return fail(
    "no_slot_capacity",
    "Destination container has insufficient slot capacity",
  );
}
