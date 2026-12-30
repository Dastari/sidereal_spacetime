/**
 * Which rooms a person on a station can see (#771). Rooms joined without a wall
 * are one space, and a space shows whole or not at all:
 * 1. The space around the person shows, with the halls under its holes.
 * 2. So does every space next to it whose door is open, always open or glass.
 * 3. A space further on shows only with a free line of sight to the way into it.
 * Nothing above the person shows. The server decides by this what to send and
 * the client what to draw, so both must call it with the same open doors.
 */
import {
  MAX_VISIBILITY_DEPTH,
  MAX_VISIBLE_ROOMS,
  portalSight,
  segmentBlockedByOccluders,
  type DeckVisibilityGraph,
  type VisibilityPortalKind,
} from "./interior-visibility";
import {
  stationOpeningAlwaysOpen,
  stationToWing,
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
} from "./station-structure";
import { stationWallTest, type WallTest } from "./station-sight";
import type { StationPoint } from "@sidereal/content/station-plan";

const graphs = new WeakMap<CompiledStationDeck, DeckVisibilityGraph>();
const answers = new WeakMap<
  CompiledStation,
  Map<string, ReadonlySet<string>>
>();
const ANSWERS_KEPT = 4096;

export function stationVisibilityGraph(
  deck: CompiledStationDeck,
): DeckVisibilityGraph {
  let graph = graphs.get(deck);
  if (graph) return graph;
  graph = {
    deckId: String(deck.deck),
    rooms: deck.rooms.map((room) => {
      const xs = room.polygon.map((p) => p[0]),
        ys = room.polygon.map((p) => p[1]);
      return {
        roomId: room.id,
        polygons: room.floors.length ? room.floors : [room.polygon],
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      };
    }),
    solidWalls: deck.walls
      .filter(({ kind }) => kind === "wall" || kind === "hull")
      .map(({ id, a, b }) => ({ id, a, b })),
    portals: [
      ...deck.openings
        .filter(({ kind }) => kind !== "berth")
        .map(({ id, kind, glazed, a, b, rooms }) => {
          const portal: VisibilityPortalKind = stationOpeningAlwaysOpen(kind)
            ? "open_passage"
            : glazed
              ? "glazed"
              : "door";
          return {
            id,
            kind: portal,
            a,
            b,
            opaqueWhenClosed: portal === "door",
            glass: portal === "glazed",
            roomIds: rooms,
          };
        }),
      ...deck.walls
        .filter(({ kind, rooms }) => kind === "rail" && rooms[0] && rooms[1])
        .map(({ id, a, b, rooms }) => ({
          id,
          kind: "open_passage" as const,
          a,
          b,
          opaqueWhenClosed: false,
          glass: false,
          roomIds: rooms as [string, string],
        })),
    ],
  };
  graphs.set(deck, graph);
  return graph;
}

