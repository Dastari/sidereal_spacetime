/** Snapping rules for conveyor pieces, machines and stock bins (#469). Pure and
 * deterministic: the same rules drive the ghost preview, the local test factory
 * and, later, a server reducer that validates a build request.
 *
 * Belts connect only where an outlet and an inlet share one cell edge, face each
 * other and stand on the same level. A belt passing above never connects. */
import {
  BELT_UNDER_M,
  BELT_Z_M,
  HEADINGS,
  LEVEL_M,
  LOAD_CLEAR_M,
  MACHINE_HEIGHT_M,
  MAX_LEVEL,
  MAX_SPAN,
  pieceShape,
  STORE,
  TANK,
  turn,
  WALK_CLEAR_M,
  type Heading,
  type PieceKind,
  type PieceLook,
  type PieceShape,
} from "@sidereal/content/conveyor";
import { machineLayout, type MachineSize } from "@sidereal/content/factory";
import type { Technology } from "@sidereal/content/technology";
import type { Facility } from "@sidereal/content/industry-core";
import { placedPort } from "./factory-connections";

export type Cell = { x: number; y: number; level: number };
export type ConveyorPiece = Cell & {
  id: string;
  kind: PieceKind;
  turns: Heading;
  /** Levels climbed by a lift. */
  rise?: number;
  /** Sorter: these products leave to the side. */
  filter?: string[];
  /** Sorter: hold a load until its own exit is free, or let it pass on. By
   * default a sorter on a loop sends it round again, so the loop cannot lock. */
  overflow?: "wait" | "pass";
};
export type MachineSpot = {
  /** Server-authored workshop technology. Older layouts have ordinary tooling. */
  technology?: Technology;
  id: string;
  facility: Facility;
  size: MachineSize;
  x: number;
  y: number;
  turns: Heading;
};
export type StoreSpot = { id: string; x: number; y: number; turns: Heading };
/** A liquid tank stands at a pipe inlet of its machine and feeds it by a short
 * pipe. Liquids never ride a belt. Each lane of the machine has one inlet. */
export type TankSpot = { id: string; machine: string; lane?: number };
/** A wall on the edge of cell x,y that faces `side`. */
export type WallEdge = { x: number; y: number; side: Heading };
export type FactoryLayout = {
  overhead?: import("./factory-overhead").Assembly[];
  bounds: { x0: number; y0: number; x1: number; y1: number };
  ceilingM: number;
  pieces: ConveyorPiece[];
  machines: MachineSpot[];
  stores: StoreSpot[];
  tanks?: TankSpot[];
  walls: WallEdge[];
  /** Walkways: belts may only cross these above head height. */
  walkways: { x: number; y: number }[];
  /** While somebody builds: cells where other things stand. Never saved. */
  taken?: { x: number; y: number }[];
};

export type FloorPort = {
  owner: string;
  ownerKind: "piece" | "machine" | "store";
  name: string;
  direction: "in" | "out";
  /** Middle of the shared cell edge, in half metres. */
  fx: number;
  fy: number;
  level: number;
  /** Outward heading. */
  heading: Heading;
};

export const PROBLEMS = {
  bounds: "Outside the factory floor.",
  level: "Belts can only be stacked four levels high.",
  occupied: "Another belt is already here on this level.",
  machine: "A machine or crate is in the way.",
  ceiling: "The ceiling is too low for a load at this height.",
  taken: "Something stands here.",
  walkway: "People walk here. Cross it above head height.",
  wall: "A wall is in the way.",
  support: "This piece needs a floor support, and the space below is taken.",
  span: "Too long without a support. Leave a gap below at least every fifth metre.",
  anchor: "A bridge must join a belt that stands on this level.",
  overlap: "Another machine or crate stands there.",
  grid: "The ports of this machine miss the belt grid. Move it by half a metre.",
  "too-many": "Too many belts meet here. Use a splitter, a merger or a sorter.",
  "no-inlet": "Nothing here can take another belt.",
  "no-outlet": "Nothing here can feed another belt.",
  fluid: "Fluids and gases need pipes, not belts.",
  route: "No route fits. Turn the machine, or draw the belt to another side.",
} as const;
export type ProblemCode = keyof typeof PROBLEMS;
export type Problem = {
  code: ProblemCode;
  message: string;
  at?: Cell;
  other?: string;
};
const problem = (code: ProblemCode, at?: Cell, other?: string): Problem => ({
  code,
  message: PROBLEMS[code],
  ...(at && { at: { x: at.x, y: at.y, level: at.level } }),
  ...(other !== undefined && { other }),
});

export const surfaceM = (level: number) => BELT_Z_M + level * LEVEL_M;
export const undersideM = (level: number) => surfaceM(level) - BELT_UNDER_M;
const key = (x: number, y: number, level: number) => x + "," + y + "," + level;
const spot = (x: number, y: number) => x + "," + y;
const faceKey = (p: FloorPort) => p.fx + "," + p.fy + "," + p.level;

export const shapeOf = (p: Pick<ConveyorPiece, "kind" | "rise">): PieceShape =>
  pieceShape(p.kind, p.rise ?? 1);
