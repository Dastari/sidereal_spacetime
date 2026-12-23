/** Players build production lines in the cargo rooms of their own ship (#699).
 * The same rules plan the blue pieces on the screen and check the request on the
 * server. Rules only: who may build, and what is in a pack, is decided elsewhere. */
import {
  machineBuildPrice,
  OWNER_BUILD_PRICES,
} from "@sidereal/content/build-prices";
import { HEADINGS, STORE, type Heading } from "@sidereal/content/conveyor";
import type { Bill, Facility } from "@sidereal/content/industry-core";
import { machineLayout, type MachineSize } from "@sidereal/content/factory";
import {
  deckApproachZones,
  deriveInterior,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "./construction-collision";
import {
  applyRun,
  checkFixture,
  FloorIndex,
  machineCells,
  machinePorts,
  pieceCells,
  planRun,
  storeCells,
  storePorts,
  type FactoryLayout,
  type FloorPort,
  type MachineSpot,
  type StoreSpot,
} from "./conveyor-layout";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";
import { emptyLayout } from "./factory-floor-demo";
import { lineBoxes } from "./factory-line-designs";
import { prefabToShipMetres } from "./prefab-construction";
import { SCOPED_INVENTORY_LIMITS } from "./scoped-inventory";

// ------------------------------------------------------------ pieces and prices

export const BUILD_KINDS = ["belt", "crate", "smelter"] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];
/** What a piece costs. The line remembers what was paid, so a price can change
 * without anybody losing or winning by it. */
export const BUILD_PRICES: Readonly<Record<BuildKind, Bill>> = {
  belt: OWNER_BUILD_PRICES.belt,
  crate: OWNER_BUILD_PRICES.crate,
  smelter: machineBuildPrice("smelter", "sm"),
};
type MachineKind = Exclude<BuildKind, "belt" | "crate">;
/** `target`: what it is set to make until somebody gives it an order. */
export const BUILD_MACHINES: Readonly<
  Record<MachineKind, { facility: Facility; size: MachineSize; target: string }>
> = { smelter: { facility: "smelter", size: "sm", target: "iron-ingot" } };
/** For all lines of one ship together. */
export const BUILD_LIMITS = { machines: 4, belts: 60 } as const;
/** Changes in one request. */
export const MAX_BUILD_EDITS = 64;

/** One thing a person does in the build view, in cells and metres of the line. */
export type BuildEdit =
  | { do: "belt"; from: StationPoint; to: StationPoint }
  | { do: "crate" | MachineKind; x: number; y: number; turns: Heading }
  /** Whatever stands on this cell, the highest first. */
  | { do: "take"; x: number; y: number };

const whole = (n: unknown, step = 1): n is number =>
  typeof n === "number" && Number.isInteger(n / step) && Math.abs(n) <= 256;
const point = (p: unknown): p is StationPoint =>
  Array.isArray(p) && p.length === 2 && p.every((n) => whole(n));
/** Read a request. Throws on anything the build view cannot send. */
export function readBuildEdits(json: string): BuildEdit[] {
  const edits: unknown = json.length <= 8192 ? JSON.parse(json) : undefined;
  if (!Array.isArray(edits) || !edits.length || edits.length > MAX_BUILD_EDITS)
    throw Error("Choose between 1 and " + MAX_BUILD_EDITS + " pieces");
  return edits.map((edit): BuildEdit => {
    const { do: what, from, to, x, y, turns } = edit ?? {};
    if (what === "belt" && point(from) && point(to))
      return { do: what, from, to };
    if (what === "take" && whole(x) && whole(y)) return { do: what, x, y };
    if (
      (what === "crate" || Object.hasOwn(BUILD_MACHINES, what)) &&
      whole(x, 0.5) &&
      whole(y, 0.5) &&
      [0, 1, 2, 3].includes(turns)
    )
      return { do: what, x, y, turns };
    throw Error("Unknown piece");
  });
}

// -------------------------------------------------------------------- the room

