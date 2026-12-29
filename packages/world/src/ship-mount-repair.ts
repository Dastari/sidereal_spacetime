import { cleanMarks } from "./surface-damage";
import { updatePart } from "./ship-parts-kept";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import {
  catalogDamageStates,
  componentDamageState,
} from "@sidereal/sim/combat-damage";
import type world from "./index";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { wakeShipPower } from "./ship-rest";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { noteShipWounds } from "./ship-wounds";

type Context = ReducerCtx<InferSchema<typeof world>>;
type DamageRow = NonNullable<
  ReturnType<Context["db"]["shipComponentDamage"]["id"]["find"]>
>;

/** Bring a damaged part of a ship to `hp`, by drones or by hand. The ship works with it at once. */
export function repairMount(
  ctx: Context,
  row: Pick<DamageRow, "id" | "shipId" | "objectId">,
  hp = Infinity,
  replacement = false,
) {
  const { db } = ctx,
    { shipId } = row;
  let performance = 1;
  const damaged = db.shipComponentDamage.id.find(row.id);
  if (damaged?.state === "detached" && !replacement) return;
  if (damaged && hp < damaged.maxHp) {
    const state = componentDamageState(
      hp,
      damaged.maxHp,
      catalogDamageStates(damaged.catalog),
    );
    performance = state.performance;
    db.shipComponentDamage.id.update({
      ...damaged,
      hp,
      state: state.state,
      performance,
      revision: damaged.revision + 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  } else {
    db.shipComponentDamage.id.delete(row.id);
    cleanMarks(db, shipId, (m) => m.targetId === row.objectId);
  }
  noteShipWounds(ctx, shipId);
  const binding = db.constructionFlightBinding.shipId.find(shipId);
  if (binding) {
    const mount = "mount-" + row.objectId.slice("mount:".length);
    for (const f of db.constructionFlightFitting.by_ship.filter(shipId)) {
      if (
        !f.installed ||
        f.sourceDeviceId.split("#")[0] !== mount ||
        (f.kind !== "actuator" && f.kind !== "computer")
      )
        continue;
      updatePart(db, "constructionFlightFitting", {
        ...f,
        availability: performance,
        revision: f.revision + 1n,
      });
    }
    updatePart(db, "constructionFlightBinding", {
      ...binding,
      revision: binding.revision + 1n,
    });
    markShipFlightDirty(ctx, shipId);
  }
  markShipSystemsDirty(ctx, shipId, "damage");
  wakeShipPower(db, shipId);
}
