/**
 * Where people inside a station see space, worked out from the plan (#797). The picture is clear
 * only there and black everywhere else (packages/render `station/surround.ts`), and the server sends
 * ships and everything else in space by the same rule.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationDockDeck, type CompiledStation } from "./station-structure";

/** An outer window, or a way out: the mouth of a hangar, an open lock or collar. */
export interface SpaceOpening {
  id: string;
  /** Ends on the floor, station frame; space is to the right going from a to b. */
  a: StationPoint;
  b: StationPoint;
  /** Height of the floor there, and of the top edge. */
  floor: number;
  top: number;
  /** A way out shuts; a window does not. */
  way: boolean;
}
/** Everything that opens to space in the rooms in view. */
export function stationSpaceOpenings(
  station: CompiledStation,
  visible: ReadonlySet<string>,
  /** Openings and berths that are open now. */
  open: ReadonlySet<string>,
): SpaceOpening[] {
  const found: SpaceOpening[] = [];
  const { clearHeightM, deckPitchM } = station.plan,
    topOf = (room: string, floor: number) =>
      floor +
      Math.max(
        clearHeightM,
        (station.rooms.get(room)?.storeys ?? 1) * deckPitchM -
          (deckPitchM - clearHeightM),
      );
  for (const { walls, openings, elevationM } of station.decks.values()) {
    for (const { id, kind, glass, a, b, rooms } of walls) {
      const way = kind === "curtain";
      if (!way && !glass) continue;
      const [left, right] = rooms,
        room = left ?? right;
      if (!room || (left && right) || !visible.has(room)) continue;
      found.push({
        id,
        a: left ? a : b,
        b: left ? b : a,
        floor: elevationM,
        top: way ? topOf(room, elevationM) : elevationM + clearHeightM,
        way,
      });
    }
    for (const { id, kind, a, b, rooms } of openings) {
      if (kind !== "berth" || !open.has(id) || !visible.has(rooms[0])) continue;
      const room = station.rooms.get(rooms[0])!.polygon,
        [x, y] = room.reduce(
          ([x, y], p) => [x + p[0] / room.length, y + p[1] / room.length],
          [0, 0],
        ),
        left = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 0;
      found.push({
        id,
        a: left ? a : b,
        b: left ? b : a,
        floor: elevationM,
        top: elevationM + clearHeightM,
        way: true,
      });
    }
  }
  return found;
}

/** What of space somebody inside a station sees. Small enough to keep in a row. */
export interface StationOutlook {
  /** They stand behind a hatch, on their way out or in: they see as from space. */
  all: boolean;
  /** Lines of glass, mouths and open hatches: the way out and the distance along it. */
  lines: [x: number, y: number, m: number][];
  /** Bays in view: what is in them is seen as well. */
  bays: string[];
}
export const NO_OUTLOOK: StationOutlook = { all: false, lines: [], bays: [] };
export const WHOLE_OUTLOOK: StationOutlook = { ...NO_OUTLOOK, all: true };

const outlooks = new WeakMap<
  CompiledStation,
  WeakMap<ReadonlySet<string>, Map<string, StationOutlook>>
>();
/** The same for the same set of rooms and the same open doors, so a step rarely computes. */
export function stationOutlook(
  station: CompiledStation,
  rooms: ReadonlySet<string>,
  /** Doors and berths that are open. */
  open: ReadonlySet<string>,
): StationOutlook {
  let ofStation = outlooks.get(station);
  if (!ofStation) outlooks.set(station, (ofStation = new WeakMap()));
  let known = ofStation.get(rooms);
  if (!known) ofStation.set(rooms, (known = new Map()));
  const hatches = station.plan.berths
      .filter(({ id }) => open.has(id))
      .map(({ id }) => id),
    key = hatches.join();
  let outlook = known.get(key);
  if (outlook) return outlook;
  const lines = new Map<string, StationOutlook["lines"][number]>();
  for (const { a, b } of stationSpaceOpenings(
    station,
    rooms,
    new Set(hatches),
  )) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) continue;
    const x = (b[1] - a[1]) / length,
      y = (a[0] - b[0]) / length,
      line = [x, y, x * a[0] + y * a[1]].map(
        // Pieces of one wall are one line.
        (n) => Math.round(n * 1000) / 1000 || 0,
      ) as StationOutlook["lines"][number];
    lines.set(line.join(), line);
  }
  outlook = {
    all: false,
    lines: [...lines.values()],
    bays: [...rooms]
      .filter((id) => station.rooms.get(id)?.kind === "bay")
      .sort(),
  };
  known.set(key, outlook);
  return outlook;
}

/** Whether something in space at a point in the station frame may be in the picture: beyond the
 * line of a window or way out, or in a bay in view. `reachM` is its size from the middle. */
export function outlookShows(
  station: CompiledStation,
  { all, lines, bays }: StationOutlook,
  [x, y]: StationPoint,
  reachM: number,
): boolean {
  if (all) return true;
  if (lines.some((line) => x * line[0] + y * line[1] > line[2] - reachM))
    return true;
  if (!bays.length) return false;
  const room = station.roomAt(stationDockDeck(station.plan), x, y);
  return !!room && bays.includes(room.id);
}
