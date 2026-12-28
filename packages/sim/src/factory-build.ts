/** Players build production lines in the cargo rooms of their own ship (#699).
 * The same rules plan the blue pieces on the screen and check the request on the
 * server. Rules only: who may build, and what is in a pack, is decided elsewhere. */
import { HOLD_GANTRY, HOLD_WALK_OFFSET_M } from "@sidereal/content/gantry";
import {
  assembly,
  assemblyBill,
  assemblyKind,
  isOverhead,
  OVERHEAD,
  overheadAt,
  footprint,
  supports,
  box,
  walksOf,
  type OverheadKind,
} from "./factory-overhead";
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
import {
  machineLayout,
  MACHINE_SIZES,
  type MachineSize,
} from "@sidereal/content/factory";
import {
  deckApproachZones,
  deriveInterior,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { HullPlanId } from "@sidereal/content/hull-plans";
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

/** Only facilities with a player production chain aboard. The size in a fabricator's
 * facility id is the size of its products, independent of its number of lanes. */
const MACHINES = {
  smelter: ["smelter", "iron-ingot"],
  press: ["advanced_alloy_forge", "alloy-sheet"],
  refinery: ["chemical_refinery", "hull-paint"],
  polymer: ["polymer_plant", "polymer-resin"],
  fabricator: ["fabricator_sm", "wire"],
  moduleFabricator: ["fabricator_md", "component:quantum-tank.md"],
  heavyFabricator: ["fabricator_lg", "component:quantum-tank.lg"],
  recycler: ["recycler", "iron-ingot"],
  composite: ["composite_fabricator", "armor-liner"],
  vat: ["biotech_vat", "greens"],
} as const satisfies Record<string, readonly [Facility, string]>;
type Family = keyof typeof MACHINES;
type MachineKind = Family | `${"medium" | "large" | "xl"}${Capitalize<Family>}`;
const prefix = { sm: "", md: "medium", lg: "large", xl: "xl" } as const;
const plan = { sm: "S", md: "M", lg: "L", xl: "XL" } as const satisfies Record<
  MachineSize,
  HullPlanId
>;
/** Keep the original ids on the wire, including mediumRefinery. */
export const BUILD_MACHINES = Object.fromEntries(
  MACHINE_SIZES.flatMap((size) =>
    (Object.keys(MACHINES) as Family[]).map((family) => {
      const [facility, first] = MACHINES[family];
      const target =
        family === "refinery" && size !== "sm" ? "liquid-oxygen" : first;
      const id =
        size === "sm"
          ? family
          : prefix[size] + family[0]!.toUpperCase() + family.slice(1);
      return [
        id,
        { facility, size, target, family, plan: plan[size] },
      ] as const;
    }),
  ),
) as Readonly<
  Record<
    MachineKind,
    {
      facility: Facility;
      size: MachineSize;
      target: string;
      family: Family;
      plan: HullPlanId;
    }
  >
>;
const machineKinds = Object.keys(BUILD_MACHINES) as MachineKind[];
export const isMachineKind = (kind: string): kind is MachineKind =>
  Object.hasOwn(BUILD_MACHINES, kind);
const fittings = {
  belt: OWNER_BUILD_PRICES.belt,
  ramp: OWNER_BUILD_PRICES.ramp,
  splitter: OWNER_BUILD_PRICES.junction,
  merger: OWNER_BUILD_PRICES.junction,
  crate: OWNER_BUILD_PRICES.crate,
  tank: TANK_BUILD_PRICE,
};
export const BUILD_KINDS = [
  "belt",
  "ramp",
  "splitter",
  "merger",
  "crate",
  ...OVERHEAD,
  ...machineKinds,
  "tank",
] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];
/** Removal returns the recorded bill, even if the price has changed. */
export const BUILD_PRICES = Object.defineProperties(
  { ...fittings } as Partial<Record<BuildKind, Bill>>,
  Object.fromEntries(
    [...machineKinds, ...OVERHEAD].map((kind) => {
      if (isOverhead(kind))
        return [kind, { enumerable: true, get: () => assemblyBill(kind) }];
      const { facility, size } = BUILD_MACHINES[kind];
      return [
        kind,
        { enumerable: true, get: () => machineBuildPrice(facility, size) },
      ];
    }),
  ),
) as Readonly<Record<BuildKind, Bill>>;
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
  | {
      do: "crate" | MachineKind | OverheadKind;
      x: number;
      y: number;
      turns: Heading;
    }
  /** On the cell in front of a pipe inlet of a larger machine, which it feeds. */
  | { do: "tank"; x: number; y: number }
  /** What stands on this cell: the belt of this level, or else the highest. */
  | { do: "unmount"; x: number; y: number }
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
    if (whole(x) && whole(y)) {
      if (what === "unmount") return { do: what, x, y };
      if (isOverhead(what) && [0, 1, 2, 3].includes(turns))
        return { do: what, x, y, turns };
    }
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
      (what === "crate" || (typeof what === "string" && isMachineKind(what))) &&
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
  tall?: boolean;
  fixedWalk?: Box[];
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
      tall: !!(room.tallHold || doc.station),
      fixedWalk: room.tallHold
        ? [...HOLD_GANTRY.floors, ...HOLD_GANTRY.stairs.map((s) => s.rect)].map(
            ([x, y, u, v]) =>
              box([x, y + HOLD_WALK_OFFSET_M, u, v + HOLD_WALK_OFFSET_M]),
          )
        : undefined,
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
export const ONLY_OWNER_DISMANTLES = "Only the owner may take a machine away";
/** One that only an operator can place counts as the machine of its kind that people build. */
export const machineKindOf = (
  facility: Facility,
  size: MachineSize,
): MachineKind => {
  const kinds = machineKinds.filter(
    (k) => BUILD_MACHINES[k].facility === facility,
  );
  return (
    kinds.find((k) => BUILD_MACHINES[k].size === size) ?? kinds[0] ?? "smelter"
  );
};
const kindOf = (layout: FactoryLayout, id: string): BuildKind => {
  const overhead = layout.overhead?.find((a) => a.id === id);
  if (overhead) return assemblyKind(overhead);
  if (layout.stores.some((s) => s.id === id)) return "crate";
  const machine = layout.machines.find((m) => m.id === id);
  if (machine) return machineKindOf(machine.facility, machine.size);
  if (layout.tanks?.some((t) => t.id === id)) return "tank";
  return PIECE_AS[layout.pieces.find((p) => p.id === id)?.kind ?? "straight"];
};
/** People walk under it. */
const isHigh = (level: number) => undersideM(level) >= WALK_CLEAR_M;
const idsOf = ({
  pieces,
  machines,
  stores,
  tanks = [],
  overhead = [],
}: FactoryLayout) =>
  [...pieces, ...machines, ...stores, ...tanks, ...overhead].map(
    ({ id }) => id,
  );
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
      if (budget?.station)
        return `This needs ${load} kW and the station has ${free} kW left. Open “Build on this station” to add power generation.`;
      return `Not enough power: ${it} ${needs} ${load} kW, and there are ${free} kW left. Put in a reactor first.`;
    }
    if (spare && spare.heatKw < 0) {
      if (budget?.station) {
        const missing = -spare.heatKw;
        const equipment =
          budget.station.radiatorKw >= missing
            ? "a coolant pump"
            : budget.station.pumpKw >= missing
              ? "a radiator"
              : "a coolant pump and a radiator";
        return `The station needs ${Math.ceil(missing)} kW more cooling. Open “Build on this station” to add ${equipment}.`;
      }
      return `Not enough cooling: with ${it === "it" ? "it" : "them"} there is ${Math.ceil(-spare.heatKw)} kW more heat than can be carried away. Put in a ${budget?.pumpShort ? "coolant pump" : "radiator"} first.`;
    }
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
    const { facility, size } = BUILD_MACHINES[kind];
    const { widthM, depthM } = machineLayout(facility, size);
    // A turn through 180 degrees changes which wall the inlets face.
    for (const turns of [0, 1, 2, 3] as const) {
      const [firstX, firstY] = snapFixture(
        kind,
        turns,
        [bounds.x0, bounds.y0],
        bounds,
      );
      const [w, d] = turns % 2 ? [depthM, widthM] : [widthM, depthM];
      for (let x = firstX; x + w / 2 <= bounds.x1; x++)
        for (let y = firstY; y + d / 2 <= bounds.y1; y++) {
          const edit: BuildEdit = { do: kind, x, y, turns };
          if (typeof apply(planned, edit, () => "new") === "string") continue;
          if (!draft([...edits, edit]).problem) return undefined;
        }
    }
    return {
      what: "room",
      text: `No room for it here: it needs ${widthM} × ${depthM} m and a way to walk up to it.`,
    };
  }
  /** Leave a usable intake even if the player builds the machine first. Lanes
   * share feeds. A belt or tank already snapped to the inlet also counts. */
  function intakeProblem(
    layout: FactoryLayout,
    index: FloorIndex,
    m: MachineSpot,
  ) {
    const free = (x: number, y: number) =>
      x >= bounds.x0 &&
      y >= bounds.y0 &&
      x < bounds.x1 &&
      y < bounds.y1 &&
      !index.walkway(x, y) &&
      !why.get(cellKey({ x, y }))?.high;
    const belts = machinePorts(m)!.filter((p) => {
      if (p.direction !== "in") return false;
      const [dx, dy] = HEADINGS[p.heading];
      const x = (p.fx + dx - 1) / 2,
        y = (p.fy + dy - 1) / 2;
      return (
        index.mate(p)?.ownerKind === "piece" ||
        (free(x, y) && !index.block(x, y) && !index.piece(x, y, 0))
      );
    }).length;
    const tank = () =>
      layout.tanks?.some((t) => t.machine === m.id) ||
      freeInlets(layout).some(
        ({ machine, lane, x, y }) =>
          machine === m.id &&
          free(x, y) &&
          !checkTank(layout, { id: "new", machine, lane }).length,
      );
    // A refinery can start with just water or just ore. Resin and plants
    // always need a liquid. Ship parts need at least two different solids.
    if (m.facility === "chemical_refinery" && tank()) return;
    if (
      [
        "polymer_plant",
        "composite_fabricator",
        "biotech_vat",
        "fabricator_sm",
      ].includes(m.facility) &&
      !tank()
    )
      return "Turn the machine or leave a free tile for a tank at a pipe inlet.";
    if (m.facility === "polymer_plant") return;
    if (["fabricator_md", "fabricator_lg"].includes(m.facility) && belts < 2)
      return "Leave room for two belts at the inlets of this fabricator.";
    if (!belts)
      return "Turn the machine or leave a free tile for an input belt.";
  }
  /** What is only wrong with all pieces in place. */
  function together({ layout, added, access }: BuildDraft): string | undefined {
    const index = new FloorIndex(layout);
    const [wrong] = index.problems();
    if (wrong) return wrong.message;
    const fixed = ({ kind }: { kind: BuildKind }) =>
      isMachineKind(kind) || kind === "crate" || kind === "tank";
    if (added.some(({ kind }) => isMachineKind(kind))) {
      const short = shipProblem(layout, added);
      if (short) return short;
      for (const m of layout.machines) {
        if (m.size === "sm" || !added.some((a) => a.id === m.id)) continue;
        const blocked = intakeProblem(layout, index, m);
        if (blocked) return blocked;
      }
    }
    const belts = [layout, ...elsewhere].reduce(
      (n, { pieces }) => n + pieces.length,
      0,
    );
    if (!added.every(fixed) && belts > BUILD_LIMITS.belts)
      return `A ship may have ${BUILD_LIMITS.belts} belts.`;
    const stairways = walksOf(layout);
    if (layout.overhead?.length) {
      const floor = lineBoxes({ ...layout, overhead: [] });
      const reserved: Box[] = [];
      for (const a of layout.overhead) {
        const crane = "kind" in a;
        const parts = [footprint(a), ...(!crane ? a.floors.map(box) : [])];
        for (const part of parts) {
          const b = toShip(part);
          if (!inBox(room, b.x0, b.y0) || !inBox(room, b.x1, b.y1))
            return "This needs more room inside the hall.";
          if (
            room.fixedWalk?.some((other) => overlap(b, other)) ||
            reserved.some((other) => overlap(part, other))
          )
            return "Keep crane rails, legs and stairs clear of the walkway and other cranes.";
        }
        reserved.push(...parts);
        const feet = supports(a);
        if (!crane) feet.push(footprint(a));
        for (const foot of feet) {
          const b = toShip(foot);
          if (byDoor(b)) return "This would block a door.";
          if (
            floor.some((other) => overlap(foot, other)) ||
            !clear(b) ||
            things.some((other) => overlap(b, other))
          )
            return "Leave the stairs and legs clear of machines, belts and cargo.";
          if (
            added.some((p) => p.id === a.id) &&
            people.some(([x, y]) => gapTo(b, x, y) < BODY_M)
          )
            return "Someone is standing there.";
        }
      }
      if (added.some((p) => isOverhead(p.kind))) {
        if (!room.tall)
          return "The ceiling is too low. Use a tall hold or station cargo hall.";
        if ((left(layout)?.powerKw ?? 0) < 0)
          return "Not enough power for another crane.";
      }
    }
    const spots = walk(
      [
        ...lineBoxes(layout),
        ...stairways.map((g) => box(g.stairs[0]!.rect)),
      ].map(toShip),
    );
    for (const g of stairways) {
      const b = toShip(footprint(g));
      if (
        !spots.some(
          ([x, y]) =>
            inBox(b, x, y) &&
            gapTo(toShip(box(g.stairs[0]!.rect)), x, y) >= BODY_M,
        )
      )
        return "Leave a clear way to the foot of the stairs.";
    }
    if (
      layout.overhead?.length &&
      people.some(
        ([x, y]) =>
          inBox(room, x, y) &&
          before.some(([u, v]) => Math.hypot(x - u, y - v) < 0.5) &&
          !spots.some(([u, v]) => Math.hypot(x - u, y - v) < 0.5),
      )
    )
      return "Someone would be shut in.";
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
    if (edit.do === "unmount") {
      const old = overheadAt(layout, edit.x, edit.y);
      if (!old) return "Choose a walkway or crane.";
      return { ...layout, overhead: layout.overhead!.filter((a) => a !== old) };
    }
    if (isOverhead(edit.do) && "turns" in edit && "x" in edit)
      return {
        ...layout,
        overhead: [
          ...(layout.overhead ?? []),
          assembly(edit.do, newId(), edit.x, edit.y, edit.turns),
        ],
      };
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
        return "Place the tank at a pipe inlet of a medium or larger machine.";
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
    if (isOverhead(edit.do)) return "Choose a crane or walkway.";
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
  const { widthM, depthM, lanes } =
    kind === "crate"
      ? STORE
      : machineLayout(BUILD_MACHINES[kind].facility, BUILD_MACHINES[kind].size);
  // Solid ports sit on tile edges, halfway along each tile. Even lane
  // spacing puts the centre half a tile off the bounding box's grid.
  const offset = kind !== "crate" && (depthM / lanes) % 2 === 0 ? 0.5 : 0;
  const [a, b] =
    turns % 2
      ? [depthM / 2 + offset, widthM / 2]
      : [widthM / 2, depthM / 2 + offset];
  const snap = (v: number, half: number, lo: number, hi: number) => {
    // On a tie keep the previous low-coordinate choice, away from the upper wall.
    const at = Math.ceil(v - half - 0.5) + half;
    return hi - lo >= 2 * half
      ? Math.max(lo + half, Math.min(hi - half, at))
      : at;
  };
  return [
    snap(x, a, room?.x0 ?? -Infinity, room?.x1 ?? Infinity),
    snap(y, b, room?.y0 ?? -Infinity, room?.y1 ?? Infinity),
  ];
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
