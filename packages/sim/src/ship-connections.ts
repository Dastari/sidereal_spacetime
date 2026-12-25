/**
 * Where power, data, coolant, fuel, air and ammunition get into a part of a ship (#989), and what a
 * design will need a coolant line for. Lines cannot be laid yet: all of this is shown and advised, and
 * nothing here stops a ship from being built.
 */
import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type PrefabMount,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type {
  ShipComponentChannel,
  ShipComponentDefinition,
} from "@sidereal/content/ship-components";
import { mountPoint, prefabComponentDefinition } from "./prefab-deck-objects";

/** A radiator takes the heat of machines this close without a line, edge to edge (proposal of #989). */
export const HEAT_REACH_M = 3;

export interface ConnectionPoint {
  readonly channel: ShipComponentChannel;
  /** Metres on the plan. */
  readonly at: readonly [number, number];
  readonly z: number;
}
type Ship = ShipPrefabDocumentV1;
const definitionOf = (what: string, catalog: PrefabComponentCatalog) =>
  prefabComponentDefinition(what, catalog.revision) ??
  prefabComponentDefinition(what);
const placed = (
  ship: Ship,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
) =>
  placeMount(
    mount,
    catalog.get(mount.component),
    ship.volumes.map(volumeGeometry),
    // A part in the hand is no part of a hand-made ship, whose own places are by name.
    ship.mounts.includes(mount)
      ? ship
      : { mounts: ship.mounts, mountTiles: ship.mountTiles },
  );

/** The kinds of lines a part needs, in the order they stand on it. */
export const connectionChannels = (
  what: string,
  catalog: PrefabComponentCatalog,
): readonly ShipComponentChannel[] => [
  ...new Set(definitionOf(what, catalog)?.ports.map((p) => p.channel)),
];

/** The connection points of a part that stands in the ship, or would. One for each kind of line. */
export function connectionPoints(
  ship: Ship,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
): ConnectionPoint[] {
  const def = definitionOf(mount.component, catalog);
  if (!def?.ports.length) return [];
  const place = placed(ship, mount, catalog),
    seen = new Set<ShipComponentChannel>();
  return def.ports.flatMap(({ channel, position }) => {
    if (seen.has(channel)) return [];
    seen.add(channel);
    const [x, y, z] = mountPoint(place, def, position);
    return [{ channel, at: [x, y] as const, z }];
  });
}

const cools = (d: ShipComponentDefinition) => d.heat.rejectionKw > 0;
/** Air and hull are not enough for it. */
const runsHot = (d: ShipComponentDefinition) => d.fluids.coolantDemandLps > 0;

/** What a part will need a coolant line for once lines can be laid; undefined when it is close enough
 * to a radiator, or to a machine to cool, or needs neither. */
export function connectionAdvice(
  ship: Ship,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
): string | undefined {
  const def = definitionOf(mount.component, catalog);
  if (!def || !(cools(def) || runsHot(def))) return undefined;
  const wanted = cools(def) ? runsHot : cools,
    [x0, y0, x1, y1] = placed(ship, mount, catalog).rect;
  const near = ship.mounts.some((other) => {
    if (other.id === mount.id) return false;
    const theirs = definitionOf(other.component, catalog);
    if (!theirs || !wanted(theirs)) return false;
    const [a0, b0, a1, b1] = placed(ship, other, catalog).rect;
    return (
      Math.hypot(
        Math.max(0, a0 - x1, x0 - a1),
        Math.max(0, b0 - y1, y0 - b1),
      ) <=
      HEAT_REACH_M + 1e-6
    );
  });
  if (near) return undefined;
  return cools(def)
    ? `No hot machine within ${HEAT_REACH_M} m: it will need a coolant line`
    : `No radiator within ${HEAT_REACH_M} m: it will need a coolant line`;
}
