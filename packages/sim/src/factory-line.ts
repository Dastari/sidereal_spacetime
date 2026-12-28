/** Production lines that go on while nobody is there (#565). A line is saved with
 * the time of its state. Whoever looks later runs the same floor rules up to now.
 * A line at work repeats itself exactly, so whole repeats are counted and not
 * run, and so are the seconds in which nothing moves but the clocks of machines:
 * a week costs about as much as a minute. Whole numbers only, so the server and
 * every window work out the same. */
import { BELT_SPEEDS, TICK_MS } from "@sidereal/content/conveyor";
import { INDUSTRY_REVISION } from "@sidereal/content/industry-core";
import type { Product } from "@sidereal/content/industry-core";
import type { FactoryLayout } from "./conveyor-layout";
import { compileNetwork, SETTLE, STILL_MAX } from "./conveyor-network";
import {
  addLanes,
  lanesAtWork,
  stepFloor,
  type Bin,
  type Floor,
  type FloorState,
} from "./factory-floor";
import { MACHINE_SIZES, type MachineSize } from "@sidereal/content/factory";
import { goodsOfStore, orderOpen } from "./factory-orders";

export const TICK_MICROS = BigInt(TICK_MS) * 1000n;
/** Most steps in one go. A line that needs more is finished in a later call. */
export const STEP_BUDGET = 8000;
/** The same for the timer of a line, which nobody waits for: a world step should not
 * wait for it either. A step costs more with every machine and belt, so a long line
 * goes on in more and smaller parts. About 25 ms for four machines, and for sixteen. */
export const wakeBudget = ({
  machines,
}: {
  machines: readonly { size: MachineSize }[];
}) =>
  Math.round(
    (2000 * 4) /
      Math.max(
        4,
        machines.reduce((n, m) => n + MACHINE_SIZES.indexOf(m.size) + 1, 0),
      ),
  );
/** Long enough for any finite stock. */
const FOREVER = 400 * 24 * 3600 * (1000 / TICK_MS);
const PLANT_TICKS = 1000 / TICK_MS;

/** `count` batches: the first at `tick`, then one every `every` ticks. */
export type Finished = {
  machine: string;
  tick: number;
  every: number;
  count: number;
};
export type Advance = {
  /** Ticks covered. Less than asked for when the budget ran out. */
  ticks: number;
  /** Steps really run, for tests and load figures. */
  steps: number;
  finished: Finished[];
  /** Last tick at which a machine worked or a store changed. */
  lastChange: number;
  /** Nothing will change any more until somebody does something. */
  idle: boolean;
};

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;
const stockOf = (floor: Floor) => {
  const { bins, tanks } = floor.state;
  const all: Record<string, number> = {};
  for (const id in bins)
    for (const product in bins[id].stock)
      all[id + " " + product] = bins[id].stock[product];
  for (const id in tanks) all["tank " + id] = tanks[id].stock;
  return all;
};
const totalOf = (bin: Bin) => {
  let sum = 0;
  for (const product in bin.stock) sum += bin.stock[product];
  return sum;
};

/** How often one repeat can follow without a store running out or filling up. */
function repeats(
  { state, net }: Floor,
  before: Record<string, number>,
  after: Record<string, number>,
  beats: number,
  done: Record<string, number>,
) {
  let most = Infinity;
  const limit = (room: number, each: number) =>
    (most = Math.min(most, Math.max(0, Math.floor(room / each))));
  // An order must stay open for the whole of every repeat.
  for (const [id, order] of Object.entries(state.orders ?? {})) {
    const made = order.done - (done[id] ?? 0);
    if (made && order.batches && orderOpen(order))
      limit(order.batches - 1 - order.done, made);
  }
  const deltas = new Map<string, number>();
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const delta = (after[key] ?? 0) - (before[key] ?? 0);
    if (delta) deltas.set(key, delta);
  }
  for (const [id, bin] of Object.entries(state.bins)) {
    const offers = new Set(bin.lanes?.flat());
    const ports = [net.sinks, net.sources].map(
      (list) => list.filter(({ owner }) => owner === id).length,
    );
    // More than this store can give or take within one repeat.
    const margin = Math.max(...ports) * beats + 1;
    let sum = 0;
    let moves = false;
    for (const [key, delta] of deltas) {
      if (!key.startsWith(id + " ")) continue;
      moves = true;
      sum += delta;
      const product = key.slice(id.length + 1);
      if (!offers.has(product)) continue;
      const stock = after[key] ?? 0;
      if (delta < 0) limit(stock - margin, -delta);
      else if (Math.min(stock, before[key] ?? 0) < margin) return 0;
    }
    // A crate that only gives cannot fill up.
    if (!moves || !net.sinks.some(({ owner }) => owner === id)) continue;
    const room = bin.capacity - totalOf(bin) - margin;
    if (room < 0) return 0;
    if (sum > 0) limit(room, sum);
  }
  for (const id of Object.keys(state.tanks)) {
    const delta = deltas.get("tank " + id) ?? 0;
    if (delta < 0) limit(state.tanks[id].stock + 2 * delta, -delta);
  }
  return most;
}

