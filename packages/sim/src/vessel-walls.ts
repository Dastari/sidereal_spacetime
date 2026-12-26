/**
 * Single walls and doors of the ship builder (#1494). Walls stand on the edges of tiles, one depth,
 * wherever two rooms meet; a door is one or two tiles wide, and an open edge is no wall at all.
 * Pure: `vessel-edit.ts` makes the commands out of it.
 */
import { G } from "@sidereal/content/construction-grammar";
import {
  isOpenHold,
  type DerivedInterior,
  type PrefabEdge,
  type PrefabRoom,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

type Doc = ShipPrefabDocumentV1;
export type WallPoint = [number, number];
export type WallKind = "wall" | "door" | "open";
type Rect = readonly [number, number, number, number];
type Unit = readonly [WallPoint, WallPoint];

/** What the ship builder knows of the rooms, see `RoomAnalysis`. */
export interface WallGround {
  readonly cellRoom: ReadonlyMap<string, PrefabRoom>;
  readonly blockedCells: ReadonlyMap<
    string,
    readonly { id: string; rect: Rect }[]
  >;
  readonly airlockRoomIds: ReadonlySet<string>;
  readonly adjacency: ReadonlyMap<string, ReadonlySet<string>>;
}
export interface WallProblem {
  readonly code: string;
  readonly text: string;
  readonly piece?: string;
}
type Answer<T> = { readonly problem: WallProblem } | T;
const no = (code: string, text: string, piece?: string) => ({
  problem: { code, text, ...(piece ? { piece } : {}) },
});

/** Each part of a parted room is at least so long, or nobody could stand in it. */
export const ROOM_PART_MIN_M = 2;
/** Half of an inner wall and a little air. */
const WALL_HALF_M = 0.1;
const APPROACH_M = 0.75;

const ordered = (a: WallPoint, b: WallPoint): Unit =>
  a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
const keyOf = ([a, b]: Unit) => `${a}|${b}`;
/** The single metres of a straight stretch, or none when it is not one. */
export function wallUnits(p: WallPoint, q: WallPoint): Unit[] {
  const [a, b] = ordered(p, q),
    flat = a[1] === b[1];
  if ((!flat && a[0] !== b[0]) || ![...a, ...b].every(Number.isInteger))
    return [];
  const at = (n: number): WallPoint =>
    flat ? [a[0] + n, a[1]] : [a[0], a[1] + n];
  return Array.from(
    { length: flat ? b[0] - a[0] : b[1] - a[1] },
    (_, i): Unit => [at(i), at(i + 1)],
  );
}
/** The metre of a stretch with this middle. */
export function wallUnitAt(a: WallPoint, b: WallPoint, [x, y]: WallPoint) {
  const [p, q] = wallUnits(a, b).find(
    ([p, q]) => p[0] + q[0] === 2 * x && p[1] + q[1] === 2 * y,
  ) ?? [a, b];
  return { a: p, b: q };
}
/** The tiles on both sides of a metre of wall. */
const tilesOf = ([[x, y], [, by]]: Unit): [WallPoint, WallPoint] =>
  y === by
    ? [
        [x, y - 1],
        [x, y],
      ]
    : [
        [x - 1, y],
        [x, y],
      ];
const inner = (doc: Doc) =>
  doc.edges.filter((e) => (e.deck ?? 0) === 0 && !G.edgeTypes[e.type].exterior);
const isDoor = (e: PrefabEdge) => !!G.edgeTypes[e.type].door;
const idAt = (doc: Doc, kind: string, a: WallPoint, b: WallPoint) => {
  const base = [kind, ...a, ...b].join("-").replaceAll("--", "-m");
  let id = base;
  for (let n = 2; doc.edges.some((e) => e.id === id); n++) id = `${base}-${n}`;
  return id;
};

/** The two rooms at a metre of wall, when there are two. */
function roomsAt(ground: WallGround, unit: Unit) {
  const [r, s] = tilesOf(unit).map((t) => ground.cellRoom.get(t.join()));
  return r && s && r.id !== s.id ? ([r, s] as const) : undefined;
}

/** All that stands between the same two rooms as this metre, in a straight line, and is alike. */
export function wallStretch(doc: Doc, ground: WallGround, unit: Unit) {
  const rooms = roomsAt(ground, unit);
  if (!rooms) return undefined;
  const edges = inner(doc),
    at = (u: Unit) =>
      edges.find((e) => wallUnits(e.a, e.b).some((v) => keyOf(v) === keyOf(u))),
    kindOf = (e?: PrefabEdge): WallKind =>
      !e ? "wall" : isDoor(e) ? "door" : e.type === "open" ? "open" : "wall",
    edge = at(unit),
    kind = kindOf(edge),
    pair = rooms.map((r) => r.id).join();
  if (kind === "door")
    return { kind, a: edge!.a as WallPoint, b: edge!.b as WallPoint };
  const along = unit[0][1] === unit[1][1] ? 0 : 1,
    step = ([p, q]: Unit, n: number): Unit => {
      const by = (v: WallPoint): WallPoint =>
        along ? [v[0], v[1] + n] : [v[0] + n, v[1]];
      return [by(p), by(q)];
    },
    alike = (u: Unit) =>
      roomsAt(ground, u)
        ?.map((r) => r.id)
        .join() === pair && kindOf(at(u)) === kind;
  let [low, high] = [unit, unit];
  while (alike(step(low, -1))) low = step(low, -1);
  while (alike(step(high, 1))) high = step(high, 1);
  return { kind, a: low[0], b: high[1] };
}

const overlap = (a: Rect, b: Rect) =>
  a[0] < b[2] - 1e-6 &&
  b[0] < a[2] - 1e-6 &&
  a[1] < b[3] - 1e-6 &&
  b[1] < a[3] - 1e-6;
/** What stands where people walk through this door. */
function inTheWay(ground: WallGround, units: readonly Unit[]) {
  for (const unit of units) {
    const [[x, y], [, by]] = unit;
    const area: Rect =
      y === by
        ? [x + 0.1, y - APPROACH_M, x + 0.9, y + APPROACH_M]
        : [x - APPROACH_M, y + 0.1, x + APPROACH_M, y + 0.9];
    for (const tile of tilesOf(unit)) {
      const found = ground.blockedCells
        .get(tile.join())
        ?.find(({ rect }) => overlap(rect, area));
      if (found) return found.id;
    }
  }
  return undefined;
}

/** A change of walls in a few words, for lists and for the undo button. */
export const wallWords = (
  c:
    | { readonly do: "wall"; readonly to: WallKind }
    | { readonly do: "room-part" | "walls-restore" },
) =>
  c.do === "wall"
    ? { door: "Door", open: "Open side", wall: "Close wall" }[c.to]
    : c.do === "room-part"
      ? "Wall with a door"
      : "Put the walls back";

/** A stretch of wall becomes a door, open, or a wall again. */
export function wallChange(
  doc: Doc,
  ground: WallGround,
  want: { readonly a: WallPoint; readonly b: WallPoint; readonly to: WallKind },
): Answer<{
  readonly remove: readonly PrefabEdge[];
  readonly add: readonly PrefabEdge[];
}> {
  const { to } = want,
    units = wallUnits(want.a, want.b),
    rooms = units.map((u) => roomsAt(ground, u));
  if (!units.length || rooms.some((r) => !r))
    return no("wall.none", "Walls and doors go where two rooms meet");
  if (rooms.some((r) => r!.some(({ id }) => ground.airlockRoomIds.has(id))))
    return no("wall.airlock", "The walls and doors of an airlock stay");
  const pairs = new Set(rooms.map((r) => r!.map(({ id }) => id).join()));
  if (to === "door" && (units.length > 2 || pairs.size > 1))
    return no("wall.door", "A door is one or two metres wide");
  const [a, b] = [units[0]![0], units.at(-1)![1]],
    mine = new Set(units.map(keyOf)),
    hits = inner(doc).filter((e) =>
      wallUnits(e.a, e.b).some((u) => mine.has(keyOf(u))),
    ),
    wired = new Set((doc.logic?.devices ?? []).map((d) => d.door));
  if (hits.some((e) => wired.has(e.id)))
    return no("wall.wired", "Buttons work this door, so it stays");
  const covered = hits.flatMap((e) =>
    wallUnits(e.a, e.b).map((u) => ({ e, key: keyOf(u) })),
  );
  if (to === "wall" && !hits.length)
    return no("wall.same", "A wall stands here already");
  if (
    to === "door" &&
    hits.length === 1 &&
    isDoor(hits[0]!) &&
    covered.length === units.length &&
    covered.every(({ key }) => mine.has(key))
  )
    return no("wall.same", "There is a door here already");
  if (
    to === "open" &&
    units.every((u) =>
      covered.some((c) => c.key === keyOf(u) && c.e.type === "open"),
    )
  )
    return no("wall.same", "This side is open already");
  if (to !== "wall") {
    const button = doc.logic?.devices.find(
      ({ at }) =>
        at &&
        at[0] >= a[0] - 1e-6 &&
        at[0] <= b[0] + 1e-6 &&
        at[1] >= a[1] - 1e-6 &&
        at[1] <= b[1] + 1e-6,
    );
    if (button) return no("wall.button", "A button hangs on this wall");
  }
  if (to === "door") {
    const id = inTheWay(ground, units);
    if (id) return no("wall.blocked", "Something stands before the door", id);
  }
  const add: PrefabEdge[] = [];
  const bare = { ...doc, edges: doc.edges.filter((e) => !hits.includes(e)) };
  const put = (kind: string, type: PrefabEdge["type"], [p, q]: Unit) =>
    add.push({
      ...{ id: idAt(bare, kind, p, q), deck: 0, type },
      ...{ a: p, b: q },
    });
  // What is left of an open side or a window beside the stretch.
  for (const e of hits)
    if (!isDoor(e))
      for (const run of runs(
        wallUnits(e.a, e.b).filter((u) => !mine.has(keyOf(u))),
      ))
        put(e.type.replace(".", "-"), e.type, run);
  if (to !== "wall") put(to, to === "door" ? "door.standard" : "open", [a, b]);
  return { remove: hits, add };
}

/** Metres in a row become one stretch. */
function runs(units: readonly Unit[]): Unit[] {
  const out: Unit[] = [];
  for (const [a, b] of units) {
    const last = out.at(-1);
    if (
      last &&
      last[1].join() === a.join() &&
      (last[0][0] === b[0] || last[0][1] === b[1])
    )
      out[out.length - 1] = [last[0], b];
    else out.push([a, b]);
  }
  return out;
}

/** A room that nobody can get into any more, although it was open before. */
export function shutIn(
  before: Doc,
  was: WallGround,
  after: Doc,
  now: WallGround,
): WallProblem | undefined {
  const reached = (doc: Doc, { adjacency }: WallGround) => {
    const rooms = doc.rooms.filter((r) => (r.deck ?? 0) === 0),
      start = rooms.find((r) => G.roomTypes[r.type].control) ?? rooms[0],
      seen = new Set(start ? [start.id] : []);
    for (const id of seen)
      for (const next of adjacency.get(id) ?? []) seen.add(next);
    return { seen, start };
  };
  const [old, left] = [reached(before, was), reached(after, now)];
  const lost = after.rooms.find(
    (r) => old.seen.has(r.id) && !left.seen.has(r.id),
  );
  return (
    lost &&
    no(
      "wall.shut",
      `Nobody could get from ${left.start!.label} to ${lost.label} any more`,
    ).problem
  );
}

/** Furniture that comes with the type of a room stands along a wall without a door, so it would
 * jump when the walls change. */
export function furnitureJumps(
  before: DerivedInterior,
  after: DerivedInterior,
  label: (roomId: string) => string,
): WallProblem | undefined {
  const all = ({ sockets }: DerivedInterior) =>
    new Map(sockets.map((s) => [`${s.designId}|${s.at}`, s.room]));
  const [old, now] = [all(before), all(after)];
  const moved = [...old].find(([key]) => !now.has(key));
  return (
    moved &&
    no(
      "wall.furniture",
      `The furniture of ${label(moved[1])} is built in along this wall`,
    ).problem
  );
}

/** The wall that parts a room at this line, and the metre in it with the door. */
export interface RoomPart {
  readonly a: WallPoint;
  readonly b: WallPoint;
  /** Middle of the door. */
  readonly door: WallPoint;
}
/** A room becomes two of the same kind, with a wall and a door between them. */
export function partRoom(
  doc: Doc,
  ground: WallGround,
  id: string,
  newId: string,
  part: RoomPart,
  doors: DerivedInterior["doors"],
): Answer<{
  readonly rooms: PrefabRoom[];
  readonly door: PrefabEdge;
  readonly old: PrefabRoom;
  readonly order: number;
}> {
  const order = doc.rooms.findIndex((r) => r.id === id && (r.deck ?? 0) === 0),
    old = doc.rooms[order];
  if (!old) return no("room.gone", "This room is not there");
  const type = G.roomTypes[old.type];
  if (type.control || ground.airlockRoomIds.has(id))
    return no("part.fixed", `${old.label} stays one room`);
  if (!old.placedOnly && !old.cargoGrid && type.sockets.length)
    return no(
      "part.fixed",
      `The furniture of ${old.label} is built in, so it stays one room`,
    );
  const [x0, y0, x1, y1] = old.rect,
    [a, b] = ordered(part.a, part.b),
    flat = a[1] === b[1],
    line = flat ? a[1] : a[0];
  const across = flat
    ? a[0] === x0 && b[0] === x1 && line > y0 && line < y1
    : a[0] === b[0] && a[1] === y0 && b[1] === y1 && line > x0 && line < x1;
  if (!across || !Number.isInteger(line))
    return no("part.across", "The wall has to go from wall to wall");
  const [from, to] = flat ? [y0, y1] : [x0, x1];
  if (line - from < ROOM_PART_MIN_M || to - line < ROOM_PART_MIN_M)
    return no(
      "part.small",
      `Each part has to be ${ROOM_PART_MIN_M} m or longer`,
    );
  const wall: Rect = flat
    ? [x0, line - WALL_HALF_M, x1, line + WALL_HALF_M]
    : [line - WALL_HALF_M, y0, line + WALL_HALF_M, y1];
  const units = wallUnits(a, b);
  for (const unit of units)
    for (const tile of tilesOf(unit)) {
      const found = ground.blockedCells
        .get(tile.join())
        ?.find(({ rect }) => overlap(rect, wall));
      if (found)
        return no(
          "part.blocked",
          "Something stands where the wall would be",
          found.id,
        );
    }
  // A door in the walls around, half on each side of the new one.
  const at = flat ? 1 : 0;
  if (
    doors.some(
      ({ rooms, a: p, b: q }) =>
        rooms.includes(id) &&
        Math.min(p[at]!, q[at]!) < line &&
        Math.max(p[at]!, q[at]!) > line,
    )
  )
    return no("part.blocked", "A door is where the wall would end");
  const unit = units.find(
    ([p, q]) =>
      p[0] + q[0] === 2 * part.door[0] && p[1] + q[1] === 2 * part.door[1],
  );
  const blocker = unit && inTheWay(ground, [unit]);
  if (
    !unit ||
    blocker ||
    !tilesOf(unit).every((t) => ground.cellRoom.get(t.join())?.id === id)
  )
    return no(
      "part.door",
      "Something stands before the door of this wall",
      blocker,
    );

  const low: Rect = flat ? [x0, y0, x1, line] : [x0, y0, line, y1],
    high: Rect = flat ? [x0, line, x1, y1] : [line, y0, x1, y1];
  const size = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]),
    grid = old.cargoGrid;
  // The old one keeps its crates, or is the larger part.
  const first = grid ? overlap(grid, low) : size(low) >= size(high);
  const base = old.label.replace(/ \d+$/, "");
  let n = 2;
  while (doc.rooms.some((r) => r.label === `${base} ${n}`)) n++;
  const { stamp: _, stampTurn: __, cargoGrid: ___, ...rest } = old;
  const plain: PrefabRoom = isOpenHold(old)
    ? { ...rest, openHold: true }
    : rest;
  const stays: PrefabRoom = {
      ...plain,
      rect: [...(first ? low : high)],
      ...(grid ? { cargoGrid: grid } : {}),
    },
    fresh: PrefabRoom = {
      ...plain,
      ...{ id: newId, label: `${base} ${n}` },
      rect: [...(first ? high : low)],
      placedOnly: true,
    };
  const rooms = [...doc.rooms];
  rooms.splice(order, 1, stays, fresh);
  return {
    ...{ rooms, old, order },
    door: {
      ...{ id: idAt(doc, "door", ...unit), deck: 0 },
      ...{ a: unit[0], b: unit[1], type: "door.standard" },
    },
  };
}

