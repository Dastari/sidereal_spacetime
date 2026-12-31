import { polygonArea } from "@sidereal/sim/system-map";
import type { SoundGap } from "@sidereal/sim/sound-path";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { RoomShape } from "@sidereal/render/game-sound";

type Link = { gap: SoundGap; other: RoomShape };
type Chamber = RoomShape & { links: Link[] };

/** Built once per plan. A doorway admits its neighbour only while open.
 * No room id, people or inventory enter the mix. */
export function acousticPlan() {
  const rooms = new Map<string, Chamber>();
  function add(
    id: string,
    width: number,
    length: number,
    height: number,
    soft = 0,
    filled = 0,
  ) {
    rooms.set(id, { width, length, height, soft, filled, links: [] });
  }
  function connect(gaps: readonly SoundGap[]) {
    for (const gap of gaps) {
      const a = rooms.get(gap.rooms[0]),
        b = rooms.get(gap.rooms[1]);
      if (!a || !b) continue;
      a.links.push({ gap, other: b });
      b.links.push({ gap, other: a });
    }
  }
  // Reuse the reading while moving. The audio thread interpolates gains.
  const reading = {
    room: undefined as RoomShape | undefined,
    through: undefined as RoomShape | undefined,
    open: 0,
  };
  function hear<T>(
    id: string | undefined,
    x: number,
    y: number,
    doors: T,
    shut: (gap: SoundGap, now: T) => number,
  ) {
    const room = id === undefined ? undefined : rooms.get(id);
    let through: RoomShape | undefined,
      open = 0;
    if (room)
      for (let i = 0; i < room.links.length; i++) {
        const { gap, other } = room.links[i];
        const dx = Math.max(0, gap.x0 - x, x - gap.x1),
          dy = Math.max(0, gap.y0 - y, y - gap.y1);
        const distance = Math.hypot(dx, dy);
        if (distance >= 6) continue;
        const weight =
          (1 - distance / 6) * (gap.door ? 1 - shut(gap, doors) : 1);
        if (weight > open) {
          open = weight;
          through = other;
        }
      }
    reading.room = room;
    reading.through = through;
    reading.open = Math.round(open * 16) / 32;
    return reading;
  }
  return { add, connect, hear };
}

const areaOf = (polygon: readonly (readonly [x: number, y: number])[]) =>
  polygonArea(polygon.map(([x, y]) => ({ x, y })));
export function stationAcoustics(
  station: CompiledStation,
  gaps: readonly SoundGap[],
) {
  const plan = acousticPlan(),
    covered = new Map<string, number>();
  for (const { blockers } of station.decks.values())
    for (const { room, polygon, heightM } of blockers)
      if (heightM > 0)
        covered.set(room, (covered.get(room) ?? 0) + areaOf(polygon));
  for (const { id, below, ...own } of station.rooms.values()) {
    // Over the edge of a gallery one hears the hall that is down there.
    const heard = below[0] ?? id,
      { rect, storeys, floors } = station.rooms.get(heard) ?? own,
      width = rect[2] - rect[0],
      length = rect[3] - rect[1],
      // Without the hole that a gallery runs round.
      floor = floors.reduce((sum, f) => sum + areaOf(f), 0) || width * length;
    let leaves = 0;
    for (const [piece] of station.furnish?.rooms[heard] ?? []) {
      if (piece.startsWith("plant") || piece.startsWith("tree.")) leaves++;
    }
    plan.add(
      id,
      width,
      length,
      storeys * station.plan.deckPitchM,
      Math.min(0.72, (leaves * 3) / floor),
      (covered.get(heard) ?? 0) / floor,
    );
  }
  plan.connect(gaps);
  return plan;
}