/** Cells and levels reserved by a piece. */
export function pieceCells(p: ConveyorPiece): Cell[] {
  const shape = shapeOf(p);
  const [dx, dy] = HEADINGS[p.turns];
  const out: Cell[] = [];
  for (let c = 0; c < shape.cells; c++)
    for (let l = 0; l < shape.levels; l++)
      out.push({ x: p.x + dx * c, y: p.y + dy * c, level: p.level + l });
  return out;
}
export function piecePorts(p: ConveyorPiece): FloorPort[] {
  const [dx, dy] = HEADINGS[p.turns];
  return shapeOf(p).ports.map((s) => {
    const heading = turn(s.heading, p.turns);
    const [nx, ny] = HEADINGS[heading];
    return {
      owner: p.id,
      ownerKind: "piece",
      name: s.name,
      direction: s.direction,
      fx: 2 * (p.x + dx * s.cell) + 1 + nx,
      fy: 2 * (p.y + dy * s.cell) + 1 + ny,
      level: p.level + s.level,
      heading,
    };
  });
}
/** Belt ports of a placed machine, or undefined when they miss the grid. */
export function machinePorts(m: MachineSpot): FloorPort[] | undefined {
  const out: FloorPort[] = [];
  for (const p of machineLayout(m.facility, m.size).ports) {
    if (p.kind !== "solid") continue;
    const q = placedPort(p, m.x, m.y, 0, m.turns);
    const fx = q.position[0] * 2,
      fy = q.position[1] * 2;
    const heading = HEADINGS.findIndex(
      ([x, y]) => x === q.normal[0] && y === q.normal[1],
    ) as Heading;
    // The port must sit in the middle of a cell edge at belt height.
    const along = heading % 2 ? fx : fy,
      across = heading % 2 ? fy : fx;
    if (
      !Number.isInteger(along) ||
      !Number.isInteger(across) ||
      along % 2 === 0 ||
      across % 2 !== 0 ||
      q.position[2] !== BELT_Z_M
    )
      return;
    out.push({
      owner: m.id,
      ownerKind: "machine",
      name: p.name,
      direction: p.direction,
      fx,
      fy,
      level: 0,
      heading,
    });
  }
  return out;
}
export function storePorts(s: StoreSpot): FloorPort[] {
  const out: FloorPort[] = [];
  for (const direction of ["in", "out"] as const)
    for (let lane = 0; lane < STORE.lanes; lane++) {
      const heading = turn(direction === "in" ? 2 : 0, s.turns);
      const [nx, ny] = HEADINGS[heading];
      const [lx, ly] = HEADINGS[turn(1, s.turns)];
      const side = lane - (STORE.lanes - 1) / 2;
      out.push({
        owner: s.id,
        ownerKind: "store",
        name: direction + (lane ? "_" + (lane + 1) : ""),
        direction,
        fx: 2 * (s.x + nx + lx * side),
        fy: 2 * (s.y + ny + ly * side),
        level: 0,
        heading,
      });
    }
  return out;
}

type Block = {
  id: string;
  kind: "machine" | "store" | "tank";
  heightM: number;
};
function footprint(
  x: number,
  y: number,
  widthM: number,
  depthM: number,
  turns: Heading,
) {
  const [w, d] = turns % 2 ? [depthM, widthM] : [widthM, depthM];
  const cells: { x: number; y: number }[] = [];
  for (let i = Math.floor(x - w / 2); i < Math.ceil(x + w / 2); i++)
    for (let j = Math.floor(y - d / 2); j < Math.ceil(y + d / 2); j++)
      cells.push({ x: i, y: j });
  return cells;
}
export function machineCells(m: MachineSpot) {
  const { widthM, depthM } = machineLayout(m.facility, m.size);
  return footprint(m.x, m.y, widthM, depthM, m.turns);
}
export const storeCells = (s: StoreSpot) =>
  footprint(s.x, s.y, STORE.widthM, STORE.depthM, s.turns);

/** The fluid inlet a tank feeds: its place, and the free cell outside it. */
export function tankPort(m: MachineSpot, lane = 0) {
  const port = machineLayout(m.facility, m.size).ports.filter(
    (p) => p.kind === "fluid" && p.direction === "in",
  )[lane];
  if (!port) return;
  const { position, normal } = placedPort(port, m.x, m.y, 0, m.turns);
  const [x, y] = [0, 1].map((i) => Math.floor(position[i] + normal[i] * 0.5));
  return { x, y, position, normal };
}

/** The floor under the tanks of a line. */
export function tankCells(layout: FactoryLayout) {
  return (layout.tanks ?? []).flatMap((t) => {
    const machine = layout.machines.find((m) => m.id === t.machine);
    return (machine && tankPort(machine, t.lane)) || [];
  });
}

/** Everything looked up while snapping. Rebuild after a layout change. */
export class FloorIndex {
  readonly pieces = new Map<string, ConveyorPiece>();
  private readonly at = new Map<string, ConveyorPiece>();
  private readonly blocks = new Map<string, Block>();
  private readonly walls = new Set<string>();
  private readonly walkways = new Set<string>();
  private readonly taken = new Set<string>();
  private readonly outs = new Map<string, FloorPort>();
  private readonly ins = new Map<string, FloorPort>();

