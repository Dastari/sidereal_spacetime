import type { Identity } from "spacetimedb";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { rowsOfStep } from "./step-memory";

type Db = ViewCtx<InferSchema<typeof world>>["db"];

const STAFF_STEP_KEY = Symbol("station-staff");

/** Only for station duties. Discovery, tester grants and developer rights are independent. */
export function stationStaff(
  db: Partial<Pick<Db, "stationTester">>,
  owner: Identity,
) {
  const table = db.stationTester;
  if (!table) return false;
  // Inside a world step (`rowsOfStep` active; never in views), `stationTester` is immutable and small.
  const cached = rowsOfStep(db, STAFF_STEP_KEY, () => {
    const count = table.count?.();
    if (count === 0n) return new Set<string>();
    if (count !== undefined && count <= 256n) {
      const staff = new Set<string>();
      for (const row of table.iter())
        if (!row.visitor) staff.add(row.owner.toHexString());
      return staff;
    }
    return null;
  });
  if (cached !== undefined && cached !== null)
    return cached.size > 0 && cached.has(owner.toHexString());
  const tester = table.owner.find(owner);
  return !!tester && !tester.visitor;
}
