/** Cargo obstructions for the door interlock. Kept independent of the tow reducers. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { ShipPrefabBinding } from "./ship-logic";
import { inDoorway, type LogicDoor } from "@sidereal/sim/ship-logic-model";
import {
  defineSetting,
  economyFactors,
} from "@sidereal/content/economy-factors";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import { planToShipMetres } from "@sidereal/sim/prefab-deck-objects";
import { loadsUseDoors } from "@sidereal/sim/salvage-projector";
import { pullPosition, type PullPath } from "@sidereal/sim/salvage-route";

export const numberSetting = (
  id: string,
  name: string,
  unit: string,
  base: number,
  min: number,
  max: number,
  decimals = 2,
) => {
  const setting = defineSetting({
    id: "salvage-route:" + id,
    group: "Salvage collection",
    name,
    unit,
    base,
    min,
    max,
    decimals,
  });
  return () => setting.read(economyFactors());
};
export { loadsUseDoors as useIntake } from "@sidereal/sim/salvage-projector";

export function loadInDoorway(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  binding: ShipPrefabBinding,
  door: LogicDoor,
) {
  if (!loadsUseDoors()) return false;
  const { db } = ctx;
  // A carried load has a position even between writes. Use the same
  // server time as the picture and hold the leaves until it clears.
  for (const route of db.salvageIntake?.by_ship.filter(binding.shipId) ?? []) {
    const path = JSON.parse(route.path) as PullPath;
    if (
      path.phase === "inside" &&
      inDoorway(
        door,
        pullPosition(
          path.points,
          Number(ctx.timestamp.microsSinceUnixEpoch - route.startMicros) / 1e6,
        ),
      )
    )
      return true;
  }
  // Fixed crates use the closest point of their rotated footprint. Door
  // spans and grid axes are parallel in the prefab's ship frame.
  for (const crate of db.shipCargoContainer?.by_ship.filter(binding.shipId) ??
    []) {
    const spec = cargoContainerSpec(crate.sizeClass),
      size = spec && cargoFootprintForRotation(spec, crate.quarterTurns);
    if (!size) continue;
    const [x, y] = planToShipMetres(binding.doc)([crate.x, crate.y]);
    // Only the leaf plane is swept. The deeper crew safety zone
    // would stop the lock beside a legal crate in an adjacent cell.
    const dx =
      Math.max(x - size.height, Math.min(x, door.center[0])) - door.center[0];
    const dy =
      Math.max(y, Math.min(y + size.width, door.center[1])) - door.center[1];
    if (
      Math.abs(dx * door.normal[0] + dy * door.normal[1]) < 1e-6 &&
      Math.abs(dx * door.along[0] + dy * door.along[1]) < door.span / 2
    )
      return true;
  }
  return false;
}