  constructor(readonly layout: FactoryLayout) {
    for (const w of layout.walls) {
      const [dx, dy] = HEADINGS[w.side];
      this.walls.add(2 * w.x + 1 + dx + "," + (2 * w.y + 1 + dy));
    }
    for (const c of layout.walkways) this.walkways.add(spot(c.x, c.y));
    for (const c of layout.taken ?? []) this.taken.add(spot(c.x, c.y));
    for (const m of layout.machines) {
      const heightM = MACHINE_HEIGHT_M[m.facility];
      for (const c of machineCells(m))
        this.blocks.set(spot(c.x, c.y), { id: m.id, kind: "machine", heightM });
      for (const p of machinePorts(m) ?? []) this.link(p, true);
    }
    for (const s of layout.stores) {
      for (const c of storeCells(s))
        this.blocks.set(spot(c.x, c.y), {
          id: s.id,
          kind: "store",
          heightM: STORE.heightM,
        });
      for (const p of storePorts(s)) this.link(p, true);
    }
    for (const t of layout.tanks ?? []) {
      const machine = layout.machines.find((m) => m.id === t.machine);
      const at = machine && tankPort(machine, t.lane);
      if (at)
        this.blocks.set(spot(at.x, at.y), {
          id: t.id,
          kind: "tank",
          heightM: TANK.heightM,
        });
    }
    for (const p of layout.pieces) this.add(p);
  }
  private link(p: FloorPort, on: boolean) {
    const map = p.direction === "out" ? this.outs : this.ins;
    // Two inlets may share a face from opposite sides, so key by heading too.
    const k = faceKey(p) + "," + p.heading;
    if (on) map.set(k, p);
    else map.delete(k);
  }
  add(p: ConveyorPiece) {
    this.pieces.set(p.id, p);
    for (const c of pieceCells(p)) this.at.set(key(c.x, c.y, c.level), p);
    for (const s of piecePorts(p)) this.link(s, true);
  }
  remove(p: ConveyorPiece) {
    this.pieces.delete(p.id);
    for (const c of pieceCells(p))
      if (this.at.get(key(c.x, c.y, c.level)) === p)
        this.at.delete(key(c.x, c.y, c.level));
    for (const s of piecePorts(p)) this.link(s, false);
  }
  piece(x: number, y: number, level: number) {
    return this.at.get(key(x, y, level));
  }
  block(x: number, y: number) {
    return this.blocks.get(spot(x, y));
  }
  walkway(x: number, y: number) {
    return this.walkways.has(spot(x, y));
  }
  wall(fx: number, fy: number) {
    return this.walls.has(fx + "," + fy);
  }
  /** The port joined to this one: opposite direction, opposite facing, same
   * edge and same level. */
  mate(p: FloorPort) {
    const map = p.direction === "out" ? this.ins : this.outs;
    return this.wall(p.fx, p.fy)
      ? undefined
      : map.get(faceKey(p) + "," + turn(p.heading, 2));
  }
  /** Ports of any neighbour that open into this cell. */
  facing(x: number, y: number, level: number, direction: "in" | "out") {
    const map = direction === "out" ? this.outs : this.ins;
    const found: FloorPort[] = [];
    for (let h = 0; h < 4; h++) {
      const [dx, dy] = HEADINGS[h];
      const fx = 2 * x + 1 + dx,
        fy = 2 * y + 1 + dy;
      const p = map.get(fx + "," + fy + "," + level + "," + turn(h, 2));
      if (p && !this.wall(fx, fy)) found.push(p);
    }
    return found;
  }

  /** How a raised piece stands: on the deck, on side posts, or hung between
   * its neighbours. Undefined means it cannot stay up. */
  support(p: ConveyorPiece): "deck" | "posts" | "hung" | undefined {
    if (!p.level) return "deck";
    const columns = new Map<string, Cell>();
    for (const c of pieceCells(p)) columns.set(spot(c.x, c.y), c);
    let clear = false;
    for (const c of columns.values()) {
      if (this.block(c.x, c.y) || this.walkway(c.x, c.y)) continue;
      let free = true;
      for (let l = 0; l < p.level; l++) {
        const below = this.piece(c.x, c.y, l);
        if (!below) continue;
        // Side posts straddle a parallel straight belt underneath, and the
        // same piece stacked upon itself stands on the same posts.
        const parallel =
          p.kind === "straight" &&
          below.kind === "straight" &&
          !((below.turns - p.turns) % 2);
        const stacked =
          below.kind === p.kind &&
          below.turns === p.turns &&
          below.x === p.x &&
          below.y === p.y;
        if (!parallel && !stacked) free = false;
      }
      clear ||= free;
    }
    if (clear) return "posts";
    return p.kind === "straight" ? "hung" : undefined;
  }
  /** Length of the hung run through a straight piece. */
  span(p: ConveyorPiece) {
    if (this.support(p) !== "hung") return 0;
    const [dx, dy] = HEADINGS[p.turns];
    let n = 1;
    for (const s of [1, -1])
      for (let i = 1; i <= MAX_SPAN + 1; i++) {
        const q = this.piece(p.x + s * i * dx, p.y + s * i * dy, p.level);
        if (
          !q ||
          q.kind !== "straight" ||
          (q.turns - p.turns) % 2 ||
          this.support(q) !== "hung"
        )
          break;
        n++;
      }
    return n;
  }
  /** A hung piece must reach a standing one through its own bridge. */
  anchored(p: ConveyorPiece) {
    if (this.support(p) !== "hung") return true;
    const [dx, dy] = HEADINGS[p.turns];
    return [1, -1].some((s) => {
      for (let i = 1; i <= MAX_SPAN + 1; i++) {
        const x = p.x + s * i * dx,
          y = p.y + s * i * dy;
        const q = this.piece(x, y, p.level);
        if (!q) return false;
        // Only a belt that runs the same way here carries the bridge.
        const joins = piecePorts(q).some(
          (o) =>
            o.level === p.level &&
            o.fx === 2 * x + 1 - s * dx &&
            o.fy === 2 * y + 1 - s * dy,
        );
        if (!joins) return false;
        if (this.support(q) !== "hung") return true;
      }
      return false;
    });
  }
  /** Everything wrong with the pieces as they stand together. */
  problems(): Problem[] {
    const found: Problem[] = [];
    // A copy, because a check takes pieces out for a moment.
    for (const p of [...this.pieces.values()]) {
      found.push(...this.check(p));
      if (!this.anchored(p)) found.push(problem("anchor", p, p.id));
    }
    return found;
  }
  /** Reasons a piece cannot stand here. Empty when it fits. */
  check(p: ConveyorPiece): Problem[] {
    const { bounds, ceilingM } = this.layout;
    const found: Problem[] = [];
    const cells = pieceCells(p);
    for (const c of cells) {
      if (
        c.x < bounds.x0 ||
        c.y < bounds.y0 ||
        c.x >= bounds.x1 ||
        c.y >= bounds.y1
      )
        return [problem("bounds", c)];
      if (c.level < 0 || c.level > MAX_LEVEL) return [problem("level", c)];
      const other = this.piece(c.x, c.y, c.level);
      if (other && other.id !== p.id)
        found.push(problem("occupied", c, other.id));
      if (this.taken.has(spot(c.x, c.y))) found.push(problem("taken", c));
      const block = this.block(c.x, c.y);
      if (block && undersideM(c.level) < block.heightM + 0.05)
        found.push(problem("machine", c, block.id));
      if (surfaceM(c.level) + LOAD_CLEAR_M > ceilingM + 1e-9)
        found.push(problem("ceiling", c));
      if (this.walkway(c.x, c.y) && undersideM(c.level) < WALK_CLEAR_M)
        found.push(problem("walkway", c));
    }
    if (shapeOf(p).cells > 1) {
      const [dx, dy] = HEADINGS[p.turns];
      if (this.wall(2 * p.x + 1 + dx, 2 * p.y + 1 + dy))
        found.push(problem("wall", p));
    }
    if (found.length) return found;
    const stands = (q: ConveyorPiece) => {
      if (!this.support(q)) found.push(problem("support", q, q.id));
      else if (this.span(q) > MAX_SPAN) found.push(problem("span", q, q.id));
    };
    if (p.level) stands(p);
    // Belts above may lose the floor they stood on.
    const over = new Set<ConveyorPiece>();
    for (const c of cells)
      for (let l = c.level + 1; l <= MAX_LEVEL; l++) {
        const above = this.piece(c.x, c.y, l);
        if (above && above.id !== p.id) over.add(above);
      }
    if (!over.size) return found;
    const previous = this.pieces.get(p.id);
    if (previous) this.remove(previous);
    this.add(p);
    for (const q of over) stands(q);
    this.remove(p);
    if (previous) this.add(previous);
    return found;
  }

