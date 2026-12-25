/**
 * Where the jump drive of a large ship and its quantum fuel tank stand (#248). A plan that has a drive says
 * so itself. For a drive fitted afterwards, the same rule finds the same free place for everybody: whole
 * tiles in one room, clear of machines, doors and marked cargo, with a tile to stand on before the console.
 * Plan metres: +X fore, +Y port.
 */
import {
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  isJumpDrivePart,
  isQuantumTankPart,
  QUANTUM_TANK_PARTS,
  type QuantumTankSize,
} from "@sidereal/content/jump-parts";
import type { DeckObstacle } from "./construction-collision";
import { planRectToShip, prefabDeckBlockers } from "./prefab-deck-objects";

type Rect = [number, number, number, number];
export type PlanRect = readonly [number, number, number, number];
/** The way its front looks: port, aft, starboard or fore. */
export type JumpPartFacing = "port" | "aft" | "starboard" | "fore";
export interface JumpPartPlace {
  readonly at: readonly [number, number];
  readonly facing: JumpPartFacing;
}
export interface JumpDrivePlace {
  readonly size: "lg" | "xl";
  readonly drive: JumpPartPlace;
  readonly tank?: JumpPartPlace;
}
export interface JumpDriveFootprints {
  readonly size: "lg" | "xl";
  /** Solid model/collision footprint of the drive in plan metres (+X fore, +Y port). */
  readonly drive: PlanRect;
  /** True when the prefab already defines a native `warp-drive.*` mount (already in static blockers). */
  readonly hasNativeDrive: boolean;
  /** The same for a `quantum-tank.*` mount. */
  readonly hasNativeTank: boolean;
  /** Solid model/collision footprint of the quantum fuel tank in plan metres, when placed. */
  readonly tank?: PlanRect;
}

const CELLS = { lg: [3, 4], xl: [4, 5] } as const;
/** The parts end this far inside their tiles. */
const GAP_M = 0.125;
const TANK = { medium: [2, 1], large: [2, 2] } as const;
const FACINGS = ["fore", "port", "aft", "starboard"] as const;
/** Best rooms first. Bedrooms, the bridge and the like never get a drive. */
const ROOMS = ["engineering", "cargo", "workshop", "armory"];

interface ResolvedPlacement {
  readonly size: "lg" | "xl";
  readonly drive: JumpPartPlace & { readonly rect: Rect };
  readonly hasNativeDrive: boolean;
  readonly hasNativeTank: boolean;
  readonly tank?: JumpPartPlace & { readonly rect: Rect };
}

export interface BuiltJumpPart extends JumpPartPlace {
  /** The mount in the plan. */
  readonly id: string;
  readonly component: string;
  readonly rect: Rect;
}
/** The drive and the tank that a plan has as parts of its own, either one alone as well. */
export function builtJumpParts(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): {
  drive?: BuiltJumpPart;
  tank?: BuiltJumpPart & { size: QuantumTankSize };
} {
  const part = (is: (component: string) => boolean) => {
    const own = doc.mounts.find((m) => is(m.component));
    if (!own) return undefined;
    const place = placeMount(
      own,
      catalog.get(own.component),
      doc.volumes.map(volumeGeometry),
      doc,
    );
    return {
      id: own.id,
      component: own.component,
      at: place.anchor,
      facing: FACINGS[place.quarterTurns]!,
      rect: place.rect as Rect,
    };
  };
  const drive = part(isJumpDrivePart),
    tank = part(isQuantumTankPart);
  return {
    ...(drive && { drive }),
    ...(tank && {
      tank: { ...tank, size: QUANTUM_TANK_PARTS[tank.component]! },
    }),
  };
}

function insetRect(r: Rect): Rect {
  return [r[0] + GAP_M, r[1] + GAP_M, r[2] - GAP_M, r[3] - GAP_M];
}

