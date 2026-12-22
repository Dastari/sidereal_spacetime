/** Production lines that an operator can set up (#565). A design names its room;
 * the place in it is in metres of the wing, like everything in a station plan. */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { DeckObstacle } from "./construction-collision";
import {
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
  /** Who may take goods: a transfer policy of a station container. */
  policy: "read_only" | "staff_only" | "free";
};
export type LineDesign = {
  id: string;
  name: string;
  planId: string;
  room: string;
  /** Corner of the layout, in metres of the wing. */
  origin: StationPoint;
  layout: FactoryLayout;
  /** What each machine makes. */
  orders: Record<string, string>;
  crates: LineCrate[];
};
/** Cells and weight of a crate. One container may hold 128 items at most. */
export const LINE_CRATE = { width: 12, height: 10, maxMassKg: 1200 } as const;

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
export const LINE_DESIGNS: readonly LineDesign[] = [
  {
    id: "keystone-iron",
    name: "Iron line",
    planId: "keystone",
    room: "factory",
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
        policy: "read_only",
      },
      {
        store: "goods",
        name: "Ingot crate",
        access: [18, 5.5],
        policy: "staff_only",
      },
    ],
  },
];
export const lineDesign = (id: string) =>
  LINE_DESIGNS.find((design) => design.id === id);

/** Head room of a person under a belt. */
const HEAD_M = 1.9;
type Box = { x0: number; y0: number; x1: number; y1: number };
/** The floor a line takes up, as few boxes. People pass under a high belt. */
export function lineBoxes(layout: FactoryLayout): Box[] {
  const rows = new Map<number, Set<number>>();
  const add = ({ x, y }: { x: number; y: number }) => {
    if (!rows.has(y)) rows.set(y, new Set());
    rows.get(y)!.add(x);
  };
  for (const p of layout.pieces)
    for (const c of pieceCells(p)) if (undersideM(c.level) < HEAD_M) add(c);
  for (const m of layout.machines) machineCells(m).forEach(add);
  for (const s of layout.stores) storeCells(s).forEach(add);
  for (const t of layout.tanks ?? []) {
    const machine = layout.machines.find((m) => m.id === t.machine);
    const port = machine && tankPort(machine, t.lane);
    if (port) add(port);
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
/** The same floor as collision, in metres of the place the line stands in. */
export const lineObstacles = (
  lineId: string,
  layout: FactoryLayout,
  [x, y]: StationPoint,
): DeckObstacle[] =>
  lineBoxes(layout).map(({ x0, y0, x1, y1 }, i) => ({
    id: `factory:${lineId}:${i}`,
    definitionId: "factory",
    vertices: [
      [x + x0, y + y0],
      [x + x1, y + y0],
      [x + x1, y + y1],
      [x + x0, y + y1],
    ],
  }));
