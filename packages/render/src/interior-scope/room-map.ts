import type { Vec2, VisibilityRoom } from "@sidereal/sim/interior-visibility";

/** Cell size of the lookup grid (metres). Room outlines follow tile edges, so cells never straddle. */
const CELL = 1 / 8;
/** Largest grid kept in memory; a bigger deck falls back to testing the outlines. */
const MAX_CELLS = 6_000_000;
const UNKNOWN = -2;

function inside(polygon: readonly Vec2[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i],
      [bx, by] = polygon[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      hit = !hit;
  }
  return hit;
}

function distance(polygon: readonly Vec2[], x: number, y: number) {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i],
      dx = polygon[j][0] - ax,
      dy = polygon[j][1] - ay,
      length = dx * dx + dy * dy,
      t = length
        ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length))
        : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

/** Which room of one deck holds a point (ship-local metres: x starboard, y fore). */
export function createRoomMap(rooms: readonly VisibilityRoom[]) {
  const ids = rooms.map((room) => room.roomId);
  const minX = Math.min(...rooms.map((r) => r.minX)),
    minY = Math.min(...rooms.map((r) => r.minY)),
    maxX = Math.max(...rooms.map((r) => r.maxX)),
    maxY = Math.max(...rooms.map((r) => r.maxY));
  const columns = Math.max(0, Math.ceil((maxX - minX) / CELL)),
    lines = Math.max(0, Math.ceil((maxY - minY) / CELL));
  const cells =
    rooms.length && columns * lines <= MAX_CELLS
      ? new Int16Array(columns * lines).fill(UNKNOWN)
      : undefined;
  const search = (x: number, y: number) => {
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      if (x < room.minX || x > room.maxX || y < room.minY || y > room.maxY)
        continue;
      for (const polygon of room.polygons) if (inside(polygon, x, y)) return i;
    }
    return -1;
  };
  /** Room index, or -1 outside every room. */
  const indexAt = (x: number, y: number) => {
    if (!(x >= minX && x < maxX && y >= minY && y < maxY)) return -1;
    if (!cells) return search(x, y);
    const column = Math.floor((x - minX) / CELL),
      line = Math.floor((y - minY) / CELL),
      cell = line * columns + column;
    if (cells[cell] === UNKNOWN)
      cells[cell] = search(
        minX + (column + 0.5) * CELL,
        minY + (line + 0.5) * CELL,
      );
    return cells[cell];
  };
  return {
    ids: ids as readonly string[],
    rooms,
    indexAt,
    roomAt: (x: number, y: number): string | undefined => ids[indexAt(x, y)],
    /** The room holding the point, or the closest one within `reach`: a doorway sill or wall edge
     * must never leave a standing person without a room. */
    nearest(x: number, y: number, reach: number): string | undefined {
      const at = search(x, y);
      if (at >= 0) return ids[at];
      let best: string | undefined,
        closest = reach;
      for (const room of rooms)
        for (const polygon of room.polygons) {
          const d = distance(polygon, x, y);
          if (d <= closest) {
            closest = d;
            best = room.roomId;
          }
        }
      return best;
    },
  };
}
export type RoomMap = ReturnType<typeof createRoomMap>;
