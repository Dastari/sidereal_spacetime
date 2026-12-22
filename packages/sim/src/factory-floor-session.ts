/** Controls of the local test factory: time, power, faults and building. The
 * client draws it and sends these calls; nothing here touches world state.
 *
 * Every change is checked against the layout as it is now, so a stale ghost can
 * never be built. A server reducer can make the same calls with an expected
 * revision and an operation id. */
import { TICK_MS, type Heading } from "@sidereal/content/conveyor";
import type { Bill } from "@sidereal/content/industry-core";
import {
  applyRun,
  FloorIndex,
  planRun,
  removePieces,
  snapPiece,
  type Cell,
  type ConveyorPiece,
  type FactoryLayout,
  type Problem,
  type RunEnd,
  type RunPlan,
} from "./conveyor-layout";
import type { PieceFault } from "./conveyor-network";
import { census, editFloor, stepFloor, type Floor } from "./factory-floor";

export const FLOOR_SPEEDS = [0, 1, 2, 4, 8] as const;
export type FloorSpeed = (typeof FLOOR_SPEEDS)[number];
/** Most steps in one call, so a slow frame never causes a slower one. */
const MAX_STEPS = 40;
export type BuildTool = Parameters<typeof snapPiece>[1];
/** What the ghost shows: the pieces, and why they cannot stand. */
export type Ghost = { pieces: ConveyorPiece[]; problems: Problem[] };

export class FloorSession {
  floor: Floor;
  speed: FloorSpeed = 1;
  /** Counts layout changes, for views and saved ghosts. */
  revision = 0;
  /** Loads taken off removed belts. They are stock, never lost. */
  readonly returned: Bill = {};
  private spare = 0;
  private ids = 0;

  constructor(private readonly make: () => Floor) {
    this.floor = make();
  }
  get layout(): FactoryLayout {
    return this.floor.state.layout;
  }
  /** Run for this much real time. Returns the steps made. */
  advance(realMs: number) {
    if (!this.speed || !(realMs > 0)) return 0;
    this.spare += realMs * this.speed;
    const due = Math.floor(this.spare / TICK_MS);
    const steps = Math.min(due, MAX_STEPS);
    // Time beyond the limit is dropped: the factory runs slower, never wrong.
    this.spare = due > steps ? 0 : this.spare - steps * TICK_MS;
    for (let i = 0; i < steps; i++) stepFloor(this.floor);
    return steps;
  }
  /** Part of the next step already waited for, to draw between two steps. */
  get ahead() {
    return this.spare / TICK_MS;
  }
  /** One belt move while paused. */
  step() {
    stepFloor(this.floor);
  }
  reset() {
    this.floor = this.make();
    this.spare = 0;
    this.revision++;
    for (const id of Object.keys(this.returned)) delete this.returned[id];
  }

  setPower(on: boolean) {
    this.floor.state.powered = on;
  }
  /** A closed store takes nothing in, so its feed backs up. */
  setClosed(store: string, closed: boolean) {
    const bin = this.floor.state.bins[store];
    if (!bin) return false;
    bin.closed = closed;
    return true;
  }
  setFault(piece: string, fault?: Exclude<PieceFault, "unpowered">) {
    if (!this.floor.net.byId.has(piece)) return false;
    if (fault) this.floor.state.faults[piece] = fault;
    else delete this.floor.state.faults[piece];
    return true;
  }

  /** Ghost of a dragged run. */
  planRun(from: RunEnd, to: RunEnd): RunPlan {
    return planRun(this.layout, from, to, (n) => this.name(n));
  }
  /** Ghost of a single piece that joins its neighbours. */
  planPiece(tool: BuildTool, cell: Cell, turns: Heading): Ghost {
    const index = new FloorIndex(this.layout);
    const old = index.piece(cell.x, cell.y, cell.level);
    // Only a plain one-metre belt can be changed into another piece in place.
    const plain = old && /^(straight|corner)/.test(old.kind);
    const id = plain ? old.id : this.name(0);
    const { piece, problems } = snapPiece(index, tool, cell, id, turns);
    return {
      pieces: [piece],
      problems: problems.length
        ? problems
        : new FloorIndex(applyRun(this.layout, [piece])).problems(),
    };
  }
  /** Build a ghost. Returns the reasons when it no longer fits. */
  build({ pieces, problems }: Ghost): Problem[] {
    if (problems.length || !pieces.length) return problems;
    return this.change(applyRun(this.layout, pieces), pieces.length);
  }
  remove(ids: readonly string[]): Problem[] {
    return this.change(removePieces(this.layout, ids), 0);
  }
  /** Everything on the floor, with what was taken off removed belts. */
  census(): Bill {
    const sum = census(this.floor);
    for (const [id, n] of Object.entries(this.returned))
      sum[id] = (sum[id] ?? 0) + n;
    return sum;
  }

  /** Free names only, so a restored save cannot repeat one. */
  private name(n: number) {
    const taken = this.floor.net.byId;
    let at = this.ids;
    for (;;) {
      if (!taken.has("built." + at) && n-- === 0) return "built." + at;
      at++;
    }
  }
  private change(layout: FactoryLayout, added: number): Problem[] {
    const problems = new FloorIndex(layout).problems();
    if (problems.length) return problems;
    for (const { product } of editFloor(this.floor, layout))
      this.returned[product] = (this.returned[product] ?? 0) + 1;
    this.ids += added;
    this.revision++;
    return [];
  }
}
