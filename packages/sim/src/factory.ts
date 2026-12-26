/** Proposed one-second factory transactions. The caller owns the snapshot
 * and supplies metered power, fuel energy and cooling at each underfloor tap. */
import {
  FACTORY_PROFILES,
  MACHINE_SIZES,
  machineLayout,
  type MachinePort,
  type MachineSize,
  transportFor,
} from "@sidereal/content/factory";
import {
  MACHINE_LIMITS,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import {
  besideProduct,
  FACILITIES,
  INDUSTRY_REVISION,
  madeIn,
  type Product,
  type Bill,
} from "@sidereal/content/industry-core";
import {
  canConnectProductRun,
  placedMachinePorts,
  placedPort,
  underfloorServiceStatus,
  type MachinePlacement,
  type Point3,
  type UnderfloorServiceStatus,
} from "./factory-connections";
import { queueBatch, runBatch, type Workcell } from "./manufacturing";

export {
  canConnectProductRun,
  canSnapProduct,
  canSnapService,
  placedMachinePorts,
  placedPort,
  underfloorServiceStatus,
  type MachinePlacement,
  type Point3,
  type UnderfloorServiceStatus,
} from "./factory-connections";

export type Transport = ReturnType<typeof transportFor>;
export type Services = { powerKj: number; coolingKj: number; fuelKj: number };
export type StepFactoryOptions = {
  risers?: readonly MachinePort[];
};
type Catalog = ReadonlyMap<string, Product>;
export type Plant = Workcell & {
  size: MachineSize;
  target: string;
  /** Server-quoted recipe, pinned for the lifetime of this selection. */
  work?: Product;
  /** Staffed hand-weapon order. Keep its quoted level until collection. */
  madeLevel?: number;
  /** Goods of a recipe with several parts, laid aside for the coming batches of a small
   * machine. Its one slot is free again for the next part. */
  staged?: { target: string; inputs: Bill };
  input: Bill;
  output: Bill;
  deposit?: { source: string; remaining: number };
  placement?: MachinePlacement;
};
export type Link = {
  from: string;
  to: string;
  product: string;
  via: Transport;
  lane?: number;
  fromLane?: number;
  toLane?: number;
  path?: readonly Point3[];
};
/** Each lane of a larger machine works by itself, as a plant of its own (owner, 2026-12-26). The
 * first has the id of its machine, so a line saved before there were lanes reads the same. */
const LANE_MARK = "~";
export const laneIds = ({ id, size }: { id: string; size: MachineSize }) =>
  Array.from({ length: MACHINE_SIZES.indexOf(size) + 1 }, (_, i) =>
    i ? id + LANE_MARK + (i + 1) : id,
  );
/** The machine that a lane is part of. */
export const machineOfLane = (laneId: string) => laneId.split(LANE_MARK)[0]!;

const throughput = { belt: 4, gantry: 1, gas: 12, liquid: 8 };

function count(n: number) {
  if (!Number.isSafeInteger(n) || n < 0)
    throw Error("Invalid factory quantity");
  return n;
}
function used(bin: Bill) {
  return count(Object.values(bin).reduce((total, n) => total + count(n), 0));
}
function cycle(catalog: Catalog, plant: Plant) {
  const target = plant.work ?? catalog.get(plant.target),
    product = target && madeIn(target, plant.facility);
  if (
    !product ||
    (product.recipe?.facility ?? "extractor") !== plant.facility ||
    (plant.job && plant.job.product !== plant.target)
  )
    throw Error("Invalid production order");
  if (
    !product.recipe &&
    (!plant.deposit || plant.deposit.source !== product.source)
  )
    throw Error("Wrong resource deposit");
  if (plant.job) {
    if (plant.job.revision !== INDUSTRY_REVISION)
      throw Error("Unrecognised recipe revision");
    if (
      !Number.isSafeInteger(plant.job.remainingMs) ||
      plant.job.remainingMs <= 0 ||
      !Number.isSafeInteger(plant.job.output) ||
      plant.job.output <= 0
    )
      throw Error("Invalid manufacturing step");
    used(plant.job.escrow);
  }
  return product;
}

function singleStack(bin: Bill) {
  const stacks = Object.keys(bin).filter((id) => bin[id] > 0);
  if (stacks.length > 1) throw Error("Only one stack fits");
  return stacks[0];
}
/** No machine of any day holds more. */
const MOST_HELD = MACHINE_LIMITS.bufferUnits[1];
function checkManual(p: Plant, order: Product) {
  const id = singleStack(p.input);
  singleStack(p.output);
  if (id && !order.recipe?.inputs[id]) throw Error("Wrong manual input");
  if (p.staged) {
    if (p.staged.target !== p.target || !order.recipe)
      throw Error("Finish or unload the current batch");
    if (Object.keys(order.recipe.inputs).length <= 1)
      throw Error("Unexpected manual batch");
    for (const [part, n] of Object.entries(p.staged.inputs)) {
      // What lay in it before somebody made it smaller stays until it is used.
      if (
        count(n) < 1 ||
        n > manualMost(p, order.recipe.inputs, part, MOST_HELD)
      )
        throw Error("Invalid staged quantity");
    }
  }
}

/** Take what is laid aside out again. Changing orders returns it to the caller. */
export function unloadManualBatch(p: Plant): Bill {
  if (p.size !== "sm" || p.job) throw Error("Cannot unload");
  const stock = { ...p.staged?.inputs };
  delete p.staged;
  return stock;
}
/** The most of one part that a small machine holds. Of a recipe with several parts it lays
 * aside whole batches, so that no part takes the room of another. */
function manualMost(
  p: Plant,
  inputs: Bill,
  id: string,
  bufferUnits = machineNumbers(p.facility).bufferUnits,
) {
  if (!inputs[id]) return 0;
  if (p.work?.recipe?.id.includes("workshop/part/")) return inputs[id];
  return Object.keys(inputs).length > 1
    ? inputs[id] * Math.max(1, Math.floor(bufferUnits / used(inputs)))
    : bufferUnits;
}
/** How much more of one part a person can put into a small machine. */
export const manualRoom = (p: Plant, inputs: Bill, id: string) =>
  Math.min(
    machineNumbers(p.facility).bufferUnits,
    Math.max(0, manualMost(p, inputs, id) - partHeld(p, id)),
  );
/** Goods from a person's hands. The caller has asked `manualRoom`. */
export function loadManual(p: Plant, inputs: Bill, id: string, n: number) {
  if (Object.keys(inputs).length > 1) stage(p, id, n);
  else p.input[id] = (p.input[id] ?? 0) + n;
}
function stage(p: Plant, id: string, n: number) {
  const staged = (p.staged ??= { target: p.target, inputs: {} }).inputs;
  staged[id] = (staged[id] ?? 0) + n;
}
/** Empty the slot, so that another part can come in, also while a batch runs. */
function stageManual(p: Plant, inputs: Bill) {
  const id = singleStack(p.input);
  if (id) {
    const most = manualMost(p, inputs, id) - (p.staged?.inputs[id] ?? 0);
    const n = Math.min(p.input[id], most);
    if (n > 0) stage(p, id, n);
    if (n > 0 && !(p.input[id] -= n)) delete p.input[id];
  }
  return p.staged?.inputs ?? {};
}

/** Goods held for the next batches. A small machine lays the goods of a recipe
 * with several parts aside one after another. */
export const partHeld = (p: Plant, id: string) =>
  (p.input[id] ?? 0) + (p.staged?.inputs[id] ?? 0);
/** How many more of one part a machine takes from a belt or pipe. */
export function partRoom(p: Plant, id: string, need: number) {
  // One stack at a time in a small machine: another part waits outside.
  if (p.size === "sm" && (singleStack(p.input) ?? id) !== id) return 0;
  return Math.max(
    0,
    Math.min(
      need - partHeld(p, id),
      machineNumbers(p.facility).bufferUnits - used(p.input),
    ),
  );
}

/** A large order holds its incoming lots in order escrow, independent of the physical
 * input. Only this batch fits. Cancellation before machining leaves them recoverable. */
function stageLots(p: Plant, inputs: Bill) {
  for (const [id, n] of Object.entries(p.input)) {
    const moved = Math.min(n, (inputs[id] ?? 0) - (p.staged?.inputs[id] ?? 0));
    if (moved <= 0) continue;
    stage(p, id, moved);
    if (!(p.input[id] -= moved)) delete p.input[id];
  }
  return p.staged?.inputs ?? {};
}
function operate(
  plant: Plant,
  product: Product,
  supply: Services,
  serviceStatus?: UnderfloorServiceStatus,
) {
  const profile = machineNumbers(plant.facility);
  const power = profile.powerKw;
  const r = product.recipe;
  const yieldCount = plant.job?.output ?? r?.output ?? 1;
  if (plant.size === "sm" && used(plant.output) && !plant.output[product.id])
    return "blocked";
  if (used(plant.output) + yieldCount > profile.bufferUnits) return "blocked";
  const stock = r?.id.includes("workshop/part/")
    ? stageLots(plant, r.inputs)
    : plant.size === "sm" && r && Object.keys(r.inputs).length > 1
      ? stageManual(plant, r.inputs)
      : plant.input;
  if (
    !plant.job &&
    (r
      ? Object.entries(r.inputs).some(([id, n]) => (stock[id] ?? 0) < n)
      : !plant.deposit?.remaining)
  )
    return "starved";
  const stepMs = Math.min(1000, plant.job?.remainingMs ?? 1000);
  const needPower = Math.ceil((power * stepMs) / 1000);
  const needCooling = Math.ceil((profile.heatKw * stepMs) / 1000);
  const needFuel = Math.ceil((profile.fuelKw * stepMs) / 1000);
  if ((serviceStatus && !serviceStatus.power) || supply.powerKj < needPower)
    return "power";
  if (
    (serviceStatus && !serviceStatus.coolant) ||
    supply.coolingKj < needCooling
  )
    return "cooling";
  if ((serviceStatus && !serviceStatus.fuel) || supply.fuelKj < needFuel)
    return "fuel";
  if (!plant.job) {
    if (r) {
      queueBatch(plant, stock, product);
      const rest = Object.entries(plant.staged?.inputs ?? {}).filter(
        ([, n]) => n,
      );
      if (rest.length) plant.staged!.inputs = Object.fromEntries(rest);
      else delete plant.staged;
    } else {
      // Hold the unit from the finite deposit while the cutter runs.
      queueBatch(
        plant,
        { [product.id]: 1 },
        {
          ...product,
          recipe: {
            facility: "extractor",
            id: "extract:" + product.id,
            seconds: FACILITIES.extractor[1],
            output: 1,
            inputs: { [product.id]: 1 },
            energyKj: power * FACILITIES.extractor[1],
          },
        },
      );
      plant.deposit!.remaining--;
    }
  }
  const waste = plant.job?.waste ?? r?.waste;
  const energy = runBatch(plant, plant.output, 1000, power * 1000);
  supply.powerKj -= Math.ceil(energy / 1000);
  supply.coolingKj -= needCooling;
  supply.fuelKj -= needFuel;
  if (plant.job) return "working";
  // What nobody takes away never stops the machine: it leaves room for the next batch, and the
  // rest is lost, as in a small machine.
  for (const [id, n] of besideProduct({ waste }, plant.size)) {
    const room = profile.bufferUnits - used(plant.output) - yieldCount;
    const kept = Math.min(n, room);
    if (kept > 0) plant.output[id] = (plant.output[id] ?? 0) + kept;
  }
  return "completed";
}

/** One filtered route per output channel. Route first, then run machines.
 * Output made in this tick cannot also cross a belt in the same tick. */
export function stepFactory(
  catalog: Catalog,
  plants: Record<string, Plant>,
  links: readonly Link[],
  taps: Record<string, Services>,
  options?: StepFactoryOptions,
) {
  const keys = Object.keys(plants).sort();
  const orders = new Map<string, Product>();
  const layouts = new Map<string, ReturnType<typeof machineLayout>>();
  const services = new Map<string, UnderfloorServiceStatus>();
  for (const key of keys) {
    const p = plants[key],
      tap = taps[key];
    if (!tap) throw Error("Missing service connection");
    count(tap.powerKj);
    count(tap.fuelKj);
    count(tap.coolingKj);
    if (!Object.hasOwn(FACTORY_PROFILES, p.facility))
      throw Error("Invalid production order");
    const layout = machineLayout(p.facility, p.size);
    if (p.deposit) count(p.deposit.remaining);
    if (Math.max(used(p.input), used(p.output)) > MOST_HELD)
      throw Error("Buffer overflow");
    const order = cycle(catalog, p);
    if (p.size === "sm") checkManual(p, order);
    else if (p.staged && !p.work?.recipe?.id.includes("workshop/part/"))
      throw Error("Unexpected manual batch");
    if (p.placement) placedMachinePorts(p.facility, p.size, p.placement);
    if (options?.risers !== undefined) {
      if (!p.placement) throw Error("Missing machine placement");
      services.set(
        key,
        underfloorServiceStatus(
          p.facility,
          p.size,
          p.placement,
          options.risers,
        ),
      );
    }
    orders.set(key, order);
    layouts.set(key, layout);
  }
  const channels = new Set<string>();
  for (const link of links) {
    const order = orders.get(link.to),
      source = orders.get(link.from);
    if (
      !order ||
      !source ||
      link.from === link.to ||
      source.id !== link.product ||
      !order.recipe?.inputs[link.product] ||
      transportFor(source) !== link.via
    )
      throw Error("Incompatible transport");
    const kind =
      link.via === "belt" || link.via === "gantry" ? "solid" : "fluid";
    const endpoints: MachinePort[] = [];
    for (const [key, direction, rawLane] of [
      [link.from, "out", link.fromLane ?? link.lane ?? 0],
      [link.to, "in", link.toLane ?? link.lane ?? 0],
    ] as const) {
      const lane = count(rawLane);
      const portName = kind + "_" + direction + (lane ? "_" + (lane + 1) : "");
      const port = layouts.get(key)!.ports.find((s) => s.name === portName);
      if (!port) throw Error("Missing transport port");
      const channel = key + ":" + portName;
      if (channels.has(channel))
        throw Error(
          direction === "out"
            ? "Output already connected"
            : "Input already connected",
        );
      channels.add(channel);
      endpoints.push(port);
    }
    const fromPlace = plants[link.from].placement;
    const toPlace = plants[link.to].placement;
    if (
      link.path !== undefined ||
      fromPlace !== undefined ||
      toPlace !== undefined
    ) {
      if (!fromPlace || !toPlace) throw Error("Missing machine placement");
      const fromPort = placedPort(
        endpoints[0],
        fromPlace.x,
        fromPlace.y,
        fromPlace.z,
        fromPlace.turns,
      );
      const toPort = placedPort(
        endpoints[1],
        toPlace.x,
        toPlace.y,
        toPlace.z,
        toPlace.turns,
      );
      if (!canConnectProductRun(fromPort, toPort, link.path))
        throw Error("Unsnapped transport route");
    }
  }
  // Stable priority, with each input limited to its next recipe so an
  // abundant ingredient cannot starve the others of buffer space.
  for (const link of links) {
    const bin = plants[link.from].output,
      dest = plants[link.to],
      id = link.product;
    const n = Math.min(
      throughput[link.via],
      bin[id] ?? 0,
      partRoom(dest, id, orders.get(link.to)!.recipe!.inputs[id]),
    );
    if (n > 0) {
      bin[id] -= n;
      dest.input[id] = (dest.input[id] ?? 0) + n;
    }
  }
  return Object.fromEntries(
    keys.map((key): [string, ReturnType<typeof operate>] => [
      key,
      operate(plants[key], orders.get(key)!, taps[key], services.get(key)),
    ]),
  );
}
