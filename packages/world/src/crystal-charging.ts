import { stockKey } from "@sidereal/content/material-stock";
/** Cut drive crystals in containers on the cargo grid of a ship take up a charge while its pilot holds it
 * in the heart of a plasma storm. Called by `ship-hazards`, which knows the storm and the pilot; the rate is
 * in `@sidereal/content/technology`. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import {
  CRYSTAL_CHARGE as CHARGE,
  isGoodOpen,
} from "@sidereal/content/technology";
import type { Hazard } from "@sidereal/sim/area-hazards";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import {
  addToCrate,
  beforeCrateChange,
  itemsIn,
  takeFromCrate,
} from "./factory-lines";
import { gridStorageOf } from "./grid-storage";
import type world from "./index";
import { noteShipMining } from "./mining";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
const PERIOD_S = 30,
  PERIOD = BigInt(PERIOD_S * 1e6);

/** A place that charges crystals, for a ship so far inside. */
export const chargesCrystals = ({ harm, share }: Hazard, depthM: number) =>
  harm?.kind === "plasma" && share(depthM) >= CHARGE.heartShare;

export function chargeCrystals(
  ctx: Context,
  shipId: string,
  previous: bigint | undefined,
  now: bigint,
) {
  if (!isGoodOpen(CHARGE.to) || !periodStarts(previous, now, PERIOD)) return;
  const crates = gridStorageOf(ctx.db, shipId).map((g) => g.container.id),
    cutIn = (id: string, grade: number) =>
      itemsIn(ctx, id).reduce(
        (n, i) =>
          n +
          (i.definitionId === CHARGE.from && (i.grade ?? 1) === grade
            ? (i.quantity ?? 1)
            : 0),
        0,
      );
  const units =
    Math.floor(CHARGE.unitsAMinute / 2) +
    Number((now / PERIOD) % 2n) * (CHARGE.unitsAMinute % 2);
  if (!units) return;
  let left = units,
    full = false;
  charging: for (const grade of [1, 2, 3])
    for (const id of crates) {
      if (!cutIn(id, grade)) continue;
      beforeCrateChange(ctx, crates);
      const cut = Math.min(left, cutIn(id, grade));
      if (!cut) continue;
      let more = cut;
      // Beside the cut ones first, then wherever there is room.
      for (const into of [id, ...crates.filter((other) => other !== id)])
        if (more)
          more -= addToCrate(
            ctx,
            into,
            stockKey(CHARGE.to, grade),
            more,
            CRAFTED_ITEM_SOURCE,
          );
      if (more < cut)
        takeFromCrate(ctx, id, stockKey(CHARGE.from, grade), cut - more);
      left -= cut - more;
      full ||= more > 0;
      if (!left || full) break charging;
    }
  if (left < units || full)
    noteShipMining(
      ctx,
      shipId,
      full
        ? "No room on the cargo grid for charged crystals"
        : "Drive crystals take up a charge",
      now,
    );
}