  /** The model to show for a piece among its present neighbours. */
  look(p: ConveyorPiece): PieceLook {
    if (p.kind !== "straight") return p.kind;
    const [entry, exit] = piecePorts(p);
    const next = this.mate(exit),
      before = this.mate(entry);
    if (next && next.ownerKind !== "piece") return "feed-in";
    if (before && before.ownerKind !== "piece") return "feed-out";
    if (!next) return "end-stop";
    return this.support(p) === "hung" ? "bridge" : "straight";
  }
}

/** Unjoined belt ends and near misses, in words for the player. */
export type Notice = {
  code: "open" | "head-on" | "side-on" | "passes-over" | "wall";
  message: string;
  owner: string;
  port: string;
  at: Cell;
  other?: string;
};
export function connectionNotices(index: FloorIndex): Notice[] {
  const notices: Notice[] = [];
  for (const p of index.layout.pieces) {
    const ports = piecePorts(p);
    // A splitter may leave a side unused.
    const spare = ports.filter((s) => s.direction === "out" && index.mate(s));
    for (const s of ports) {
      if (s.direction !== "out" || index.mate(s)) continue;
      const [dx, dy] = HEADINGS[s.heading];
      const x = (s.fx - 1 + dx) / 2,
        y = (s.fy - 1 + dy) / 2;
      const other = index.piece(x, y, s.level);
      const facing = other && piecePorts(other);
      const opposite = facing?.find(
        (o) =>
          o.fx === s.fx && o.fy === s.fy && o.heading === turn(s.heading, 2),
      );
      let code: Notice["code"] = "open",
        message = "This belt ends here. Loads stop at the end.";
      let id = other?.id;
      if (index.wall(s.fx, s.fy)) {
        code = "wall";
        message = "A wall separates these belts.";
      } else if (opposite) {
        code = "head-on";
        message = "These belts run into each other. Turn one around.";
      } else if (other) {
        code = "side-on";
        message = "This belt meets the side of another. Use a merger.";
      } else
        for (let l = 0; l <= MAX_LEVEL; l++) {
          const over = l !== s.level && index.piece(x, y, l);
          if (over) {
            code = "passes-over";
            message =
              "Not connected: the other belt is " +
              (l > s.level ? "above" : "below") +
              ". Use a ramp or a lift.";
            id = over.id;
            break;
          }
        }
      if (code === "open" && spare.length) continue;
      notices.push({
        code,
        message,
        owner: p.id,
        port: s.name,
        at: { x, y, level: s.level },
        ...(id !== undefined && { other: id }),
      });
    }
  }
  return notices;
}

/** Machines and bins: footprint, port grid and belts already in the way. */
export function checkFixture(
  layout: FactoryLayout,
  fixture:
    | { machine: MachineSpot; store?: never }
    | { store: StoreSpot; machine?: never },
): Problem[] {
  const spotOf = fixture.machine ?? fixture.store;
  const cells = fixture.machine
    ? machineCells(fixture.machine)
    : storeCells(fixture.store!);
  const height = fixture.machine
    ? MACHINE_HEIGHT_M[fixture.machine.facility]
    : STORE.heightM;
  const index = new FloorIndex({
    ...layout,
    machines: layout.machines.filter((m) => m.id !== spotOf.id),
    stores: layout.stores.filter((s) => s.id !== spotOf.id),
  });
  const found: Problem[] = [];
  const ports = fixture.machine
    ? machinePorts(fixture.machine)
    : storePorts(fixture.store!);
  if (!ports || ports.some((p) => !Number.isInteger(p.fx + p.fy)))
    found.push(problem("grid"));
  if (height > layout.ceilingM) found.push(problem("ceiling"));
  const { bounds } = layout;
  for (const c of cells) {
    const at = { ...c, level: 0 };
    if (
      c.x < bounds.x0 ||
      c.y < bounds.y0 ||
      c.x >= bounds.x1 ||
      c.y >= bounds.y1
    )
      return [problem("bounds", at)];
    if (index.block(c.x, c.y))
      found.push(problem("overlap", at, index.block(c.x, c.y)!.id));
    if (index.walkway(c.x, c.y)) found.push(problem("walkway", at));
    for (let level = 0; level <= MAX_LEVEL; level++) {
      const p = index.piece(c.x, c.y, level);
      if (p && undersideM(level) < height + 0.05)
        found.push(problem("occupied", { ...c, level }, p.id));
    }
  }
  return found;
}

