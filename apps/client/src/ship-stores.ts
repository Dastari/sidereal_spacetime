import { useMemo, useSyncExternalStore } from "react";
import { tables, type DbConnection } from "@sidereal/net";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";

/** What the picture and the cards show of the batteries, capacitors and reactors of a ship (#1220):
 * whole steps, so that nothing is drawn again for every joule. */

export interface PowerDeviceRow {
  shipId: string;
  mountId: string;
  /** `catalogue/component@revision`. */
  definition: string;
  energyJ: number;
  running: boolean;
}
export interface ShipStores {
  /** Reactors by mount: does it run. */
  reactors: ReadonlyMap<string, boolean>;
  /** Batteries and capacitors by mount. */
  stores: ReadonlyMap<string, { level: number; charging: boolean }>;
}
interface PowerPart {
  power: { generationKw: number; storageKwh: number };
}
/** The level moves in twentieths; the last one never reads as empty while something is left. */
const STEPS = 20;
const steps = (share: number) =>
  share <= 0 ? 0 : Math.min(1, Math.max(1, Math.round(share * STEPS)) / STEPS);
/** A store that gained nothing for this long is not charging. */
export const CHARGE_SEEN_MS = 1500;

export function shipStoreReader(
  part: (component: string) => PowerPart | undefined,
) {
  const seen = new Map<string, { energyJ: number; roseAt: number }>();
  const parts = new Map<string, PowerPart["power"] | undefined>();
  const powerOf = (definition: string) => {
    if (!parts.has(definition))
      parts.set(
        definition,
        part(definition.split("/").at(-1)!.split("@")[0])?.power,
      );
    return parts.get(definition);
  };
  let shown: ShipStores | undefined,
    key = "";
  /** The same object as before while it would show the same. */
  return (
    rows: Iterable<PowerDeviceRow>,
    shipId: string,
    nowMs: number,
  ): ShipStores | undefined => {
    const reactors = new Map<string, boolean>(),
      stores = new Map<string, { level: number; charging: boolean }>();
    for (const row of rows) {
      if (row.shipId !== shipId) continue;
      const power = powerOf(row.definition);
      if (!power) continue;
      if (power.generationKw > 0) reactors.set(row.mountId, row.running);
      if (!(power.storageKwh > 0)) continue;
      const id = shipId + "/" + row.mountId,
        before = seen.get(id),
        roseAt =
          before && row.energyJ > before.energyJ
            ? nowMs
            : before && row.energyJ < before.energyJ
              ? -Infinity
              : (before?.roseAt ?? -Infinity),
        level = steps(row.energyJ / (power.storageKwh * 3_600_000));
      seen.set(id, { energyJ: row.energyJ, roseAt });
      stores.set(row.mountId, {
        level,
        charging: level < 1 && nowMs - roseAt < CHARGE_SEEN_MS,
      });
    }
    const next = JSON.stringify([shipId, [...reactors], [...stores]]);
    if (next !== key) {
      key = next;
      shown = reactors.size || stores.size ? { reactors, stores } : undefined;
    }
    return shown;
  };
}

/** Reads them for the ship the character is aboard. */
export function useShipStores(
  connection: DbConnection | null,
  shipId: string | undefined,
  revision: string | undefined,
) {
  const store = useMemo(() => {
    if (!connection || !shipId || !revision) return undefined;
    const table = connection.db.ownShipPowerDevices,
      read = shipStoreReader((id) => prefabComponentDefinition(id, revision));
    return {
      now: () => read(table.iter(), shipId, performance.now()),
      subscribe(changed: () => void) {
        table.onInsert(changed);
        table.onUpdate(changed);
        table.onDelete(changed);
        const subscription = connection
            .subscriptionBuilder()
            .onApplied(changed)
            .subscribe([tables.ownShipPowerDevices]),
          // Nothing arrives any more when a store stops charging.
          timer = setInterval(changed, 1000);
        return () => {
          clearInterval(timer);
          table.removeOnInsert(changed);
          table.removeOnUpdate(changed);
          table.removeOnDelete(changed);
          if (subscription.isActive()) subscription.unsubscribe();
        };
      },
    };
  }, [connection, shipId, revision]);
  return useSyncExternalStore(store?.subscribe ?? never, store?.now ?? nothing);
}
const never = () => () => {};
const nothing = () => undefined;
