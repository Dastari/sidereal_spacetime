/**
 * Ships of the Common Watch: plans of their own in the Watch's colours, with a
 * light bar on the roof. Like the Sentinel they resolve by ID and are not
 * offered to players. Colours never change what a ship can do.
 */
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import { FED_CREST, FED_WREN } from "./federation";
import { LANTERN_PLAN } from "./lantern-plan";
import { LONG_WATCH_PLAN } from "./long-watch-plan";

const watch = (
  hull: ShipPrefabDocumentV1,
  own: Pick<ShipPrefabDocumentV1, "id" | "name" | "description" | "role"> & {
    markings: { name: string; number: string };
  },
): ShipPrefabDocumentV1 => ({
  // The plan itself is shared, not copied: the database has no structuredClone.
  ...hull,
  ...own,
  revision: 1,
  faction: "Common Watch",
  theme: "security",
  markings: { ...own.markings, emblem: "lamp" },
});

/** The patrol boat of before #1652, on the hull of the Wren. */
export const CW_PATROL = watch(FED_WREN, {
  id: "cw.s.patrol",
  name: "Lantern",
  description:
    "Common Watch patrol ship on the hull of the Wren. It keeps to the docks and the lanes round a station.",
  role: "Patrol",
  markings: { name: "LANTERN", number: "CW-07" },
});
/** The cutter of before #1652, on the hull of the Orion Crest. */
export const CW_CUTTER = watch(FED_CREST, {
  id: "cw.m.cutter",
  name: "Long Watch",
  description:
    "Common Watch cutter on the hull of the Orion Crest. It answers calls that a patrol ship cannot.",
  role: "Cutter",
  markings: { name: "LONG WATCH", number: "CW-21" },
});
/** What the Watch parks at a station. */
export const WATCH_SHIPS: readonly ShipPrefabDocumentV1[] = [
  LANTERN_PLAN,
  LONG_WATCH_PLAN,
];
/** An earlier design of the Watch, and the plan that takes its place. */
export const WATCH_SHIP_SUCCESSORS: ReadonlyMap<string, string> = new Map([
  [CW_PATROL.id, LANTERN_PLAN.id],
  [CW_CUTTER.id, LONG_WATCH_PLAN.id],
]);

/** Where a ship carries its light bar: x fore and y port on the plan, and the
 * height of the roof under it, in metres. It lies across the ship. */
export const SHIP_LIGHT_BARS: Readonly<
  Record<string, readonly [number, number, number]>
> = {
  [CW_PATROL.id]: [10.3, 3.5, 3.16],
  [CW_CUTTER.id]: [17.25, 5, 3.18],
  [LANTERN_PLAN.id]: [10.55, 0, 3],
  [LONG_WATCH_PLAN.id]: [19.1, 0, 3],
};