/** A tank needs a machine that takes liquid, and the cell in front of its inlet. */
export function checkTank(layout: FactoryLayout, tank: TankSpot): Problem[] {
  const machine = layout.machines.find((m) => m.id === tank.machine);
  const at = machine && tankPort(machine, tank.lane);
  if (!at) return [problem("no-inlet", undefined, tank.machine)];
  const cell = { x: at.x, y: at.y, level: 0 };
  const { bounds } = layout;
  if (
    at.x < bounds.x0 ||
    at.y < bounds.y0 ||
    at.x >= bounds.x1 ||
    at.y >= bounds.y1
  )
    return [problem("bounds", cell)];
  const index = new FloorIndex({
    ...layout,
    tanks: (layout.tanks ?? []).filter((t) => t.id !== tank.id),
  });
  const found: Problem[] = [];
  const block = index.block(at.x, at.y);
  if (block) found.push(problem("overlap", cell, block.id));
  if (index.walkway(at.x, at.y)) found.push(problem("walkway", cell));
  for (let level = 0; level <= MAX_LEVEL; level++) {
    const p = index.piece(at.x, at.y, level);
    if (p && undersideM(level) < TANK.heightM + 0.05)
      found.push(problem("occupied", { ...cell, level }, p.id));
  }
  return found;
}

/** Turn, corner, splitter or merger that joins what already faces this cell. */
export type Snap = {
  piece: ConveyorPiece;
  problems: Problem[];
  /** Ports of the neighbours it joins. */
  joins: FloorPort[];
};
const sideOf = (cell: Cell, p: FloorPort) =>
  HEADINGS.findIndex(
    ([dx, dy]) => p.fx === 2 * cell.x + 1 + dx && p.fy === 2 * cell.y + 1 + dy,
  ) as Heading;

export function snapPiece(
  index: FloorIndex,
  tool: "belt" | "splitter" | "merger" | "sorter" | "buffer" | "lift",
  cell: Cell,
  id: string,
  turns: Heading = 0,
): Snap {
  const { x, y, level } = cell;
  const old = index.piece(x, y, level);
  const free = (p: FloorPort) => {
    const mate = index.mate(p);
    return !mate || mate.owner === old?.id;
  };
  const feeds = index
    .facing(x, y, level, "out")
    .filter((p) => p.owner !== old?.id && free(p));
  const takes = index
    .facing(x, y, level, "in")
    .filter((p) => p.owner !== old?.id && free(p));
  const from = feeds.map((p) => sideOf(cell, p));
  const to = takes.map((p) => sideOf(cell, p));
  const done = (
    kind: PieceKind,
    facing: Heading,
    extra: Partial<ConveyorPiece> = {},
    problems: Problem[] = [],
  ): Snap => {
    const piece: ConveyorPiece = {
      id,
      kind,
      x,
      y,
      level,
      turns: facing,
      ...extra,
    };
    const joins = piecePorts(piece).flatMap((p) => index.mate(p) ?? []);
    return { piece, joins, problems: [...problems, ...index.check(piece)] };
  };
  // The side opposite the hand direction wins, then the one straight behind an exit.
  const entry = from.length
    ? from.includes(turn(turns, 2))
      ? turn(turns, 2)
      : (from.find((s) => to.includes(turn(s, 2))) ?? from[0])
    : to.length
      ? turn(to.includes(turns) ? turns : to[0], 2)
      : turn(turns, 2);
  const forward = turn(entry, 2);
  switch (tool) {
    case "splitter":
    case "sorter":
      return done(tool, forward);
    case "buffer":
      return done("buffer", forward);
    case "merger":
      return done("merger", to.length ? to[0] : forward);
    case "lift": {
      // Reach the open inlet or outlet of another level across this cell.
      for (let l = 0; l <= MAX_LEVEL; l++) {
        if (l === level) continue;
        const rise = Math.abs(l - level);
        const up = index
          .facing(x, y, l, "in")
          .find((p) => sideOf(cell, p) === forward && !index.mate(p));
        if (up)
          return done(l > level ? "lift-up" : "lift-down", forward, {
            rise,
            level: Math.min(l, level),
          });
      }
      return done("lift-up", forward, { rise: 1 });
    }
  }
  if (from.length > 1 && to.length > 1)
    return done("straight", forward, {}, [problem("too-many", cell)]);
  if (from.length > 1) {
    const exit =
      to[0] ??
      ([0, 1, 2, 3] as Heading[]).find((s) => !from.includes(s)) ??
      forward;
    return from.length === 4
      ? done("merger", exit, {}, [problem("too-many", cell)])
      : done("merger", exit);
  }
  if (to.length > 1) {
    // Without a feed yet, enter from the side that no belt leaves by.
    const back = from.length
      ? from[0]
      : (([0, 1, 2, 3] as Heading[]).find((s) => !to.includes(s)) ?? entry);
    return to.length === 4
      ? done("splitter", turn(back, 2), {}, [problem("too-many", cell)])
      : done("splitter", turn(back, 2));
  }
  const exit = to.length && to[0] !== entry ? to[0] : forward;
  const bendBy = turn(exit, -forward);
  return done(
    bendBy === 1 ? "corner-left" : bendBy === 3 ? "corner-right" : "straight",
    forward,
  );
}

/** A ramp that begins on this cell and level, or a lift where a ramp has no room.
 * Of those that fit, the one that joins most belts; then up before down, and the
 * hand direction first. */
export function snapRamp(
  index: FloorIndex,
  cell: Cell,
  id: string,
  turns: Heading = 0,
): Snap {
  let best: Snap | undefined;
  for (const kind of ["ramp-up", "ramp-down", "lift-up", "lift-down"] as const)
    for (let by = 0; by < 4; by++) {
      const lift = kind.startsWith("lift");
      const piece: ConveyorPiece = {
        id,
        kind,
        x: cell.x,
        y: cell.y,
        level: cell.level - (kind.endsWith("down") ? 1 : 0),
        turns: turn(turns, by),
        ...(lift && { rise: 1 }),
      };
      const problems = index.check(piece);
      const joins = piecePorts(piece).flatMap((p) => index.mate(p) ?? []);
      const better =
        !best ||
        (!problems.length &&
          (best.problems.length > 0 || joins.length > best.joins.length));
      if (better) best = { piece, problems, joins };
    }
  return best!;
}

