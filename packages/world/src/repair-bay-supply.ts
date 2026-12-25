/**
 * What a repair bay fetches by itself (#1241): only from the cargo grid of the ship, and only while
 * something is there to repair. A person loads the bay out of the bag as before.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import type { Bill } from "@sidereal/content/industry-core";
import { repairRecipe, type RepairPace } from "@sidereal/sim/manufacturing";
import { itemsIn, takeFromCrate } from "./factory-lines";
import { gridStorageOf } from "./grid-storage";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;
const KIT = "patch-kit";

/** What the bay lacks and the cargo grid has: patch kits, else the parts for one batch of them, and
 * the parts for a drone when it has none. */
export function bayWantsFromGrid(
  ctx: Pick<Context, "db">,
  shipId: string,
  stock: Bill,
  { drones, slots }: { drones: readonly unknown[]; slots: number },
  pace: RepairPace = "",
): Bill | undefined {
  const kits = !stock[KIT];
  const there: Bill = {};
  for (const { container } of gridStorageOf(ctx.db, shipId))
    for (const item of itemsIn(ctx, container.id))
      there[item.definitionId] =
        (there[item.definitionId] ?? 0) + (item.quantity ?? 1);
  /** The rest of one batch, at the usual pace when the grid cannot complete the chosen one. */
  const batch = (made: keyof typeof REPAIR_RECIPES) => {
    for (const { inputs } of [
      repairRecipe(made, pace),
      repairRecipe(made, ""),
    ]) {
      const rest = Object.entries(inputs)
        .map(([id, n]) => [id, n - (stock[id] ?? 0)] as const)
        .filter(([, n]) => n > 0);
      if (rest.every(([id, n]) => (there[id] ?? 0) >= n))
        return Object.fromEntries(rest);
    }
    return {};
  };
  const wanted: Bill = {
    ...(drones.length ? {} : batch("repair-drone")),
    ...(!kits
      ? {}
      : there[KIT]
        ? { [KIT]: Math.min(there[KIT], slots * 2) }
        : batch(KIT)),
  };
  return Object.keys(wanted).length ? wanted : undefined;
}

/** Take these out of the containers on the cargo grid. */
export function takeFromGrid(ctx: Context, shipId: string, wanted: Bill) {
  for (const { container } of gridStorageOf(ctx.db, shipId))
    for (const id of Object.keys(wanted)) {
      const here = itemsIn(ctx, container.id).reduce(
        (n, i) => n + (i.definitionId === id ? (i.quantity ?? 1) : 0),
        0,
      );
      const take = Math.min(here, wanted[id]!);
      if (take < 1) continue;
      takeFromCrate(ctx, container.id, id, take);
      wanted = { ...wanted, [id]: wanted[id]! - take };
    }
}
