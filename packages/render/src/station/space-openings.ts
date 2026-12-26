/** Where space can be seen from inside a station, worked out from the plan. No GPU here. */
import type { StationPoint, StationRect } from "@sidereal/content/station-plan";
import { padRect } from "@sidereal/sim/station-pad";
import { stationToWing, wingToStation } from "@sidereal/sim/station-structure";
import type { CompiledStation } from "@sidereal/sim/station-structure";

export {
  stationSpaceOpenings,
  type SpaceOpening,
} from "@sidereal/sim/station-outlook";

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

/** The stairs, shafts and landing pads one looks down into from a room in view while
 * the room below is not in view itself. */
export function stationSpacePits(
  station: CompiledStation,
  visible: ReadonlySet<string>,
): SpacePit[] {
  const { wings, links, berths } = station.plan;
  const pit = (
    wingId: string,
    [x0, y0, x1, y1]: StationRect,
    top: number,
    bottom: number,
  ): SpacePit => {
    const wing = wings.find(({ id }) => id === wingId)!;
    return {
      center: wingToStation(wing, [(x0 + x1) / 2, (y0 + y1) / 2]),
      half: [(x1 - x0) / 2, (y1 - y0) / 2],
      angle: (wing.angleDeg * Math.PI) / 180,
      top,
      bottom,
    };
  };
  const floor = (deck?: number) => station.decks.get(deck!)?.elevationM;
  // The plate lies lower than the floor of its bay and goes down to the hangar.
  const pads = berths.flatMap((berth) => {
    const rect = berth.kind === "pad" && padRect(station.plan, berth),
      top = floor(station.rooms.get(berth.room)?.deck),
      bottom = floor(station.rooms.get(berth.hangar ?? "")?.deck);
    if (!rect || top === undefined || bottom === undefined) return [];
    if (!visible.has(berth.room) || visible.has(berth.hangar!)) return [];
    return [pit(berth.wing, rect, top, bottom)];
  });
  const shafts = links.flatMap(({ wing, rect, stops }) =>
    stops.flatMap(({ deck, room }) => {
      const below = stops.find((s) => s.deck === deck - 1),
        [top, bottom] = [floor(deck), floor(deck - 1)];
      if (!below || top === undefined || bottom === undefined) return [];
      if (!visible.has(room) || visible.has(below.room)) return [];
      return [pit(wing, rect, top, bottom)];
    }),
  );
  return [...pads, ...shafts];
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

/** Black starts this far below the dock deck round a docked ship, so that the
 * ship is seen and what lies under it is not. */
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
