/** Players build production lines in the cargo rooms of their own ship (#699).
 * The same rules plan the blue pieces on the screen and check the request on the
 * server. Rules only: who may build, and what is in a pack, is decided elsewhere. */
import {
  machineBuildPrice,
  OWNER_BUILD_PRICES,
  TANK_BUILD_PRICE,
} from "@sidereal/content/build-prices";
import {
  HEADINGS,
  STORE,
  WALK_CLEAR_M,
  type Heading,
  type PieceKind,
} from "@sidereal/content/conveyor";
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
  checkTank,
  FloorIndex,
  machineCells,
  machinePorts,
  pieceCells,
  planRun,
  snapPiece,
  snapRamp,
  storeCells,
  storePorts,
  tankCells,
  tankPort,
  undersideM,
  type ConveyorPiece,
  type FactoryLayout,
  type FloorPort,
  type MachineSpot,
  type StoreSpot,
  type TankSpot,
} from "./conveyor-layout";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";
import { emptyLayout } from "./factory-floor-demo";
import { lineBoxes, lineLoadKw } from "./factory-line-designs";
import { budgetLeft, type MachineBudget } from "./machine-budget";
import { prefabToShipMetres } from "./prefab-construction";
import { SCOPED_INVENTORY_LIMITS } from "./scoped-inventory";

// ------------------------------------------------------------ pieces and prices

export const BUILD_KINDS = [
  "belt",
  "ramp",
  "splitter",
  "merger",
  "crate",
  "smelter",
  "press",
  "refinery",
  "polymer",
  "fabricator",
  "moduleFabricator",
  "heavyFabricator",
  "recycler",
  "composite",
  "vat",
  "mediumRefinery",
  "tank",
] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];
/** What a piece costs. The line remembers what was paid, so a price can change
 * without anybody losing or winning by it. */
export const BUILD_PRICES: Readonly<Record<BuildKind, Bill>> = {
  belt: OWNER_BUILD_PRICES.belt,
  ramp: OWNER_BUILD_PRICES.ramp,
  splitter: OWNER_BUILD_PRICES.junction,
  merger: OWNER_BUILD_PRICES.junction,
  crate: OWNER_BUILD_PRICES.crate,
  smelter: machineBuildPrice("smelter", "sm"),
  press: machineBuildPrice("advanced_alloy_forge", "sm"),
  refinery: machineBuildPrice("chemical_refinery", "sm"),
  polymer: machineBuildPrice("polymer_plant", "sm"),
  fabricator: machineBuildPrice("fabricator_sm", "sm"),
  moduleFabricator: machineBuildPrice("fabricator_md", "sm"),
  heavyFabricator: machineBuildPrice("fabricator_lg", "sm"),
  recycler: machineBuildPrice("recycler", "sm"),
  composite: machineBuildPrice("composite_fabricator", "sm"),
  vat: machineBuildPrice("biotech_vat", "sm"),
  mediumRefinery: machineBuildPrice("chemical_refinery", "md"),
  tank: TANK_BUILD_PRICE,
};
type MachineKind =
  | "smelter"
  | "press"
  | "refinery"
  | "polymer"
  | "fabricator"
  | "moduleFabricator"
  | "heavyFabricator"
  | "recycler"
  | "composite"
  | "vat"
  | "mediumRefinery";
export const isMachineKind = (kind: string): kind is MachineKind =>
  Object.hasOwn(BUILD_MACHINES, kind);
/** Single pieces of a line that join the belts around them. */
type JointKind = "ramp" | "splitter" | "merger";
const isJoint = (kind: unknown): kind is JointKind =>
  kind === "ramp" || kind === "splitter" || kind === "merger";
/** What a piece on the floor counts as. Players build no sorters and buffers. */
const PIECE_AS: Readonly<Record<PieceKind, BuildKind>> = {
  straight: "belt",
  "corner-left": "belt",
  "corner-right": "belt",
  buffer: "belt",
  "ramp-up": "ramp",
  "ramp-down": "ramp",
  "lift-up": "ramp",
  "lift-down": "ramp",
  splitter: "splitter",
  sorter: "splitter",
  merger: "merger",
};
/** `target`: what it is set to make until somebody gives it an order. */
export const BUILD_MACHINES: Readonly<
  Record<MachineKind, { facility: Facility; size: MachineSize; target: string }>
