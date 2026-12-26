import {
  batchSeconds,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import {
  INDUSTRY_REVISION,
  type Bill,
  type Facility,
  type Product,
  REPAIR_RECIPES,
} from "@sidereal/content/industry-core";

import { ABILITY_RULES } from "@sidereal/content/progression";

export interface Workcell {
  facility: Facility;
  job?: {
    revision: number;
    product: string;
    remainingMs: number;
    escrow: Bill;
    output: number;
    waste?: Bill;
  };
}

// Mutate a caller-owned transaction snapshot. Validate the complete debit
// before touching the hopper, even when several plants share a stockpile.
export function reserveMaterials(stock: Bill, inputs: Bill) {
  for (const [key, n] of Object.entries(inputs)) {
    if (
      !Number.isSafeInteger(n) ||
      n <= 0 ||
      !Number.isSafeInteger(stock[key]) ||
      stock[key] < n
    )
      throw Error("Insufficient " + key);
  }
  for (const [key, n] of Object.entries(inputs)) stock[key] -= n;
}
export function queueBatch(cell: Workcell, stock: Bill, product: Product) {
  const r = product.recipe;
  if (!r || r.facility !== cell.facility) throw Error("Incompatible facility");
  if (cell.job) throw Error("Facility busy");
  beginBatch(cell, stock, product.id, { ...r, seconds: batchSeconds(r) });
}

export function queueRepairBatch(
  cell: Workcell,
  stock: Bill,
  id: keyof typeof REPAIR_RECIPES,
  pace: RepairPace = "",
) {
  if (cell.facility !== "fabricator_sm" || cell.job)
    throw Error("Repair fabricator unavailable");
  beginBatch(cell, stock, id, repairRecipe(id, pace));
}

/** How a repair bay works a batch: as usual, faster for more material, or slower for more goods. */
export type RepairPace = "" | "rush" | "thrift";
export const isRepairPace = (value: string): value is RepairPace =>
  value === "" || value === "rush" || value === "thrift";
export function repairRecipe(
  id: keyof typeof REPAIR_RECIPES,
  pace: RepairPace,
): Pick<NonNullable<Product["recipe"]>, "inputs" | "seconds" | "output"> {
  const { inputs, seconds, output } = REPAIR_RECIPES[id];
  if (pace === "rush")
    return {
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([key, n]) => [
          key,
          n + ABILITY_RULES.rush.extraInput,
        ]),
      ),
      seconds: seconds * ABILITY_RULES.rush.time,
      output,
    };
  if (pace === "thrift")
    return {
      inputs,
      seconds: seconds * ABILITY_RULES.thrift.time,
      output: output + ABILITY_RULES.thrift.extraOutput,
    };
  return { inputs, seconds, output };
}

function beginBatch(
  cell: Workcell,
  stock: Bill,
  product: string,
  r: Pick<
    NonNullable<Product["recipe"]>,
    "inputs" | "seconds" | "output" | "waste"
  >,
) {
  reserveMaterials(stock, r.inputs);
  cell.job = {
    revision: INDUSTRY_REVISION,
    product,
    remainingMs: r.seconds * 1000,
    escrow: { ...r.inputs },
    output: r.output,
    ...(r.waste && { waste: { ...r.waste } }),
  };
}

// Fixed simulation steps only. A stopped machine consumes no energy. The
// job pins its debit, duration and output to avoid changing an in-flight run.
export function runBatch(
  cell: Workcell,
  stock: Bill,
  ms: number,
  availableJ: number,
) {
  const job = cell.job;
  if (!job) return 0;
  if (job.revision !== INDUSTRY_REVISION)
    throw Error("Unrecognised recipe revision");
  if (
    !Number.isSafeInteger(ms) ||
    ms <= 0 ||
    !Number.isSafeInteger(availableJ) ||
    availableJ < 0
  )
    throw Error("Invalid manufacturing step");
  const kw = machineNumbers(cell.facility).powerKw;
  const work = Math.min(ms, job.remainingMs, Math.floor(availableJ / kw));
  if (work === job.remainingMs) {
    const n = (stock[job.product] ?? 0) + job.output;
    if (!Number.isSafeInteger(n)) throw Error("Hopper full");
    stock[job.product] = n;
    delete cell.job;
  } else job.remainingMs -= work;
  return kw * work;
}