/** What turns the walls of one design into those of another that has the same rooms. */
export function wallDifferences(
  from: Doc,
  to: Doc,
): { do: "wall"; a: WallPoint; b: WallPoint; to: WallKind }[] {
  const read = (doc: Doc) => {
    const doors = new Map<string, Unit>(),
      open = new Map<string, Unit>(),
      /** Windows and low walls. */
      panes = new Map<string, Unit>();
    for (const e of inner(doc)) {
      const units = wallUnits(e.a, e.b);
      if (!units.length) continue;
      const span: Unit = [units[0]![0], units.at(-1)![1]];
      if (isDoor(e)) doors.set(keyOf(span), span);
      else
        for (const u of units)
          (e.type === "open" ? open : panes).set(keyOf(u), u);
    }
    return { doors, open, panes };
  };
  const [old, now] = [read(from), read(to)];
  const make =
    (to: WallKind) =>
    ([a, b]: Unit) => ({ do: "wall" as const, a, b, to });
  const inDoor = new Set(
    [...now.doors.values()].flatMap(([a, b]) => wallUnits(a, b).map(keyOf)),
  );
  const closed = (u: Unit) =>
    ![now.open, now.panes, inDoor].some((all) => all.has(keyOf(u)));
  return [
    ...[...now.doors]
      .filter(([k]) => !old.doors.has(k))
      .map(([, u]) => make("door")(u)),
    ...runs(
      [...now.open].filter(([k]) => !old.open.has(k)).map(([, u]) => u),
    ).map(make("open")),
    ...[...old.doors]
      .filter(
        ([k, [a, b]]) => !now.doors.has(k) && wallUnits(a, b).every(closed),
      )
      .map(([, u]) => make("wall")(u)),
    ...runs(
      [...old.open, ...old.panes]
        .filter(([, u]) => closed(u))
        .map(([, u]) => u),
    ).map(make("wall")),
  ];
}