type Portal = DeckVisibilityGraph["portals"][number];
interface DeckSight {
  /** Room to all rooms of its space, itself too. */
  spaces: ReadonlyMap<string, readonly string[]>;
  portals: ReadonlyMap<string, readonly Portal[]>;
  /** Doors that hide what is behind them while they are shut. */
  doors: readonly Portal[];
  walls: WallTest;
  /** Nobody walks through these, whatever is open. */
  barriers: WallTest;
  /** Cell to the free lines from it: which doors each of them needs open. */
  cells: Map<string, CellSight>;
}
interface CellSight {
  at: StationPoint;
  /** Places to step to, the nearest first. */
  around: Map<number, { cell: CellSight; doors: readonly string[] }[]>;
  portals: Map<Portal, readonly (readonly string[])[]>;
}
const sights = new WeakMap<CompiledStationDeck, DeckSight>();
function sightOf(deck: CompiledStationDeck): DeckSight {
  let sight = sights.get(deck);
  if (sight) return sight;
  const graph = stationVisibilityGraph(deck),
    spaces = new Map<string, string[]>(deck.rooms.map(({ id }) => [id, [id]])),
    portals = new Map<string, Portal[]>();
  for (const { kind, rooms } of deck.walls) {
    const [a, b] = rooms.map((id) => spaces.get(id ?? ""));
    if (kind !== "rail" || !a || !b || a === b) continue;
    a.push(...b);
    for (const id of b) spaces.set(id, a);
  }
  for (const portal of graph.portals)
    for (const id of portal.roomIds)
      portals.set(id, [...(portals.get(id) ?? []), portal]);
  const walls = stationWallTest(graph.solidWalls);
  const railsAndGlass = stationWallTest([
    ...graph.portals.filter(({ kind }) => kind === "glazed"),
    ...deck.walls.filter(({ kind }) => kind === "rail"),
  ]);
  sight = {
    spaces,
    portals,
    doors: graph.portals.filter(({ kind }) => kind === "door"),
    walls,
    barriers: (ax, ay, bx, by) =>
      walls(ax, ay, bx, by) || railsAndGlass(ax, ay, bx, by),
    cells: new Map(),
  };
  sights.set(deck, sight);
  return sight;
}
/** The doors a line passes, or undefined when a wall is in the way. */
function doorsAlong(
  sight: DeckSight,
  walls: WallTest,
  [ax, ay]: StationPoint,
  [bx, by]: StationPoint,
  to?: Portal,
) {
  if (walls(ax, ay, bx, by)) return undefined;
  return sight.doors
    .filter(
      (door) =>
        door !== to && segmentBlockedByOccluders(ax, ay, bx, by, [door]),
    )
    .map(({ id }) => id);
}
function cellAt(sight: DeckSight, at: StationPoint): CellSight {
  const key = `${at[0].toFixed(2)},${at[1].toFixed(2)}`;
  let cell = sight.cells.get(key);
  if (!cell) {
    if (sight.cells.size >= ANSWERS_KEPT) sight.cells.clear();
    cell = { at, around: new Map(), portals: new Map() };
    sight.cells.set(key, cell);
  }
  return cell;
}
/** The cell itself and those within some steps of it, without a wall between. */
function around(
  station: CompiledStation,
  deck: CompiledStationDeck,
  cell: CellSight,
  stepsM: number,
) {
  let found = cell.around.get(stepsM);
  if (found) return found;
  found = [{ cell, doors: [] }];
  const sight = sightOf(deck),
    offsets: { x: number; y: number; far: number }[] = [];
  for (let x = -stepsM; x <= stepsM; x++)
    for (let y = -stepsM; y <= stepsM; y++) {
      const far = Math.hypot(x, y);
      if (far > 0 && far <= stepsM) offsets.push({ x, y, far });
    }
  offsets.sort((a, b) => a.far - b.far);
  for (const { x, y } of offsets) {
    const at: StationPoint = [cell.at[0] + x, cell.at[1] + y];
    if (!station.roomAt(deck.deck, ...at)?.floors.length) continue;
    const doors = doorsAlong(sight, sight.barriers, cell.at, at);
    if (doors) found.push({ cell: cellAt(sight, at), doors });
  }
  cell.around.set(stepsM, found);
  return found;
}
const WAYS_IN = [0.5, 0.25, 0.75];
/** Free lines from a cell to a door or arch, by the doors that they need. */
function linesTo(deck: CompiledStationDeck, cell: CellSight, portal: Portal) {
  let lines = cell.portals.get(portal);
  if (lines) return lines;
  const { a, b } = portal,
    sight = sightOf(deck);
  lines = WAYS_IN.flatMap((share) => {
    const doors = doorsAlong(
      sight,
      sight.walls,
      cell.at,
      [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share],
      portal,
    );
    return doors ? [doors] : [];
  });
  cell.portals.set(portal, lines);
  return lines;
}

/** Rooms from which one hears what is said in this one: its own space, and those
 * behind an open door, an arch or a counter. Glass and shut doors keep it in. */
export function stationRoomsInEarshot(
  deck: CompiledStationDeck,
  roomId: string,
  openDoors: ReadonlySet<string>,
): ReadonlySet<string> {
  const own = sightOf(deck).spaces.get(roomId) ?? [roomId];
  return new Set([
    ...own,
    ...deck.openings
      .filter(
        ({ id, kind, rooms }) =>
          (stationOpeningAlwaysOpen(kind) || openDoors.has(id)) &&
          rooms.some((room) => own.includes(room)),
      )
      .flatMap(({ rooms }) => rooms.filter(Boolean)),
  ]);
}

