/**
 * Ships of the Common Watch: the hulls of two Federation ships in the Watch's
 * colours, with a light bar on the roof. They are documents of their own, so no
 * ship that flies today changes. Like the Sentinel they resolve by ID and are
 * not offered to players. Colours never change what a ship can do.
 */
import type { ShipPrefabDocumentV1 } from "../ship-prefab";
import { FED_CREST, FED_WREN } from "./federation";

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

/** The Wren's hull as a patrol boat. */
export const CW_PATROL = watch(FED_WREN, {
  id: "cw.s.patrol",
  name: "Lantern",
  description:
    "Common Watch patrol ship on the hull of the Wren. It keeps to the docks and the lanes round a station.",
  role: "Patrol",
  markings: { name: "LANTERN", number: "CW-07" },
});
/** The Orion Crest's hull as a cutter. */
export const CW_CUTTER = watch(FED_CREST, {
  id: "cw.m.cutter",
  name: "Long Watch",
  description:
    "Common Watch cutter on the hull of the Orion Crest. It answers calls that a patrol ship cannot.",
  role: "Cutter",
  markings: { name: "LONG WATCH", number: "CW-21" },
});
export const WATCH_SHIPS: readonly ShipPrefabDocumentV1[] = [
  CW_PATROL,
  CW_CUTTER,
];

/** Where a ship carries its light bar: x fore and y port on the plan, and the
 * height of the roof under it, in metres. It lies across the ship. */
export const SHIP_LIGHT_BARS: Readonly<
  Record<string, readonly [number, number, number]>
> = {
  [CW_PATROL.id]: [10.3, 3.5, 3.16],
  [CW_CUTTER.id]: [17.25, 5, 3.18],
};