/** Metres of the ship. */
export type Box = { x0: number; y0: number; x1: number; y1: number };
export type BuildRoom = Box & {
  id: string;
  name: string;
  /** Floor in front of its doors. */
  doors: Box[];
};
/** The rooms of a ship in which lines may stand: its cargo rooms on the main deck. */
export function buildRooms(
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): BuildRoom[] {
  const rooms = doc.rooms.filter((r) => r.deck === 0 && r.type === "cargo");
  if (!rooms.length) return [];
  const at = prefabToShipMetres(doc);
  const box = ([x0, y0, x1, y1]: readonly number[]): Box => {
    const [a, b] = [at([x0!, y0!]), at([x1!, y1!])];
    return {
      x0: Math.min(a[0], b[0]),
      y0: Math.min(a[1], b[1]),
      x1: Math.max(a[0], b[0]),
      y1: Math.max(a[1], b[1]),
    };
  };
  const inside = deriveInterior(doc, 0, catalog);
  return rooms.map((room) => {
    const [x0, y0, x1, y1] = room.rect;
    return {
      id: room.id,
      name: room.label,
      ...box(room.rect),
      doors: deckApproachZones(
        inside.doors.filter(({ rooms: sides }) => sides.includes(room.id)),
        null,
        (x, y) => x > x0 && x < x1 && y > y0 && y < y1,
      ).map(({ rect }) => box(rect)),
    };
  });
}
export const inBox = ({ x0, y0, x1, y1 }: Box, x: number, y: number) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1;
const gapTo = ({ x0, y0, x1, y1 }: Box, x: number, y: number) =>
  Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
const overlap = (a: Box, b: Box) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** The ground under deck crates, which people must still reach. */
export const cargoBoxes = (
  doc: ShipPrefabDocumentV1,
  crates: readonly {
    sizeClass: string;
    x: number;
    y: number;
    quarterTurns: number;
    baseZM?: number;
  }[],
): Box[] =>
  crates.flatMap(({ sizeClass, x, y, quarterTurns, baseZM }) => {
    const spec = cargoContainerSpec(sizeClass);
    const size = spec && cargoFootprintForRotation(spec, quarterTurns);
    if (!size || baseZM) return [];
    const at = prefabToShipMetres(doc);
    const [a, b] = [at([x, y]), at([x + size.width, y + size.height])];
    return {
      x0: Math.min(a[0], b[0]),
      y0: Math.min(a[1], b[1]),
      x1: Math.max(a[0], b[0]),
      y1: Math.max(a[1], b[1]),
    };
  });

/** The layout a room starts with, or the standing line with the room around it. */
export function roomLayout(
  room: BuildRoom,
  line?: { x: number; y: number; layout: FactoryLayout },
): { at: StationPoint; layout: FactoryLayout } {
  const at: StationPoint = line ? [line.x, line.y] : [room.x0, room.y0];
  const bounds = {
    x0: Math.ceil(room.x0 - at[0] - 1e-6) + 0,
    y0: Math.ceil(room.y0 - at[1] - 1e-6) + 0,
    x1: Math.floor(room.x1 - at[0] + 1e-6),
    y1: Math.floor(room.y1 - at[1] + 1e-6),
  };
  return { at, layout: { ...(line?.layout ?? emptyLayout(0, 0)), bounds } };
}

// ---------------------------------------------------------------- one building

/** Free floor around each point that a piece will stand on. */
const CLEAR_M = 0.15;
/** A person on foot, and how finely their way is looked at. */
const BODY_M = 0.3;
const GRID_M = 0.25;
/** From here somebody opens a crate or a machine. */
const ACCESS_M = 0.7;

export type BuildSite = ReturnType<typeof createBuildSite>;
export type BuildDraft = {
  layout: FactoryLayout;
  added: { id: string; kind: BuildKind }[];
  removed: string[];
  /** For everything that is new. */
  cost: Bill;
  /** Where a person stands to open each crate, in metres of the ship. */
  access: Map<string, StationPoint>;
  /** Why it cannot be built, in words for the player. */
  problem?: string;
};
const kindOf = (layout: FactoryLayout, id: string): BuildKind =>
  layout.stores.some((s) => s.id === id)
    ? "crate"
    : layout.machines.some((m) => m.id === id)
      ? "smelter"
      : "belt";