/** One end of a dragged run: a free cell, a belt, a machine or a bin. */
export type RunEnd = { x: number; y: number; level: number };
export type RunPlan = {
  /** Pieces to add. One with the id of an existing piece replaces it. */
  pieces: ConveyorPiece[];
  problems: Problem[];
  lengthM: number;
};
type Step = {
  x: number;
  y: number;
  level: number;
  heading: Heading;
  hung: number;
  cost: number;
  estimate: number;
  order: number;
  laid?: Laid;
  last?: Step;
};
/** A piece that fits in one place, worked out once per search. */
type Laid = {
  piece: ConveyorPiece;
  cells: number[];
  hung: boolean;
  x: number;
  y: number;
  level: number;
  heading: Heading;
  walled: boolean;
};
const MOVES = [
  ["straight", 10, 0],
  ["corner-left", 14, 0],
  ["corner-right", 14, 0],
  ["ramp-up", 46, 0],
  ["lift-up", 80, 0],
  ["ramp-down", 46, -1],
  ["lift-down", 80, -1],
] as const;
/** Straight belts and corners come first. */
const FLAT_MOVES = 3;
const SEARCH_LIMIT = 20000;
/** Most routes are found within this many steps. After it, look once from the
 * goal whether there is a way at all. */
const LOOK_BACK_AFTER = 800;
/** Where each piece leads: the step from its entry to the cell after it. */
const LEADS = MOVES.map(([kind, , drop]) =>
  ([0, 1, 2, 3] as Heading[]).map((turns) => {
    const rise = kind.startsWith("lift") && { rise: 1 as const };
    const out = piecePorts({
      ...{ id: "#", kind, x: 0, y: 0, level: drop, turns },
      ...rise,
    })[1]!;
    const [dx, dy] = HEADINGS[out.heading];
    return {
      x: (out.fx - 1 + dx) / 2,
      y: (out.fy - 1 + dy) / 2,
      level: out.level,
      heading: out.heading,
    };
  }),
);

/** Binary heap. Equal routes always tie the same way. */
class Queue {
  private readonly heap: Step[] = [];
  get size() {
    return this.heap.length;
  }
  private before(a: Step, b: Step) {
    return a.estimate !== b.estimate
      ? a.estimate < b.estimate
      : a.cost !== b.cost
        ? a.cost > b.cost
        : a.order < b.order;
  }
  push(s: Step) {
    const h = this.heap;
    let i = h.push(s) - 1;
    while (i) {
      const up = (i - 1) >> 1;
      if (!this.before(h[i], h[up])) break;
      [h[i], h[up]] = [h[up], h[i]];
      i = up;
    }
  }
  pop() {
    const h = this.heap,
      top = h[0],
      end = h.pop()!;
    if (h.length) {
      h[0] = end;
      for (let i = 0; ;) {
        let low = i;
        for (const c of [2 * i + 1, 2 * i + 2])
          if (c < h.length && this.before(h[c], h[low])) low = c;
        if (low === i) break;
        [h[i], h[low]] = [h[low], h[i]];
        i = low;
      }
    }
    return top;
  }
}

/** Lay a run between two points. Corners, ramps and bridges are added where
 * they are needed. A run started from, or ended on, the side of a belt turns
 * that belt into a splitter or a merger. `newId` names each new piece. A `flat`
 * run has only straight belts and corners, and leaves other belts as they are. */
