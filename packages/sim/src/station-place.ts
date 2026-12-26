/**
 * Where a new room or door goes while somebody works on a station (#876): the nearest place on the
 * grid, and why there is none. Pure; the steps that follow run through `editStation` on both sides.
 */
import {
  berthOpensToSpace,
  type StationDoor,
  type StationPlan,
  type StationPoint,
  type StationRect,
  type StationRoom,
} from "@sidereal/content/station-plan";
import type { FurnitureFault } from "./station-dress";
import { stationToWing } from "./station-structure";
import { crossedWings, isAddedWing, toWing } from "./station-wings";

type Shared = {
  readonly axis: "x" | "y";
  readonly line: number;
  readonly from: number;
  readonly to: number;
};
/** The wall that two rooms have in common. */
export function sharedWall(a: StationRect, b: StationRect): Shared | undefined {
  for (const along of [0, 1] as const) {
    const across = (1 - along) as 0 | 1,
      line =
        a[across + 2] === b[across]
          ? b[across]
          : b[across + 2] === a[across]
            ? a[across]
            : undefined,
      from = Math.max(a[along], b[along]),
      to = Math.min(a[along + 2]!, b[along + 2]!);
    if (line !== undefined && to > from)
      return { axis: along ? "y" : "x", line, from, to };
  }
  return undefined;
}
const crosses = (a: StationRect, b: StationRect) =>
  Math.min(a[2], b[2]) > Math.max(a[0], b[0]) &&
  Math.min(a[3], b[3]) > Math.max(a[1], b[1]);

/** How far a ship reaches in front of its berth, and people in front of a lock. */
const FRONT_M = { ship: 24, eva: 4 } as const;
/** The space that a parked ship and what else stands round a station keep to a new wing. */
const AROUND_M = { mooring: 15, other: 3 } as const;
/** A room in the way of ships: before a berth, or on a lane. */
export function outsideFaults(
  plan: StationPlan,
  room: StationRoom,
): FurnitureFault[] {
  const wing = plan.wings.find((w) => w.id === room.wing),
    out: FurnitureFault[] = [],
    [x0, y0, x1, y1] = room.rect,
    inside = ([x, y]: StationPoint, by = 0) =>
      x > x0 - by && x < x1 + by && y > y0 - by && y < y1 + by;
  if (!wing || room.kind === "void") return out;
  for (const berth of plan.berths) {
    const own = plan.rooms.find((r) => r.id === berth.room);
    if (!own || own.id === room.id) continue;
    if (own.deck !== room.deck) continue;
    const half = berthOpensToSpace(berth.kind)
        ? Math.abs(berth.normal[0]) > 0.5
          ? (own.rect[3] - own.rect[1]) / 2
          : (own.rect[2] - own.rect[0]) / 2
        : 2,
      far = berth.kind === "eva" ? FRONT_M.eva : FRONT_M.ship,
      at = toWing(plan, berth.wing, wing, berth.at),
      ahead = toWing(plan, berth.wing, wing, [
        berth.at[0] + berth.normal[0],
        berth.at[1] + berth.normal[1],
      ]),
      [nx, ny] = [ahead[0] - at[0], ahead[1] - at[1]];
    for (let d = 0.5; d < far; d++)
      if (inside([at[0] + nx * d, at[1] + ny * d], half)) {
        out.push({
          key: `outside:${room.id}:berth:${berth.id}`,
          text: `${room.name} stands in front of a berth of ${own.name}`,
        });
        break;
      }
  }
  for (const lane of plan.lanes)
    if (
      lane.points.some((to, i) => {
        const from = lane.points[i - 1] ?? to,
          n = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1])) || 1;
        for (let k = 0; k <= n; k++)
          if (
            inside(
              stationToWing(wing, [
                from[0] + ((to[0] - from[0]) * k) / n,
                from[1] + ((to[1] - from[1]) * k) / n,
              ]),
              lane.width / 2,
            )
          )
            return true;
        return false;
      })
    )
      out.push({
        key: `outside:${room.id}:lane:${lane.id}`,
        text: `${room.name} stands on a lane for ships`,
      });
  if (isAddedWing(wing))
    for (const { id, kind, at } of plan.outside ?? [])
      if (
        inside(
          stationToWing(wing, at),
          kind === "mooring" ? AROUND_M.mooring : AROUND_M.other,
        )
      )
        out.push({
          key: `outside:${room.id}:${id}`,
          text: `${room.name} stands where ${
            kind === "mooring"
              ? "a ship is parked"
              : kind === "turret"
                ? "a gun of the station is"
                : "something outside the station is"
          }`,
        });
  return [...out, ...crossedWings(plan, room)];
}

const freeId = (all: readonly { readonly id: string }[], stem: string) => {
  let n = 1;
  while (all.some(({ id }) => id === `${stem}-${n}`)) n++;
  return `${stem}-${n}`;
};
/** How far something moves to its place by itself, when nobody says. */
const NEAR_M = 2;
/** The shortest wall that a door fits into. */
const DOOR_WALL_M = 3;
const DOOR_M = 2;

