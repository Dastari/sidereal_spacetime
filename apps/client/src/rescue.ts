import type { DbConnection } from "@sidereal/net";
import { RESCUE_SUIT_LOOK } from "@sidereal/content/crew-wardrobe";
import type { RescueState } from "@sidereal/canvas-ui/rescue-panel";
import { equippedItems } from "./crewmates";

type Rows<K extends keyof DbConnection["db"]> = {
  iter(): Iterable<
    DbConnection["db"][K] extends { iter(): Iterable<infer R> } ? R : never
  >;
};
/** A rescue suit covers what its wearer has on. Others see the same (`crew-presentation`). */
export const RESCUE_LOOK = equippedItems(RESCUE_SUIT_LOOK);

/** What the picture says about a ship without air, or nothing while there is air (#1563). */
export function rescueState(
  db: {
    ownShipAtmosphere: Rows<"ownShipAtmosphere">;
    ownRescueSuit: Rows<"ownRescueSuit">;
    visibleShipTows: Rows<"visibleShipTows">;
    ownStationBerth: Rows<"ownStationBerth">;
  },
  shipId: string,
  /** The viewer owns the ship, and only the owner calls a tow. */
  own: boolean,
): RescueState | undefined {
  const rooms = [...db.ownShipAtmosphere.iter()].filter(
    (row) => row.shipId === shipId && !row.breathable,
  );
  if (!rooms.length) return;
  const tow = [...db.visibleShipTows.iter()].find((t) => t.shipId === shipId),
    berthed = [...db.ownStationBerth.iter()].some(
      (row) =>
        row.shipId === shipId &&
        row.phase !== "hold" &&
        row.phase !== "assigned",
    );
  return {
    suit: [...db.ownRescueSuit.iter()].some((row) => row.shipId === shipId),
    tow: tow
      ? { atMicros: tow.endsMicros }
      : // Air let out through a vent comes back by itself.
        own && !berthed && rooms.some((row) => !row.vented)
        ? "offer"
        : undefined,
  };
}