> = {
  smelter: { facility: "smelter", size: "sm", target: "iron-ingot" },
  press: {
    facility: "advanced_alloy_forge",
    size: "sm",
    target: "alloy-sheet",
  },
  refinery: {
    facility: "chemical_refinery",
    size: "sm",
    target: "hull-paint",
  },
  polymer: {
    facility: "polymer_plant",
    size: "sm",
    target: "polymer-resin",
  },
  fabricator: {
    facility: "fabricator_sm",
    size: "sm",
    target: "wire",
  },
  // They build ship parts of the middle and the large size (#1251). By hand like the
  // others: nobody lays a belt for a part that weighs half a ton.
  moduleFabricator: {
    facility: "fabricator_md",
    size: "sm",
    target: "component:quantum-tank.md",
  },
  heavyFabricator: {
    facility: "fabricator_lg",
    size: "sm",
    target: "component:quantum-tank.lg",
  },
  /** Scrap and worn things back into metal (#1045). */
  recycler: { facility: "recycler", size: "sm", target: "iron-ingot" },
  /** Lining for armour, clothes and drones (#422). */
  composite: {
    facility: "composite_fabricator",
    size: "sm",
    target: "armor-liner",
  },
  /** Plants for food and medicine (#1437). */
  vat: { facility: "biotech_vat", size: "sm", target: "greens" },
  /** It keeps both halves of the water it splits (#1757). Belts bring it solid goods, a tank its
   * liquids. */
  mediumRefinery: {
    facility: "chemical_refinery",
    size: "md",
    target: "liquid-oxygen",
  },
};
/** For all lines of one ship together. Room, power and cooling are the limit of a
 * ship (#1353); this only keeps the server and the picture quick. Measured with 4, 8,
 * 12 and 16 machines: only the largest holds have the floor for so many. */
export const BUILD_LIMITS = { machines: 16, belts: 160 } as const;
/** Belts stand on the deck and on this many levels in all under its ceiling. */
export const BUILD_LEVELS = 3;
const DECK_CEILING_M = 2.8125;
/** Changes in one request. */
export const MAX_BUILD_EDITS = 64;

/** A cell, and its level when that is not the deck. */
export type BeltEnd = readonly [x: number, y: number, level?: number];
/** One thing a person does in the build view, in cells and metres of the line. */
export type BuildEdit =
  /** Straight belts and corners. Ramps, bridges, splitters and mergers come where
   * the way needs them. */
  | { do: "belt"; from: BeltEnd; to: BeltEnd }
  /** It joins the belts around it, and takes the place of a plain belt. */
  | { do: JointKind; x: number; y: number; level: number; turns: Heading }
  | { do: "crate" | MachineKind; x: number; y: number; turns: Heading }
  /** On the cell in front of a pipe inlet of a larger machine, which it feeds. */
  | { do: "tank"; x: number; y: number }
  /** What stands on this cell: the belt of this level, or else the highest. */
  | { do: "take"; x: number; y: number; level?: number };

const whole = (n: unknown, step = 1): n is number =>
  typeof n === "number" && Number.isInteger(n / step) && Math.abs(n) <= 256;
const onLevel = (n: unknown): n is number =>
  whole(n) && n >= 0 && n < BUILD_LEVELS;
const end = (p: unknown): p is BeltEnd =>
  Array.isArray(p) &&
  (p.length === 2 || (p.length === 3 && onLevel(p[2]))) &&
  p.every((n) => whole(n));
