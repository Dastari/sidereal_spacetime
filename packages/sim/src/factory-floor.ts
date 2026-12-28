import { stockId } from "@sidereal/content/material-stock";
import { MACHINE_RECOVERY } from "@sidereal/content/recycling";
import { REPAIR_DEFAULTS } from "@sidereal/content/industry-core";
/** A factory on a conveyor layout: machines run by `stepFactory`, stock bins, and
 * the belt network between them (#469). Local test rules with a fixed 50 ms step.
 * It never touches world state. A server can own exactly the same state later. */
import {
  BELT_SPEEDS,
  STORE,
  TICK_MS,
  type BeltSpeed,
} from "@sidereal/content/conveyor";
import { transportFor, type MachineSize } from "@sidereal/content/factory";
import {
  madeIn,
  type Bill,
  type Product,
} from "@sidereal/content/industry-core";
import {
  batchSeconds,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import type { FactoryLayout, FloorPort, MachineSpot } from "./conveyor-layout";
import {
  carryOver,
  compileNetwork,
  emptyState,
  loadsOn,
  pieceState,
  stepNetwork,
  type Load,
  type Network,
  type NetworkState,
  type PieceFault,
  type PieceState,
} from "./conveyor-network";
import {
  laneIds,
  machineOfLane,
  partHeld,
  partRoom,
  stepFactory,
  type Plant,
} from "./factory";
import {
  routesOf,
  sinksFrom,
  orderOpen,
  orderRuns,
  type Order,
} from "./factory-orders";

export type PlantStatus =
  | "working"
  | "completed"
  | "blocked"
  | "starved"
  | "power"
  | "cooling"
  | "fuel"
  | "damaged"
  /** Its order is paused, or done: it waits for a person. */
  | "paused"
  | "idle"
  | "off";
export type Bin = {
  stock: Bill;
  capacity: number;
  /** Products each outlet delivers, served in turn. None: storage only. */
  lanes?: string[][];
  /** Next product per outlet. */
  next?: number[];
  /** A closed bin takes nothing, so its feed backs up. */
  closed?: boolean;
};
export type Tank = { product: string; stock: number };
/** Units a pipe carries each second, as in `stepFactory`. */
const PIPE_UNITS = 8;
/** Everything that must be saved. Plain JSON, integers only. */
export type FloorState = {
  version: 1;
  speed: BeltSpeed;
  tick: number;
  nextLoad: number;
  powered: boolean;
  /** False while nothing carries the heat of its machines away. */
  cooled?: false;
  /** Shared pipe supply, measured in whole microlitres. Absent on unmetered floors. */
  fuel?: { remaining: number; perKj: number; capacity: number };
  layout: FactoryLayout;
  /** By lane, see `laneIds`: a small machine is one lane. */
  plants: Record<string, Plant>;
  /** Orders by lane. One without an entry makes its target without end. */
  orders?: Record<string, Order>;
  status: Record<string, PlantStatus>;
  bins: Record<string, Bin>;
  faults: Record<string, PieceFault>;
  /** Machines out of order, with all their lanes. A batch waits in them until the repair. */
  broken?: string[];
  /** Remaining HP for damaged machines (omitted = full health). */
  health?: Record<string, number>;
  /** Epoch ms when the station automatically restores a damaged station machine (#700). */
  repairAtMs?: Record<string, number>;
  /** Liquid left in each tank. */
  tanks: Record<string, Tank>;
  belts: NetworkState;
};
export type Floor = {
  readonly catalog: ReadonlyMap<string, Product>;
  net: Network;
  state: FloorState;
};
const PLANT_TICKS = 1000 / TICK_MS;
const newPlant = (m: MachineSpot, target: string): Plant => ({
  facility: m.facility,
  size: m.size,
  target,
  input: {},
  output: {},
  placement: { x: m.x, y: m.y, z: 0, turns: m.turns },
});

/** Lanes that nobody has given an order wait beside the first one. Lines from before there were
 * lanes get theirs here, and what their machines had begun goes on in the first. */
export function addLanes({
  layout,
  state,
}: {
  layout: Pick<FactoryLayout, "machines">;
  state: Pick<FloorState, "plants" | "orders" | "status">;
}) {
  for (const m of layout.machines)
    for (const id of laneIds(m)) {
      if (state.plants[id]) continue;
      state.plants[id] = newPlant(m, state.plants[m.id]!.target);
      (state.orders ??= {})[id] = { batches: 0, done: 0, stopped: true };
      state.status[id] = "idle";
    }
}

export function createFloor(
  catalog: ReadonlyMap<string, Product>,
  layout: FactoryLayout,
  /** What each machine makes in its first lane, or a lane by its own id. */
  orders: Record<string, string>,
  bins: Record<string, Bin>,
  speed: BeltSpeed = "standard",
  tanks: Record<string, Tank> = {},
): Floor {
  const plants: Record<string, Plant> = {};
  for (const m of layout.machines) {
    const target = orders[m.id];
    if (!target) throw Error("Machine without an order " + m.id);
    for (const id of laneIds(m))
      if (orders[id]) plants[id] = newPlant(m, orders[id]);
  }
  for (const s of layout.stores)
    if (!bins[s.id]) throw Error("Missing stock bin " + s.id);
  for (const { lanes } of Object.values(bins))
    for (const id of lanes?.flat() ?? []) {
      const product = catalog.get(stockId(id));
      if (!product || transportFor(product) !== "belt")
        throw Error("Not belt freight: " + id);
    }
  for (const { id } of layout.tanks ?? []) {
    const product = tanks[id] && catalog.get(tanks[id].product);
    if (!product || transportFor(product) !== "liquid")
      throw Error("A tank needs a liquid " + id);
  }
  const net = compileNetwork(layout);
  const floor: Floor = {
    catalog,
    net,
    state: {
      version: 1,
      speed,
      tick: 0,
      nextLoad: 1,
      powered: true,
      layout,
      plants,
      status: Object.fromEntries(
        Object.keys(plants).map((id) => [id, "starved" as const]),
      ),
      bins,
      faults: {},
      tanks,
      belts: emptyState(net),
    },
  };
  addLanes({ layout, state: floor.state });
  return floor;
}

/** The ids of the lanes of a machine, or of the machine that this lane is part of. */
export function lanesOf(
  { plants }: Pick<FloorState, "plants">,
  machineId: string,
) {
  const id = machineOfLane(machineId),
    plant = plants[id];
  return plant ? laneIds({ id, size: plant.size }) : [];
}
/** The lane that a port belongs to: zero for the first belt or pipe. */
export const laneOf = (port: Pick<FloorPort, "name" | "ownerKind">) =>
  Number(port.name.split("_")[port.ownerKind === "store" ? 1 : 2] ?? 1) - 1;
/** Has work, or something of it left. */
const busy = (
  { plants, orders }: Pick<FloorState, "plants" | "orders">,
  id: string,
) =>
  orderOpen(orders?.[id]) ||
  !!plants[id]!.job ||
  Object.values(plants[id]!.output).some((n) => n);
/** The lanes whose goods leave by this outlet: its own, those that have no belt of their own, and
 * all that make the same while its own lane rests. */
export function lanesLeavingBy(
  { net, state }: Pick<Floor, "net" | "state">,
  port: Pick<FloorPort, "owner" | "name" | "ownerKind">,
) {
  const ids = lanesOf(state, port.owner),
    own = ids[laneOf(port)] ?? ids[0]!;
  if (ids.length < 2) return ids;
  const wired = new Set(
    net.sources.flatMap((p) => (p.owner === port.owner ? [laneOf(p)] : [])),
  );
  const rests = !busy(state, own),
    { target } = state.plants[own]!;
  return [
    own,
    ...ids.filter(
      (id, i) =>
        id !== own &&
        (!wired.has(i) || (rests && state.plants[id]!.target === target)),
    ),
  ];
}
/** What can leave by this outlet of a machine now. */
export function goodsLeavingBy(
  floor: Pick<Floor, "net" | "state">,
  port: Pick<FloorPort, "owner" | "name" | "ownerKind">,
): string[] {
  const { state } = floor,
    lanes = lanesLeavingBy(floor, port),
    active = lanes.filter((id) => busy(state, id));
  return [
    ...new Set(
      (active.length ? active : lanes.slice(0, 1)).map(
        (id) => state.plants[id]!.target,
      ),
    ),
  ];
}

/** What a machine is set to make, by the recipe of its kind. */
export const recipeOf = (
  catalog: Floor["catalog"],
  { target, facility, work }: Pick<Plant, "target" | "facility" | "work">,
) => {
  const product = work ?? catalog.get(target);
  return product && madeIn(product, facility).recipe;
};

/** The tanks that feed a machine, all its lanes. */
export const tanksOf = ({ layout, tanks }: FloorState, machineId: string) =>
  (layout.tanks ?? []).flatMap(({ id, machine }) =>
    machine === machineOfLane(machineId) && tanks[id] ? [tanks[id]] : [],
  );
/** Which empty tank would take which liquid of a recipe, and the liquids that have none. */
export function fitTanks(
  { state, catalog }: Floor,
  machineId: string,
  inputs: Bill,
) {
  const tanks = tanksOf(state, machineId),
    liquids = Object.keys(inputs)
      .filter((id) => transportFor(catalog.get(stockId(id))!) === "liquid")
      .sort(),
    fills = new Map<Tank, string>(),
    without = new Set<string>(),
    kept = new Set(
      liquids.map((id) => tanks.find(({ product }) => product === id)),
    );
  for (const id of liquids) {
    if (tanks.some(({ product }) => product === id)) continue;
    const empty = tanks.find(
      (tank) => !tank.stock && !kept.has(tank) && !fills.has(tank),
    );
    if (empty) fills.set(empty, id);
    else without.add(id);
  }
  return { liquids, fills, without };
}

const total = (bill: Bill) =>
  Object.values(bill).reduce((sum, n) => sum + n, 0);
const add = (bill: Bill, id: string, n: number) => {
  const left = (bill[id] ?? 0) + n;
  if (left) bill[id] = left;
  else delete bill[id];
};

/** The lanes of a machine that take goods in, beginning with the one at this inlet. The belts and
 * pipes of a machine serve all its lanes; one of a larger machine without an order takes nothing. */
function lanesFed({ plants, orders }: FloorState, owner: string, lane: number) {
  const ids = lanesOf({ plants }, owner);
  return [...ids.slice(lane), ...ids.slice(0, lane)].filter(
    (id) => ids.length < 2 || orderOpen(orders?.[id]),
  );
}
/** A machine takes only what its next batches still need, as `stepFactory` does. */
function accept(floor: Floor, port: FloorPort, load: Load) {
  const { state, catalog } = floor;
  if (port.ownerKind === "store") {
    const bin = state.bins[port.owner];
    if (bin.closed || total(bin.stock) >= bin.capacity) return false;
    add(bin.stock, load.product, 1);
    return true;
  }
  for (const id of lanesFed(state, port.owner, laneOf(port))) {
    const plant = state.plants[id]!;
    const need = recipeOf(catalog, plant)?.inputs[load.product] ?? 0;
    if (!partRoom(plant, load.product, need)) continue;
    add(plant.input, load.product, 1);
    return true;
  }
  return false;
}
function mixedDemand({ state, net }: Floor, port: FloorPort, key: string) {
  const linked =
    routesOf(net)
      .find((r) => r.from === port)
      ?.to.filter((s) => s.ownerKind === "machine") ?? [];
  if (!linked.length) return true;
  const owners = new Set(linked.map((s) => s.owner));
  let need = 0,
    tooling = false;
  for (const owner of owners)
    for (const id of lanesOf(state, owner)) {
      const plant = state.plants[id]!;
      if (!orderOpen(state.orders?.[id])) continue;
      if (!plant.work?.recipe?.id.includes("workshop/part/")) return true;
      tooling = true;
      need += Math.max(
        0,
        (plant.work.recipe.inputs[key] ?? 0) - partHeld(plant, key),
      );
    }
  if (!tooling) return true;
  if (!need) return false;
  for (const [i, load] of state.belts.loads.entries())
    if (
      load?.product === key &&
      sinksFrom(net, i).some((s) => owners.has(s.owner))
    )
      need--;
  return need > 0;
}
function supply(floor: Floor, port: FloorPort): Load | undefined {
  const { state, catalog } = floor;
  const lane = laneOf(port);
  let bill: Bill = {},
    product: string | undefined;
  if (port.ownerKind === "store") {
    const bin = state.bins[port.owner];
    const offers = bin.lanes?.[lane] ?? [];
    bill = bin.stock;
    const next = (bin.next ??= []);
    for (let i = 0; i < offers.length && !product; i++) {
      const at = ((next[lane] ?? 0) + i) % offers.length;
      if (!bill[offers[at]]) continue;
      // Mixed tooling belts must stop sending a material as soon as enough is
      // en route. Otherwise the first surplus item blocks all other materials.
      if (offers.length > 1 && !mixedDemand(floor, port, offers[at]!)) continue;
      product = offers[at];
      next[lane] = (at + 1) % offers.length;
    }
  } else {
    // Of several lanes the fullest goes first, so none of them has to wait long.
    let most = 0;
    for (const id of lanesLeavingBy(floor, port)) {
      const { output } = state.plants[id]!;
      const goods = Object.keys(output)
        .sort()
        .find(
          (g) =>
            output[g] > 0 && transportFor(catalog.get(stockId(g))!) === "belt",
        );
      if (!goods || output[goods]! <= most) continue;
      most = output[goods]!;
      [bill, product] = [output, goods];
    }
  }
  if (!product) return;
  add(bill, product, -1);
  return { id: state.nextLoad++, product };
}

/** Pipes top each lane up to its next batch and no further. */
function pump({ state, catalog }: Floor) {
  for (const { id, machine, lane = 0 } of state.layout.tanks ?? []) {
    const tank = state.tanks[id];
    let flow = PIPE_UNITS;
    for (const laneId of lanesFed(state, machine, lane)) {
      const plant = state.plants[laneId]!;
      const need = recipeOf(catalog, plant)?.inputs[tank.product] ?? 0;
      const n = Math.min(
        flow,
        tank.stock,
        need - (plant.input[tank.product] ?? 0),
        machineNumbers(plant.facility).bufferUnits - total(plant.input),
      );
      if (n <= 0) continue;
      flow -= n;
      tank.stock -= n;
      add(plant.input, tank.product, n);
    }
  }
}

/** One fixed step of 50 ms. `rivals` hears when the number of the beat decided
 * something: who of two belts came first at the same machine or crate. */
export function stepFloor(floor: Floor, rivals?: () => void) {
  const { state } = floor;
  state.tick++;
  if (state.tick % PLANT_TICKS === 0 && state.layout.machines.length) {
    if (state.powered) pump(floor);
    // Each connected fuel tap draws from the same tank. operate() charges only
    // actual work, after checking the order, materials, power and cooling.
    const { fuel } = state;
    const available = fuel ? Math.floor(fuel.remaining / fuel.perKj) : 1e6;
    const coolingKj = state.cooled === false ? 0 : Number.MAX_SAFE_INTEGER;
    const pipe = {
      powerKj: Number.MAX_SAFE_INTEGER,
      coolingKj,
      fuelKj: available,
    };
    const taps = Object.fromEntries(
      Object.keys(state.plants).map((id) => [
        id,
        state.powered && !state.broken?.includes(machineOfLane(id))
          ? fuel
            ? pipe
            : { ...pipe }
          : { powerKj: 0, coolingKj: 0, fuelKj: 0 },
      ]),
    );
    const { orders } = state;
    const at = Object.entries(state.plants);
    const run = at.filter(([id, plant]) => orderRuns(orders?.[id], plant));
    const result: Record<string, PlantStatus | undefined> = stepFactory(
      floor.catalog,
      Object.fromEntries(run),
      [],
      taps,
    );
    if (fuel) fuel.remaining -= (available - pipe.fuelKj) * fuel.perKj;
    for (const [id] of at)
      state.status[id] =
        result[id] ?? (orders?.[id]?.paused ? "paused" : "idle");
    for (const [id] of run)
      if (orders?.[id] && result[id] === "completed") orders[id].done++;
    if (!state.powered)
      for (const id of Object.keys(state.status)) state.status[id] = "power";
    for (const id of state.broken ?? []) setStatus(state, id, "damaged");
  }
  if (state.tick % BELT_SPEEDS[state.speed] === 0)
    stepNetwork(floor.net, state.belts, {
      fault: (id) => faultOf(state, id),
      accept: (port, load) => accept(floor, port, load),
      supply: (port) => supply(floor, port),
      rivals,
    });
}
/** For all lanes of a machine. */
const setStatus = (state: FloorState, machineId: string, to: PlantStatus) => {
  for (const id of lanesOf(state, machineId)) state.status[id] = to;
};
/** The lanes that ask for power now: with work to do, in a machine that is whole. */
export const lanesAtWork = ({
  plants,
  orders,
  broken,
}: Pick<FloorState, "plants" | "orders" | "broken">) =>
  Object.keys(plants).filter(
    (id) =>
      orderRuns(orders?.[id], plants[id]!) &&
      !broken?.includes(machineOfLane(id)),
  );
const faultOf = (state: FloorState, id: string): PieceFault | undefined =>
  state.faults[id] ?? (state.powered ? undefined : "unpowered");
/** Part of the current beat that has passed, for drawing. */
export const beatPhase = (state: FloorState) =>
  (state.tick % BELT_SPEEDS[state.speed]) / BELT_SPEEDS[state.speed];

/** Change the belts while running. Loads that lose their place go to the caller. */
export function editFloor(floor: Floor, layout: FactoryLayout): Load[] {
  const net = compileNetwork(layout);
  const { state, returned } = carryOver(floor.net, floor.state.belts, net);
  floor.net = net;
  floor.state.layout = layout;
  floor.state.belts = state;
  for (const id of Object.keys(floor.state.faults))
    if (!net.byId.has(id)) delete floor.state.faults[id];
  return returned;
}
/** All goods in a machine, with what a batch that is not finished has used up. */
export function plantGoods({ input, output, staged, job }: Plant): Bill {
  const goods: Bill = {};
  for (const bill of [input, output, staged?.inputs, job?.escrow])
    for (const [id, n] of Object.entries(bill ?? {})) if (n) add(goods, id, n);
  return goods;
}
/** Take everything out of a lane and end its order. */
export function clearPlant({ state }: Floor, machineId: string): Bill {
  const plant = state.plants[machineId];
  if (!plant) return {};
  const goods = plantGoods(plant);
  plant.input = {};
  plant.output = {};
  delete plant.staged;
  delete plant.job;
  state.orders = {
    ...state.orders,
    [machineId]: { batches: 0, done: 0, stopped: true },
  };
  state.status[machineId] = "idle";
  return goods;
}
/** Change machines and crates as well as belts while they run. A new machine waits
 * for its first order. What lay on or in pieces that are gone goes to the caller;
 * a crate has to be empty before it goes. */
export function rebuildFloor(
  floor: Floor,
  layout: FactoryLayout,
  /** What a new machine is set to make until somebody chooses. */
  targetOf: (machine: MachineSpot) => string,
): Bill {
  const goods: Bill = {};
  for (const { product } of editFloor(floor, layout)) add(goods, product, 1);
  const { state } = floor;
  const machines = new Map(layout.machines.map((m) => [m.id, m]));
  for (const [id, plant] of Object.entries(state.plants)) {
    if (machines.has(machineOfLane(id))) continue;
    for (const [id, n] of Object.entries(plantGoods(plant))) add(goods, id, n);
    delete state.plants[id];
    delete state.status[id];
    delete state.orders?.[id];
    if (state.broken) state.broken = state.broken.filter((b) => b !== id);
    if (state.health) delete state.health[id];
    if (state.repairAtMs) delete state.repairAtMs[id];
  }
  for (const [id, machine] of machines) {
    if (state.plants[id]) continue;
    state.plants[id] = newPlant(machine, targetOf(machine));
    state.orders = {
      ...state.orders,
      [id]: { batches: 0, done: 0, stopped: true },
    };
    state.status[id] = "idle";
  }
  addLanes({ layout, state });
  const stores = new Set(layout.stores.map(({ id }) => id));
  for (const id of Object.keys(state.bins))
    if (!stores.has(id)) delete state.bins[id];
  for (const id of stores)
    state.bins[id] ??= {
      stock: {},
      capacity: 0,
      lanes: Array.from({ length: STORE.lanes }, () => []),
    };
  const tanks = new Map((layout.tanks ?? []).map((t) => [t.id, t.machine]));
  for (const [id, { product, stock }] of Object.entries(state.tanks))
    if (!tanks.has(id)) {
      if (stock) add(goods, product, stock);
      delete state.tanks[id];
    }
  for (const [id, machine] of tanks) {
    if (state.tanks[id]) continue;
    const { inputs = {} } =
      recipeOf(floor.catalog, state.plants[machine]!) ?? {};
    const [first = "distilled-water"] = fitTanks(
      floor,
      machine,
      inputs,
    ).liquids;
    state.tanks[id] = { product: first, stock: 0 };
    for (const [tank, liquid] of fitTanks(floor, machine, inputs).fills)
      tank.product = liquid;
  }
  return goods;
}
export const MACHINE_MAX_HP: Readonly<Record<MachineSize, number>> = {
  sm: 120,
  md: 240,
  lg: 400,
  xl: 600,
};
/** Fraction of build materials dropped as cargo when a machine is destroyed. */
export const MACHINE_DESTROY_DROP_SHARE = MACHINE_RECOVERY;
/** Patch kits required per started 120 HP missing when repairing a machine (#700). */
export const MACHINE_REPAIR_HP_PER_KIT = REPAIR_DEFAULTS.machine;
/** Public station machines at 0 HP stay damaged and are restored by the station after 10 minutes (#700). */
export const STATION_MACHINE_REPAIR_MS = REPAIR_DEFAULTS.wait * 60 * 1000;

export interface MachineDamageResult {
  applied: number;
  destroyed: boolean;
  hp: number;
  maxHp: number;
  dropped: Bill;
  /** Epoch ms when the station will restore a station-owned machine, if scheduled. */
  repairAtMs?: number;
}

export interface MachineDamageOptions {
  /** Station/shop property: stays damaged at 0 HP instead of being removed, auto-repaired after 10 minutes. */
  keepDestroyed?: boolean;
  /** Current wall-clock ms for scheduling station auto-repair. */
  nowMs?: number;
  repairMs?: number;
  recoverShare?: number;
}

/** Patch kits needed to repair `machineId` (1 per started 120 HP missing: sm 1, md 2, lg 4, xl 5). */
export function machineRepairPatchKits(
  floor: Floor,
  machineId: string,
  perKit = MACHINE_REPAIR_HP_PER_KIT,
): number {
  const { state } = floor;
  const plant = state.plants[machineId];
  if (!plant) return 0;
  const maxHp = MACHINE_MAX_HP[plant.size] ?? MACHINE_MAX_HP.sm;
  const hp = state.health?.[machineId] ?? maxHp;
  const missing = Math.max(0, maxHp - hp);
  if (missing > 0) return Math.ceil(missing / perKit);
  return state.broken?.includes(machineId) ? 1 : 0;
}

export interface DamagedFloorMachine {
  machineId: string;
  hp: number;
  maxHp: number;
  hpRatio: number;
  kits: number;
  /** Layout-local centre X (m). */
  x: number;
  /** Layout-local centre Y (m). */
  y: number;
}

/**
 * List damaged machines in a floor layout + persisted/live state with their
 * layout-local centre and exact patch-kit repair cost (matching `machineRepairPatchKits`) (#422).
 */
export function damagedMachinesInFloorState(
  layout: Pick<FactoryLayout, "machines">,
  state: Pick<FloorState, "plants" | "broken" | "health">,
  perKit = MACHINE_REPAIR_HP_PER_KIT,
): DamagedFloorMachine[] {
  const ids = new Set<string>();
  for (const id of state.broken ?? []) ids.add(id);
  for (const [id, hp] of Object.entries(state.health ?? {})) {
    const plant = state.plants[id];
    if (!plant) continue;
    const maxHp = MACHINE_MAX_HP[plant.size] ?? MACHINE_MAX_HP.sm;
    if (hp < maxHp) ids.add(id);
  }
  if (!ids.size) return [];
  const out: DamagedFloorMachine[] = [];
  for (const spot of layout.machines) {
    if (!ids.has(spot.id)) continue;
    const plant = state.plants[spot.id];
    if (!plant) continue;
    const maxHp = MACHINE_MAX_HP[plant.size] ?? MACHINE_MAX_HP.sm;
    const hp = Math.max(0, Math.min(maxHp, state.health?.[spot.id] ?? maxHp));
    const missing = Math.max(0, maxHp - hp);
    const kits =
      missing > 0
        ? Math.ceil(missing / perKit)
        : state.broken?.includes(spot.id)
          ? 1
          : 0;
    if (kits <= 0) continue;
    out.push({
      machineId: spot.id,
      hp,
      maxHp,
      hpRatio: maxHp > 0 ? hp / maxHp : 0,
      kits,
      x: spot.x + 0.5,
      y: spot.y + 0.5,
    });
  }
  out.sort((a, b) => a.machineId.localeCompare(b.machineId));
  return out;
}

/** Earliest scheduled station auto-repair time across the floor, in microseconds. */
export function nextScheduledRepairMicros(floor: Floor): bigint | undefined {
  const entries = floor.state.repairAtMs;
  if (!entries) return undefined;
  let earliest: number | undefined;
  for (const ms of Object.values(entries)) {
    if (Number.isFinite(ms) && (earliest === undefined || ms < earliest))
      earliest = ms;
  }
  return earliest === undefined
    ? undefined
    : BigInt(Math.round(earliest)) * 1000n;
}

/** Restore any station machine whose 10-minute repair timer has elapsed. */
export function applyScheduledMachineRepairs(
  floor: Floor,
  nowMs: number,
): boolean {
  const entries = floor.state.repairAtMs;
  if (!entries) return false;
  let changed = false;
  for (const [id, dueMs] of Object.entries(entries)) {
    if (nowMs >= dueMs) {
      if (floor.state.plants[id]) {
        repairMachineInFloor(floor, id);
      } else {
        delete entries[id];
      }
      changed = true;
    }
  }
  if (floor.state.repairAtMs && !Object.keys(floor.state.repairAtMs).length)
    delete floor.state.repairAtMs;
  return changed;
}

/**
 * Apply shot damage to a machine (#700).
 * - While HP > 0: marks it damaged so work pauses with its in-progress batch intact.
 * - At HP <= 0 on a player-owned line: destroys the machine, loses the in-progress item (`plant.job`),
 *   and returns the resting materials in it plus part of its build materials as cargo.
 * - At HP <= 0 on station/shop property (`keepDestroyed: true`): stays damaged at 0 HP and schedules
 *   automatic station restoration after 10 minutes (`STATION_MACHINE_REPAIR_MS`).
 */
export function damageMachineInFloor(
  floor: Floor,
  machineId: string,
  damage: number,
  buildCost: Bill = {},
  options?: MachineDamageOptions,
): MachineDamageResult | undefined {
  const { state } = floor;
  const plant = state.plants[machineId];
  if (!plant || !(damage > 0) || !Number.isFinite(damage)) return undefined;
  const maxHp = MACHINE_MAX_HP[plant.size] ?? MACHINE_MAX_HP.sm;
  const before = state.health?.[machineId] ?? maxHp;
  const nextHp = Math.max(0, Math.round(before - damage));
  const applied = Math.max(0, before - nextHp);

  if (nextHp > 0) {
    (state.health ??= {})[machineId] = nextHp;
    const others = (state.broken ?? []).filter((id) => id !== machineId);
    state.broken = [...others, machineId];
    setStatus(state, machineId, "damaged");
    return { applied, destroyed: false, hp: nextHp, maxHp, dropped: {} };
  }

  if (options?.keepDestroyed) {
    (state.health ??= {})[machineId] = 0;
    const others = (state.broken ?? []).filter((id) => id !== machineId);
    state.broken = [...others, machineId];
    setStatus(state, machineId, "damaged");
    const repairAt =
      state.repairAtMs?.[machineId] ??
      (options.nowMs ?? 0) + (options.repairMs ?? STATION_MACHINE_REPAIR_MS);
    (state.repairAtMs ??= {})[machineId] = repairAt;
    return {
      applied,
      destroyed: false,
      hp: 0,
      maxHp,
      dropped: {},
      repairAtMs: repairAt,
    };
  }

  // Destroyed: in-progress item (`plant.job`) is lost; resting materials + part of build cost drop as cargo.
  const dropped: Bill = {};
  const put = (bill: Bill | undefined, share = 1) => {
    if (!bill) return;
    for (const [id, n] of Object.entries(bill)) {
      const qty = Math.floor(n * share);
      if (qty > 0) add(dropped, id, qty);
    }
  };
  const lanes = lanesOf(state, machineId);
  for (const id of lanes) {
    const { input, output, staged } = state.plants[id]!;
    put(input);
    put(output);
    put(staged?.inputs);
  }
  put(buildCost, options?.recoverShare ?? MACHINE_DESTROY_DROP_SHARE);
  // Its tanks go with it, and what was in them.
  for (const { id, machine } of state.layout.tanks ?? []) {
    if (machine !== machineId || !state.tanks[id]) continue;
    const { product, stock } = state.tanks[id];
    put({ [product]: stock });
    delete state.tanks[id];
  }

  const nextLayout: FactoryLayout = {
    ...state.layout,
    machines: state.layout.machines.filter((m) => m.id !== machineId),
    tanks: state.layout.tanks?.filter((t) => t.machine !== machineId),
  };
  editFloor(floor, nextLayout);
  for (const id of lanes) {
    delete state.plants[id];
    delete state.status[id];
    delete state.orders?.[id];
  }
  if (state.broken) {
    state.broken = state.broken.filter((b) => b !== machineId);
    if (!state.broken.length) delete state.broken;
  }
  if (state.health) {
    delete state.health[machineId];
    if (!Object.keys(state.health).length) delete state.health;
  }
  if (state.repairAtMs) {
    delete state.repairAtMs[machineId];
    if (!Object.keys(state.repairAtMs).length) delete state.repairAtMs;
  }
  return { applied, destroyed: true, hp: 0, maxHp, dropped };
}

/** Repair a damaged machine so work resumes where it stopped (#700). */
export function repairMachineInFloor(
  floor: Floor,
  machineId: string,
): { repaired: boolean; maxHp: number } | undefined {
  const { state } = floor;
  const plant = state.plants[machineId];
  if (!plant) return undefined;
  const maxHp = MACHINE_MAX_HP[plant.size] ?? MACHINE_MAX_HP.sm;
  const isBroken = !!state.broken?.includes(machineId);
  const currentHp = state.health?.[machineId] ?? maxHp;
  if (!isBroken && currentHp >= maxHp) return { repaired: false, maxHp };
  if (state.broken) {
    state.broken = state.broken.filter((b) => b !== machineId);
    if (!state.broken.length) delete state.broken;
  }
  if (state.health) {
    delete state.health[machineId];
    if (!Object.keys(state.health).length) delete state.health;
  }
  if (state.repairAtMs) {
    delete state.repairAtMs[machineId];
    if (!Object.keys(state.repairAtMs).length) delete state.repairAtMs;
  }
  wakeRepaired(state, machineId);
  return { repaired: true, maxHp };
}
/** What the lanes of a machine say until their next second of work. */
export function wakeRepaired(state: FloorState, machineId: string) {
  for (const id of lanesOf(state, machineId))
    if (state.status[id] === "damaged")
      state.status[id] = state.plants[id]!.job
        ? "working"
        : orderOpen(state.orders?.[id])
          ? "starved"
          : "idle";
}

export function saveFloor(floor: Floor) {
  return JSON.stringify(floor.state);
}
export function loadFloor(
  catalog: ReadonlyMap<string, Product>,
  saved: string,
): Floor {
  const state = JSON.parse(saved) as FloorState;
  if (state.version !== 1) throw Error("Unknown factory save");
  const net = compileNetwork(state.layout);
  if (state.belts.loads.length !== net.slots.length)
    throw Error("Factory save does not match its layout");
  addLanes({ layout: state.layout, state });
  return { catalog, net, state };
}

/** Stock everywhere on the floor: bins, belts, machine buffers and the inputs
 * held by running batches. Only finished recipes may change it. */
export function census(floor: Floor): Bill {
  const { state, net } = floor;
  const sum: Bill = {};
  const count = (bill: Bill) => {
    for (const [id, n] of Object.entries(bill)) if (n) add(sum, id, n);
  };
  for (const bin of Object.values(state.bins)) count(bin.stock);
  for (const tank of Object.values(state.tanks))
    count({ [tank.product]: tank.stock });
  for (const p of Object.values(state.plants)) {
    count(p.input);
    count(p.output);
    if (p.staged) count(p.staged.inputs);
    if (p.job) count(p.job.escrow);
  }
  for (const load of loadsOn(net, state.belts)) add(sum, load.product, 1);
  return sum;
}

/** Read-only state for windows and lights. The machine panels are drawn by
 * another part of the game, this only says what is true. */
export type FloorReport = {
  powered: boolean;
  loads: number;
  pieces: { id: string; state: PieceState }[];
  /** One entry for each lane. */
  machines: {
    id: string;
    machine: string;
    /** 1 for the first. */
    lane: number;
    /** What it makes. */
    order: string;
    /** How much of it, when somebody said so. */
    job?: Order;
    status: PlantStatus;
    /** 0..1 through the current batch. */
    progress: number;
    remainingMs: number;
    input: Bill;
    needs: Bill;
    output: Bill;
    /** Still missing for the next batch. */
    missing: Bill;
    /** Goods at an inlet that a starved machine cannot use now. They hold up
     * whatever stands behind them on the same belt. */
    refused: string[];
  }[];
  bins: { id: string; stock: Bill; capacity: number; closed: boolean }[];
};
export function floorReport(floor: Floor): FloorReport {
  const { state, net, catalog } = floor;
  const atInlet = new Map<string, string[]>();
  net.slots.forEach(({ sink }, s) => {
    const load = state.belts.loads[s];
    if (sink === undefined || !load) return;
    const { owner } = net.sinks[sink];
    atInlet.set(owner, [...(atInlet.get(owner) ?? []), load.product]);
  });
  const lanes = state.layout.machines.flatMap((m) =>
    laneIds(m).map((id, i) => ({ machine: m.id, id, lane: i + 1 })),
  );
  /** Still missing for the next batch of a lane. */
  const lacks = (laneId: string) => {
    const plant = state.plants[laneId]!,
      missing: Bill = {};
    for (const [id, n] of Object.entries(
      recipeOf(catalog, plant)?.inputs ?? {},
    ))
      if (partHeld(plant, id) < n) missing[id] = n - partHeld(plant, id);
    return missing;
  };
  return {
    powered: state.powered,
    loads: loadsOn(net, state.belts).length,
    pieces: net.pieces.map((p, i) => ({
      id: p.id,
      state: pieceState(net, state.belts, i, faultOf(state, p.id)),
    })),
    machines: lanes.map(({ machine, id, lane }) => {
      const plant = state.plants[id]!;
      const recipe = recipeOf(catalog, plant);
      const length = (recipe ? batchSeconds(recipe) : 1) * 1000;
      const remainingMs = plant.job?.remainingMs ?? 0;
      const missing = lacks(id);
      return {
        id,
        machine,
        lane,
        order: plant.target,
        job: state.orders?.[id],
        status: state.status[id],
        progress: plant.job ? 1 - remainingMs / length : 0,
        remainingMs,
        input: {
          ...plant.input,
          ...Object.fromEntries(
            Object.keys(plant.staged?.inputs ?? {}).map((id) => [
              id,
              partHeld(plant, id),
            ]),
          ),
        },
        needs: { ...recipe?.inputs },
        output: { ...plant.output },
        missing,
        refused:
          state.status[id] === "starved"
            ? (atInlet.get(machine) ?? []).filter(
                (goods) =>
                  !missing[goods] &&
                  // Another lane takes it as soon as it has room.
                  !lanes.some(
                    (other) =>
                      other.machine === machine &&
                      orderOpen(state.orders?.[other.id]) &&
                      lacks(other.id)[goods],
                  ),
              )
            : [],
      };
    }),
    bins: Object.entries(state.bins).map(([id, bin]) => ({
      id,
      stock: { ...bin.stock },
      capacity: bin.capacity,
      closed: !!bin.closed,
    })),
  };
}
