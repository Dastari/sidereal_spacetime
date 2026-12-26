/**
 * New wings for a station that somebody works on (#876): a room of its own hull at the end of a
 * passage, turned as they like. Pure; the client points, and both sides check with the same rules.
 */
import type {
  StationJoint,
  StationPlan,
  StationPoint,
  StationRect,
  StationRoom,
  StationSide,
  StationWing,
} from "@sidereal/content/station-plan";
import { stationToWing, wingToStation } from "./station-structure";

/** The passage between two wings: as wide as those of the stations that ship with the game. */
export const PASSAGE_M = 5;
/** Wall that stays on both sides of it. */
const BESIDE_M = 1;
/** The nearest corner of a new wing stays this far from the old one. */
const APART_M = 1;
/** The longest passage: a part of the hull, no tunnel. */
const LONGEST_M = 16;
export const WING_TURN = [-60, 60] as const;
export const WINGS_MOST = 12;

/** Whether this wing was added in the game. Its edges follow its rooms, so that it can grow; the hull
 * and the shield of the station are as large as the edges say. */
export const isAddedWing = ({ id }: Pick<StationWing, "id">) =>
  /^wing-\d{1,3}$/.test(id);
/** The wings of a plan with the edges that their rooms need. */
export const fitWings = (
  wings: readonly StationWing[],
  rooms: readonly StationRoom[],
): StationWing[] =>
  wings.map((wing) => {
    const own = rooms.filter((r) => r.wing === wing.id && r.kind !== "void");
    if (!isAddedWing(wing) || !own.length) return wing;
    const edge = (i: 0 | 1 | 2 | 3, pick: (...of: number[]) => number) =>
      pick(...own.map(({ rect }) => rect[i]));
    return {
      ...wing,
      bounds: [
        edge(0, Math.min),
        edge(1, Math.min),
        edge(2, Math.max),
        edge(3, Math.max),
      ],
    };
  });

const NORMAL: Readonly<Record<StationSide, StationPoint>> = {
  ...{ e: [1, 0], n: [0, 1], w: [-1, 0], s: [0, -1] },
};
const wingOf = (plan: StationPlan, id: string) =>
  plan.wings.find((w) => w.id === id);
