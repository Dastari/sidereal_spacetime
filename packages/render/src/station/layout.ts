/** What each room draws, worked out from the compiled plan. No GPU here. */
import type { StationPoint } from "@sidereal/content/station-plan-rules";
import { stationToWing } from "@sidereal/sim/station-structure-core";
import type {
  CompiledStation,
  CompiledStationRoom,
  StationOpening,
  StationWall,
} from "@sidereal/sim/station-structure-core";

/** Openings with leaves that slide. */
export const STATION_LEAF_KINDS = new Set<StationOpening["kind"]>([
  "sliding",
  "glass",
  "staff",
  "cargo",
  "blast",
  "airlock",
  "berth",
]);
/** One straight side of a room, seen from inside: the room is to the left. */
/** The top of a roof lies this much under the floor of the next deck. */
export const ROOF_DROP_M = 0.1;
export interface StationSide {
  /** Unit vector into the room. */
  normal: StationPoint;
  /** Any point on the side. */
  at: StationPoint;
  turn: number;
  walls: { from: StationPoint; length: number; wall: StationWall }[];
  openings: { at: StationPoint; width: number; opening: StationOpening }[];
  /** Corners of the room where this side starts. */
  posts: StationPoint[];
}
export interface StationRoomLayout {
  room: CompiledStationRoom;
  elevationM: number;
  sides: StationSide[];
}

/** The look of a room's walls and floor, from what the plan says it is. */
export type StationRoomStyle =
  "public" | "works" | "medical" | "garden" | "bay";
const DISTRICT_STYLE: Record<string, StationRoomStyle> = {
  works: "works",
  freight: "works",
  medical: "medical",
};
export const stationRoomStyle = ({
  kind,
  district,
}: Pick<CompiledStationRoom, "kind" | "district">): StationRoomStyle =>
  kind === "bay" ? "bay" : (DISTRICT_STYLE[district] ?? "public");
/** People sit in these freight rooms, and nobody rolls a machine through them. */
const SAT_IN = new Set(["mess", "fcontrol", "exchange"]),
  /** Large rooms outside the works that are used like a hall. */
  LIKE_A_HALL = new Set(["arena", "refit"]);
/** Has this room the floor of a hall, with channels for cables and heavy plates? */
export const stationHallFloor = (
  id: string,
  room: Pick<CompiledStationRoom, "kind" | "district">,
) =>
  LIKE_A_HALL.has(id) ||
  (stationRoomStyle(room) === "works" && !SAT_IN.has(id));
export const stationIsWorks = (district: string | undefined) =>
  district !== undefined && DISTRICT_STYLE[district] === "works";
/** The same number for the same words, so a room always looks the same. */
export function stationSeed(...parts: readonly (string | number)[]) {
  let seed = 5381;
  for (const c of parts.join("|"))
    seed = (Math.imul(seed, 33) + c.charCodeAt(0)) >>> 0;
  return seed;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

export function stationRoomLayout(
  station: CompiledStation,
  roomId: string,
): StationRoomLayout | undefined {
  const room = station.rooms.get(roomId),
    deck = room && station.decks.get(room.deck);
  if (!room || !deck) return undefined;
  const sides: StationSide[] = [];
  const sideOf = (from: StationPoint, to: StationPoint) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1,
      normal: StationPoint = [
        -(to[1] - from[1]) / length,
        (to[0] - from[0]) / length,
      ],
      offset = normal[0] * from[0] + normal[1] * from[1];
    let side = sides.find(
      ({ normal: n, at }) =>
        near(n[0], normal[0]) &&
        near(n[1], normal[1]) &&
        near(n[0] * at[0] + n[1] * at[1], offset),
    );
    if (!side)
      sides.push(
        (side = {
          normal,
          at: from,
          turn: Math.atan2(to[1] - from[1], to[0] - from[0]),
          walls: [],
          openings: [],
          posts: [],
        }),
      );
    return side;
  };
  for (const wall of deck.walls)
    for (const [index, id] of wall.rooms.entries()) {
      if (id !== roomId) continue;
      const [from, to] = index === 0 ? [wall.a, wall.b] : [wall.b, wall.a];
      sideOf(from, to).walls.push({
        from,
        length: Math.hypot(to[0] - from[0], to[1] - from[1]),
        wall,
      });
    }
  const middle = room.polygon.reduce<StationPoint>(
    ([x, y], p) => [
      x + p[0] / room.polygon.length,
      y + p[1] / room.polygon.length,
    ],
    [0, 0],
  );
  for (const opening of deck.openings) {
    if (!opening.rooms.includes(roomId)) continue;
    const { a, b } = opening,
      left =
        (b[0] - a[0]) * (middle[1] - a[1]) -
          (b[1] - a[1]) * (middle[0] - a[0]) >
        0;
    sideOf(left ? a : b, left ? b : a).openings.push({
      at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      width: Math.hypot(b[0] - a[0], b[1] - a[1]),
      opening,
    });
  }
  // Where a room reaches over a void its corner has no floor and no wall: a post would stand on the stairs.
  const overVoid = (corner: StationPoint) =>
    [...station.rooms.values()].some((other) => {
      if (
        other.kind !== "void" ||
        other.deck !== room.deck ||
        other.wing !== room.wing
      )
        return false;
      const wing = station.plan.wings.find(({ id }) => id === room.wing)!,
        [x, y] = stationToWing(wing, corner),
        [x0, y0, x1, y1] = other.rect;
      return x > x0 + 0.01 && x < x1 - 0.01 && y > y0 + 0.01 && y < y1 - 0.01;
    });
  if (room.kind !== "void")
    room.polygon.forEach((corner, i) => {
      if (overVoid(corner)) return;
      const next = room.polygon[(i + 1) % room.polygon.length]!,
        before = sides.length,
        side = sideOf(corner, next);
      if (sides.length > before) sides.pop();
      else side.posts.push(corner);
    });
  return { room, elevationM: deck.elevationM, sides };
}

/**
 * A wall is cut low when it stands between the player and the camera. Asked of
 * the line it stands on, so both rooms beside a wall always agree.
 */
export function stationWallIsLow(
  { normal, at }: Pick<StationSide, "normal" | "at">,
  player: StationPoint,
  /** Direction from the player to the camera over the ground. */
  toCamera: StationPoint,
) {
  const facing = normal[0] * toCamera[0] + normal[1] * toCamera[1],
    side = normal[0] * (player[0] - at[0]) + normal[1] * (player[1] - at[1]);
  return Math.abs(facing) > 0.2 && facing * side < 0;
}
