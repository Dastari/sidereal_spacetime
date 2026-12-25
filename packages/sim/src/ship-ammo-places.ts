/**
 * Where the parts of a ship that hold rounds stand, and where one reaches into them: a magazine from the
 * deck in front of it, a weapon from a spacewalk beside it. They are no furniture, so
 * `prefabCargoSockets` does not have them. Pure.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { planToShip, plansBeside } from "./prefab-cargo-sockets";
import { prefabShipObjects } from "./prefab-deck-objects";
import { ammoStore, ammoStoreKey, type AmmoStore } from "./ship-ammo-store";

type Point = [number, number];
export interface AmmoSocket {
  key: string;
  mountId: string;
  part: ShipComponentDefinition;
  store: AmmoStore;
  /** On the outside: a weapon. */
  outside: boolean;
  /** In the frame of the ship, in metres. */
  centreM: Point;
  minM: Point;
  maxM: Point;
  approachesM: Point[];
}
export function ammoSockets(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  /** What is mounted there now, which need not be what the design came with. */
  installed: (mountId: string) => ShipComponentDefinition | undefined,
): AmmoSocket[] {
  const local = planToShip(doc);
  return prefabShipObjects(doc, catalog).flatMap((o): AmmoSocket[] => {
    const part = o.kind === "component" ? installed(o.sourceId) : undefined,
      store = part && ammoStore(part);
    if (!store) return [];
    const middle: Point = [
        (o.min[0] + o.max[0]) / 2,
        (o.min[1] + o.max[1]) / 2,
      ],
      a = local(o.min[0], o.min[1]),
      b = local(o.max[0], o.max[1]),
      outside = o.attach !== "interior";
    return [
      {
        ...{ key: ammoStoreKey(o.sourceId), mountId: o.sourceId },
        ...{ part, store, outside, centreM: local(...middle) },
        minM: [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
        maxM: [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
        approachesM: outside
          ? []
          : plansBeside(
              middle,
              [o.max[0] - o.min[0], o.max[1] - o.min[1]],
              o.front ?? "fore",
            ).map((at) => local(...at)),
      },
    ];
  });
}
/** How far an arm and a leash reach on a spacewalk. */
export const OUTSIDE_REACH_M = 2.5;
export const reachesFromOutside = (
  { minM, maxM }: Pick<AmmoSocket, "minM" | "maxM">,
  [x, y]: readonly [number, number],
) =>
  Math.hypot(
    Math.max(minM[0] - x, 0, x - maxM[0]),
    Math.max(minM[1] - y, 0, y - maxM[1]),
  ) <= OUTSIDE_REACH_M;