/** Run a floor for a number of ticks, or until nothing can change any more. */
export function advanceFloor(
  floor: Floor,
  ticks: number,
  { budget = STEP_BUDGET, untilIdle = false } = {},
): Advance {
  const { state } = floor;
  const beat = BELT_SPEEDS[state.speed];
  // Most pictures are between a belt beat and the next machine second. Only
  // the tick changes then, even on a very large floor.
  const span = Math.min(ticks, budget);
  if (
    span < beat - (state.tick % beat) &&
    span < PLANT_TICKS - (state.tick % PLANT_TICKS)
  ) {
    const lastChange = state.tick;
    const steps = Math.max(0, span);
    state.tick += steps;
    return { ticks: steps, steps, finished: [], lastChange, idle: false };
  }
  const sample = lcm(PLANT_TICKS, beat);
  // A repeat needs two sample boundaries inside this advance.
  const seek = span > sample + ((sample - (state.tick % sample)) % sample);
  // Belts that share a machine or a store take turns by the number of the beat.
  let turns = 1;
  for (
    let n = 2;
    seek && n <= Math.max(floor.net.sinks.length, floor.net.sources.length);
    n++
  )
    turns = lcm(turns, n);
  /** All that decides what comes next, but for the stores and the number of the
   * beat. `clocks`: with the time that is left of each batch. */
  const signature = (clocks = true) => {
    const { plants, orders, status, faults, broken, belts, bins } = state;
    return JSON.stringify([
      clocks
        ? plants
        : Object.values(plants).map(({ job, ...plant }) => [
            plant,
            job && { ...job, remainingMs: 0 },
          ]),
      Object.values(orders ?? {}).map((o) => [!!o.paused, orderOpen(o)]),
      status,
      faults,
      broken,
      belts.loads.map((load) => load?.product),
      belts.from,
      belts.turns,
      // How long a belt has stood says how it looks, and no more than this.
      belts.still.map((n) => Math.min(n, SETTLE + 1)),
      Object.values(belts.buffers).map((b) => b.map((l) => l.product)),
      Object.values(bins).map((bin) => bin.next),
    ]);
  };
  /** Belts that stood for more than `least` beats go on standing. */
  const stand = (beats: number, least: number) =>
    (state.belts.still = state.belts.still.map((n) =>
      n > least ? Math.min(n + beats, STILL_MAX) : n,
    ));
  /** The last tick in which the number of the beat decided something. */
  let rivalsAt = -1;
  const rivals = () => (rivalsAt = state.tick);
  /** The state one sample ago without its clocks, and the goods as they lay. */
  let before = "";
  const { fuel } = state;
  let previousFuel = fuel?.remaining ?? 0;
  // Both fast paths replay real work. Bound the jump by the measured
  // consumption and leave any fraction of a second in the tank.
  const paidRepeats = (count: number, was: number) => {
    if (!fuel || was <= fuel.remaining || count <= 0) return count;
    const used = was - fuel.remaining;
    const paid = Math.min(count, Math.floor(fuel.remaining / used));
    fuel.remaining -= paid * used;
    return paid;
  };
  const doneOf = () =>
    Object.fromEntries(
      Object.entries(state.orders ?? {}).map(([id, { done }]) => [id, done]),
    );
  const start = state.tick;
  const end = start + ticks;
  const finished: Finished[] = [];
  type Seen = {
    tick: number;
    stock: Record<string, number>;
    nextLoad: number;
    loads: (number | undefined)[];
    fuel: number;
    batches: number;
    changed: number;
    done: Record<string, number>;
  };
  /** By state, and by state and number of the beat. */
  const seen = new Map<string, Seen>();
  let steps = 0;
  let changed = 0;
  let lastChange = start;
  let idle = false;
  let last = JSON.stringify(stockOf(floor));
  while (state.tick < end && steps < budget) {
    if (seek && state.tick % sample === 0) {
      const loads = state.belts.loads.map((l) => l?.id);
      const picture = signature(false) + last + loads;
      if (picture === before && rivalsAt < state.tick - sample) {
        // Only clocks went on in this sample. So it goes until one runs out.
        const clocks = Object.entries(state.plants).flatMap(([id, { job }]) =>
          job && state.status[id] === "working" ? [job] : [],
        );
        const free = Math.min(
          end - state.tick,
          ...clocks.map((job) => (job.remainingMs / 1000 - 1) * PLANT_TICKS),
        );
        const skip = clocks.length
          ? paidRepeats(Math.floor(free / sample), previousFuel) * sample
          : 0;
        if (clocks.length && skip > 0) {
          for (const job of clocks)
            job.remainingMs -= (skip / PLANT_TICKS) * 1000;
          before = "";
          state.tick += skip;
          state.belts.beat += skip / beat;
          stand(skip / beat, -1);
          changed++;
          lastChange = state.tick;
          continue;
        }
      }
      before = picture;
      previousFuel = fuel?.remaining ?? 0;
      const key = signature();
      const turn = key + (state.belts.beat % turns);
      const same = seen.get(key);
      const prior = same && same.tick > rivalsAt ? same : seen.get(turn);
      const stock = stockOf(floor);
      if (prior) {
        const length = state.tick - prior.tick;
        const left = Math.floor((end - state.tick) / length);
        const still = prior.changed === changed;
        if (still && untilIdle) {
          idle = true;
          break;
        }
        const n = paidRepeats(
          Math.min(
            left,
            repeats(floor, prior.stock, stock, length / beat, prior.done),
          ),
          prior.fuel,
        );
        if (n > 0) {
          for (const id in state.bins) {
            const { stock: bill } = state.bins[id];
            for (const product of new Set([
              ...Object.keys(bill),
              ...Object.keys(prior.stock)
                .filter((k) => k.startsWith(id + " "))
                .map((k) => k.slice(id.length + 1)),
            ])) {
              const k = id + " " + product;
              const next =
                (stock[k] ?? 0) + n * ((stock[k] ?? 0) - (prior.stock[k] ?? 0));
              if (next) bill[product] = next;
              else delete bill[product];
            }
          }
          for (const id in state.tanks) {
            const k = "tank " + id;
            state.tanks[id].stock += n * (stock[k] - prior.stock[k]);
          }
          for (const [id, order] of Object.entries(state.orders ?? {}))
            order.done += n * (order.done - prior.done[id]);
          // Goods that stand still keep their number, the others are new ones.
          const made = n * (state.nextLoad - prior.nextLoad);
          state.belts.loads.forEach((load, s) => {
            if (load && prior.loads[s] !== load.id)
              state.belts.loads[s] = { ...load, id: load.id + made };
          });
          for (const batch of finished.slice(prior.batches))
            finished.push({
              machine: batch.machine,
              tick: batch.tick + length,
              every: length,
              count: n,
            });
          state.nextLoad += made;
          state.tick += n * length;
          state.belts.beat += (n * length) / beat;
          stand((n * length) / beat, length / beat);
          if (!still) lastChange += n * length;
          last = JSON.stringify(stockOf(floor));
          before = "";
          seen.clear();
          continue;
        }
      }
      const now: Seen = {
        fuel: fuel?.remaining ?? 0,
        tick: state.tick,
        stock,
        nextLoad: state.nextLoad,
        loads,
        batches: finished.length,
        changed,
        done: doneOf(),
      };
      seen.set(key, now).set(turn, now);
    }
    stepFloor(floor, seek ? rivals : undefined);
    steps++;
    let moved = false;
    if (state.tick % PLANT_TICKS === 0)
      for (const machine in state.status) {
        const status = state.status[machine];
        if (status === "working" || status === "completed") moved = true;
        if (status === "completed")
          finished.push({ machine, tick: state.tick, every: 0, count: 1 });
      }
    if (state.tick % beat === 0) {
      const now = JSON.stringify(stockOf(floor));
      if (now !== last) moved = true;
      last = now;
    }
    if (moved) {
      changed++;
      lastChange = state.tick;
    }
  }
  return { ticks: state.tick - start, steps, finished, lastChange, idle };
}

