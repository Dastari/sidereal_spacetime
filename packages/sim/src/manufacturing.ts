import {
  FACILITIES,
  INDUSTRY_REVISION,
  type Bill,
  type Facility,
  type Product,
} from "@sidereal/content/manufacturing";

export interface Workcell {
  facility: Facility;
  job?: {
    revision: number;
    product: string;
    remainingMs: number;
    escrow: Bill;
    output: number;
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
  reserveMaterials(stock, r.inputs);
  cell.job = {
    revision: INDUSTRY_REVISION,
    product: product.id,
    remainingMs: r.seconds * 1000,
    escrow: { ...r.inputs },
    output: r.output,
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
  const kw = FACILITIES[cell.facility][0];
  const work = Math.min(ms, job.remainingMs, Math.floor(availableJ / kw));
  if (work === job.remainingMs) {
    const n = (stock[job.product] ?? 0) + job.output;
    if (!Number.isSafeInteger(n)) throw Error("Hopper full");
    stock[job.product] = n;
    delete cell.job;
  } else job.remainingMs -= work;
  return kw * work;
}
