/**
 * Which rooms a hole in the hull opens. The server lets the air out by this, and whoever flies past sees into
 * a room by the same rule: a room that stands open to space in the picture has lost its air.
 */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { COMPARTMENT_PRESSURE } from "./compartment-pressure";
import { planRectToShip } from "./prefab-deck-objects";

/** From the inner edge of a room to the middle of the hull beside it, metres. */
const HULL_BREACH_MARGIN_M = 0.5;
const FLOOR_BREACH_MAX_Z_M = 0.25;
const ROOF_BREACH_MIN_Z_M = 2.25;

export interface AirRoom {
  readonly id: string;
  /** Least x and y, greatest x and y in the frame of the ship, metres. */
  readonly bounds: readonly [number, number, number, number];
}
export function airRooms(
  doc: ShipPrefabDocumentV1,
  onDeck = (_deck: number) => true,
): AirRoom[] {
  const round = (n: number) => Math.round(n * 1e9) / 1e9 + 0;
  return doc.rooms
    .filter(({ deck }) => onDeck(deck))
    .map(({ id, rect }) => {
      const [low, , high] = planRectToShip(doc, rect).map((p) => p.map(round));
      return { id, bounds: [low![0]!, low![1]!, high![0]!, high![1]!] };
    });
}

const within = (
  { bounds: [x0, y0, x1, y1] }: AirRoom,
  x: number,
  y: number,
  more = 0,
) => x >= x0 - more && x <= x1 + more && y >= y0 - more && y <= y1 + more;

/** The rooms at a hole, and if space is on its other side: else it joins two rooms. Whoever sees a ship only
 * from outside does not know the height. */
export function roomsAtHole<T extends AirRoom>(
  rooms: readonly T[],
  x: number,
  y: number,
  z?: number,
) {
  const m = HULL_BREACH_MARGIN_M,
    inAny = (dx: number, dy: number) =>
      rooms.some((room) => within(room, x + dx, y + dy));
  return {
    rooms: rooms.filter((room) => within(room, x, y, m)),
    toSpace:
      (z !== undefined &&
        (z <= FLOOR_BREACH_MAX_Z_M || z >= ROOF_BREACH_MIN_Z_M)) ||
      !(inAny(m, 0) && inAny(-m, 0) && inAny(0, m) && inAny(0, -m)),
  };
}

/** Metres from a place to the nearest point of a room, 0 inside of it. */
const away = ({ bounds: [x0, y0, x1, y1] }: AirRoom, x: number, y: number) =>
  Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));

/** Rooms with as many holes as empty them like an open hatch; fewer only leak. A hole at the wall between two
 * of them counts for both, but it is told once, with the nearer one: only that one shows through it. */
export function roomsOpenToSpace<T extends AirRoom>(
  rooms: readonly T[],
  holes: readonly (readonly [number, number])[],
) {
  const at = holes.map((hole) => {
      const found = roomsAtHole(rooms, ...hole);
      return found.toSpace ? found.rooms : [];
    }),
    count = new Map<T, number>();
  for (const room of at.flat()) count.set(room, (count.get(room) ?? 0) + 1);
  const shown = new Map<T, (readonly [number, number])[]>();
  holes.forEach((hole, i) => {
    const [nearest] = at[i]!.filter(
      (room) => count.get(room)! >= COMPARTMENT_PRESSURE.fullLeakHullCells,
    ).sort((a, b) => away(a, ...hole) - away(b, ...hole));
    if (nearest) shown.set(nearest, [...(shown.get(nearest) ?? []), hole]);
  });
  return [...shown].map(([room, holes]) => ({ room, holes }));
}
