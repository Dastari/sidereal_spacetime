import { OPEN_TECHNOLOGY, technologyOf } from "@sidereal/content/technology";
import type { PrefabMount } from "@sidereal/content/ship-prefab";

type Reading = { level: number; charging: boolean };

/** Everyone aboard can see the ship total. Personal tank rows are owner-only.
 * A quantity alone says nothing about the current direction of flow. */
export function shipFuelGauges(
  stores: ReadonlyMap<string, Reading> | undefined,
  mounts: readonly Pick<PrefabMount, "id" | "component">[] | undefined,
  fuel: { remainingL: number; capacityL: number } | undefined,
) {
  if (
    OPEN_TECHNOLOGY === 1 ||
    !mounts ||
    !fuel ||
    !Number.isFinite(fuel.remainingL) ||
    !Number.isFinite(fuel.capacityL) ||
    fuel.capacityL <= 0
  )
    return stores;
  let gauges: Map<string, Reading> | undefined;
  const level = Math.min(1, Math.max(0, fuel.remainingL / fuel.capacityL));
  for (const { id, component } of mounts) {
    if (!component.startsWith("fuel-tank.")) continue;
    const t = technologyOf(component);
    if (t === 1 || t > OPEN_TECHNOLOGY) continue;
    gauges ??= new Map(stores);
    gauges.set("mount:" + id, { level, charging: false });
  }
  return gauges ?? stores;
}
