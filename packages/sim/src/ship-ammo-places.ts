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
import { evaBodyBlocked, prefabHull, type EvaShipModel } from "./eva";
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
const FARTHEST_M = 16;
/** From how far a weapon is loaded outside. Nobody floats over a roof, so a weapon in the middle of
 * one is loaded from the nearest place beside the hull, and a little more to find it. */
export function outsideReachM(
  doc: ShipPrefabDocumentV1,
  weapon: Pick<AmmoSocket, "minM" | "maxM">,
) {
  const { minM, maxM } = weapon,
    model = { hull: prefabHull(doc), entries: [] } as unknown as EvaShipModel,
    shut: ReadonlySet<string> = new Set();
  let best = FARTHEST_M;
  // Ring by ring, until the next one is farther than the best place so far.
  for (let r = 0; r < best; r += 0.5) {
    const wide = maxM[0] - minM[0] + 2 * r,
      deep = maxM[1] - minM[1] + 2 * r;
    const look = (x: number, y: number) => {
      const far = distanceTo(weapon, [x, y]);
      if (far < best && !evaBodyBlocked(model, [x, y], shut)) best = far;
    };
    for (let i = 0, n = Math.ceil(wide * 2); i <= n; i++)
      for (const y of [minM[1] - r, maxM[1] + r])
        look(minM[0] - r + (wide * i) / n, y);
    for (let i = 0, n = Math.ceil(deep * 2); i <= n; i++)
      for (const x of [minM[0] - r, maxM[0] + r])
        look(x, minM[1] - r + (deep * i) / n);
  }
  return Math.max(OUTSIDE_REACH_M, best + 1);
}
const distanceTo = (
  { minM, maxM }: Pick<AmmoSocket, "minM" | "maxM">,
  [x, y]: readonly [number, number],
) =>
  Math.hypot(
    Math.max(minM[0] - x, 0, x - maxM[0]),
    Math.max(minM[1] - y, 0, y - maxM[1]),
  );
export const reachesFromOutside = (
  weapon: Pick<AmmoSocket, "minM" | "maxM">,
  at: readonly [number, number],
  reachM = OUTSIDE_REACH_M,
) => distanceTo(weapon, at) <= reachM;
