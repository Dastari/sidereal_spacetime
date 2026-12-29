/** What each room draws, worked out from the compiled plan. No GPU here. */
import type { StationPoint } from "@sidereal/content/station-plan-rules";
import {
  stationWallParts,
  type StationCornerPost,
  type StationWallPart,
} from "@sidereal/sim/station-walls";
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
  openings: {
    at: StationPoint;
    width: number;
    opening: StationOpening;
    /** Its frame runs into that of a wider door in the next wall, and goes under it. */
    under?: boolean;
  }[];
}
/** A corner of a room with a post in it. */
export interface StationCorner extends StationCornerPost {
  at: StationPoint;
  /** The way that the side which starts here runs. */
  turn: number;
  /** The sides that meet here, by their place in the list. */
  sides: number[];
}
/** A corner without a post: the frame of a door stands in it, and a wall ends there. */
export interface StationFrameCorner extends StationCornerPost {
  at: StationPoint;
  /** The side of the wall, by its place in the list, and whether it starts here. */
  side: number;
  starts: boolean;
  /** Of the door. */
  kind: StationOpening["kind"];
}
/** The frame of a door stands out so far from the wall line, metres. */
const FRAME_M: Partial<Record<StationOpening["kind"], number>> = {
    ...{ sliding: 0.4, staff: 0.22, glass: 0.36 },
    ...{ cargo: 0.54, blast: 0.6, airlock: 0.54, berth: 0.54 },
  },
  ARCH_M = 0.48;
/** All frames that are cut low reach at least so far. */
export const LOW_FRAME_M = 0.31;
/** And so far past the opening itself. */
const FRAME_LAP_M = 0.26;
export const stationFrameM = (kind: StationOpening["kind"]) =>
  FRAME_M[kind] ?? ARCH_M;
export interface StationRoomLayout {
  room: CompiledStationRoom;
  elevationM: number;
  sides: StationSide[];
  corners: StationCorner[];
  frameCorners: StationFrameCorner[];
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
  const corners: StationCorner[] = [],
    frameCorners: StationFrameCorner[] = [];
  /** The door in this side whose frame stands in the corner. */
  const framed = (side: StationSide | undefined, [x, y]: StationPoint) =>
    side?.openings.find(
      ({ at, width, opening }) =>
        opening.kind !== "window" &&
        Math.abs(Math.hypot(at[0] - x, at[1] - y) - width / 2) < 0.05,
    );
  /** Of a side that has something to draw. */
  const existing = (from: StationPoint, to: StationPoint) => {
    const count = sides.length,
      side = sideOf(from, to);
    if (sides.length > count) {
      sides.pop();
      return undefined;
    }
    return side;
  };
  /** Does a wall of this side reach the corner? Over a void there may be a rail. */
  const walled = (side: StationSide | undefined, [x, y]: StationPoint) =>
    !!side?.walls.some(
      ({ from, length, wall }) =>
        /^(wall|hull|glass)$/.test(wall.kind) &&
        [0, length].some(
          (along) =>
            near(from[0] + Math.cos(side.turn) * along, x) &&
            near(from[1] + Math.sin(side.turn) * along, y),
        ),
    );
  room.polygon.forEach((corner, i) => {
    const n = room.polygon.length,
      before = room.polygon[(i + n - 1) % n]!,
      next = room.polygon[(i + 1) % n]!,
      meeting = [existing(before, corner), existing(corner, next)];
    if (
      room.kind === "void"
        ? !meeting.every((side) => walled(side, corner))
        : !meeting.some(Boolean) || overVoid(corner)
    )
      return;
    const turn = Math.atan2(next[1] - corner[1], next[0] - corner[0]),
      back = Math.atan2(before[1] - corner[1], before[0] - corner[0]),
      angle = (back - turn + 4 * Math.PI) % (2 * Math.PI);
    // Straight on, or round an outer corner: rooms have none of those.
    if (angle > Math.PI - 0.02) return;
    const doors = meeting.map((side) => framed(side, corner));
    doors.forEach((door, k) => {
      if (!door) return;
      for (const other of meeting[1 - k]?.openings ?? [])
        if (
          other.width < door.width &&
          Math.hypot(other.at[0] - corner[0], other.at[1] - corner[1]) -
            other.width / 2 -
            FRAME_LAP_M <
            stationFrameM(door.opening.kind)
        )
          other.under = true;
    });
    if (doors.some(Boolean)) {
      doors.forEach((door, k) => {
        const side = meeting[1 - k];
        if (door && !doors[1 - k] && walled(side, corner))
          frameCorners.push({
            ...{ at: corner, angle, kind: door.opening.kind },
            ...{ side: sides.indexOf(side!), starts: k === 0 },
          });
      });
      return;
    }
    corners.push({
      ...{ at: corner, turn, angle },
      sides: meeting.flatMap((side) => (side ? [sides.indexOf(side)] : [])),
    });
  });
  return { room, elevationM: deck.elevationM, sides, corners, frameCorners };
}

/** The walls to draw on a side of a room, between its posts and its doors. `wall` is
 * the place in the list of the side. */
export function stationSideParts(
  { sides, corners, frameCorners }: Omit<StationRoomLayout, "room">,
  side: StationSide,
): (StationWallPart & { from: StationPoint })[] {
  const { normal, turn, walls, openings } = side,
    place = sides.indexOf(side),
    drawn = walls.flatMap(({ from, length, wall }, place) =>
      wall.glass || wall.kind === "wall" || wall.kind === "hull"
        ? [{ from, length, glass: !!wall.glass, place }]
        : [],
    ),
    { at } = walls[0] ? { at: walls[0].from } : { at: undefined },
    onLine = ([x, y]: StationPoint) =>
      !!at &&
      Math.abs((x - at[0]) * normal[0] + (y - at[1]) * normal[1]) < 0.02;
  return stationWallParts(
    {
      ...{ normal, turn, walls: drawn },
      openings: openings.map(({ at, width, opening }) => ({
        ...{ at, width, framed: opening.kind !== "window" },
      })),
    },
    [
      ...corners.filter((corner) => onLine(corner.at)),
      ...frameCorners
        .filter((corner) => corner.side === place)
        .map((corner) => ({
          ...corner,
          frameM: stationFrameM(corner.kind),
        })),
    ],
  ).map((part) => ({
    ...part,
    from: [part.from[0], part.from[1]],
    wall: drawn[part.wall]!.place,
  }));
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