export function planRun(
  layout: FactoryLayout,
  from: RunEnd,
  to: RunEnd,
  newId: (n: number) => string,
  { flat = false } = {},
): RunPlan {
  const index = new FloorIndex(layout);
  const moves = flat ? FLAT_MOVES : MOVES.length;
  const fail = (...problems: Problem[]): RunPlan => ({
    pieces: [],
    problems,
    lengthM: 0,
  });
  const portsOf = (id: string) => {
    const machine = layout.machines.find((m) => m.id === id);
    if (machine) return machinePorts(machine) ?? [];
    return storePorts(layout.stores.find((s) => s.id === id)!);
  };
  type Entry = { cell: Cell; heading: Heading; swap?: ConveyorPiece };
  const beyond = (p: FloorPort): Entry => {
    const [dx, dy] = HEADINGS[p.heading];
    return {
      cell: { x: (p.fx - 1 + dx) / 2, y: (p.fy - 1 + dy) / 2, level: p.level },
      heading: p.heading,
    };
  };
  const nearest = (ports: FloorPort[], e: RunEnd) =>
    ports.sort(
      (a, b) =>
        Math.hypot(a.fx - 2 * e.x - 1, a.fy - 2 * e.y - 1) -
          Math.hypot(b.fx - 2 * e.x - 1, b.fy - 2 * e.y - 1) ||
        a.heading - b.heading,
    );

  // Where may the run begin?
  const starts: Entry[] = [];
  const startPiece = index.piece(from.x, from.y, from.level);
  const startBlock = startPiece ? undefined : index.block(from.x, from.y);
  if (startPiece) {
    const open = piecePorts(startPiece).filter(
      (p) => p.direction === "out" && !index.mate(p),
    );
    const plain = /^(straight|corner)/.test(startPiece.kind);
    if (open.length && plain)
      // An open belt end may still turn, so lay its cell again.
      starts.push({
        cell: startPiece,
        heading: startPiece.turns,
        swap: startPiece,
      });
    else if (open.length) for (const p of open) starts.push(beyond(p));
    else if (plain && !flat)
      // The way a straight or corner already leaves by stays as it is.
      for (const by of { straight: [1, 3], "corner-left": [0, 3] }[
        startPiece.kind as string
      ] ?? [0, 1]) {
        const heading = turn(startPiece.turns, by);
        const [dx, dy] = HEADINGS[heading];
        starts.push({
          cell: {
            x: startPiece.x + dx,
            y: startPiece.y + dy,
            level: startPiece.level,
          },
          heading,
          swap: { ...startPiece, kind: "splitter" },
        });
      }
    else return fail(problem("no-outlet", from, startPiece.id));
  } else if (startBlock) {
    const open = portsOf(startBlock.id).filter(
      (p) => p.direction === "out" && !index.mate(p),
    );
    if (!open.length) return fail(problem("no-outlet", from, startBlock.id));
    // Aim at the port the player pointed to.
    starts.push(beyond(nearest(open, from)[0]));
  } else {
    const fed = index
      .facing(from.x, from.y, from.level, "out")
      .filter((p) => !index.mate(p));
    for (const heading of fed.length
      ? fed.map((p) => p.heading)
      : ([0, 1, 2, 3] as Heading[]))
      starts.push({ cell: from, heading });
  }

  // Where may it end? Either entering a given cell edge, or on a free cell.
  const goals = new Map<string, ConveyorPiece | undefined>();
  const targets: Cell[] = [];
  const goalKey = (c: Cell, heading: number) =>
    key(c.x, c.y, c.level) + ">" + heading;
  const aim = (cell: Cell, heading: Heading, swap?: ConveyorPiece) => {
    goals.set(goalKey(cell, heading), swap);
    targets.push(cell);
  };
  const endPiece = index.piece(to.x, to.y, to.level);
  const endBlock = endPiece ? undefined : index.block(to.x, to.y);
  let exits: Heading[] | undefined;
  if (endPiece && endPiece.id === startPiece?.id)
    return fail(problem("no-inlet", to, endPiece.id));
  if (endPiece) {
    const open = piecePorts(endPiece).filter(
      (p) => p.direction === "in" && !index.mate(p),
    );
    for (const p of open) aim(beyond(p).cell, turn(p.heading, 2));
    const bend = { straight: 0, "corner-left": 1, "corner-right": 3 }[
      endPiece.kind as string
    ];
    if (!open.length && bend !== undefined && !flat) {
      // A merger leaves the way this belt did and may be fed from every other
      // side, so skip the side that already feeds it.
      const turns = turn(endPiece.turns, bend);
      for (const by of [0, 1, 3]) {
        const heading = turn(turns, by);
        if (heading === endPiece.turns) continue;
        const [dx, dy] = HEADINGS[heading];
        aim({ x: to.x - dx, y: to.y - dy, level: to.level }, heading, {
          ...endPiece,
          turns,
          kind: "merger",
        });
      }
    }
    if (!goals.size) return fail(problem("no-inlet", to, endPiece.id));
  } else if (endBlock) {
    const open = portsOf(endBlock.id).filter(
      (p) => p.direction === "in" && !index.mate(p),
    );
    if (!open.length) return fail(problem("no-inlet", to, endBlock.id));
    const p = nearest(open, to)[0];
    aim(beyond(p).cell, turn(p.heading, 2));
  } else {
    targets.push(to);
    const open = index
      .facing(to.x, to.y, to.level, "in")
      .filter((p) => !index.mate(p));
    if (open.length) exits = open.map((p) => turn(p.heading, 2));
  }

  const { bounds } = layout;
  const wide = bounds.x1 - bounds.x0;
  /** A number for each cell and level, or -1 outside the floor and for the
   * port of a crate that stands half a cell off the grid. */
  const code = (x: number, y: number, level: number) =>
    !Number.isInteger(x + y) ||
    x < bounds.x0 ||
    y < bounds.y0 ||
    x >= bounds.x1 ||
    y >= bounds.y1 ||
    level < 0 ||
    level > MAX_LEVEL
      ? -1
      : ((y - bounds.y0) * wide + x - bounds.x0) * (MAX_LEVEL + 1) + level;
  const memo = new Map<number, Laid | null>();
  const lay = (
    move: number,
    x: number,
    y: number,
    level: number,
    turns: Heading,
  ): Laid | null => {
    const k = (code(x, y, level) * 4 + turns) * MOVES.length + move;
    const known = memo.get(k);
    if (known !== undefined) return known;
    const [kind, , drop] = MOVES[move];
    const piece: ConveyorPiece = {
      id: "#",
      kind,
      x,
      y,
      level: level + drop,
      turns,
      ...(kind.startsWith("lift") && { rise: 1 }),
    };
    let laid: Laid | null = null;
    if (!index.check(piece).length) {
      const [entry, out] = piecePorts(piece);
      const [dx, dy] = HEADINGS[out.heading];
      laid = {
        piece,
        cells: pieceCells(piece).map((c) => code(c.x, c.y, c.level)),
        hung: index.support(piece) === "hung",
        x: (out.fx - 1 + dx) / 2,
        y: (out.fy - 1 + dy) / 2,
        level: out.level,
        heading: out.heading,
        walled: index.wall(entry.fx, entry.fy),
      };
    }
    memo.set(k, laid);
    return laid;
  };
  /** Walk back from the goal. The cells and headings that may lead to it, or
   * nothing when none of them is a start. Leaves out that a run may not cross
   * itself or hang too far, so it never rules out a real route. */
  const lookBack = (wanted: Heading[] | undefined) => {
    const first = starts.map(
      ({ cell, heading }) => code(cell.x, cell.y, cell.level) * 4 + heading,
    );
    const seen = new Set<number>();
    const open: Pick<Step, "x" | "y" | "level" | "heading">[] = [];
    const ends = goals.size
      ? targets.flatMap((cell) =>
          ([0, 1, 2, 3] as Heading[])
            .filter((h) => goals.has(goalKey(cell, h)))
            .map((heading) => ({ cell, heading })),
        )
      : (wanted ?? ([0, 1, 2, 3] as Heading[])).map((heading) => ({
          cell: to,
          heading,
        }));
    for (const { cell, heading } of ends) {
      const [dx, dy] = HEADINGS[heading];
      open.push({ x: cell.x + dx, y: cell.y + dy, level: cell.level, heading });
    }
    for (let s = open.pop(); s; s = open.pop())
      for (let move = 0; move < moves; move++)
        for (const turns of [0, 1, 2, 3] as Heading[]) {
          const lead = LEADS[move]![turns]!;
          if (lead.heading !== s.heading) continue;
          const x = s.x - lead.x,
            y = s.y - lead.y,
            level = s.level - lead.level,
            at = code(x, y, level),
            state = at * 4 + turns;
          if (at < 0 || seen.has(state)) continue;
          const laid = lay(move, x, y, level, turns);
          if (!laid) continue;
          // Behind a wall only the first piece may stand.
          if (!laid.walled) open.push({ x, y, level, heading: turns });
          if (!laid.walled || first.includes(state)) seen.add(state);
        }
    return first.some((state) => seen.has(state)) ? seen : undefined;
  };
  const search = (wanted: Heading[] | undefined): Step | undefined => {
    let leads: Set<number> | undefined;
    const best = new Map<number, number>();
    const queue = new Queue();
    let order = 0;
    const push = (s: Omit<Step, "estimate" | "order">) => {
      // The step after the last piece may already lie outside the floor.
      const at = code(s.x, s.y, s.level);
      const k = (at * 4 + s.heading) * (MAX_SPAN + 1) + s.hung;
      if (at >= 0) {
        const known = best.get(k);
        if (known !== undefined && known <= s.cost) return;
        best.set(k, s.cost);
      }
      let left = Infinity;
      for (const c of targets)
        left = Math.min(
          left,
          Math.max(0, Math.abs(s.x - c.x) + Math.abs(s.y - c.y) - 1) * 10 +
            Math.abs(s.level - c.level) * 26,
        );
      queue.push({ ...s, estimate: s.cost + left, order: order++ });
    };
    for (const s of starts)
      push({
        x: s.cell.x,
        y: s.cell.y,
        level: s.cell.level,
        heading: s.heading,
        hung: 0,
        cost: 0,
      });
    for (let n = 0; queue.size && n < SEARCH_LIMIT; n++) {
      const s = queue.pop();
      // A finished step carries the edge it left by.
      if (s.laid) {
        const [dx, dy] = HEADINGS[s.heading];
        const cell = { x: s.x - dx, y: s.y - dy, level: s.level };
        if (goals.size) {
          if (
            goals.has(goalKey(cell, s.heading)) &&
            !index.wall(2 * cell.x + 1 + dx, 2 * cell.y + 1 + dy)
          )
            return s;
        } else if (
          cell.x === to.x &&
          cell.y === to.y &&
          cell.level === to.level &&
          (!wanted || wanted.includes(s.heading))
        )
          return s;
      }
      const here = code(s.x, s.y, s.level);
      if (here < 0) continue;
      if (n >= LOOK_BACK_AFTER && !leads && !(leads = lookBack(wanted))) return;
      if (leads && !leads.has(here * 4 + s.heading)) continue;
      for (let move = 0; move < moves; move++) {
        const laid = lay(move, s.x, s.y, s.level, s.heading);
        // No belt may run through a wall between two of its own pieces.
        if (!laid || (s.laid && laid.walled)) continue;
        const hung = laid.hung ? s.hung + 1 : 0;
        if (hung > MAX_SPAN) continue;
        let crossed = false;
        for (let q: Step | undefined = s; q?.laid && !crossed; q = q.last)
          crossed = q.laid.cells.some((c) => laid.cells.includes(c));
        if (crossed) continue;
        push({
          x: laid.x,
          y: laid.y,
          level: laid.level,
          heading: laid.heading,
          hung,
          cost: s.cost + MOVES[move][1],
          laid,
          last: s,
        });
      }
    }
  };
  // Lay the open end again without its old piece in the way.
  const relaid = starts.find((s) => s.swap && s.cell === s.swap)?.swap;
  if (relaid) index.remove(relaid);
  let end = search(exits);
  if (!end && exits) end = search(undefined);
  if (!end) return fail(problem("route", to));

  const pieces: ConveyorPiece[] = [];
  for (let s: Step | undefined = end; s?.laid; s = s.last)
    pieces.unshift(s.laid.piece);
  let n = 0;
  const named = pieces.map((p, i) => ({
    ...p,
    id: !i && relaid ? relaid.id : newId(n++),
  }));
  const [dx, dy] = HEADINGS[end.heading];
  const swapEnd = goals.get(
    goalKey({ x: end.x - dx, y: end.y - dy, level: end.level }, end.heading),
  );
  if (swapEnd) named.push(swapEnd);
  const first = named[0];
  const swapStart = starts.find(
    (s) =>
      s.swap &&
      s.swap !== relaid &&
      s.cell.x === first.x &&
      s.cell.y === first.y &&
      s.heading === first.turns,
  )?.swap;
  if (swapStart) named.unshift(swapStart);

  // Everything together must still stand: long spans and new overlaps.
  const next = applyRun(layout, named);
  const after = new FloorIndex(next);
  const problems = after.problems();
  if (!swapEnd && endPiece) {
    const joined = piecePorts(named[named.length - 1]).some(
      (p) => p.direction === "out" && after.mate(p)?.owner === endPiece.id,
    );
    if (!joined) problems.push(problem("no-inlet", to, endPiece.id));
  }
  return {
    pieces: named,
    problems,
    lengthM: named.reduce((sum, p) => sum + shapeOf(p).cells, 0),
  };
}

/** Add pieces, replacing any with the same id in place. */
export function applyRun(
  layout: FactoryLayout,
  pieces: readonly ConveyorPiece[],
): FactoryLayout {
  const next = new Map(pieces.map((p) => [p.id, p]));
  const kept = layout.pieces.map((p) => {
    const swap = next.get(p.id);
    next.delete(p.id);
    return swap ?? p;
  });
  return { ...layout, pieces: [...kept, ...next.values()] };
}
export const removePieces = (
  layout: FactoryLayout,
  ids: readonly string[],
): FactoryLayout => ({
  ...layout,
  pieces: layout.pieces.filter((p) => !ids.includes(p.id)),
});
