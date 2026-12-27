/**
 * Pure deterministic multi-size cargo container placement and transfer rules (#186).
 *
 * No database or world-adapter dependencies: validates size classes, rotated deck
 * footprints, AABB non-overlap, slot/mass/stacking capacity and atomic transfer plans.
 */
import {
  CARGO_CONTAINER_SPECS,
  CARGO_GRID_STEP_M,
  isCargoContainerSizeClass,
  type CargoContainerSpec,
} from "@sidereal/content/cargo-containers";
import { G } from "@sidereal/content/construction-grammar";
import {
  canOccupyDeck,
  deckLineOfSight,
  type DeckCollisionFrame,
  type DeckObstacle,
} from "./construction-collision";
import { inside, positiveOverlap } from "./layout-geometry";
import { beamHeightBand, type BeamObject } from "./prefab-beam";
import { footprintFloorCoverage } from "./ship-furnishings";

export type {
  CargoContainerFreightKind,
  CargoContainerMountKind,
  CargoContainerSizeClass,
  CargoContainerSpec,
} from "@sidereal/content/cargo-containers";
export {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_CONTAINER_SPECS,
  CARGO_GRID_STEP_M,
  SHIP_STORES_SIZE_CLASSES,
  isCargoContainerSizeClass,
  isPlayerCargoSizeClass,
} from "@sidereal/content/cargo-containers";

/** `name` as it is, or with the first number that makes it different from every taken name. */
export function freeCrateName(name: string, taken: ReadonlySet<string>) {
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}
/**
 * What players call each crate. Two crates of one ship never share a name: of those with the same
 * label the first by id keeps it, and the others get a number that no crate of the ship has yet.
 */
export function crateNames(
  crates: Iterable<{
    readonly id: string;
    readonly shipId: string;
    readonly label: string;
  }>,
): Map<string, string> {
  const rows = [...crates].sort((a, b) => (a.id < b.id ? -1 : 1));
  const key = (c: { shipId: string }, name: string) => c.shipId + "\n" + name;
  const labels = new Set(rows.map((c) => key(c, c.label)));
  const used = new Set<string>();
  return new Map(
    rows.map((c) => {
      const label = key(c, c.label);
      const name = used.has(label) ? freeCrateName(label, labels) : label;
      used.add(name);
      labels.add(name);
      return [c.id, name.slice(c.shipId.length + 1)];
    }),
  );
}

export type CargoValidationErrorCode =
  | "invalid_size_class"
  | "invalid_rotation"
  | "invalid_coordinates"
  | "invalid_bounds"
  | "out_of_bounds"
  | "unsupported_floor"
  | "unsupported_stack"
  | "ceiling_exceeded"
  | "supporting_cargo"
  | "obstacle_collision"
  | "wall_collision"
  | "crew_blocked"
  | "no_access_approach"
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
  /** Deck X origin in metres (exact multiple of 0.5 m). */
  readonly x: number;
  /** Deck Y origin in metres (exact multiple of 0.5 m). */
  readonly y: number;
  readonly quarterTurns: number;
  /** Authoritative base elevation above the standing deck floor in metres (default 0). */
  readonly baseZM?: number;
}

export interface DeckCargoGridBounds {
  readonly minX: number;
  readonly minY: number;
  /** Exclusive upper X bound in metres (exact multiple of 0.5 m). */
  readonly maxX: number;
  /** Exclusive upper Y bound in metres (exact multiple of 0.5 m). */
  readonly maxY: number;
}

export interface CargoGridPlacementInput {
  /** Existing container UUID to ignore when validating a move/rotate. */
  readonly containerId?: string;
  readonly deckId: string;
  readonly sizeClass: string;
  /** Deck X origin in metres (must snap to exact 0.5 m step). */
  readonly x: number;
  /** Deck Y origin in metres (must snap to exact 0.5 m step). */
  readonly y: number;
  readonly quarterTurns: number;
  readonly bounds: DeckCargoGridBounds;
  readonly existing: readonly PlacedCargoFootprint[];
  /** Clear height above standing deck floor in metres (default 2.8125 m = 90/32 m). */
  readonly deckClearHeightM?: number;
}

export interface CargoGridPlacementSuccess {
  readonly spec: CargoContainerSpec;
  /** Server-derived landing base elevation above standing deck floor in metres (0 = floor). */
  readonly baseZM: number;
  /** Sorted IDs of existing containers directly supporting this placement at `baseZM`. */
  readonly supportingIds: readonly string[];
  readonly footprint: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly baseZM: number;
    readonly heightM: number;
  };
}