function resolveJumpDrivePlacement(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tank: keyof typeof TANK = "large",
): ResolvedPlacement | undefined {
  if (doc.sizeClass !== "L" && doc.sizeClass !== "XL") return;
  const size = doc.sizeClass === "XL" ? "xl" : "lg";
  const interior = deriveInterior(doc, 0, catalog);
  const roomOf = new Map(
    interior.floors
      .filter((f) => !f.partial)
      .map((f) => [`${f.cell[0]},${f.cell[1]}`, f.room]),
  );
  const zones = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    (x, y) => roomOf.has(`${Math.floor(x)},${Math.floor(y)}`),
  ).map(({ rect }) => rect);
  const machines = prefabDeckBlockers(doc, catalog).map(({ rect }) => rect),
    taken = [...machines, ...zones];
  const pads = doc.rooms.flatMap(({ cargoGrid }) =>
    cargoGrid ? [cargoGrid] : [],
  );
  const free = (rect: Rect, room: string, solid: readonly Rect[]) => {
    for (let x = rect[0]; x < rect[2]; x++)
      for (let y = rect[1]; y < rect[3]; y++)
        if (roomOf.get(`${x},${y}`) !== room) return false;
    return !solid.some((r) => planRectsOverlap(rect, r, GAP_M));
  };
  const rooms = doc.rooms
    .filter((r) => r.deck === 0 && ROOMS.includes(r.type))
    .sort((a, b) => ROOMS.indexOf(a.type) - ROOMS.indexOf(b.type));
  const places = (
    [w, d]: readonly [number, number],
    walk: number,
    solid: readonly Rect[],
  ) => {
    const found: (JumpPartPlace & { rect: Rect })[] = [];
    for (const room of rooms)
      for (const { cell, room: id } of interior.floors) {
        if (id !== room.id) continue;
        for (const facing of FACINGS) {
          const along = facing === "fore" || facing === "aft",
            [x, y] = cell,
            rect: Rect = [x, y, x + (along ? d : w), y + (along ? w : d)],
            front: Rect = [
              facing === "aft" ? x - walk : x,
              facing === "starboard" ? y - walk : y,
              rect[2] + (facing === "fore" ? walk : 0),
              rect[3] + (facing === "port" ? walk : 0),
            ];
          if (free(rect, id, solid) && free(front, id, machines))
            found.push({
              at: [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2],
              facing,
              rect,
            });
        }
      }
    return found;
  };
  /** The tank stands as near to the drive as it can, so that its pipe is short. */
  const nearest = (drive: { at: readonly [number, number]; rect: Rect }) => {
    let best: (JumpPartPlace & { rect: Rect }) | undefined,
      bestM = Infinity;
    for (const spot of tanks) {
      const m = Math.hypot(spot.at[0] - drive.at[0], spot.at[1] - drive.at[1]);
      if (m < bestM - 1e-6 && !planRectsOverlap(spot.rect, drive.rect)) {
        bestM = m;
        best = spot;
      }
    }
    return { best, m: bestM };
  };
  const tanks = places(TANK[tank], 0, [...taken, ...pads]);
  const built = builtJumpParts(doc, catalog),
    hasNativeDrive = !!built.drive,
    hasNativeTank = !!built.tank;
  let drive: (JumpPartPlace & { rect: Rect }) | undefined = built.drive;
  if (!drive) {
    let choice = places(CELLS[size], 1, [...taken, ...pads]);
    if (!choice.length) choice = places(CELLS[size], 1, taken);
    let bestM = Infinity;
    for (const place of choice) {
      const { m } = nearest(place);
      if (!drive || m < bestM - 1e-6) {
        drive = place;
        bestM = m;
      }
    }
  }
  if (!drive) return;
  // A drive of the plan has the tank of the plan, or none yet.
  const best = built.tank ?? (hasNativeDrive ? undefined : nearest(drive).best);
  return {
    size,
    drive,
    hasNativeDrive,
    hasNativeTank,
    ...(best && { tank: best }),
  };
}

export function jumpDrivePlace(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tank: keyof typeof TANK = "large",
): JumpDrivePlace | undefined {
  const placed = resolveJumpDrivePlacement(doc, catalog, tank);
  if (!placed) return;
  return {
    size: placed.size,
    drive: { at: placed.drive.at, facing: placed.drive.facing },
    ...(placed.tank && {
      tank: { at: placed.tank.at, facing: placed.tank.facing },
    }),
  };
}

/** Solid footprints in plan metres (+X fore, +Y port) for a fitted jump drive and tank. */
export function jumpDriveFootprints(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tank: keyof typeof TANK = "large",
): JumpDriveFootprints | undefined {
  const placed = resolveJumpDrivePlacement(doc, catalog, tank);
  if (!placed) return;
  return {
    size: placed.size,
    drive: placed.hasNativeDrive
      ? placed.drive.rect
      : insetRect(placed.drive.rect),
    hasNativeDrive: placed.hasNativeDrive,
    hasNativeTank: placed.hasNativeTank,
    ...(placed.tank && {
      tank: placed.hasNativeTank
        ? placed.tank.rect
        : insetRect(placed.tank.rect),
    }),
  };
}

/**
 * Shared deck walking obstacles for a fitted jump drive and its quantum fuel tank on deck 0.
 * Used identically by server authority (`constructionCollision`) and client walk prediction.
 */
export function jumpDriveDeckObstacles(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  tank: keyof typeof TANK = "large",
  deck = 0,
): DeckObstacle[] {
  if (deck !== 0) return [];
  const fp = jumpDriveFootprints(doc, catalog, tank);
  if (!fp) return [];
  const out: DeckObstacle[] = [];
  if (!fp.hasNativeDrive) {
    out.push({
      id: "jump-drive:drive",
      definitionId: `jump-drive:${fp.size}`,
      vertices: planRectToShip(doc, fp.drive),
    });
  }
  if (fp.tank && !fp.hasNativeTank) {
    out.push({
      id: "jump-drive:tank",
      definitionId: `quantum-tank:${tank}`,
      vertices: planRectToShip(doc, fp.tank),
    });
  }
  return out;
}

/**
 * True when a walking circle at `point` (ship-local metres, radius `radiusM`) overlaps any
 * axis-aligned jump-drive/tank deck obstacle (matching `canOccupyDeck` tolerance).
 */
export function pointBlockedByJumpDriveObstacles(
  point: readonly [number, number],
  radiusM: number,
  obstacles: readonly DeckObstacle[],
): boolean {
  const eps = 1e-8;
  for (const obstacle of obstacles) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [x, y] of obstacle.vertices) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const cx = Math.max(minX, Math.min(point[0], maxX));
    const cy = Math.max(minY, Math.min(point[1], maxY));
    if (Math.hypot(point[0] - cx, point[1] - cy) < radiusM - eps) {
      return true;
    }
  }
  return false;
}