export interface PlacedRoom {
  readonly room: StationRoom;
  /** The rooms it can open into, the longest wall first. */
  readonly beside: readonly StationRoom[];
  readonly wrong?: string;
}
/** A new room round a point, moved a little until it stands at a wall of another one. */
export function roomAt(
  plan: StationPlan,
  wingId: string,
  deck: number,
  at: StationPoint,
  [w, d]: readonly [number, number],
  near = NEAR_M,
): PlacedRoom {
  const wing = plan.wings.find((v) => v.id === wingId)!,
    here = plan.rooms.filter(
      (r) => r.wing === wingId && r.deck === deck && r.kind !== "void",
    ),
    x = Math.round(at[0] - w / 2),
    y = Math.round(at[1] - d / 2),
    wall = (rect: StationRect, r: StationRoom) => {
      const s = sharedWall(rect, r.rect);
      return s ? s.to - s.from : 0;
    };
  let best: { rect: StationRect; far: number } | undefined;
  for (let dx = -near; dx <= near; dx++)
    for (let dy = -near; dy <= near; dy++) {
      const rect: StationRect = [x + dx, y + dy, x + dx + w, y + dy + d],
        far = Math.abs(dx) + Math.abs(dy);
      if (
        (best && far >= best.far) ||
        here.some((r) => crosses(rect, r.rect)) ||
        !here.some((r) => wall(rect, r) >= DOOR_WALL_M)
      )
        continue;
      best = { rect, far };
    }
  const rect = best?.rect ?? ([x, y, x + w, y + d] as StationRect),
    beside = here
      .filter((r) => wall(rect, r) >= DOOR_WALL_M)
      .sort((a, b) => wall(rect, b) - wall(rect, a)),
    like = beside[0],
    district =
      plan.districts.find((v) => v.id === like?.district) ?? plan.districts[0]!;
  let n = 1;
  const code = () => `${deck}-${district.letter}${n}`;
  while (plan.rooms.some((r) => r.code === code())) n++;
  const room: StationRoom = {
    ...{ id: freeId(plan.rooms, "room"), wing: wingId, deck, rect },
    ...{ kind: "room", district: district.id, name: "New room", code: code() },
    ...{ access: like?.access ?? "public", storeys: 1 },
    ...(like?.factionId ? { factionId: like.factionId } : {}),
  };
  const [bx0, by0, bx1, by1] = wing.bounds;
  return {
    room,
    beside,
    wrong: here.some((r) => crosses(rect, r.rect))
      ? "There is a room already"
      : !beside.length
        ? "A room needs a wall of another one, so that a door fits in"
        : !isAddedWing(wing) &&
            (rect[0] < bx0 || rect[1] < by0 || rect[2] > bx1 || rect[3] > by1)
          ? "This is outside the station"
          : outsideFaults(plan, room)[0]?.text,
  };
}

/** A door in the wall nearest to a point. */
export function doorAt(
  plan: StationPlan,
  wing: string,
  deck: number,
  at: StationPoint,
  width = DOOR_M,
  near = NEAR_M,
): { readonly door?: StationDoor; readonly wrong?: string } {
  const rooms = plan.rooms.filter(
    (r) => r.wing === wing && r.deck === deck && r.kind !== "void",
  );
  let best: { door: StationDoor; far: number } | undefined;
  rooms.forEach((a, i) => {
    for (const b of rooms.slice(i + 1)) {
      const wall = sharedWall(a.rect, b.rect);
      if (!wall || wall.to - wall.from < width) continue;
      const k = wall.axis === "x" ? 0 : 1,
        // An opening covers whole metres.
        half = width / 2,
        along = Math.min(
          wall.to - half,
          Math.max(wall.from + half, Math.round(at[k] - half) + half),
        ),
        far = Math.hypot(at[1 - k]! - wall.line, at[k] - along);
      if (best && far >= best.far) continue;
      best = {
        far,
        door: {
          ...{ id: freeId(plan.doors, "door"), wing, deck, a: a.id, b: b.id },
          ...{ axis: wall.axis, width, kind: "sliding" },
          at: k ? [wall.line, along] : [along, wall.line],
        },
      };
    }
  });
  if (!best || best.far > near)
    return { wrong: "Point at a wall between two rooms" };
  const { door } = best,
    k = door.axis === "x" ? 0 : 1;
  return {
    door,
    wrong: plan.doors.some(
      (d) =>
        d.wing === wing &&
        d.deck === deck &&
        d.axis === door.axis &&
        d.at[1 - k] === door.at[1 - k] &&
        Math.abs(d.at[k] - door.at[k]) < (d.width + width) / 2,
    )
      ? "There is a door already"
      : undefined,
  };
}
/** The places where a new room could have its door, the middle of the longest wall first. */
export function doorsInto(
  plan: StationPlan,
  { room, beside }: PlacedRoom,
): StationDoor[] {
  return beside.flatMap((other) => {
    const { axis, line, from, to } = sharedWall(room.rect, other.rect)!,
      middle = (from + to) / 2,
      out: StationDoor[] = [];
    for (let u = from + DOOR_M / 2; u <= to - DOOR_M / 2; u++)
      out.push({
        ...{ id: freeId(plan.doors, "door"), wing: room.wing, deck: room.deck },
        ...{ a: other.id, b: room.id, axis, width: DOOR_M, kind: "sliding" },
        at: axis === "x" ? [u, line] : [line, u],
      });
    const k = axis === "x" ? 0 : 1;
    return out.sort(
      (a, b) => Math.abs(a.at[k] - middle) - Math.abs(b.at[k] - middle),
    );
  });
}