/** A line as it is saved: the running state without its layout and its stores.
 * Goods in stores are ordinary items in ordinary crates, never a second copy. */
export type LineState = Omit<FloorState, "layout" | "bins"> & {
  bins: Record<string, Pick<Bin, "lanes" | "next" | "closed">>;
};
/** What the crates of a line hold now, and how much they can hold. */
export type LineStock = Record<
  string,
  Pick<Bin, "stock" | "capacity"> & {
    /** Goods in it that no order uses now, for windows. */
    other?: Bin["stock"];
  }
>;

/** How much of anything a crate seems to hold: more than the belts take between two saves. */
const SOME = 300;
/** What somebody reads who may not open the crates: which goods of the line lie in each and whether
 * more goes in, not how much, and nothing of the other goods. The client runs the belts on from
 * this, so an empty answer would let them run dry on the screen. */
export const stockAtAGlance = (crates: LineStock): LineStock =>
  Object.fromEntries(
    Object.entries(crates).map(([id, { stock, capacity }]) => {
      const goods = Object.keys(stock).filter((product) => stock[product]),
        held = goods.reduce((sum, product) => sum + stock[product], 0),
        seems = goods.length * SOME;
      return [
        id,
        {
          stock: Object.fromEntries(goods.map((product) => [product, SOME])),
          capacity: capacity > held ? seems + SOME : seems,
        },
      ];
    }),
  );