/** A space further on stays shown while a line of sight is this near, so that
 * small steps never switch it. */
export const STATION_KEEP_SIGHT_M = 2;
/** The server sends people and things this far ahead of the line of sight: they
 * are there when the room comes in, and until it is gone. */
export const STATION_SEND_SIGHT_M = 3;

/** Ids of every room in view from a point, on this deck and through voids on
 * the decks below. Answers are kept per 1 m cell, so a step rarely computes. */
export function visibleStationRooms(
  station: CompiledStation,
  deckNumber: number,
  x: number,
  y: number,
  /** Doors open far enough to see through. */
  openDoors: ReadonlySet<string>,
  /** Whole metres: also what shows from places this near. */
  stepsM = 0,
): ReadonlySet<string> {
  const deck = station.decks.get(deckNumber),
    room = station.roomAt(deckNumber, x, y);
  if (!deck || !room) return new Set();
  // Everyone in one cell sees the same: ask from its middle, which is never
  // inside a wall. A joint piece has no cells.
  let from: [number, number] = [x, y];
  const joint = room.id.startsWith("joint:");
  if (!joint) {
    const wing = station.plan.wings.find(({ id }) => id === room.wing)!,
      local = stationToWing(wing, from);
    from = wingToStation(wing, [
      Math.floor(local[0]) + 0.5,
      Math.floor(local[1]) + 0.5,
    ]);
  }
  let openKey = "";
  if (openDoors.size > 0) {
    for (const opening of deck.openings) {
      if (openDoors.has(opening.id))
        openKey = openKey ? openKey + "," + opening.id : opening.id;
    }
  }
  const key = `${deckNumber}:${stepsM}:${from[0].toFixed(2)},${from[1].toFixed(2)}:${openKey}`;
  let kept = answers.get(station);
  if (!kept) answers.set(station, (kept = new Map()));
  const known = joint ? undefined : kept.get(key);
  if (known) return known;

  const sight = sightOf(deck),
    seen = new Set<string>();
  const cell: CellSight = joint
    ? { at: from, around: new Map(), portals: new Map() }
    : cellAt(sight, from);
  const inSight = (portal: Portal) =>
    around(station, deck, cell, stepsM).some(
      (place) =>
        place.doors.every((id) => openDoors.has(id)) &&
        linesTo(deck, place.cell, portal).some((doors) =>
          doors.every((id) => openDoors.has(id)),
        ),
    );
  /** Depth of each room to walk through in thought. */
  const reached: { id: string; depth: number }[] = [];
  const show = (id: string, depth: number) => {
    for (const part of sight.spaces.get(id) ?? [id]) {
      seen.add(part);
      reached.push({ id: part, depth });
    }
  };
  const lookThrough = (
    from: { id: string; depth: number },
    through: "open" | "glass",
    found: (id: string) => void,
  ) => {
    for (const portal of sight.portals.get(from.id) ?? []) {
      if (portalSight(portal, openDoors) !== through) continue;
      for (const id of portal.roomIds)
        if (
          !seen.has(id) &&
          seen.size < MAX_VISIBLE_ROOMS &&
          (from.depth === 0 || inSight(portal))
        )
          found(id);
    }
  };
  show(room.id, 0);
  for (const at of reached)
    if (at.depth < MAX_VISIBILITY_DEPTH)
      lookThrough(at, "open", (id) => show(id, at.depth + 1));
  // Glass last, and it never leads further.
  for (const at of reached.slice())
    if (at.depth < MAX_VISIBILITY_DEPTH)
      lookThrough(at, "glass", (id) => {
        for (const part of sight.spaces.get(id) ?? [id]) seen.add(part);
      });
  // A set hands out what is added on the way, so this goes down every hole.
  for (const id of seen)
    for (const under of station.rooms.get(id)?.below ?? [])
      for (const part of sightOf(
        station.decks.get(station.rooms.get(under)!.deck)!,
      ).spaces.get(under) ?? [under])
        seen.add(part);
  if (!joint) {
    if (kept.size >= ANSWERS_KEPT) kept.clear();
    kept.set(key, seen);
  }
  return seen;
}
/** The rooms to draw: those in view, and of those shown `before` the ones that
 * a step or two would bring back. */