export interface CargoTransferItemState {
  readonly id: string;
  readonly definitionId: string;
  readonly grade?: number;
  readonly x: number;
  readonly y: number;
  readonly rotated: boolean;
  readonly quantity: number;
  readonly width: number;
  readonly height: number;
  readonly unitMassKg: number;
  readonly nestedMassKg?: number;
  readonly maxStack?: number;
  /** Marks that ordinary goods do not have. Stacks with different marks lie apart. */
  readonly mark?: string;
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
const HEIGHT_EPSILON = 1e-6;
const HALF_METRE_EPSILON = 1e-9;

/** Standard clear height above the standing floor on a 3.0 m (96/32 m) native deck: 2.8125 m (90/32 m). */
export const DEFAULT_DECK_CLEAR_HEIGHT_M = 3 - 6 / 32;

/**
 * Clear height above the standing floor inside a prefab ship deck (#736), derived from the
 * construction grammar (`wallTopTexels - floorTopTexels` = 37/16 m = 2.3125 m) so cargo stacks
 * never protrude above the walls and through the roof.
 */
export const PREFAB_DECK_CLEAR_HEIGHT_M =
  (G.deck.wallTopTexels - G.deck.floorTopTexels) / G.texelsPerMeter;

/** Effective clear height above the standing floor for cargo placement & previews (#736). */
export function effectiveDeckClearHeightM(
  ceilingM: number | undefined,
  isPrefab: boolean,
): number {
  const base =
    ceilingM !== undefined &&
    Number.isFinite(ceilingM) &&
    ceilingM > CARGO_STANDING_OFFSET_M + 1e-6
      ? ceilingM - CARGO_STANDING_OFFSET_M
      : DEFAULT_DECK_CLEAR_HEIGHT_M;
  return isPrefab ? Math.min(base, PREFAB_DECK_CLEAR_HEIGHT_M) : base;
}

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

/** True when `value` is a finite exact multiple of `CARGO_GRID_STEP_M` (0.5 m). */
export function isCargoGridSnap(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const steps = value / CARGO_GRID_STEP_M;
  return Math.abs(steps - Math.round(steps)) <= HALF_METRE_EPSILON;
}

/** Normalize an exact half-metre coordinate to avoid `-0` or floating noise. */
export function normalizeCargoGridCoord(value: number): number {
  return Math.round(value / CARGO_GRID_STEP_M) * CARGO_GRID_STEP_M + 0;
}

function toHalfMetreSteps(value: number): number {
  return Math.round(value / CARGO_GRID_STEP_M);
}

/** Resolve canonical cargo container spec by size class, or undefined if unknown. */
export function cargoContainerSpec(
  sizeClass: string,
): CargoContainerSpec | undefined {
  return isCargoContainerSizeClass(sizeClass)
    ? CARGO_CONTAINER_SPECS[sizeClass]
    : undefined;
}

/** Compute rotated footprint width/height in metres (multiples of 0.5 m) after quarter-turn rotation (0..3). */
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
  return (
    ax < bx + bw - HALF_METRE_EPSILON &&
    ax + aw > bx + HALF_METRE_EPSILON &&
    ay < by + bh - HALF_METRE_EPSILON &&
    ay + ah > by + HALF_METRE_EPSILON
  );
}

/**
 * Return sorted IDs of any containers on the same deck resting directly on top
 * of `containerId` (touching its top surface with overlapping 2D footprint).
 */
export function findStackedCargoAbove(
  containerId: string,
  existing: readonly PlacedCargoFootprint[],
): readonly string[] {
  const target = existing.find((c) => c.id === containerId);
  if (!target) return [];
  const targetSpec = cargoContainerSpec(target.sizeClass);
  const targetSize =
    targetSpec && cargoFootprintForRotation(targetSpec, target.quarterTurns);
  if (!targetSpec || !targetSize) return [];
  const targetTopZ = (target.baseZM ?? 0) + targetSpec.heightM;
  const supported: string[] = [];
  for (const other of existing) {
    if (other.id === target.id || other.deckId !== target.deckId) continue;
    const otherBaseZ = other.baseZM ?? 0;
    if (Math.abs(otherBaseZ - targetTopZ) > HEIGHT_EPSILON) continue;
    const otherSpec = cargoContainerSpec(other.sizeClass);
    const otherSize =
      otherSpec && cargoFootprintForRotation(otherSpec, other.quarterTurns);
    if (!otherSpec || !otherSize) continue;
    if (
      aabbOverlaps(
        target.x,
        target.y,
        targetSize.width,
        targetSize.height,
        other.x,
        other.y,
        otherSize.width,
        otherSize.height,
      )
    ) {
      supported.push(other.id);
    }
  }
  return supported.sort();
}