export function saveLine({ state }: Floor): string {
  const { layout: _, bins, ...rest } = state;
  return JSON.stringify({
    ...rest,
    bins: Object.fromEntries(
      Object.entries(bins).map(([id, { lanes, next, closed }]) => [
        id,
        { lanes, next, closed },
      ]),
    ),
  } satisfies LineState);
}
export function loadLine(
  catalog: ReadonlyMap<string, Product>,
  layout: FactoryLayout,
  saved: string,
  /** What each crate holds, or how to find out for the goods it handles. */
  crates: LineStock | ((storeId: string, goods: string[]) => LineStock[string]),
): Floor {
  const { bins, ...rest } = JSON.parse(saved) as LineState;
  if (rest.version !== 1) throw Error("Unknown factory save");
  const net = compileNetwork(layout);
  if (rest.belts.loads.length !== net.slots.length)
    throw Error("Factory save does not match its layout");
  addLanes({ layout, state: rest });
  for (const plant of Object.values(rest.plants)) {
    // A changed recipe starts its batch again. Its materials are all still here.
    if (!plant.job || plant.job.revision === INDUSTRY_REVISION) continue;
    for (const [id, n] of Object.entries(plant.job.escrow))
      plant.input[id] = (plant.input[id] ?? 0) + n;
    delete plant.job;
  }
  return {
    catalog,
    net,
    state: {
      ...rest,
      layout,
      bins: Object.fromEntries(
        Object.entries(bins).map(([id, bin]) => {
          const crate =
            typeof crates === "function"
              ? crates(id, goodsOfStore(net, { ...rest, bins }, id))
              : crates[id];
          if (!crate) throw Error("Missing stock bin " + id);
          const { stock, capacity } = crate;
          return [id, { ...bin, stock: { ...stock }, capacity }];
        }),
      ),
    },
  };
}

/** Ticks from a saved time to now. The rest of a tick stays for the next time. */
export const ticksBetween = (savedMicros: bigint, nowMicros: bigint) =>
  nowMicros > savedMicros ? Number((nowMicros - savedMicros) / TICK_MICROS) : 0;

/** What comes next for a line that nobody touches. The floor is used up: pass one that was
 * loaded for this. */
export function lookAhead(
  floor: Floor,
  budget = STEP_BUDGET,
  /** A grid delivery changes the next input and can start another customer. */
  deliver?: ReadonlySet<string>,
): {
  /** Ticks until rest or the first delivery, whichever comes first. */
  rest?: number;
  /** The lanes that draw power until then. One that only waits for goods, or for room, or that
   * has no order, stands still and draws none. One that waits for power goes on asking for it. */
  draws: Set<string>;
} {
  const { state } = floor,
    { tick } = state;
  const begun = lanesAtWork(state).filter((id) => state.plants[id]!.job);
  const run = advanceFloor(floor, FOREVER, { budget, untilIdle: true });
  let rest = run.idle ? run.lastChange - tick : undefined;
  if (deliver?.size)
    for (const batch of run.finished)
      if (deliver.has(batch.machine))
        rest = Math.min(rest ?? Infinity, batch.tick - tick);
  return {
    ...(rest !== undefined && { rest }),
    draws: new Set([
      ...begun,
      ...run.finished.map(({ machine }) => machine),
      ...lanesAtWork(state).filter(
        (id) => !["starved", "blocked"].includes(state.status[id]!),
      ),
    ]),
  };
}
/** Only the first of the two. */
export const ticksToRest = (floor: Floor, budget?: number) =>
  lookAhead(floor, budget).rest;