const idsOf = ({ pieces, machines, stores }: FactoryLayout) =>
  [...pieces, ...machines, ...stores].map(({ id }) => id);
export const addBills = (bills: Iterable<Bill>): Bill => {
  const sum: Bill = {};
  for (const bill of bills)
    for (const [id, n] of Object.entries(bill)) sum[id] = (sum[id] ?? 0) + n;
  return sum;
};

/**
 * Everything about a room that stays the same while somebody plans in it. Make a
 * new one when a person, a crate or the line has moved.
 */
export function createBuildSite(input: {
  room: BuildRoom;
  line?: { x: number; y: number; layout: FactoryLayout };
  /** The deck without this line. */
  frame: DeckCollisionFrame;
  /** Where the builder stands. */
  builder: StationPoint;
  /** Everybody on this deck, the builder too. */
  people: readonly StationPoint[];
  /** Things that people must still reach: crates, lockers, stations. */
  things?: readonly Box[];
  /** Pieces of other lines of this ship. */
  elsewhere?: { machines: number; belts: number };
}) {
  const { room, builder, people, things = [], elsewhere } = input;
  const { at, layout: start } = roomLayout(room, input.line);
  // Only what is near can be in the way; a whole ship has thousands of walls.
  const near = (points: readonly (readonly [number, number])[], extra = 0) =>
    overlap(
      {
        x0: Math.min(...points.map(([x]) => x)) - extra,
        y0: Math.min(...points.map(([, y]) => y)) - extra,
        x1: Math.max(...points.map(([x]) => x)) + extra,
        y1: Math.max(...points.map(([, y]) => y)) + extra,
      },
      { x0: room.x0 - 1, y0: room.y0 - 1, x1: room.x1 + 1, y1: room.y1 + 1 },
    );
  const { shipId, deckId } = input.frame;
  const frame: DeckCollisionFrame = {
    ...input.frame,
    floors: input.frame.floors.filter((f) => near(f, 0.01)),
    obstacles: input.frame.obstacles.filter(({ vertices }) => near(vertices)),
    segments: input.frame.segments.filter(({ a, b, halfWidthM }) =>
      near([a, b], halfWidthM + 0.01),
    ),
  };
  const free = (x: number, y: number, radius: number) =>
    canOccupyDeck(frame, { shipId, deckId, position: [x, y] }, radius);
  /** Free floor under all of a box. */
  function clear({ x0, y0, x1, y1 }: Box) {
    const steps = (from: number, to: number) => {
      const n = Math.max(1, Math.ceil((to - from - 2 * CLEAR_M) / 0.35));
      return Array.from(
        { length: n + 1 },
        (_, i) => from + CLEAR_M + ((to - from - 2 * CLEAR_M) * i) / n,
      );
    };
    return steps(x0, x1).every((x) =>
      steps(y0, y1).every((y) => free(x, y, CLEAR_M)),
    );
  }
  const toShip = ({ x0, y0, x1, y1 }: Box): Box => ({
    x0: x0 + at[0],
    y0: y0 + at[1],
    x1: x1 + at[0],
    y1: y1 + at[1],
  });
  /** Why nothing may stand on this floor. */
  function floorProblem(box: Box): string | undefined {
    if (people.some(([x, y]) => gapTo(box, x, y) < BODY_M))
      return "Someone stands there.";
    if (room.doors.some((door) => overlap(door, box)))
      return "Keep the floor in front of the door free.";
    return clear(box) ? undefined : "Something stands there already.";
  }
  const { bounds } = start;
  const own = new Set(
    [
      ...start.stores.flatMap(storeCells),
      ...start.pieces.flatMap(pieceCells),
    ].map(({ x, y }) => x + "," + y),
  );
  const taken: { x: number; y: number }[] = [];
  const why = new Map<string, string>();
  for (let x = bounds.x0; x < bounds.x1; x++)
    for (let y = bounds.y0; y < bounds.y1; y++) {
      const reason = own.has(x + "," + y)
        ? undefined
        : floorProblem(toShip({ x0: x, y0: y, x1: x + 1, y1: y + 1 }));
      if (!reason) continue;
      taken.push({ x, y });
      why.set(x + "," + y, reason);
    }

  // ------------------------------------------------------------ ways on foot
  const columns = Math.max(0, Math.round((room.x1 - room.x0) / GRID_M) + 1);
  const rows = Math.max(0, Math.round((room.y1 - room.y0) / GRID_M) + 1);
  const spotAt = (i: number): StationPoint => [
    room.x0 + (i % columns) * GRID_M,
    room.y0 + Math.floor(i / columns) * GRID_M,
  ];
  const open: boolean[] = [];
  for (let i = 0; i < columns * rows; i++)
    open.push(free(...spotAt(i), BODY_M));
  /** Every place somebody can walk to from the builder with these boxes there. */
  function walk(boxes: readonly Box[]): StationPoint[] {
    const can = open.map(
      (ok, i) => ok && boxes.every((box) => gapTo(box, ...spotAt(i)) >= BODY_M),
    );
    let first = -1,
      away = 1;
    can.forEach((ok, i) => {
      const [x, y] = spotAt(i);
      const d = Math.hypot(x - builder[0], y - builder[1]);
      if (ok && d < away) [first, away] = [i, d];
    });
    if (first < 0) return [];
    const seen = new Set([first]);
    for (const i of seen)
      for (const next of [
        i % columns ? i - 1 : -1,
        (i + 1) % columns ? i + 1 : -1,
        i - columns,
        i + columns,
      ])
        if (can[next]) seen.add(next);
    return [...seen].map(spotAt);
  }
  const reaches = (spots: readonly StationPoint[], box: Box) =>
    spots.some(([x, y]) => gapTo(box, x, y) <= ACCESS_M);
  const before = walk(lineBoxes(start).map(toShip));
  const mustReach = [...room.doors, ...things].filter((box) =>
    reaches(before, box),
  );

  /** The result of some changes, one after another. It stops at the first that
   * cannot be. */
  function draft(edits: readonly BuildEdit[]): BuildDraft {
    let layout: FactoryLayout = { ...start, taken };
    // Above every number in use, so that nothing old is taken for something new.
    let next =
      1 +
      Math.max(
        0,
        ...idsOf(start).map((id) => Number(/^p(\d+)$/.exec(id)?.[1] ?? 0)),
      );
    const newId = () => "p" + next++;
    let problem: string | undefined;
    for (const edit of edits) {
      const result = apply(layout, edit, newId);
      if (typeof result === "string") {
        problem = result;
        break;
      }
      layout = result;
    }
    const { taken: _, ...rest } = layout;
    layout = rest;
    const old = new Set(idsOf(start));
    const now = new Set(idsOf(layout));
    const added = [...now]
      .filter((id) => !old.has(id))
      .map((id) => ({ id, kind: kindOf(layout, id) }));
    const access = new Map<string, StationPoint>();
    const out: BuildDraft = {
      layout,
      added,
      removed: [...old].filter((id) => !now.has(id)),
      cost: addBills(added.map(({ kind }) => BUILD_PRICES[kind])),
      access,
    };
    out.problem = problem ?? together(out);
    return out;
  }
  /** What is only wrong with all pieces in place. */
  function together({ layout, added, access }: BuildDraft): string | undefined {
    const [wrong] = new FloorIndex(layout).problems();
    if (wrong) return wrong.message;
    const machines = layout.machines.length + (elsewhere?.machines ?? 0);
    const belts = layout.pieces.length + (elsewhere?.belts ?? 0);
    const more = (kind: BuildKind) =>
      added.some((piece) => piece.kind === kind);
    if (more("smelter") && machines > BUILD_LIMITS.machines)
      return `A ship may have ${BUILD_LIMITS.machines} machines.`;
    if (more("belt") && belts > BUILD_LIMITS.belts)
      return `A ship may have ${BUILD_LIMITS.belts} belts.`;
    const spots = walk(lineBoxes(layout).map(toShip));
    if (room.doors.some((d) => mustReach.includes(d) && !reaches(spots, d)))
      return "This would close the way to a door.";
    if (mustReach.some((box) => !reaches(spots, box)))
      return "Nobody could reach what stands behind it.";
    for (const machine of layout.machines)
      if (!reaches(spots, toShip(machineBox(machine))))
        return "Leave room to walk up to the machine.";
    for (const store of layout.stores) {
      const box = toShip(storeBox(store));
      // The server measures reach from one spot: the one that serves most places
      // beside the crate, and of equals the one people come to first.
      const beside = spots.filter(([x, y]) => gapTo(box, x, y) <= ACCESS_M);
      const serves = ([x, y]: StationPoint) =>
        beside.filter(
          (at) =>
            Math.hypot(at[0] - x, at[1] - y) <= SCOPED_INVENTORY_LIMITS.reachM,
        ).length;
      const way = ([x, y]: StationPoint) =>
        Math.min(...room.doors.map((door) => gapTo(door, x, y)));
      const [best] = beside
        .map((at) => ({ at, serves: serves(at), way: way(at) }))
        .sort(
          (a, b) =>
            b.serves - a.serves ||
            a.way - b.way ||
            a.at[1] - b.at[1] ||
            a.at[0] - b.at[0],
        );
      if (!best) return "Leave room to walk up to the crate.";
      access.set(store.id, best.at);
    }
    return undefined;
  }
  function apply(
    layout: FactoryLayout,
    edit: BuildEdit,
    newId: () => string,
  ): FactoryLayout | string {
    if (edit.do === "take") {
      const id = pieceAt(layout, edit.x, edit.y);
      if (!id) return "Nothing of this line stands here.";
      const others = ({ id: other }: { id: string }) => other !== id;
      return {
        ...layout,
        pieces: layout.pieces.filter(others),
        machines: layout.machines.filter(others),
        stores: layout.stores.filter(others),
        tanks: layout.tanks?.filter(({ machine }) => machine !== id),
      };
    }
    if (edit.do === "belt") {
      const [from, to] = [edit.from, edit.to].map(([x, y]) => ({
        x,
        y,
        level: 0,
      }));
      for (const { x, y } of [from!, to!]) {
        if (x < bounds.x0 || y < bounds.y0 || x >= bounds.x1 || y >= bounds.y1)
          return "That is outside this room.";
        const reason = why.get(x + "," + y);
        if (reason) return reason;
      }
      const run = planRun(layout, from!, to!, newId, { flat: true });
      return run.problems.length
        ? run.problems[0]!.message
        : applyRun(layout, run.pieces);
    }
    const spot = { id: newId(), x: edit.x, y: edit.y, turns: edit.turns };
    const fixture =
      edit.do === "crate"
        ? { store: spot }
        : { machine: { ...spot, ...machineOf(edit.do) } };
    const [wrong] = checkFixture(layout, fixture);
    if (wrong)
      return wrong.code === "bounds"
        ? "That is outside this room."
        : wrong.message;
    const reason = floorProblem(
      toShip(
        fixture.machine
          ? machineBox(fixture.machine)
          : storeBox(fixture.store!),
      ),
    );
    if (reason) return reason;
    return fixture.machine
      ? { ...layout, machines: [...layout.machines, fixture.machine] }
      : { ...layout, stores: [...layout.stores, fixture.store!] };
  }
  return { room, at, layout: start, taken, draft };
}
const machineOf = (kind: MachineKind) => {
  const { facility, size } = BUILD_MACHINES[kind];
  return { facility, size };
};
function boxOf(
  x: number,
  y: number,
  w: number,
  d: number,
  turns: Heading,
): Box {
  const [a, b] = turns % 2 ? [d, w] : [w, d];
  return { x0: x - a / 2, y0: y - b / 2, x1: x + a / 2, y1: y + b / 2 };
}
const machineBox = (m: MachineSpot) => {
  const { widthM, depthM } = machineLayout(m.facility, m.size);
  return boxOf(m.x, m.y, widthM, depthM, m.turns);
};
const storeBox = (s: StoreSpot) =>
  boxOf(s.x, s.y, STORE.widthM, STORE.depthM, s.turns);

