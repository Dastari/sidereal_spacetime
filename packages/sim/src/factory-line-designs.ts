/** Production lines that an operator can set up (#565), each for one room of a
 * station plan or one kind of ship. */
import {
  BELT_Z_M,
  MACHINE_HEIGHT_M,
  MAX_LEVEL,
  PIECE_POWER_KW,
  STORE,
  TANK,
  type PieceLook,
} from "@sidereal/content/conveyor";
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
  surfaceM,
  undersideM,
  type FactoryLayout,
} from "./conveyor-layout";
import { emptyLayout, fixtures, lay } from "./factory-floor-demo";
import { beamHeightBand, type BeamObject } from "./prefab-beam";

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

/** Maximum planar distance (m) from a penetrating ship hull impact to a machine footprint edge. */
export const HULL_IMPACT_MACHINE_RADIUS_M = 3.5;

export interface HullImpactMachineHit {
  machineId: string;
  distanceM: number;
  damage: number;
}

/**
 * Determine which machines on a ship-board factory line are hit by a
 * penetrating hull strike at ship-local `impact` (`[x, y]` in metres), with
 * linear distance falloff from each machine's footprint edge (#422).
 */
export function hullImpactMachineHits(
  layout: Pick<FactoryLayout, "machines">,
  lineOrigin: StationPoint,
  impact: StationPoint,
  penetrationDamage: number,
  radiusM: number = HULL_IMPACT_MACHINE_RADIUS_M,
): HullImpactMachineHit[] {
  if (
    !(penetrationDamage > 0) ||
    !Number.isFinite(penetrationDamage) ||
    !(radiusM > 0) ||
    !Number.isFinite(radiusM) ||
    !Number.isFinite(impact[0]) ||
    !Number.isFinite(impact[1]) ||
    !layout.machines.length
  ) {
    return [];
  }
  const rel: StationPoint = [
    impact[0] - lineOrigin[0],
    impact[1] - lineOrigin[1],
  ];
  const hits: HullImpactMachineHit[] = [];
  for (const machine of layout.machines) {
    const distanceM = machineGapM(layout, machine.id, rel);
    if (!(distanceM < radiusM)) continue;
    const damage = Math.round(penetrationDamage * (1 - distanceM / radiusM));
    if (damage > 0) hits.push({ machineId: machine.id, distanceM, damage });
  }
  hits.sort(
    (a, b) =>
      a.distanceM - b.distanceM || a.machineId.localeCompare(b.machineId),
  );
  return hits;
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
/** Top of each model above its belt surface; a lift's is that of its upper end. */
const LOOK_TOP_M: Record<PieceLook, number> = {
  straight: 0.09,
  "corner-left": 0.09,
  "corner-right": 0.09,
  "end-stop": 0.23,
  bridge: 0.26,
  "feed-in": 0.58,
  "feed-out": 0.58,
  splitter: 0.12,
  merger: 0.12,
  sorter: 0.62,
  buffer: 0.64,
  "ramp-up": 0.98,
  "ramp-down": 0.98,
  "lift-up": 0.59,
  "lift-down": 0.59,
};
/** The lower half of a ramp is this much lower than the upper one. */
const RAMP_HALF_M = 0.45;
const cm = (m: number) => Math.round(m * 100) / 100;
/** The top of a plain belt on the deck with nothing above it. Hoods at the ports of machines
 * and crates, ramps, lifts and junctions stay closed. */
function openBelt(floor: FloorIndex, p: FactoryLayout["pieces"][number]) {
  if (p.level) return undefined;
  for (let level = 1; level <= MAX_LEVEL; level++)
    if (floor.piece(p.x, p.y, level)) return undefined;
  const look = floor.look(p);
  return look === "end-stop" || look === "straight" || look.startsWith("corner")
    ? cm(BELT_Z_M + LOOK_TOP_M[look])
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
  tankCells(layout).forEach((c) => add(c));
  const boxes = [...cells].flatMap(([topM, own]) =>
    boxesOf(own).map((b) => (topM === undefined ? b : { ...b, topM })),
  );
  boxes.push(...layout.machines.map(machineBox));
  return boxes;
}
/** A machine stands half a metre into its outer rows and leaves the rest free. */
function machineBox(m: FactoryLayout["machines"][number]): Box {
  const { widthM, depthM } = machineLayout(m.facility, m.size);
  const [w, d] = m.turns % 2 ? [depthM, widthM] : [widthM, depthM];
  return {
    x0: m.x - w / 2,
    y0: m.y - d / 2,
    x1: m.x + w / 2,
    y1: m.y + d / 2,
  };
}
/** What of a line stops a shot, each part between its real heights above the floor. Apart from
 * the obstacles, so that walking stays as cheap as it is. */
export const FACTORY_MACHINE_BEAM_MARKER = ":machine:";

export const factoryMachineBeamId = (lineId: string, machineId: string) =>
  `factory:${lineId}${FACTORY_MACHINE_BEAM_MARKER}${machineId}`;

export function parseFactoryMachineBeamId(
  targetId: string,
): { lineId: string; machineId: string } | undefined {
  if (!targetId.startsWith("factory:")) return undefined;
  const rest = targetId.slice("factory:".length);
  const sep = rest.lastIndexOf(FACTORY_MACHINE_BEAM_MARKER);
  if (sep <= 0 || sep >= rest.length - FACTORY_MACHINE_BEAM_MARKER.length)
    return undefined;
  return {
    lineId: rest.slice(0, sep),
    machineId: rest.slice(sep + FACTORY_MACHINE_BEAM_MARKER.length),
  };
}

export function lineBeamObjects(
  lineId: string,
  layout: FactoryLayout,
  [x, y]: StationPoint,
): BeamObject[] {
  const out: BeamObject[] = [];
  const add = (
    design: string,
    lowM: number,
    topM: number,
    boxes: Box[],
    id?: string,
  ) => {
    for (const { x0, y0, x1, y1 } of boxes)
      out.push({
        id: id ?? `factory:${lineId}:beam-${out.length}`,
        design,
        polygon: [
          [x + x0, y + y0],
          [x + x1, y + y0],
          [x + x1, y + y1],
          [x + x0, y + y1],
        ],
        z: beamHeightBand(topM, lowM),
      });
  };
  const floor = new FloorIndex(layout);
  const belts = new Map<
    string,
    { lowM: number; topM: number; cells: { x: number; y: number }[] }
  >();
  for (const p of layout.pieces) {
    const look = floor.look(p),
      cells = pieceCells(p),
      ramp = look === "ramp-up" || look === "ramp-down",
      last = look.startsWith("lift")
        ? Math.max(...cells.map(({ level }) => level))
        : p.level;
    // A piece on the deck stands on its legs, a raised one hangs.
    const lowM = p.level ? undersideM(p.level) : 0;
    cells.forEach((cell, i) => {
      if (cell.level !== p.level) return;
      const upper = (look === "ramp-up") === i >= cells.length / 2;
      const topM = cm(
        surfaceM(last) + LOOK_TOP_M[look] - (ramp && !upper ? RAMP_HALF_M : 0),
      );
      const key = `${lowM}:${topM}`,
        known = belts.get(key);
      if (known) known.cells.push(cell);
      else belts.set(key, { lowM, topM, cells: [cell] });
    });
  }
  for (const { lowM, topM, cells } of belts.values())
    add("machine", lowM, topM, boxesOf(cells));
  add("crate", 0, STORE.heightM, boxesOf(layout.stores.flatMap(storeCells)));
  add("machine", 0, TANK.heightM, boxesOf(tankCells(layout)));
  for (const m of layout.machines)
    add(
      "machine",
      0,
      MACHINE_HEIGHT_M[m.facility],
      [machineBox(m)],
      factoryMachineBeamId(lineId, m.id),
    );
  return out;
}
function tankCells(layout: FactoryLayout) {
  return (layout.tanks ?? []).flatMap((t) => {
    const machine = layout.machines.find((m) => m.id === t.machine);
    return (machine && tankPort(machine, t.lane)) || [];
  });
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