/** Every container that carries `containerId`: the one it stands on, the ones below that, down to the deck. */
export function findStackedCargoBelow(
  containerId: string,
  existing: readonly PlacedCargoFootprint[],
): readonly string[] {
  const below: string[] = [],
    next = [containerId];
  for (let id = next.pop(); id !== undefined; id = next.pop())
    for (const other of existing)
      if (
        !below.includes(other.id) &&
        findStackedCargoAbove(other.id, existing).includes(id)
      ) {
        below.push(other.id);
        next.push(other.id);
      }
  return below.sort();
}

/**
 * Validate half-metre snapped deck placement, automatic level stacking over mixed
 * smaller crates/tanks, wall-locker exclusion, moving-support refusal, and deck
 * ceiling clearance. Client height input is never accepted: `baseZM` is derived
 * solely by the server/validator.
 */
export function validateCargoGridPlacement(
  input: CargoGridPlacementInput,
): CargoValidationResult<CargoGridPlacementSuccess> & {
  /** Rejected stack preview only. A command never accepts this elevation. */
  readonly previewBaseZM?: number;
} {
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
  if (!isCargoGridSnap(input.x) || !isCargoGridSnap(input.y))
    return fail(
      "invalid_coordinates",
      "Cargo container coordinates must snap to exact 0.5 m increments",
    );
  const x = normalizeCargoGridCoord(input.x);
  const y = normalizeCargoGridCoord(input.y);

  const { bounds } = input;
  if (
    !isCargoGridSnap(bounds.minX) ||
    !isCargoGridSnap(bounds.minY) ||
    !isCargoGridSnap(bounds.maxX) ||
    !isCargoGridSnap(bounds.maxY) ||
    bounds.minX >= bounds.maxX ||
    bounds.minY >= bounds.maxY
  )
    return fail("invalid_bounds", "Deck cargo grid bounds are invalid");

  const clearHeightM = input.deckClearHeightM ?? DEFAULT_DECK_CLEAR_HEIGHT_M;
  if (!Number.isFinite(clearHeightM) || clearHeightM <= 0)
    return fail("invalid_bounds", "Deck clear height is invalid");

  if (
    x < bounds.minX - HALF_METRE_EPSILON ||
    y < bounds.minY - HALF_METRE_EPSILON ||
    x + rotated.width > bounds.maxX + HALF_METRE_EPSILON ||
    y + rotated.height > bounds.maxY + HALF_METRE_EPSILON
  )
    return fail(
      "out_of_bounds",
      "Cargo container footprint extends outside deck cargo bounds",
    );

  // Prevent moving or rotating any container that currently supports stacked cargo above it.
  if (input.containerId) {
    const stackedAbove = findStackedCargoAbove(
      input.containerId,
      input.existing,
    );
    if (stackedAbove.length > 0)
      return fail(
        "supporting_cargo",
        "Remove or move stacked cargo above this container first",
      );
  }

  interface ResolvedExisting {
    readonly id: string;
    readonly spec: CargoContainerSpec;
    readonly ix0: number;
    readonly iy0: number;
    readonly ix1: number;
    readonly iy1: number;
    readonly baseZM: number;
    readonly topZM: number;
  }

  const ix0 = toHalfMetreSteps(x);
  const iy0 = toHalfMetreSteps(y);
  const iw = toHalfMetreSteps(rotated.width);
  const ih = toHalfMetreSteps(rotated.height);
  const ix1 = ix0 + iw;
  const iy1 = iy0 + ih;

  const overlapping: ResolvedExisting[] = [];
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
    if (!isCargoGridSnap(other.x) || !isCargoGridSnap(other.y))
      return fail(
        "invalid_coordinates",
        `Existing cargo container ${other.id} has invalid coordinates`,
      );
    const otherBaseZM = other.baseZM ?? 0;
    if (!Number.isFinite(otherBaseZM) || otherBaseZM < -HEIGHT_EPSILON)
      return fail(
        "invalid_coordinates",
        `Existing cargo container ${other.id} has invalid base elevation`,
      );
    const ox0 = toHalfMetreSteps(other.x);
    const oy0 = toHalfMetreSteps(other.y);
    const ox1 = ox0 + toHalfMetreSteps(otherSize.width);
    const oy1 = oy0 + toHalfMetreSteps(otherSize.height);
    if (ix0 < ox1 && ix1 > ox0 && iy0 < oy1 && iy1 > oy0) {
      overlapping.push({
        id: other.id,
        spec: otherSpec,
        ix0: ox0,
        iy0: oy0,
        ix1: ox1,
        iy1: oy1,
        baseZM: Math.max(0, otherBaseZM),
        topZM: Math.max(0, otherBaseZM) + otherSpec.heightM,
      });
    }
  }

  let baseZM = 0;
  let supportingIds: string[] = [];

  if (overlapping.length > 0) {
    if (!spec.stackable)
      return fail(
        "overlap",
        `${spec.mountKind === "wall" ? "Wall lockers" : spec.displayName + "s"} cannot stack onto or overlap other cargo containers`,
      );

    // Evaluate every covered 0.5 m × 0.5 m sub-cell: find the highest top surface in each cell.
    const cellTopZ: number[] = [];
    const cellTopContainer: (ResolvedExisting | undefined)[] = [];
    let maxTopZ = 0;

    for (let cy = iy0; cy < iy1; cy++) {
      for (let cx = ix0; cx < ix1; cx++) {
        let bestZ = 0;
        let bestContainer: ResolvedExisting | undefined;
        for (const other of overlapping) {
          if (
            cx >= other.ix0 &&
            cx < other.ix1 &&
            cy >= other.iy0 &&
            cy < other.iy1 &&
            other.topZM > bestZ + HEIGHT_EPSILON
          ) {
            bestZ = other.topZM;
            bestContainer = other;
          }
        }
        cellTopZ.push(bestZ);
        cellTopContainer.push(bestContainer);
        if (bestZ > maxTopZ) maxTopZ = bestZ;
      }
    }

    // Wall lockers cannot support stacked cargo even if they overlap any covered cell.
    if (cellTopContainer.some((c) => c && !c.spec.stackable))
      return fail(
        "overlap",
        "Cannot stack cargo on top of a locker or suit propellant tank",
      );

    // Every single covered 0.5 m sub-cell must be supported at the exact same level top height.
    const supportSet = new Set<string>();
    for (let i = 0; i < cellTopZ.length; i++) {
      const z = cellTopZ[i]!;
      const supporter = cellTopContainer[i];
      if (!supporter || Math.abs(z - maxTopZ) > HEIGHT_EPSILON)
        return {
          ...fail(
            "unsupported_stack",
            "Stacked cargo requires a full, level stackable support surface",
          ),
          previewBaseZM: maxTopZ,
        };
      supportSet.add(supporter.id);
    }

    baseZM = Math.round(maxTopZ * 1e6) / 1e6 + 0;
    supportingIds = [...supportSet].sort();

    // Defensive 3D non-overlap verification across all overlapping 2D containers.
    const topZM = baseZM + spec.heightM;
    for (const other of overlapping) {
      if (
        baseZM < other.topZM - HEIGHT_EPSILON &&
        topZM > other.baseZM + HEIGHT_EPSILON
      )
        return fail(
          "overlap",
          `Cargo container overlaps existing container ${other.id}`,
        );
    }
  }

  if (baseZM + spec.heightM > clearHeightM + HEIGHT_EPSILON)
    return {
      ...fail(
        "ceiling_exceeded",
        `Cargo stack height (${(baseZM + spec.heightM).toFixed(2)} m) exceeds deck ceiling clearance (${clearHeightM.toFixed(2)} m)`,
      ),
      previewBaseZM: baseZM,
    };

  return {
    ok: true,
    spec,
    baseZM,
    supportingIds,
    footprint: {
      x,
      y,
      width: rotated.width,
      height: rotated.height,
      baseZM,
      heightM: spec.heightM,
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
    if (
      !target ||
      target.definitionId !== item.definitionId ||
      (target.grade ?? 1) !== (item.grade ?? 1) ||
      (target.mark ?? "") !== (item.mark ?? "")
    )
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
          (other.grade ?? 1) === (item.grade ?? 1) &&
          (other.mark ?? "") === (item.mark ?? "") &&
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
        (other.grade ?? 1) === (item.grade ?? 1) &&
        (other.mark ?? "") === (item.mark ?? "") &&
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

/** Standing floor height above nominal deck elevation (6/32 m = 0.1875 m). */
export const CARGO_STANDING_OFFSET_M = 6 / 32;

/**
 * Physical inset from each 1 m deck-grid cell boundary (0.08 m > 0.0625 m r001 wall
 * half-width). Keeps crates placed flush against room bulkheads clear of wall segments
 * while still rejecting any crate that straddles a partition, doorway, or obstacle.
 */
export const CARGO_CELL_INSET_M = 0.08;

const CARGO_APPROACH_GAPS_M = [0.45, 0.6, 0.8, 1.1, 1.4] as const;
const CARGO_APPROACH_ALONG_M = [0, -0.3, 0.3] as const;
const PLAN_FACE_NORMALS: readonly (readonly [number, number])[] = [
  [1, 0], // quarterTurns 0: fore (+X plan)
  [0, 1], // quarterTurns 1: port (+Y plan)
  [-1, 0], // quarterTurns 2: aft (-X plan)
  [0, -1], // quarterTurns 3: starboard (-Y plan)
];

function roundMicrometre(value: number): number {
  return Math.round(value * 1e6) / 1e6 + 0;
}

export interface ProjectedCargoFootprint {
  /** Footprint centre in ship-local metres. */
  readonly centreM: readonly [number, number];
  /** Full nominal 1 m grid cell polygon in ship-local metres (CCW, for floor coverage). */
  readonly cellPolygonM: readonly (readonly [number, number])[];
  /** Physical inset container footprint polygon in ship-local metres (CCW, for collision). */
  readonly polygonM: readonly (readonly [number, number])[];
  /** Candidate standing approach points in ship-local metres, facing side first. */
  readonly approachesM: readonly (readonly [number, number])[];
}

/**
 * Project a 1 m deck-grid cargo container footprint into the ship-local game frame.
 *
 * For prefab ships (`prefabOriginM` provided), uses the canonical Sidereal frame
 * transform (`prefab-cargo-sockets.ts`):
 *   ship-local x = -(py - oy), y = px - ox
 * For non-prefab decks (`prefabOriginM` omitted), grid coordinates map 1:1 to ship-local metres.
 */
export function projectCargoFootprintToShipLocal(input: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly quarterTurns: number;
  readonly prefabOriginM?: readonly [number, number];
}): ProjectedCargoFootprint {
  const toLocal = cargoToShipLocal(input.prefabOriginM);
  const x0 = input.x;
  const y0 = input.y;
  const x1 = input.x + input.width;
  const y1 = input.y + input.height;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const centreM = toLocal(cx, cy);

  // Plan corners (x0,y0)->(x1,y0)->(x1,y1)->(x0,y1) are CCW; a 90° CCW rotation
  // (x,y)->(-y,x) preserves CCW orientation.
  const cellPolygonM: [number, number][] = [
    toLocal(x0, y0),
    toLocal(x1, y0),
    toLocal(x1, y1),
    toLocal(x0, y1),
  ];
  const inset = cargoInsetM(input);
  const polygonM = cargoPolygon(input);

  const primary = ((Math.trunc(input.quarterTurns) % 4) + 4) % 4;
  const sideOrder = [
    primary,
    (primary + 1) % 4,
    (primary + 3) % 4,
    (primary + 2) % 4,
  ];
  const approachesM: [number, number][] = [];
  for (const side of sideOrder) {
    const [nx, ny] = PLAN_FACE_NORMALS[side]!;
    const half =
      (Math.abs(nx) * input.width + Math.abs(ny) * input.height) / 2 - inset;
    for (const gap of CARGO_APPROACH_GAPS_M) {
      for (const along of CARGO_APPROACH_ALONG_M) {
        approachesM.push(
          toLocal(
            cx + nx * (half + gap) + ny * along,
            cy + ny * (half + gap) - nx * along,
          ),
        );
      }
    }
  }
  return { centreM, cellPolygonM, polygonM, approachesM };
}

export interface CargoDeckPlacementValidationInput {
  /** Existing container ID to exclude from self-collision on moves. */
  readonly containerId?: string;
  /**
   * Optional obstacle IDs (e.g. `ship-cargo:<id>` for crates strictly below/above
   * this container's vertical interval `[baseZM, baseZM + heightM)`) to exclude
   * from 2D deck-obstacle collision while preserving them as floor blockers for
   * crew standing approach checks.
   */
  readonly ignoreObstacleIds?: readonly string[];
  /** Optional nominal full cell polygon for supported-floor validation (defaults to `polygonM`). */
  readonly cellPolygonM?: readonly (readonly [number, number])[];
  readonly polygonM: readonly (readonly [number, number])[];
  readonly approachesM: readonly (readonly [number, number])[];
  readonly frame: DeckCollisionFrame;
  readonly supportHeightM: number;
  readonly crewPositionsM?: readonly (readonly [number, number])[];
  /** Optional doorway/airlock/docking aperture segments that must stay clear even when open. */
  readonly protectedSegments?: readonly {
    readonly id: string;
    readonly a: readonly [number, number];
    readonly b: readonly [number, number];
    readonly halfWidthM: number;
  }[];
  /** Default true: reject placements that leave no clear standing access approach. */
  readonly requireApproach?: boolean;
}

export interface CargoDeckPlacementSuccess {
  readonly accessPointM: readonly [number, number, number];
}

function segmentQuad(
  a: readonly [number, number],
  b: readonly [number, number],
  halfWidthM: number,
): [number, number][] | undefined {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 1e-8)) return undefined;
  const w = Math.max(1e-8, halfWidthM);
  const nx = (-dy / length) * w;
  const ny = (dx / length) * w;
  return [
    [a[0] + nx, a[1] + ny],
    [a[0] - nx, a[1] - ny],
    [b[0] - nx, b[1] - ny],
    [b[0] + nx, b[1] + ny],
  ];
}

