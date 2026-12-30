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
const active = numberSetting("enabled", "Use cargo doors", "on", 1, 0, 1, 0);
export const useIntake = () => active() >= 0.5;

export function loadInDoorway(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  binding: ShipPrefabBinding,
  door: LogicDoor,
) {
  if (!useIntake()) return false;
  const { db } = ctx;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  // A carried load has a position even between writes. Use the same
  // server time as the picture and hold the leaves until it clears.
  for (const route of db.salvageIntake?.by_ship.filter(binding.shipId) ?? []) {
    const path = JSON.parse(route.path) as PullPath;
    if (
      path.phase === "inside" &&
      inDoorway(
        door,
        pullPosition(path.points, Number(now - route.startMicros) / 1e6),
      )
    )
      return true;
  }
  // An empty salvage drone exiting through the open cargo door also holds the leaves apart.
  for (const drone of db.shipSalvageDrone?.by_ship.filter(binding.shipId) ??
    []) {
    if (!drone.returnPath || drone.returnDoorId !== door.doorId) continue;
    const path = JSON.parse(drone.returnPath) as PullPath;
    if (
      path.phase === "exit" &&
      inDoorway(
        door,
        pullPosition(path.points, Number(now - drone.returnStartMicros) / 1e6),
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
