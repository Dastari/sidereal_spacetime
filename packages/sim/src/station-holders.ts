/** Where extinguishers hang aboard a station. The server fills them, the walls behind them stay plain. */
import { wingToStation, type CompiledStation } from "./station-structure";

type Spot = {
  deck: number;
  roomId: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
};
const saved = new WeakMap<CompiledStation, Spot[]>();
/** One for every twelve rooms, each in another public room: 2 to 8. Avoid the ends of a wall
 * (jambs, door leaves and corners) and the footprints of fixtures. */
export function stationHolders(station: CompiledStation) {
  const known = saved.get(station);
  if (known) return known;
  const spots: Spot[] = [];
  for (const floor of station.decks.values()) {
    for (const wall of floor.walls) {
      if (wall.glass || (wall.kind !== "wall" && wall.kind !== "hull"))
        continue;
      const [ax, ay] = wall.a,
        [bx, by] = wall.b,
        length = Math.hypot(bx - ax, by - ay);
      for (const [index, roomId] of wall.rooms.entries()) {
        const room = roomId && station.rooms.get(roomId);
        if (
          !room ||
          room.kind !== "room" ||
          room.access !== "public" ||
          room.secret ||
          room.area === "restricted" ||
          room.area === "private"
        )
          continue;
        const wing = station.plan.wings.find((w) => w.id === room.wing);
        const sign = index ? -1 : 1,
          dx = (sign * (ay - by)) / length,
          dy = (sign * (bx - ax)) / length;
        for (let along = 1.25; along <= length - 1.25; along += 1) {
          const x = ax + ((bx - ax) * along) / length + dx * 0.125,
            y = ay + ((by - ay) * along) / length + dy * 0.125;
          if (station.roomAt(floor.deck, x + dx, y + dy)?.id !== room.id)
            continue;
          if (
            [...floor.blockers, ...floor.links].some(
              (b) =>
                b.room === room.id &&
                b.polygon.some((p) => p[0] > x - 1.25) &&
                b.polygon.some((p) => p[0] < x + 1.25) &&
                b.polygon.some((p) => p[1] > y - 1.25) &&
                b.polygon.some((p) => p[1] < y + 1.25),
            )
          )
            continue;
          // Nor where a screen or a board hangs. The name of a piece ends in its width.
          if (
            wing &&
            station.furnish?.rooms[room.id]?.some(([piece, px, py]) => {
              const [hx, hy] = wingToStation(wing, [px, py]),
                wide = Number(/\.(\d)$/.exec(piece)?.[1] ?? 1);
              return Math.hypot(hx - x, hy - y) < wide / 2 + 0.35;
            })
          )
            continue;
          spots.push({ deck: floor.deck, roomId: room.id, x, y, dx, dy });
          break;
        }
      }
    }
  }
  // The deck camera looks north: it sees the faces of walls that look south.
  const score = (s: Spot) =>
    (/engine|power|reactor|control|dock|hall|arrival/i.test(s.roomId) ? 1 : 0) +
    (s.dy < -0.7 ? 2 : s.dy > 0.7 ? -2 : 0);
  const selected = spots
    .sort((a, b) => score(b) - score(a))
    .filter((s, i) => spots.findIndex((o) => o.roomId === s.roomId) === i)
    .slice(0, Math.min(8, Math.max(2, Math.ceil(station.rooms.size / 12))));
  saved.set(station, selected);
  return selected;
}
