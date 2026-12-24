/** Production lines that an operator can set up (#565), each for one room of a
 * station plan or one kind of ship. */
import { MAX_LEVEL, PIECE_POWER_KW } from "@sidereal/content/conveyor";
import { machineLayout } from "@sidereal/content/factory";
import { FACILITIES } from "@sidereal/content/industry-core";
import type { StationPoint } from "@sidereal/content/station-plan";
import type {
  DeckCollisionFrame,
  DeckObstacle,
} from "./construction-collision";
import {
  FloorIndex,
  machineCells,
  pieceCells,
  storeCells,
  tankPort,
  undersideM,
  type FactoryLayout,
} from "./conveyor-layout";
import { emptyLayout, fixtures, lay } from "./factory-floor-demo";

export type LineCrate = {
  /** The store of the layout that this crate stands in. */
  store: string;
  name: string;
  /** Products each outlet of the crate gives to its belt. None: goods go in. */
  lanes?: string[][];
  /** Where a person stands to open it, in metres of the layout. */
  access: StationPoint;
  /** On a station, who may take goods: a transfer policy of its container. On a
   * ship its owner and crew with cargo access may, as with every crate. */
  policy?: "read_only" | "staff_only" | "free";
};
export type LineDesign = {
  id: string;
  name: string;
  /** Where it fits. In a station plan the origin is in metres of the wing, in a
   * ship in metres of the ship. */
  place: { planId: string; room: string } | { prefabId: string };
  /** Corner of the layout. */
  origin: StationPoint;
  layout: FactoryLayout;
  /** What each machine makes. */
  orders: Record<string, string>;
  crates: LineCrate[];
};
/** Cells and weight of a crate. One container may hold 128 items at most. */
export const LINE_CRATE = { width: 12, height: 10, maxMassKg: 1200 } as const;
/** An empty crate, aboard a ship that has to push it. */
export const LINE_CRATE_TARE_KG = 180;

function ironLayout() {
  let f = emptyLayout(21, 9);
  f.stores = [
    { id: "ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 18, y: 4, turns: 0 },
  ];
  f.machines = [
    {
      id: "smelter",
      facility: "smelter",
      size: "md",
      x: 9.5,
      y: 4.5,
      turns: 0,
    },
  ];
  fixtures(f);
  f = lay(f, "ore", [3, 3], [7, 3]);
  f = lay(f, "goods", [11, 3], [16, 3]);
  return f;
}
/** Crate, belt, small smelter, belt, crate: along the port cargo wing of the
 * Bastion, forward to its door. The aisle beside it stays free. */
function holdLayout() {
  let f = emptyLayout(4, 12);
  f.stores = [
    { id: "ore", x: 2, y: 2, turns: 1 },
    { id: "goods", x: 2, y: 11, turns: 1 },
  ];
  f.machines = [
    {
      id: "smelter",
      facility: "smelter",
      size: "sm",
      x: 1.5,
      y: 6.5,
      turns: 1,
    },
  ];
  fixtures(f);
  f = lay(f, "ore", [1, 3], [1, 4]);
  f = lay(f, "goods", [1, 8], [1, 9]);
  return f;
}
export const LINE_DESIGNS: readonly LineDesign[] = [
  {
    id: "keystone-iron",
    name: "Iron line",
    place: { planId: "keystone", room: "factory" },
    // Beside the way in from Belt Street, clear of the goods hoists and the furniture.
    origin: [126, 57],
    layout: ironLayout(),
    orders: { smelter: "iron-ingot" },
    crates: [
      {
        store: "ore",
        name: "Ore crate",
        lanes: [["iron-ore"], ["iron-ore"]],
        access: [2, 5.5],
        policy: "staff_only",
      },
      {
        store: "goods",
        name: "Ingot crate",
        access: [18, 5.5],
        policy: "staff_only",
      },
    ],
  },
  {
    id: "bastion-iron",
    name: "Iron line",
    place: { prefabId: "fed.l.bastion" },
    // Aft end of the port cargo wing: x runs inboard, y runs forward.
    origin: [-10, -12],
    layout: holdLayout(),
    orders: { smelter: "iron-ingot" },
    crates: [
      {
        store: "ore",
        name: "Ore crate",
        lanes: [["iron-ore"], ["iron-ore"]],
        access: [2.5, 3.5],
      },
      { store: "goods", name: "Ingot crate", access: [2, 12.5] },
    ],
  },
];
export const lineDesign = (id: string) =>
  LINE_DESIGNS.find((design) => design.id === id);

/** Power a line draws while it runs. */
export const lineLoadKw = ({ machines, pieces }: FactoryLayout) =>
  machines.reduce((sum, m) => sum + FACILITIES[m.facility][0], 0) +
  pieces.reduce((sum, p) => sum + PIECE_POWER_KW[p.kind], 0);

/** Empty weight of what stands there without its crates, which weigh
 * `LINE_CRATE_TARE_KG` each with their goods. */
const MACHINE_KG = { sm: 300, md: 1600, lg: 5000, xl: 14_000 } as const;
const PIECE_KG = 35;
/** The weight of the machines and belts of a line, and its middle in the metres
 * of the layout. */
export function lineMass({ machines, pieces }: FactoryLayout) {
  let [massKg, x, y] = [0, 0, 0];
  const add = (kg: number, px: number, py: number) => {
    massKg += kg;
    x += kg * px;
    y += kg * py;
  };
  for (const m of machines) add(MACHINE_KG[m.size], m.x, m.y);
  for (const p of pieces) add(PIECE_KG, p.x + 0.5, p.y + 0.5);
  return massKg && { massKg, x: x / massKg, y: y / massKg };
}

/** How far somebody stands from a machine, in the metres of the layout. */
export function machineGapM(
  { machines }: Pick<FactoryLayout, "machines">,
  machineId: string,
  [x, y]: StationPoint,
): number {
  const machine = machines.find(({ id }) => id === machineId);
  if (!machine) return Infinity;
  const cells = machineCells(machine);
  const gap = (at: number, all: number[]) =>
    Math.max(Math.min(...all) - at, 0, at - Math.max(...all) - 1);
  return Math.hypot(
    gap(
      x,
      cells.map((c) => c.x),
    ),
    gap(
      y,
      cells.map((c) => c.y),
    ),
  );
}

/** Head room of a person under a belt. */
const HEAD_M = 1.9;
type Box = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Set for a belt that one can go over. */
  topM?: number;
};
/** Rails of a belt on the deck, and the bar at its end. */
const RAIL_TOP_M = 0.65;
const STOP_TOP_M = 0.79;
/** The top of a plain belt on the deck with nothing above it. Hoods at the ports of machines
 * and crates, ramps, lifts and junctions stay closed. */
