import type { Identity } from "spacetimedb";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";

type Db = ViewCtx<InferSchema<typeof world>>["db"];

/** Only for station duties. Discovery, tester grants and developer rights are independent. */
export function stationStaff(
  db: Partial<Pick<Db, "stationTester">>,
  owner: Identity,
) {
  const tester = db.stationTester?.owner.find(owner);
  return !!tester && !tester.visitor;
}