/** The piece of a line on this cell, the highest first. */
export function pieceAt(layout: FactoryLayout, x: number, y: number) {
  const here = (cells: { x: number; y: number }[]) =>
    cells.some((c) => c.x === x && c.y === y);
  const belts = layout.pieces.filter((p) => here(pieceCells(p)));
  belts.sort((a, b) => b.level - a.level);
  return (
    belts[0]?.id ??
    layout.machines.find((m) => here(machineCells(m)))?.id ??
    layout.stores.find((s) => here(storeCells(s)))?.id
  );
}
/** The place on the grid of a new crate or machine whose middle is nearest to a
 * point, in metres of the line. */
export function snapFixture(
  kind: Exclude<BuildKind, "belt">,
  turns: Heading,
  [x, y]: StationPoint,
): StationPoint {
  const fits = ([px, py]: StationPoint) =>
    kind === "crate"
      ? Number.isInteger(px) && Number.isInteger(py)
      : !!machinePorts({ id: "", ...machineOf(kind), x: px, y: py, turns });
  const near = (n: number) =>
    [-1, -0.5, 0, 0.5, 1].map((d) => Math.round(n * 2) / 2 + d);
  const all = near(x).flatMap((px) =>
    near(y).map((py): StationPoint => [px, py]),
  );
  const away = ([px, py]: StationPoint) => Math.hypot(px - x, py - y);
  return all.filter(fits).sort((a, b) => away(a) - away(b))[0]!;
}