function openBelt(floor: FloorIndex, p: FactoryLayout["pieces"][number]) {
  if (p.level) return undefined;
  for (let level = 1; level <= MAX_LEVEL; level++)
    if (floor.piece(p.x, p.y, level)) return undefined;
  const look = floor.look(p);
  if (look === "end-stop") return STOP_TOP_M;
  return look === "straight" || look.startsWith("corner")
    ? RAIL_TOP_M
    : undefined;
}
/** Whole cells as few boxes. */
function boxesOf(cells: readonly { x: number; y: number }[]): Box[] {
  const rows = new Map<number, Set<number>>();
  for (const { x, y } of cells) {
    if (!rows.has(y)) rows.set(y, new Set());
    rows.get(y)!.add(x);
  }
  const boxes: Box[] = [];
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const cells = [...rows.get(y)!].sort((a, b) => a - b);
    for (let i = 0; i < cells.length;) {
      const x0 = cells[i];
      let x1 = x0;
      while (i < cells.length && cells[i] === x1) (x1++, i++);
      const above = boxes.find((b) => b.y1 === y && b.x0 === x0 && b.x1 === x1);
      if (above) above.y1++;
      else boxes.push({ x0, y0: y, x1, y1: y + 1 });
    }
  }
  return boxes;
}
/** The floor a line takes up, as few boxes. People pass under a high belt. */
export function lineBoxes(layout: FactoryLayout): Box[] {
  const floor = new FloorIndex(layout);
  const cells = new Map<number | undefined, { x: number; y: number }[]>();
  const add = (cell: { x: number; y: number }, topM?: number) => {
    const known = cells.get(topM);
    if (known) known.push(cell);
    else cells.set(topM, [cell]);
  };
  for (const p of layout.pieces) {
    const topM = openBelt(floor, p);
    for (const c of pieceCells(p))
      if (undersideM(c.level) < HEAD_M) add(c, topM);
  }
  for (const s of layout.stores) storeCells(s).forEach((c) => add(c));
  for (const t of layout.tanks ?? []) {
    const machine = layout.machines.find((m) => m.id === t.machine);
    const port = machine && tankPort(machine, t.lane);
    if (port) add(port);
  }
  const boxes = [...cells].flatMap(([topM, own]) =>
    boxesOf(own).map((b) => (topM === undefined ? b : { ...b, topM })),
  );
  // A machine stands half a metre into its outer rows and leaves the rest free.
  for (const m of layout.machines) {
    const { widthM, depthM } = machineLayout(m.facility, m.size);
    const [w, d] = m.turns % 2 ? [depthM, widthM] : [widthM, depthM];
    boxes.push({
      x0: m.x - w / 2,
      y0: m.y - d / 2,
      x1: m.x + w / 2,
      y1: m.y + d / 2,
    });
  }
  return boxes;
}
/** The same floor as collision, in metres of the place the line stands in. */
export const lineObstacles = (
  lineId: string,
  layout: FactoryLayout,
  [x, y]: StationPoint,
): DeckObstacle[] =>
  lineBoxes(layout).map(({ x0, y0, x1, y1, topM }, i) => ({
    id: `factory:${lineId}:${i}`,
    definitionId: "factory",
    vertices: [
      [x + x0, y + y0],
      [x + x1, y + y0],
      [x + x1, y + y1],
      [x + x0, y + y1],
    ],
    ...(topM !== undefined && { topM, runs: true as const }),
  }));

/** A walking frame with the lines on that deck as solid things. */
export const withLines = (
  frame: DeckCollisionFrame,
  lines: readonly DeckObstacle[],
): DeckCollisionFrame =>
  lines.length
    ? {
        ...frame,
        obstacles: [...frame.obstacles, ...lines],
        segments: [
          ...frame.segments,
          ...lines.flatMap((o) =>
            o.vertices.map((a, i) => ({
              id: `${o.id}:${i}`,
              a,
              b: o.vertices[(i + 1) % o.vertices.length]!,
              halfWidthM: 0,
            })),
          ),
        ],
      }
    : frame;