const cornersOf = ([x0, y0, x1, y1]: StationRect): StationPoint[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
/** The side of a room that a point of its wall lies on. */
function sideAt(
  { rect: [x0, y0, x1, y1] }: StationRoom,
  [x, y]: StationPoint,
): StationSide | undefined {
  if (x > x0 && x < x1) return y === y1 ? "n" : y === y0 ? "s" : undefined;
  if (y > y0 && y < y1) return x === x1 ? "e" : x === x0 ? "w" : undefined;
  return undefined;
}

/** Where a wing stands whose passage begins at `from`, turned by so many degrees against straight on. */
export function wingFrame(
  plan: StationPlan,
  from: StationJoint["a"],
  to: { readonly at: StationPoint; readonly rect: StationRect },
  turnDeg: number,
): Pick<StationWing, "origin" | "angleDeg"> | undefined {
  const host = wingOf(plan, from.wing),
    room = plan.rooms.find((r) => r.id === from.room),
    side = room && sideAt(room, from.at);
  if (!host || !side) return undefined;
  const [nx, ny] = NORMAL[side],
    straight = host.angleDeg + (Math.atan2(ny, nx) * 180) / Math.PI,
    angleDeg = ((((straight + turnDeg + 180) % 360) + 360) % 360) - 180,
    // The corner that turns towards the old wing is the one that decides.
    reach =
      Math.abs(Math.sin((turnDeg * Math.PI) / 180)) *
      (turnDeg < 0 ? to.at[1] - to.rect[1] : to.rect[3] - to.at[1]),
    out = APART_M + reach,
    [px, py] = wingToStation(host, [
      from.at[0] + nx * out,
      from.at[1] + ny * out,
    ]),
    [dx, dy] = wingToStation({ ...host, origin: [0, 0], angleDeg }, to.at),
    round = (v: number) => Math.round(v * 1000) / 1000 || 0;
  return { origin: [round(px - dx), round(py - dy)], angleDeg };
}
/** How far a wing is turned against straight on, and what a turn needs to know. */
export function wingTurn(plan: StationPlan, id: string) {
  const wing = wingOf(plan, id),
    joints = plan.joints.filter((j) => j.a.wing === id || j.b.wing === id),
    [joint] = joints,
    room = joint && plan.rooms.find((r) => r.id === joint.b.room);
  // One with more than one passage is held on both sides.
  if (!wing || !room || joints.length !== 1 || joint.b.wing !== id)
    return undefined;
  const to = { at: joint.b.at, rect: room.rect },
    straight = wingFrame(plan, joint.a, to, 0);
  if (!straight) return undefined;
  const turn = wing.angleDeg - straight.angleDeg;
  return {
    joint,
    to,
    turnDeg: Math.round((((turn + 540) % 360) - 180) * 100) / 100,
  };
}

export interface PlacedWing {
  readonly wing: StationWing;
  readonly room: StationRoom;
  readonly joint: StationJoint;
}
const freeNumber = (taken: ReadonlySet<string>, stem: string) => {
  let n = 1;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
};
/** A new wing at the outer wall nearest to a point: `deep` metres away from the wall, `wide` along it. */
export function wingAt(
  plan: StationPlan,
  wingId: string,
  deck: number,
  at: StationPoint,
  [deep, wide]: readonly [number, number],
  near: number,
): { readonly placed?: PlacedWing; readonly wrong?: string } {
  const half = PASSAGE_M / 2 + BESIDE_M,
    here = plan.rooms.filter(
      (r) => r.wing === wingId && r.deck === deck && r.kind !== "void",
    );
  let best: { room: StationRoom; at: StationPoint; far: number } | undefined;
  for (const room of here)
    for (const side of ["e", "n", "w", "s"] as const) {
      if (room.kind !== "room") continue;
      const [nx, ny] = NORMAL[side],
        k = nx ? 1 : 0,
        line = room.rect[(nx || ny) > 0 ? 3 - k : 1 - k]!,
        from = Math.ceil(room.rect[k] + half),
        to = Math.floor(room.rect[k + 2]! - half);
      for (let u = from; u <= to; u++) {
        const far = Math.hypot(at[1 - k]! - line, at[k]! - u);
        if (far > near + 0.5 || (best && far >= best.far)) continue;
        // Space on the whole width of the passage.
        let free = true;
        for (let v = u - half + 0.5; free && v < u + half; v++) {
          const spot: StationPoint = k
            ? [line + nx / 2, v]
            : [v, line + ny / 2];
          free = !here.some(
            ({ rect: r }) =>
              spot[0] > r[0] &&
              spot[0] < r[2] &&
              spot[1] > r[1] &&
              spot[1] < r[3],
          );
        }
        if (free) best = { room, at: k ? [line, u] : [u, line], far };
      }
    }
  if (!best)
    return {
      wrong: `Point at an outer wall of a room, with ${half * 2} m of space in front`,
    };
  const id = freeNumber(new Set(plan.wings.map((w) => w.id)), "wing"),
    { room: old } = best,
    district = plan.districts.find((v) => v.id === old.district)!,
    rect: StationRect = [0, 0, deep, wide],
    a = { wing: wingId, room: old.id, at: best.at },
    b = {
      wing: id,
      room: freeNumber(new Set(plan.rooms.map((r) => r.id)), "room"),
      at: [0, Math.round(wide / 2)] as StationPoint,
    };
  let n = 1;
  const code = () => `${deck}-${district.letter}${n}`;
  while (plan.rooms.some((r) => r.code === code())) n++;
  const frame = wingFrame(plan, a, { at: b.at, rect }, 0)!,
    placed: PlacedWing = {
      wing: {
        ...{ id, shape: "rect", ...frame, bounds: rect, decks: [deck] },
        ...(wingOf(plan, wingId)?.factionId
          ? { factionId: wingOf(plan, wingId)!.factionId }
          : {}),
      },
      room: {
        ...{ id: b.room, wing: id, deck, rect, kind: "room" },
        ...{ district: district.id, name: "New room", code: code() },
        ...{ access: old.access, storeys: 1 },
        ...(old.factionId ? { factionId: old.factionId } : {}),
      },
      joint: { id: `${id}-passage`, deck, width: PASSAGE_M, a, b },
    };
  return { placed };
}

type Quad = readonly StationPoint[];
/** Two convex shapes cross by more than a hair. */
function cross(a: Quad, b: Quad) {
  for (const shape of [a, b])
    for (const [i, [x0, y0]] of shape.entries()) {
      const [x1, y1] = shape[(i + 1) % shape.length]!,
        long = Math.hypot(x1 - x0, y1 - y0);
      if (long < 1e-6) continue;
      const nx = (y1 - y0) / long,
        ny = (x0 - x1) / long,
        along = (of: Quad) => of.map(([x, y]) => x * nx + y * ny),
        [p, q] = [along(a), along(b)];
      if (
        Math.max(...p) < Math.min(...q) + 0.05 ||
        Math.max(...q) < Math.min(...p) + 0.05
      )
        return false;
    }
  return true;
}
const inStation = (plan: StationPlan, room: StationRoom): Quad => {
  const wing = wingOf(plan, room.wing);
  return wing ? cornersOf(room.rect).map((p) => wingToStation(wing, p)) : [];
};
const sameHeight = (a: StationRoom, b: StationRoom) =>
  a.deck < b.deck + b.storeys && b.deck < a.deck + a.storeys;
/** The floor of a passage, corner after corner. */
function passage(plan: StationPlan, joint: StationJoint): Quad | undefined {
  const ends = [joint.a, joint.b].map(({ wing, room, at }) => {
    const w = wingOf(plan, wing),
      r = plan.rooms.find(({ id }) => id === room),
      side = r && sideAt(r, at);
    if (!w || !side) return undefined;
    const half = joint.width / 2,
      [ux, uy] = side === "n" || side === "s" ? [half, 0] : [0, half];
    return [
      wingToStation(w, [at[0] - ux, at[1] - uy]),
      wingToStation(w, [at[0] + ux, at[1] + uy]),
    ] as const;
  });
  const [a, b] = ends;
  if (!a || !b) return undefined;
  const apart = (p: StationPoint, q: StationPoint) =>
    Math.hypot(p[0] - q[0], p[1] - q[1]);
  return apart(a[0], b[0]) + apart(a[1], b[1]) >
    apart(a[0], b[1]) + apart(a[1], b[0])
    ? [a[0], a[1], b[0], b[1]]
    : [a[0], a[1], b[1], b[0]];
}
export interface WingFault {
  readonly key: string;
  readonly text: string;
  readonly piece?: string;
}
/** Rooms of one wing in those of another. */
export function crossedWings(
  plan: StationPlan,
  room: StationRoom,
): WingFault[] {
  if (plan.wings.length < 2 || room.kind === "void") return [];
  const own = inStation(plan, room),
    out: WingFault[] = [];
  for (const other of plan.rooms)
    if (
      other.wing !== room.wing &&
      other.kind !== "void" &&
      sameHeight(room, other) &&
      cross(own, inStation(plan, other))
    )
      out.push({
        key: `wings:${[room.id, other.id].sort().join(":")}`,
        text: `${room.name} stands in ${other.name}, which is in another wing`,
        piece: room.id,
      });
  return out;
}
/** Passages that do not lead from wall to wall any more, or through another room. */
export function passageFaults(plan: StationPlan): WingFault[] {
  return plan.joints.flatMap((joint): WingFault[] => {
    for (const { wing, room: id, at } of [joint.a, joint.b]) {
      const room = plan.rooms.find((r) => r.id === id),
        side = room && sideAt(room, at);
      // A missing room is said elsewhere.
      if (!room) return [];
      const k = side === "n" || side === "s" ? 0 : 1,
        half = joint.width / 2,
        [nx, ny] = side ? NORMAL[side] : [0, 0],
        spot = [at[0] + nx / 2, at[1] + ny / 2];
      if (
        !side ||
        room.wing !== wing ||
        room.deck !== joint.deck ||
        at[k] - half < room.rect[k] ||
        at[k] + half > room.rect[k + 2]! ||
        plan.rooms.some(
          ({ rect: r, ...other }) =>
            other.wing === wing &&
            other.deck === joint.deck &&
            other.kind !== "void" &&
            spot[0]! > r[0] &&
            spot[0]! < r[2] &&
            spot[1]! > r[1] &&
            spot[1]! < r[3],
        )
      )
        return [
          {
            key: `passage:${joint.id}:wall`,
            text: `The passage to another wing needs the outer wall of ${room.name} where it is`,
            piece: id,
          },
        ];
    }
    const floor = passage(plan, joint);
    if (!floor) return [];
    const long = Math.max(
        Math.hypot(floor[0]![0] - floor[3]![0], floor[0]![1] - floor[3]![1]),
        Math.hypot(floor[1]![0] - floor[2]![0], floor[1]![1] - floor[2]![1]),
      ),
      out: WingFault[] = plan.rooms
        .filter(
          (room) =>
            room.kind !== "void" &&
            room.id !== joint.a.room &&
            room.id !== joint.b.room &&
            joint.deck >= room.deck &&
            joint.deck < room.deck + room.storeys &&
            cross(inStation(plan, room), floor),
        )
        .map((room) => ({
          key: `passage:${joint.id}:${room.id}`,
          text: `${room.name} stands in the passage between two wings`,
          piece: room.id,
        }));
    if (long > LONGEST_M)
      out.push({
        key: `passage:${joint.id}:long`,
        text: "The passage between two wings is too long",
        piece: joint.b.room,
      });
    return out;
  });
}
/** A place outside, in the frame of a wing. */
export const toWing = (
  plan: StationPlan,
  from: string,
  to: StationWing,
  at: StationPoint,
): StationPoint => {
  const wing = wingOf(plan, from);
  return !wing || wing.id === to.id
    ? at
    : stationToWing(to, wingToStation(wing, at));
};