export function shownStationRooms(
  station: CompiledStation,
  deck: number,
  x: number,
  y: number,
  openDoors: ReadonlySet<string>,
  before: ReadonlySet<string>,
): ReadonlySet<string> {
  const now = visibleStationRooms(station, deck, x, y, openDoors);
  if ([...before].every((id) => now.has(id))) return now;
  const near = visibleStationRooms(
      station,
      deck,
      x,
      y,
      openDoors,
      STATION_KEEP_SIGHT_M,
    ),
    kept = [...before].filter((id) => !now.has(id) && near.has(id));
  return kept.length ? new Set([...now, ...kept]) : now;
}

/** How near somebody in space must be to see into a room through glass. */
export const STATION_GLASS_RANGE_M = 40;

interface OpenGlass {
  /** Outer walls of glass; the room is on the left going from a to b. */
  panes: { a: StationPoint; b: StationPoint; rooms: string[] }[];
  /** Rooms under a glass roof, and the outer walls to measure from. */
  roofs: string[];
  hull: { a: StationPoint; b: StationPoint }[];
}
const openGlass = new WeakMap<CompiledStation, OpenGlass>();
function openGlassOf(station: CompiledStation): OpenGlass {
  let found = openGlass.get(station);
  if (found) return found;
  const isOpen = (id: string | undefined) =>
    !!id && station.rooms.get(id)?.glassMode === "open";
  const decks = [...station.decks.values()];
  /** The room itself, and an open room behind a fixed window in it. */
  const behind = (id: string) => [
    id,
    ...decks
      .flatMap(({ openings }) => openings)
      .filter(({ kind, rooms }) => kind === "window" && rooms.includes(id))
      .map(({ rooms }) => rooms[rooms[0] === id ? 1 : 0])
      .filter(isOpen),
  ];
  const walls = decks.flatMap(({ walls }) => walls);
  found = {
    panes: walls
      .filter(({ glass, rooms }) => glass && isOpen(rooms[0] ?? rooms[1]))
      .map(({ a, b, rooms }) => ({
        a: rooms[0] ? a : b,
        b: rooms[0] ? b : a,
        rooms: behind((rooms[0] ?? rooms[1])!),
      })),
    roofs: [...station.rooms.values()]
      .filter(({ roof, id }) => roof === "glass" && isOpen(id))
      .flatMap(({ id, below }) => [id, ...below.filter(isOpen)]),
    hull: walls
      .filter(({ kind }) => kind === "hull" || kind === "curtain")
      .map(({ a, b }) => ({ a, b })),
  };
  openGlass.set(station, found);
  return found;
}
const nearTo = (
  [x, y]: StationPoint,
  { a, b }: { a: StationPoint; b: StationPoint },
  rangeM: number,
) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    t = Math.min(
      1,
      Math.max(
        0,
        ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1),
      ),
    );
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= rangeM;
};
/**
 * Which rooms show through the glass to a ship or a person in space, at a point
 * in the station frame. Only rooms the plan marks "open", only from close by
 * and from the glass side, and never a room behind a door. A glass roof shows
 * from every side, so its distance is to the nearest outer wall. The server
 * sends people by this answer and the client draws rooms by it.
 */
export function roomsSeenFromSpace(
  station: CompiledStation,
  at: StationPoint,
): ReadonlySet<string> {
  const { panes, roofs, hull } = openGlassOf(station),
    seen = new Set<string>();
  for (const pane of panes) {
    const { a, b, rooms } = pane,
      outside =
        (b[0] - a[0]) * (at[1] - a[1]) - (b[1] - a[1]) * (at[0] - a[0]) < 0;
    if (outside && nearTo(at, pane, STATION_GLASS_RANGE_M))
      for (const id of rooms) seen.add(id);
  }
  if (
    roofs.length &&
    hull.some((wall) => nearTo(at, wall, STATION_GLASS_RANGE_M))
  )
    for (const id of roofs) seen.add(id);
  return seen;
}