/**
 * Validate a projected ship-local cargo container footprint against the authoritative
 * deck collision frame: supported room floor coverage, obstacles (installed furnishings,
 * fixed modules, cargo carriers, other crates), wall/doorway/docking segments, crew
 * clearance, and at least one clear standing approach point.
 */
export function validateCargoDeckPlacement(
  input: CargoDeckPlacementValidationInput,
): CargoValidationResult<CargoDeckPlacementSuccess> {
  const selfObstacleId = input.containerId
    ? `ship-cargo:${input.containerId}`
    : undefined;
  const ignoredIds = new Set<string>(input.ignoreObstacleIds ?? []);
  if (selfObstacleId) ignoredIds.add(selfObstacleId);
  const isIgnoredSegment = (segId: string): boolean => {
    for (const id of ignoredIds) {
      if (segId === id || segId.startsWith(`${id}:`) || segId.includes(id))
        return true;
    }
    return false;
  };
  const polygon = input.polygonM.map(([x, y]) => [x, y] as [number, number]);
  // Obstacles/segments excluded for 2D collision (self + vertically disjoint cargo crates).
  const collisionObstacles =
    ignoredIds.size > 0
      ? input.frame.obstacles.filter((o) => !ignoredIds.has(o.id))
      : input.frame.obstacles;
  const collisionSegments =
    ignoredIds.size > 0
      ? input.frame.segments.filter((s) => !isIgnoredSegment(s.id))
      : input.frame.segments;
  // For standing-floor approach checks (step 5), only exclude self — supporting crates
  // remain solid floor obstacles so crew never stand inside a base crate.
  const filteredObstacles = selfObstacleId
    ? input.frame.obstacles.filter((o) => o.id !== selfObstacleId)
    : input.frame.obstacles;
  const filteredSegments = selfObstacleId
    ? input.frame.segments.filter(
        (s) =>
          s.id !== selfObstacleId &&
          !s.id.startsWith(`${selfObstacleId}:`) &&
          !s.id.includes(selfObstacleId),
      )
    : input.frame.segments;

  // 1. Complete supported deck floor (prevents placing in void between rooms or outside hull).
  const floorPoly = (input.cellPolygonM ?? input.polygonM).map(
    ([x, y]) => [x, y] as [number, number],
  );
  const coverage = footprintFloorCoverage(floorPoly, input.frame.floors);
  if (!(coverage.area > 1e-6) || coverage.area - coverage.supported > 1e-6)
    return fail(
      "unsupported_floor",
      "Cargo container footprint needs complete supported deck floor",
    );

  // 2. Non-overlap against all deck obstacles (installed furnishings, modules, carriers, same-elevation crates).
  for (const obstacle of collisionObstacles) {
    if (
      positiveOverlap(
        polygon,
        obstacle.vertices.map((p) => [p[0], p[1]]),
      )
    )
      return fail(
        "obstacle_collision",
        `Cargo container overlaps ${obstacle.id.replace(/^(?:prefab-(?:socket|mount)|ship-cargo|cargo-carrier):/, "").replace(/[_:-]/g, " ")}`,
      );
  }

  // 3. Non-overlap against walls, bulkheads, partitions, doorways, and protected openings.
  const allSegments = input.protectedSegments
    ? [...collisionSegments, ...input.protectedSegments]
    : collisionSegments;
  for (const segment of allSegments) {
    const quad = segmentQuad(segment.a, segment.b, segment.halfWidthM);
    if (quad && positiveOverlap(polygon, quad))
      return fail(
        "wall_collision",
        "Cargo container overlaps a fixed wall, doorway, or docking boundary",
      );
  }

  // 4. Crew clearance (0.3 m standing radius).
  for (const p of input.crewPositionsM ?? []) {
    if (
      inside([p[0], p[1]], polygon) ||
      polygon.some((a, i) => {
        const b = polygon[(i + 1) % polygon.length]!;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const lenSq = dx * dx + dy * dy;
        const t =
          lenSq > 0
            ? Math.max(
                0,
                Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq),
              )
            : 0;
        return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < 0.3;
      })
    )
      return fail(
        "crew_blocked",
        "Move crew clear of the cargo container destination",
      );
  }

  // 5. Build post-placement frame (with this container as a solid obstacle) and qualify
  // a clear standing access approach at supportHeightM.
  const placedId = selfObstacleId ?? "ship-cargo:candidate";
  const candidateObstacle: DeckObstacle = {
    id: placedId,
    definitionId: "ship-cargo-container",
    vertices: polygon,
  };
  const candidateSegments = polygon.map((a, i) => ({
    id: `${placedId}:${i}`,
    a,
    b: polygon[(i + 1) % polygon.length]!,
    halfWidthM: 0,
  }));
  const frameAfter: DeckCollisionFrame = {
    ...input.frame,
    obstacles: [...filteredObstacles, candidateObstacle],
    segments: [...filteredSegments, ...candidateSegments],
  };

  const centreM: [number, number] = [
    polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length,
    polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length,
  ];
  const approachIgnoreIds = [placedId, ...ignoredIds];
  const found = input.approachesM.find(
    ([ax, ay]) =>
      canOccupyDeck(
        frameAfter,
        {
          shipId: frameAfter.shipId,
          deckId: frameAfter.deckId,
          position: [ax, ay],
        },
        0.3,
      ) &&
      hasClearCargoApproachToFootprint(
        frameAfter,
        [ax, ay],
        centreM,
        approachIgnoreIds,
      ),
  );
  if (!found) {
    if (input.requireApproach !== false)
      return fail(
        "no_access_approach",
        "Cargo container needs a clear standing access approach",
      );
    const fallback = input.approachesM[0] ?? [0, 0];
    return {
      ok: true,
      accessPointM: [fallback[0], fallback[1], input.supportHeightM],
    };
  }
  return {
    ok: true,
    accessPointM: [found[0], found[1], input.supportHeightM],
  };
}