/** Read a request. Throws on anything the build view cannot send. */
export function readBuildEdits(json: string): BuildEdit[] {
  const edits: unknown = json.length <= 8192 ? JSON.parse(json) : undefined;
  if (!Array.isArray(edits) || !edits.length || edits.length > MAX_BUILD_EDITS)
    throw Error("Choose between 1 and " + MAX_BUILD_EDITS + " pieces");
  return edits.map((edit): BuildEdit => {
    const { do: what, from, to, x, y, level, turns } = edit ?? {};
    if (what === "belt" && end(from) && end(to)) return { do: what, from, to };
    if (
      what === "take" &&
      whole(x) &&
      whole(y) &&
      (level === undefined || onLevel(level))
    )
      return { do: what, x, y, level };
    if (what === "tank" && whole(x) && whole(y)) return { do: what, x, y };
    if (
      isJoint(what) &&
      whole(x) &&
      whole(y) &&
      onLevel(level) &&
      [0, 1, 2, 3].includes(turns)
    )
      return { do: what, x, y, level, turns };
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
  return {
    at,
    layout: {
      ...(line?.layout ?? emptyLayout(0, 0)),
      bounds,
      ceilingM: DECK_CEILING_M,
    },
  };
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
  /** New pieces, and those that became something else in their place. */
  added: { id: string; kind: BuildKind }[];
  removed: string[];
  /** Pieces that stay but look or turn another way. */
  changed: string[];
  /** Whose price comes back: what is removed, and what became something else. */
  back: string[];
  /** For everything that is new. */
  cost: Bill;
  /** Where a person stands to open each crate, in metres of the ship. */
  access: Map<string, StationPoint>;
  /** Why it cannot be built, in words for the player. */
  problem?: string;
};
/** One that only an operator can place counts as the machine of its kind that people build. */
export const machineKindOf = (
  facility: Facility,
  size: MachineSize,
): MachineKind => {
  const kinds = (Object.keys(BUILD_MACHINES) as MachineKind[]).filter(
    (k) => BUILD_MACHINES[k].facility === facility,
  );
  return (
    kinds.find((k) => BUILD_MACHINES[k].size === size) ?? kinds[0] ?? "smelter"
  );
};
const kindOf = (layout: FactoryLayout, id: string): BuildKind => {
  if (layout.stores.some((s) => s.id === id)) return "crate";
  const machine = layout.machines.find((m) => m.id === id);
  if (machine) return machineKindOf(machine.facility, machine.size);
  if (layout.tanks?.some((t) => t.id === id)) return "tank";
  return PIECE_AS[layout.pieces.find((p) => p.id === id)?.kind ?? "straight"];
};
/** People walk under it. */
const isHigh = (level: number) => undersideM(level) >= WALK_CLEAR_M;
const idsOf = ({ pieces, machines, stores, tanks = [] }: FactoryLayout) =>
  [...pieces, ...machines, ...stores, ...tanks].map(({ id }) => id);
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
  /** The other lines of this ship. */
  elsewhere?: readonly Pick<FactoryLayout, "machines" | "pieces">[];
  /** What the ship has for all its machines. */
  budget?: MachineBudget;
}) {
  const { room, builder, people, things = [], elsewhere = [], budget } = input;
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
  const byDoor = (box: Box) => room.doors.some((door) => overlap(door, box));
  /** Why people need this floor. A high belt may pass above it. */
  function walkProblem(box: Box): string | undefined {
    if (people.some(([x, y]) => gapTo(box, x, y) < BODY_M))
      return gapTo(box, ...builder) < BODY_M
        ? "You stand there."
        : "Someone stands there.";
    return byDoor(box)
      ? "Keep the floor in front of the door free."
      : undefined;
  }
  /** Why nothing may stand on this floor. */
  const floorProblem = (box: Box) =>
    walkProblem(box) ?? (clear(box) ? undefined : "There is no free floor.");
  const { bounds } = start;
  const cellKey = ({ x, y }: { x: number; y: number }) => x + "," + y;
  const cells = start.pieces.flatMap(pieceCells);
  /** Floor under this line, which counts as free for what stands there now. */
  const own = new Set(
    [...start.stores.flatMap(storeCells), ...tankCells(start), ...cells].map(
      cellKey,
    ),
  );
  const ownLow = new Set(
    [
      ...start.stores.flatMap(storeCells),
      ...tankCells(start),
      ...cells.filter(({ level }) => !isHigh(level)),
    ].map(cellKey),
  );
  const taken: { x: number; y: number }[] = [];
  /** In front of doors: kept with the line, so no support ever stands there. */
  const doorways: { x: number; y: number }[] = [];
  const crowd: { x: number; y: number }[] = [];
  /** Cells that are not free, and why: for belts near the deck, and for all. */
  const why = new Map<string, { low: string; high?: string }>();
  for (let x = bounds.x0; x < bounds.x1; x++)
    for (let y = bounds.y0; y < bounds.y1; y++) {
      const cell = { x, y };
      const id = cellKey(cell);
      if (ownLow.has(id)) continue;
      const box = toShip({ x0: x, y0: y, x1: x + 1, y1: y + 1 });
      const high = clear(box) ? undefined : "There is no free floor.";
      const low = walkProblem(box) ?? high;
      if (!low) continue;
      why.set(id, { low, high });
      if (byDoor(box)) doorways.push(cell);
      if (own.has(id)) continue;
      if (high) taken.push(cell);
      else if (!byDoor(box)) crowd.push(cell);
    }
  /** Why a piece cannot stand on these cells. */
  function cellProblem(
    all: readonly { x: number; y: number; level: number }[],
  ) {
    for (const cell of all) {
      if (
        cell.x < bounds.x0 ||
        cell.y < bounds.y0 ||
        cell.x >= bounds.x1 ||
        cell.y >= bounds.y1
      )
        return "That is outside this room.";
      const reason = why.get(cellKey(cell))?.[
        isHigh(cell.level) ? "high" : "low"
      ];
      if (reason) return reason;
    }
    return undefined;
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
    let layout: FactoryLayout = {
      ...start,
      taken,
      walkways: [...doorways, ...crowd],
    };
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
    layout = { ...rest, walkways: doorways };
    const old = new Set(idsOf(start));
    const now = new Set(idsOf(layout));
    const added = [...now]
      .map((id) => ({ id, kind: kindOf(layout, id) }))
      .filter(({ id, kind }) => !old.has(id) || kindOf(start, id) !== kind);
    const removed = [...old].filter((id) => !now.has(id));
    const before = new Map(start.pieces.map((p) => [p.id, p]));
    const access = new Map<string, StationPoint>();
    const out: BuildDraft = {
      layout,
      added,
      removed,
      changed: layout.pieces
        .filter((p) => {
          const was = before.get(p.id);
          return was && (was.kind !== p.kind || was.turns !== p.turns);
        })
        .map(({ id }) => id),
      back: [
        ...removed,
        ...added.flatMap(({ id }) => (old.has(id) ? [id] : [])),
      ],
      cost: addBills(added.map(({ kind }) => BUILD_PRICES[kind])),
      access,
    };
    out.problem = problem ?? together(out);
    return out;
  }
  /** Power and cooling that the ship has left with these pieces in place. */
  const left = (layout: FactoryLayout = start) =>
    budget && budgetLeft(budget, [layout, ...elsewhere]);
  /** Why the ship cannot run the machines that are new. */
  function shipProblem(
    layout: FactoryLayout,
    added: BuildDraft["added"],
  ): string | undefined {
    const spare = left(layout);
    const fresh = new Set(added.map(({ id }) => id));
    const isNew = ({ id }: { id: string }) => fresh.has(id);
    const need = {
      machines: layout.machines.filter(isNew),
      pieces: layout.pieces.filter(isNew),
    };
    const [it, needs] =
      need.machines.length > 1 ? ["they", "need"] : ["it", "needs"];
    if (spare && spare.powerKw < 0) {
      const load = Math.ceil(lineLoadKw(need));
      const free = Math.max(0, Math.floor(spare.powerKw + lineLoadKw(need)));
      return `Not enough power: ${it} ${needs} ${load} kW, and the ship has ${free} kW left. Put in a reactor at a Ship Hall.`;
    }
    if (spare && spare.heatKw < 0)
      return `Not enough cooling: with ${it === "it" ? "it" : "them"} the ship gets ${Math.ceil(-spare.heatKw)} kW more heat than it can carry away. Put in a radiator at a Ship Hall.`;
    const machines = [layout, ...elsewhere].reduce(
      (n, line) => n + line.machines.length,
      0,
    );
    return machines > BUILD_LIMITS.machines
      ? `A ship may have ${BUILD_LIMITS.machines} machines at most.`
      : undefined;
  }
  /** What stops one more machine of a kind, wherever it is put: power, cooling, or
   * no room left for it. Undefined while there is a place. */
  function stops(
    kind: MachineKind,
    edits: readonly BuildEdit[],
  ): { what: "ship" | "room"; text: string } | undefined {
    const { layout, added, problem } = draft(edits);
    if (problem) return undefined;
    const spot = { id: "new", x: 0, y: 0, turns: 0 as Heading };
    const text = shipProblem(
      {
        ...layout,
        machines: [...layout.machines, { ...spot, ...machineOf(kind) }],
      },
      [...added, { id: "new", kind }],
    );
    if (text) return { what: "ship", text };
    const planned = { ...layout, taken, walkways: [...doorways, ...crowd] };
    for (const turns of [0, 1] as const)
      for (let x = bounds.x0 * 2; x <= bounds.x1 * 2; x++)
        for (let y = bounds.y0 * 2; y <= bounds.y1 * 2; y++) {
          const edit: BuildEdit = { do: kind, x: x / 2, y: y / 2, turns };
          if (typeof apply(planned, edit, () => "new") === "string") continue;
          if (!draft([...edits, edit]).problem) return undefined;
        }
    const { widthM, depthM } = machineLayout(
      BUILD_MACHINES[kind].facility,
      BUILD_MACHINES[kind].size,
    );
    return {
      what: "room",
      text: `No room for it here: it needs ${widthM} × ${depthM} m and a way to walk up to it.`,
    };
  }
  /** What is only wrong with all pieces in place. */
  function together({ layout, added, access }: BuildDraft): string | undefined {
    const [wrong] = new FloorIndex(layout).problems();
    if (wrong) return wrong.message;
    const fixed = ({ kind }: { kind: BuildKind }) =>
      isMachineKind(kind) || kind === "crate" || kind === "tank";
    if (added.some(({ kind }) => isMachineKind(kind))) {
      const short = shipProblem(layout, added);
      if (short) return short;
    }
    const belts = [layout, ...elsewhere].reduce(
      (n, { pieces }) => n + pieces.length,
      0,
    );
    if (!added.every(fixed) && belts > BUILD_LIMITS.belts)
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
      const id = pieceAt(layout, edit.x, edit.y, edit.level);
      if (!id) return "Nothing of this line stands here.";
      const others = ({ id: other }: { id: string }) => other !== id;
      return {
        ...layout,
        pieces: layout.pieces.filter(others),
        machines: layout.machines.filter(others),
        stores: layout.stores.filter(others),
        tanks: layout.tanks?.filter((t) => t.machine !== id && t.id !== id),
      };
    }
    if (edit.do === "tank") {
      const spot = freeInlets(layout).find(
        (at) => at.x === edit.x && at.y === edit.y,
      );
      if (!spot)
        return "A tank stands in front of a pipe inlet of a medium machine.";
      const { machine, lane } = spot;
      const tank: TankSpot = { id: newId(), machine, ...(lane && { lane }) };
      const [wrong] = checkTank({ ...layout, walkways: [] }, tank);
      if (wrong)
        return wrong.code === "bounds"
          ? "That is outside this room."
          : wrong.message;
      const { x, y } = spot;
      return (
        floorProblem(toShip({ x0: x, y0: y, x1: x + 1, y1: y + 1 })) ?? {
          ...layout,
          tanks: [...(layout.tanks ?? []), tank],
        }
      );
    }
    if (edit.do === "belt") {
      const [from, to] = [edit.from, edit.to].map(([x, y, level = 0]) => ({
        x,
        y,
        level,
      }));
      const reason = cellProblem([from!, to!]);
      if (reason) return reason;
      // On one level it stays there while any way is free.
      let run =
        from!.level === to!.level
          ? planRun(layout, from!, to!, newId, { flat: true })
          : undefined;
      if (!run || run.problems.length) run = planRun(layout, from!, to!, newId);
      return run.problems.length
        ? run.problems[0]!.message
        : lay(layout, run.pieces);
    }
    if ("level" in edit) {
      const { x, y, level, turns } = edit;
      const index = new FloorIndex(layout);
      const old = index.piece(x, y, level);
      // Only a plain belt can become another piece in its place.
      const plain =
        edit.do !== "ramp" && old && PIECE_AS[old.kind] === "belt" && old.id;
      const id = plain || newId();
      const { piece, problems } =
        edit.do === "ramp"
          ? snapRamp(index, { x, y, level }, id, turns)
          : snapPiece(index, edit.do, { x, y, level }, id, turns);
      const reason = cellProblem([{ x, y, level }]);
      return reason ?? problems[0]?.message ?? lay(layout, [piece]);
    }
    const spot = { id: newId(), x: edit.x, y: edit.y, turns: edit.turns };
    const fixture =
      edit.do === "crate"
        ? { store: spot }
        : { machine: { ...spot, ...machineOf(edit.do) } };
    // People and doors are looked at below, by the real size of the thing.
    const [wrong] = checkFixture({ ...layout, walkways: [] }, fixture);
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
  /** Pieces in their places, or why one of them cannot stand there. */
  function lay(
    layout: FactoryLayout,
    pieces: readonly ConveyorPiece[],
  ): FactoryLayout | string {
    const known = new Set(layout.pieces.map(({ id }) => id));
    const fresh = pieces.filter(({ id }) => !known.has(id));
    return cellProblem(fresh.flatMap(pieceCells)) ?? applyRun(layout, pieces);
  }
  return { room, at, layout: start, taken, draft, left, stops };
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

/** The piece of a line on this cell: the belt of this level, or else the highest. */
export function pieceAt(
  layout: FactoryLayout,
  x: number,
  y: number,
  level?: number,
) {
  const here = (cells: { x: number; y: number }[]) =>
    cells.some((c) => c.x === x && c.y === y);
  const belts = layout.pieces.filter((p) => here(pieceCells(p)));
  belts.sort((a, b) => b.level - a.level);
  const exact = belts.find((p) =>
    pieceCells(p).some((c) => c.x === x && c.y === y && c.level === level),
  );
  return (
    (exact ?? belts[0])?.id ??
    layout.machines.find((m) => here(machineCells(m)))?.id ??
    layout.tanks?.find((t) => here(tankCells({ ...layout, tanks: [t] })))?.id ??
    layout.stores.find((s) => here(storeCells(s)))?.id
  );
}
/** The cells in front of pipe inlets that have no tank yet. */
function freeInlets(layout: FactoryLayout) {
  return layout.machines.flatMap((m) => {
    const free = [];
    for (let lane = 0; ; lane++) {
      const at = tankPort(m, lane);
      if (!at) return free;
      if (
        !layout.tanks?.some((t) => t.machine === m.id && (t.lane ?? 0) === lane)
      )
        free.push({ machine: m.id, lane, x: at.x, y: at.y });
    }
  });
}
/** The cell of a new tank: the free pipe inlet nearest to a point, or the point itself where no
 * machine has one. */
export function snapTank(
  layout: FactoryLayout,
  [x, y]: StationPoint,
): StationPoint {
  const away = (at: { x: number; y: number }) =>
    Math.hypot(at.x + 0.5 - x, at.y + 0.5 - y);
  const [near] = freeInlets(layout).sort((a, b) => away(a) - away(b));
  return near ? [near.x, near.y] : [Math.floor(x), Math.floor(y)];
}
/** The place on the grid of a new crate or machine whose middle is nearest to a
 * point, in metres of the line. Near a wall it stays inside the room, if it fits. */
export function snapFixture(
  kind: "crate" | MachineKind,
  turns: Heading,
  [x, y]: StationPoint,
  room?: Box,
): StationPoint {
  const fits = ([px, py]: StationPoint) =>
    kind === "crate"
      ? Number.isInteger(px) && Number.isInteger(py)
      : !!machinePorts({ id: "", ...machineOf(kind), x: px, y: py, turns });
  const inside = ([px, py]: StationPoint) => {
    const spot = { id: "", x: px, y: py, turns };
    const cells =
      kind === "crate"
        ? storeCells(spot)
        : machineCells({ ...spot, ...machineOf(kind) });
    return cells.every(
      (c) =>
        c.x >= room!.x0 && c.y >= room!.y0 && c.x < room!.x1 && c.y < room!.y1,
    );
  };
  /** Half metres on both sides: past the half of the largest small machine. */
  const steps = room ? 6 : 2;
  const near = (n: number) =>
    Array.from(
      { length: 2 * steps + 1 },
      (_, i) => Math.round(n * 2) / 2 + (i - steps) / 2,
    );
  const all = near(x).flatMap((px) =>
    near(y).map((py): StationPoint => [px, py]),
  );
  const away = ([px, py]: StationPoint) => Math.hypot(px - x, py - y);
  const spots = all.filter(fits).sort((a, b) => away(a) - away(b));
  return (room && spots.find(inside)) ?? spots[0]!;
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
