/** Proposed one-second factory transactions. The caller owns the snapshot
 * and supplies metered power, fuel energy and cooling at each underfloor tap. */
import {
  FACTORY_PROFILES,
  machineLayout,
  type MachineSize,
  transportFor,
} from "@sidereal/content/factory";
import {
  FACILITIES,
  type Product,
  type Bill,
} from "@sidereal/content/industry-core";
import { queueBatch, runBatch, type Workcell } from "./manufacturing";

type Transport = ReturnType<typeof transportFor>;
type Services = { powerKj: number; coolingKj: number; fuelKj: number };
type Catalog = ReadonlyMap<string, Product>;
export type Plant = Workcell & {
  size: MachineSize;
  target: string;
  // Partial recipe debit for sequential manual loading. No spare buffer.
  staged?: { target: string; inputs: Bill };
  input: Bill;
  output: Bill;
  deposit?: { source: string; remaining: number };
};
export type Link = {
  from: string;
  to: string;
  product: string;
  via: Transport;
  lane?: number;
};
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
  const product = catalog.get(plant.target);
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
  return product;
}

function singleStack(bin: Bill) {
  const stacks = Object.keys(bin).filter((id) => bin[id] > 0);
  if (stacks.length > 1) throw Error("Only one stack fits");
  return stacks[0];
}
function checkManual(p: Plant, order: Product) {
  const id = singleStack(p.input);
  singleStack(p.output);
  if (id && !order.recipe?.inputs[id]) throw Error("Wrong manual input");
  if (p.staged) {
    if (p.staged.target !== p.target || p.job || !order.recipe)
      throw Error("Finish or unload the current batch");
    for (const [part, n] of Object.entries(p.staged.inputs)) {
      if (!order.recipe.inputs[part] || count(n) > order.recipe.inputs[part])
        throw Error("Invalid staged quantity");
    }
  }
}

/** Move just the missing ingredient into a partially assembled recipe.
 * Changing orders requires returning staged materials to the caller. */
export function unloadManualBatch(p: Plant): Bill {
  if (p.size !== "sm" || p.job) throw Error("Cannot unload");
  const stock = p.staged?.inputs ?? {};
  delete p.staged;
  return stock;
}
function stageManual(p: Plant, inputs: Bill) {
  const id = singleStack(p.input);
  const staged = (p.staged ??= { target: p.target, inputs: {} }).inputs;
  if (id) {
    const n = Math.min(inputs[id] - (staged[id] ?? 0), p.input[id]);
    staged[id] = (staged[id] ?? 0) + n;
    p.input[id] -= n;
    if (!p.input[id]) delete p.input[id];
  }
  return staged;
}

function operate(plant: Plant, product: Product, supply: Services) {
  const profile = FACTORY_PROFILES[plant.facility];
  const [power, seconds] = FACILITIES[plant.facility];
  const r = product.recipe;
  if (plant.size === "sm" && used(plant.output) && !plant.output[product.id])
    return "blocked";
  if (used(plant.output) + (r?.output ?? 1) > profile.bufferUnits)
    return "blocked";
  const stock =
    plant.size === "sm" && r && !plant.job && Object.keys(r.inputs).length > 1
      ? stageManual(plant, r.inputs)
      : plant.input;
  if (
    !plant.job &&
    (r
      ? Object.entries(r.inputs).some(([id, n]) => (stock[id] ?? 0) < n)
      : !plant.deposit?.remaining)
  )
    return "starved";
  if (supply.powerKj < power) return "power";
  if (supply.coolingKj < profile.heatKw) return "cooling";
  if (supply.fuelKj < profile.fuelKw) return "fuel";
  if (!plant.job) {
    if (r) {
      queueBatch(plant, stock, product);
      delete plant.staged;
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
            seconds,
            output: 1,
            inputs: { [product.id]: 1 },
            energyKj: power * seconds,
          },
        },
      );
      plant.deposit!.remaining--;
    }
  }
  const energy = runBatch(plant, plant.output, 1000, power * 1000);
  supply.powerKj -= energy / 1000;
  supply.coolingKj -= profile.heatKw;
  supply.fuelKj -= profile.fuelKw;
  return plant.job ? "working" : "completed";
}

/** One filtered route per output channel. Route first, then run machines.
 * Output made in this tick cannot also cross a belt in the same tick. */
export function stepFactory(
  catalog: Catalog,
  plants: Record<string, Plant>,
  links: readonly Link[],
  taps: Record<string, Services>,
) {
  const keys = Object.keys(plants).sort();
  const orders = new Map<string, Product>();
  for (const key of keys) {
    const p = plants[key],
      tap = taps[key];
    if (!tap) throw Error("Missing service connection");
    count(tap.powerKj);
    count(tap.fuelKj);
    count(tap.coolingKj);
    if (p.deposit) count(p.deposit.remaining);
    if (
      Math.max(used(p.input), used(p.output)) >
      FACTORY_PROFILES[p.facility].bufferUnits
    )
      throw Error("Buffer overflow");
    const order = cycle(catalog, p);
    if (p.size === "sm") checkManual(p, order);
    else if (p.staged) throw Error("Unexpected manual batch");
    orders.set(key, order);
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
    for (const [key, direction] of [
      [link.from, "out"],
      [link.to, "in"],
    ] as const) {
      const p = plants[key];
      const lane = count(link.lane ?? 0);
      const port = kind + "_" + direction + (lane ? "_" + (lane + 1) : "");
      if (!machineLayout(p.facility, p.size).ports.some((s) => s.name === port))
        throw Error("Missing transport port");
      const channel = key + ":" + port;
      if (channels.has(channel))
        throw Error(
          direction === "out"
            ? "Output already connected"
            : "Input already connected",
        );
      channels.add(channel);
    }
  }
  // Stable priority, with each input limited to its next recipe so an
  // abundant ingredient cannot starve the others of buffer space.
  for (const link of links) {
    const bin = plants[link.from].output,
      dest = plants[link.to],
      id = link.product;
    const need =
      orders.get(link.to)!.recipe!.inputs[id] - (dest.input[id] ?? 0);
    const n = Math.min(
      throughput[link.via],
      bin[id] ?? 0,
      need,
      FACTORY_PROFILES[dest.facility].bufferUnits - used(dest.input),
    );
    if (n > 0) {
      bin[id] -= n;
      dest.input[id] = (dest.input[id] ?? 0) + n;
    }
  }
  return Object.fromEntries(
    keys.map((key) => [key, operate(plants[key], orders.get(key)!, taps[key])]),
  );
}