/** Minimum Euclidean distance in metres from a 2D point to a closed polygon (0 if inside). */
export function pointToPolygonDistance(
  point: readonly [number, number],
  polygon: readonly (readonly [number, number])[],
): number {
  if (polygon.length === 0) return Infinity;
  const p: [number, number] = [point[0], point[1]];
  if (inside(p, polygon as [number, number][])) return 0;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq > 0
        ? Math.max(
            0,
            Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq),
          )
        : 0;
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Return `ship-cargo:<id>` obstacle IDs for the target container itself (when given)
 * plus any cargo containers on the same deck whose vertical interval `[baseZM, baseZM + heightM)`
 * is strictly below or strictly above `[baseZM, baseZM + heightM)`.
 */
export function verticallyDisjointCargoObstacleIds(input: {
  readonly containerId?: string;
  readonly deckId: string;
  readonly baseZM: number;
  readonly heightM: number;
  readonly existing: readonly (Pick<
    PlacedCargoFootprint,
    "id" | "sizeClass" | "baseZM"
  > & { readonly deckId?: string })[];
}): string[] {
  const ids: string[] = [];
  if (input.containerId) ids.push(`ship-cargo:${input.containerId}`);
  const topZ = input.baseZM + input.heightM;
  for (const other of input.existing) {
    if (other.deckId !== undefined && other.deckId !== input.deckId) continue;
    if (input.containerId && other.id === input.containerId) continue;
    const spec = cargoContainerSpec(other.sizeClass);
    if (!spec) continue;
    const otherBaseZ = other.baseZM ?? 0;
    const otherTopZ = otherBaseZ + spec.heightM;
    if (
      input.baseZM >= otherTopZ - HEIGHT_EPSILON ||
      topZ <= otherBaseZ + HEIGHT_EPSILON
    ) {
      ids.push(`ship-cargo:${other.id}`);
    }
  }
  return ids;
}

