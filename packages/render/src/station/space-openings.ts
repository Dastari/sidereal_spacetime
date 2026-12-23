/** Where space can be seen from inside a station, worked out from the plan. No GPU here. */
import type { StationPoint } from "@sidereal/content/station-plan";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import type { CompiledStation } from "@sidereal/sim/station-structure";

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
/** The space a visible room takes up. */
export interface SpaceRoom {
  center: StationPoint;
  half: StationPoint;
  angle: number;
  from: number;
  to: number;
}

/** A hole in the floor of a room in view, down to the floor below. */
export interface SpacePit {
  center: StationPoint;
  half: StationPoint;
  angle: number;
  /** Heights of the two floors. */
  top: number;
  bottom: number;
}

/** The stairs and shafts one looks down into from a room in view while the room
 * below is not in view itself. */
export function stationSpacePits(
  station: CompiledStation,
  visible: ReadonlySet<string>,
): SpacePit[] {
  const { wings, links } = station.plan;
  return links.flatMap(({ wing: wingId, rect: [x0, y0, x1, y1], stops }) =>
    stops.flatMap(({ deck, room }) => {
      const below = stops.find((s) => s.deck === deck - 1),
        top = station.decks.get(deck)?.elevationM,
        bottom = station.decks.get(deck - 1)?.elevationM;
      if (!below || top === undefined || bottom === undefined) return [];
      if (!visible.has(room) || visible.has(below.room)) return [];
      const wing = wings.find(({ id }) => id === wingId)!;
      return [
        {
          center: wingToStation(wing, [(x0 + x1) / 2, (y0 + y1) / 2]),
          half: [(x1 - x0) / 2, (y1 - y0) / 2],
          angle: (wing.angleDeg * Math.PI) / 180,
          top,
          bottom,
        },
      ];
    }),
  );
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

/** The rooms in view as boxes: floor to above the highest thing that hangs on a wall. */
export function stationSpaceRooms(
  station: CompiledStation,
  visible: ReadonlySet<string>,
): SpaceRoom[] {
  const { wings, clearHeightM, deckPitchM } = station.plan;
  return [...visible].flatMap((id) => {
    const room = station.rooms.get(id),
      elevation = room && station.decks.get(room.deck)?.elevationM;
    if (!room || elevation === undefined) return [];
    const wing = wings.find(({ id }) => id === room.wing)!,
      angle = (wing.angleDeg * Math.PI) / 180,
      points = room.polygon.map((p) => stationToWing(wing, p)),
      [x, y] = [0, 1].map((i) => points.map((p) => p[i]!)) as [
        number[],
        number[],
      ],
      [x0, x1, y0, y1] = [
        Math.min(...x),
        Math.max(...x),
        Math.min(...y),
        Math.max(...y),
      ],
      [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2],
      [c, s] = [Math.cos(angle), Math.sin(angle)];
    return [
      {
        center: [
          wing.origin[0] + c * cx - s * cy,
          wing.origin[1] + s * cx + c * cy,
        ],
        half: [(x1 - x0) / 2, (y1 - y0) / 2],
        angle,
        from: elevation,
        to:
          elevation +
          Math.max(clearHeightM, ((room.storeys ?? 1) - 1) * deckPitchM),
      },
    ];
  });
}

/** Black starts this far below the dock deck in front of an opening, so that a
 * docked ship is seen and what lies under it is not. */
export const BELOW_SHIPS_M = 5;
/** Rocks stay away from a player on a station, but for those far below, which
 * only the glass shows. */
export const bodiesFromStation = <
  B extends { kind: string; height: number; radius: number },
>(
  bodies: readonly B[],
): readonly B[] =>
  bodies.filter(
    ({ kind, height, radius }) =>
      kind !== "asteroid" || height + radius < -BELOW_SHIPS_M - 1,
  );