/** What fits into a room as it is now. The window says so before anybody carries
 * ingots there. Worked out once when it opens. */
export function roomFits(
  site: Pick<BuildSite, "layout" | "draft">,
): "line" | "smelter" | "nothing" {
  const { x0, y0, x1, y1 } = site.layout.bounds;
  const ok = (...edits: BuildEdit[]) => !site.draft(edits).problem;
  /** Crates with one belt between them and a port of the machine. */
  const crates = (port: FloorPort, smelter: BuildEdit) => {
    const [dx, dy] = HEADINGS[port.heading];
    const belt = { x: (port.fx - 1 + dx) / 2, y: (port.fy - 1 + dy) / 2 };
    const way = port.direction === "in" ? "out" : "in";
    const found: BuildEdit[][] = [];
    for (const turns of [0, 1, 2, 3] as const)
      for (let x = belt.x - 2; x <= belt.x + 3; x++)
        for (let y = belt.y - 2; y <= belt.y + 3; y++) {
          const joins = storePorts({ id: "", x, y, turns }).find((p) => {
            const [nx, ny] = HEADINGS[p.heading];
            return (
              p.direction === way &&
              (p.fx - 1 + nx) / 2 === belt.x &&
              (p.fy - 1 + ny) / 2 === belt.y
            );
          });
          if (!joins) continue;
          const crate: BuildEdit = { do: "crate", x, y, turns };
          if (!ok(smelter, crate)) continue;
          const [nx, ny] = HEADINGS[joins.heading];
          const ends: StationPoint[] = [
            [belt.x - nx, belt.y - ny],
            [belt.x - dx, belt.y - dy],
          ];
          if (way === "in") ends.reverse();
          found.push([crate, { do: "belt", from: ends[0]!, to: ends[1]! }]);
        }
    return found;
  };
  let alone = false;
  for (const turns of [0, 1, 2, 3] as const)
    for (let cx = x0 * 2; cx <= x1 * 2; cx++)
      for (let cy = y0 * 2; cy <= y1 * 2; cy++) {
        const [x, y] = [cx / 2, cy / 2];
        const ports = machinePorts({
          id: "",
          ...machineOf("smelter"),
          x,
          y,
          turns,
        });
        const smelter: BuildEdit = { do: "smelter", x, y, turns };
        if (!ports || !ok(smelter)) continue;
        alone = true;
        const [into, out] = ["in", "out"].map((direction) =>
          crates(
            ports.find((p) => p.direction === direction)!,
            smelter,
          ),
        );
        for (const a of into!)
          for (const b of out!) if (ok(smelter, ...a, ...b)) return "line";
      }
  return alone ? "smelter" : "nothing";
}