/**
 * Verify that an approach point on the deck floor has an unobstructed sightline to
 * the container's ship-local centre without crossing structural walls, closed doors,
 * installed furnishings, or same-elevation cargo containers.
 */
export function hasClearCargoApproachToFootprint(
  frame: DeckCollisionFrame,
  approachPoint: readonly [number, number],
  footprintCentre: readonly [number, number],
  ignoreObstacleIds?: readonly string[],
): boolean {
  const ignored = new Set<string>(ignoreObstacleIds ?? []);
  const isIgnoredSegment = (segId: string): boolean => {
    for (const id of ignored) {
      if (segId === id || segId.startsWith(`${id}:`) || segId.includes(id))
        return true;
    }
    return false;
  };
  const filteredFrame: DeckCollisionFrame =
    ignored.size > 0
      ? {
          ...frame,
          obstacles: frame.obstacles.filter((o) => !ignored.has(o.id)),
          segments: frame.segments.filter((s) => !isIgnoredSegment(s.id)),
        }
      : frame;
  return hasClearDeckSightline(filteredFrame, approachPoint, footprintCentre);
}

function closedSegmentsMeet(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number],
): boolean {
  const cross = (
    p: readonly [number, number],
    q: readonly [number, number],
    r: readonly [number, number],
  ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const on = (
    p: readonly [number, number],
    q: readonly [number, number],
    r: readonly [number, number],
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

/**
 * Unobstructed deck sightline between two ship-local 2D points: checks structural
 * walls/closed doors via `deckLineOfSight` AND rejects crossing any deck obstacle
 * (installed furnishings, modules, cargo carriers, or other cargo containers).
 */
export function hasClearDeckSightline(
  frame: DeckCollisionFrame,
  from: readonly [number, number],
  to: readonly [number, number],
): boolean {
  const a: [number, number] = [from[0], from[1]];
  const b: [number, number] = [to[0], to[1]];
  if (
    !deckLineOfSight(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: a },
      { shipId: frame.shipId, deckId: frame.deckId, position: b },
    )
  )
    return false;
  return !frame.obstacles.some(
    (o) =>
      inside(a, o.vertices) ||
      inside(b, o.vertices) ||
      o.vertices.some((v, i) =>
        closedSegmentsMeet(a, b, v, o.vertices[(i + 1) % o.vertices.length]!),
      ),
  );
}

interface CargoPlace {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly prefabOriginM?: readonly [number, number];
}
const cargoToShipLocal =
  (origin?: readonly [number, number]) =>
  (px: number, py: number): [number, number] =>
    origin
      ? [roundMicrometre(-(py - origin[1])), roundMicrometre(px - origin[0])]
      : [roundMicrometre(px), roundMicrometre(py)];
const cargoInsetM = ({ width, height }: CargoPlace) =>
  Math.min(CARGO_CELL_INSET_M, width * 0.25, height * 0.25);
/** The solid outline alone. Steps and shots ask for it often, so without the places to stand. */
function cargoPolygon(at: CargoPlace): [number, number][] {
  const toLocal = cargoToShipLocal(at.prefabOriginM),
    inset = cargoInsetM(at),
    [x0, y0] = [at.x + inset, at.y + inset],
    [x1, y1] = [at.x + at.width - inset, at.y + at.height - inset];
  return [toLocal(x0, y0), toLocal(x1, y0), toLocal(x1, y1), toLocal(x0, y1)];
}

interface StandingCargo {
  readonly id: string;
  readonly sizeClass: string;
  readonly x: number;
  readonly y: number;
  readonly quarterTurns: number;
  readonly baseZM?: number;
}
/** Where a placed container stands on the deck, and between which heights. */
function standingCargo(
  row: StandingCargo,
  prefabOriginM?: readonly [number, number],
) {
  const spec = cargoContainerSpec(row.sizeClass);
  const size = spec && cargoFootprintForRotation(spec, row.quarterTurns);
  if (!spec || !size) return undefined;
  const lowM = Math.max(0, row.baseZM ?? 0);
  return {
    spec,
    vertices: cargoPolygon({ x: row.x, y: row.y, ...size, prefabOriginM }),
    lowM,
    topM: lowM + spec.heightM,
  };
}
/** What of the placed containers stops a shot: each its own height, in a stack as well. */
export const cargoBeamObjects = (
  rows: readonly StandingCargo[],
  prefabOriginM?: readonly [number, number],
): BeamObject[] =>
  rows.flatMap((row) => {
    const at = standingCargo(row, prefabOriginM);
    return at
      ? {
          id: `ship-cargo:${row.id}`,
          design: "cargo",
          polygon: at.vertices,
          z: beamHeightBand(at.topM, at.lowM),
        }
      : [];
  });

/** Placed deck containers as walking obstacles, appended to a resolved deck frame.
 * The world step and the client's walk prediction both use this function. */
export function cargoContainerCollision(
  frame: DeckCollisionFrame,
  rows: readonly StandingCargo[],
  prefabOriginM?: readonly [number, number],
): DeckCollisionFrame {
  const obstacles: DeckObstacle[] = [];
  const segments: DeckCollisionFrame["segments"][number][] = [];
  for (const row of rows) {
    const at = standingCargo(row, prefabOriginM);
    if (!at) continue;
    const { spec, vertices, topM } = at;
    const id = `ship-cargo:${row.id}`;
    obstacles.push({
      id,
      definitionId: `cargo-container:${spec.sizeClass}`,
      vertices,
      topM,
    });
    vertices.forEach((a, i) =>
      segments.push({
        id: `${id}:${i}`,
        a,
        b: vertices[(i + 1) % vertices.length]!,
        halfWidthM: 0,
      }),
    );
  }
  if (!obstacles.length) return frame;
  return {
    ...frame,
    obstacles: [...frame.obstacles, ...obstacles],
    segments: [...frame.segments, ...segments],
  };
}
