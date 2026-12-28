import type { DbConnection } from "@sidereal/net";
import { inRescueSuit } from "@sidereal/content/crew-wardrobe";
import type { RescueState } from "@sidereal/canvas-ui/rescue-panel";

type Rows<K extends keyof DbConnection["db"]> = {
  iter(): Iterable<
    DbConnection["db"][K] extends { iter(): Iterable<infer R> } ? R : never
  >;
};
/** The own worn items as they show in a rescue suit. Others see the same (`crew-presentation`). */
export function rescueLook<
  Item extends {
    readonly equipmentSlot: string;
    readonly definitionId: string;
  },
>(items: readonly Item[]) {
  const worn = items.filter((item) => item.equipmentSlot),
    look = inRescueSuit(
      Object.fromEntries(worn.map((i) => [i.equipmentSlot, i.definitionId])),
    );
  return Object.entries(look).map(
    ([equipmentSlot, definitionId]) =>
      worn.find(
        (i) =>
          i.equipmentSlot === equipmentSlot && i.definitionId === definitionId,
      ) ?? { equipmentSlot, definitionId },
  );
}

interface Hurt {
  readonly objectId: string;
  readonly hp: number;
}
const DRIVE = /^(thrust-block|ion-drive|resonance-drive)\./;
/** Why the ship gets nowhere by itself, in two or three words. The server looks again when the tow is called. */
export function strandedBy(
  mounts: readonly { readonly id: string; readonly component: string }[] = [],
  damage: Iterable<Hurt> = [],
  fuel?: { readonly remainingL: number; readonly capacityL: number },
): string | undefined {
  const broken = new Set(
      Array.from(damage, ({ objectId, hp }) => (hp <= 0 ? objectId : "")),
    ),
    none = (kind: RegExp) => {
      const all = mounts.filter(({ component }) => kind.test(component));
      return !!all.length && all.every(({ id }) => broken.has(`mount:${id}`));
    };
  if (fuel && fuel.capacityL > 0 && fuel.remainingL <= 0) return "No fuel";
  if (none(/^console\.navigation\./)) return "Helm broken";
  if (none(/^reactor\./)) return "Reactor broken";
  if (none(DRIVE)) return "Engines broken";
  return undefined;
}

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
  /** The doors to the outside. A room behind one is made to be opened to space. */
  doors: readonly { readonly room: string | null }[] = [],
  /** What keeps the ship where it is (`strandedBy`). */
  stranded?: string,
): RescueState | undefined {
  const all = [...db.ownShipAtmosphere.iter()].filter(
      (row) => row.shipId === shipId,
    ),
    rooms = all.filter((row) => !row.breathable);
  const tow = [...db.visibleShipTows.iter()].find((t) => t.shipId === shipId),
    berthed = [...db.ownStationBerth.iter()].some(
      (row) =>
        row.shipId === shipId &&
        row.phase !== "hold" &&
        row.phase !== "assigned",
    );
  // Only the hold or the airlock stands open, and the rest of the ship has its air.
  if (
    !rooms.length ||
    (rooms.length < all.length &&
      rooms.every((row) =>
        doors.some(({ room }) => room === row.compartmentId),
      ))
  )
    // A called tow comes, whatever the air does.
    return tow
      ? { suit: false, air: true, tow: { atMicros: tow.endsMicros } }
      : stranded && own && !berthed
        ? { suit: false, air: true, stranded, tow: "offer" }
        : undefined;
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
