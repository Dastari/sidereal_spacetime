/** Crates that a station's tractor beams hold now (issue #490), and sealed ones (#1438). Every rule that
 * opens, moves, takes or puts something on a crate asks here first. No other imports, so that any module can use it. */
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";

type Jobs = {
  salvageContainer?: {
    by_ship?: {
      filter(id: string): Iterable<{
        id: string;
        deckId: string;
        x: number;
        y: number;
      }>;
    };
  };
  salvageIntake?: {
    by_ship: {
      filter(id: string): Iterable<{ salvageId?: string; transfer: string }>;
    };
  };
  crewCarry?: { subjectId: { find(id: string): unknown } };
  shipHoldCrane?: {
    containerId: { find(id: string): unknown };
    shipId: {
      find(id: string):
        | {
            deckId: string;
            x: number;
            y: number;
            width: number;
            height: number;
          }
        | null
        | undefined;
    };
  };
  stationHaul?: { by_container?: { filter(id: string): Iterable<unknown> } };
  stationBeamJob?: {
    containerId?: {
      find(id: string): { containerId: string } | null | undefined;
    };
    by_ship?: {
      filter(shipId: string): Iterable<{
        containerId: string;
        deckId: string;
        sizeClass: string;
        deckX: number;
        deckY: number;
        deckTurns: number;
      }>;
    };
  };
};

export const CRATE_IN_BEAM = "Somebody, a crane or a tractor beam holds this";
/** In the arms of somebody: its rows still say where it stood before (crew-carry.ts). */
export const inSomeonesArms = (db: unknown, subjectId: string) =>
  !!(db as Jobs).crewCarry?.subjectId.find(subjectId);
export const crateInStationBeam = (db: unknown, containerId: string) =>
  inSomeonesArms(db, containerId) ||
  !!(db as Jobs).stationBeamJob?.containerId?.find(containerId) ||
  !!(db as Jobs).shipHoldCrane?.containerId.find(containerId);

export const CRATE_SEALED =
  "This crate is sealed. Give the haul up in the quest list to open it: the deposit is then gone";
/** It belongs to a haul between two stations. It can be moved and lost, but not opened or used. */
export function crateSealed(db: unknown, containerId: string) {
  const rows = (db as Jobs).stationHaul?.by_container?.filter(containerId);
  for (const _ of rows ?? []) return true;
  return false;
}

export const FLOOR_GOODS_WAITING =
  "Goods are waiting on the floor there. Let them be stowed first.";

export type FloorGoodsSpot = {
  id: string;
  deckId: string;
  x: number;
  y: number;
};

/** Staged freight waiting on the deck, plus any parcel already crossing the doorway to land there. */
export function floorGoodsOnDeck(
  db: unknown,
  shipId: string,
  deckId?: string,
): FloorGoodsSpot[] {
  const tables = db as Jobs;
  const spots: FloorGoodsSpot[] = [];
  const seen = new Set<string>();
  for (const row of tables.salvageContainer?.by_ship?.filter(shipId) ?? []) {
    if (!row.id.startsWith("floor:")) continue;
    if (deckId && row.deckId !== deckId) continue;
    spots.push({ id: row.id, deckId: row.deckId, x: row.x, y: row.y });
    seen.add(row.id);
  }
  for (const route of tables.salvageIntake?.by_ship?.filter(shipId) ?? []) {
    if (!route.transfer) continue;
    const id = route.salvageId;
    if (id && (seen.has(id) || seen.has("floor:" + id))) continue;
    const floor = JSON.parse(route.transfer).floor as
      | { deckId?: string; at?: readonly [number, number] }
      | undefined;
    if (!floor?.at) continue;
    if (deckId && floor.deckId !== deckId) continue;
    spots.push({
      id: id ?? "",
      deckId: floor.deckId ?? "",
      x: floor.at[0],
      y: floor.at[1],
    });
  }
  return spots;
}

/** True when any ship-local polygon overlaps any 1 m floor-goods tile centered at `spots`. */
export function polygonsOverlapFloorGoods(
  polygons: readonly (readonly (readonly [number, number])[])[],
  spots: readonly (readonly [number, number])[],
  halfExtentM = 0.5,
): boolean {
  if (!polygons.length || !spots.length) return false;
  for (const poly of polygons) {
    if (!poly.length) continue;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [px, py] of poly) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    for (const [sx, sy] of spots) {
      if (
        minX < sx + halfExtentM &&
        maxX > sx - halfExtentM &&
        minY < sy + halfExtentM &&
        maxY > sy - halfExtentM
      )
        return true;
    }
  }
  return false;
}

/** Shared check: true when placing obstacle polygons would cover staged or landing floor goods. */
export function floorGoodsBlockedByPolygons(
  db: unknown,
  shipId: string,
  deckId: string | undefined,
  polygons: readonly (readonly (readonly [number, number])[])[],
  halfExtentM = 0.5,
): boolean {
  if (!polygons.length) return false;
  const spots = floorGoodsOnDeck(db, shipId, deckId);
  return polygonsOverlapFloorGoods(
    polygons,
    spots.map((s) => [s.x, s.y] as const),
    halfExtentM,
  );
}

/** Shared check: true when a deck collision frame would cover staged or landing floor goods. */
export function floorGoodsBlockedOnFrame(
  db: unknown,
  shipId: string,
  deckId: string,
  frame: DeckCollisionFrame,
  radiusM = 0.5,
): boolean {
  for (const spot of floorGoodsOnDeck(db, shipId, deckId)) {
    if (
      !canOccupyDeck(
        frame,
        { shipId, deckId, position: [spot.x, spot.y] },
        radiusM,
      )
    )
      return true;
  }
  return false;
}

/** This floor is kept for a crate in the beams: the one it left, or the one it comes to. */
export function placeKeptForBeam(
  db: unknown,
  shipId: string,
  deckId: string,
  at: { x: number; y: number; width: number; height: number },
  checking?: { x: number; y: number },
): boolean {
  for (const route of (db as Jobs).salvageIntake?.by_ship.filter(shipId) ??
    []) {
    if (!route.transfer || route.salvageId?.startsWith("floor:")) continue;
    const floor = JSON.parse(route.transfer).floor;
    if (
      floor?.deckId === deckId &&
      !(checking?.x === floor.x && checking?.y === floor.y) &&
      at.x < floor.x + 1 &&
      at.x + at.width > floor.x &&
      at.y < floor.y + 1 &&
      at.y + at.height > floor.y
    )
      return true;
  }
  const lift = (db as Jobs).shipHoldCrane?.shipId.find(shipId);
  if (
    lift &&
    lift.deckId === deckId &&
    at.x < lift.x + lift.width &&
    at.x + at.width > lift.x &&
    at.y < lift.y + lift.height &&
    at.y + at.height > lift.y
  )
    return true;
  for (const job of (db as Jobs).stationBeamJob?.by_ship?.filter(shipId) ??
    []) {
    const spec = job.deckId === deckId && cargoContainerSpec(job.sizeClass),
      size = spec && cargoFootprintForRotation(spec, job.deckTurns);
    if (
      size &&
      at.x < job.deckX + size.width &&
      at.x + at.width > job.deckX &&
      at.y < job.deckY + size.height &&
      at.y + at.height > job.deckY
    )
      return true;
  }
  return false;
}
