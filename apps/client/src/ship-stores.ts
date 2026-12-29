/** What the picture, the cards and the helm show of the power of a ship: its batteries,
 * capacitors and reactors (#1220). The server sends the charge in whole steps with the watts
 * that flow, so nothing is drawn again for every joule and time left is reckoned here. */
import type { ContextNotice } from "@sidereal/canvas-ui";
import { partReading, type Instrument, type PartSample } from "./part-readings";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { useMemo, useSyncExternalStore } from "react";
import { tables, type DbConnection } from "@sidereal/net";
import { kilowatts } from "@sidereal/sim/component-control";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";

export interface PowerDeviceRow extends PartSample {
  shipId: string;
  mountId: string;
  /** `catalogue/component@revision`. */
  definition: string;
  energyJ: number;
  running: boolean;
  /** Watts into the store, or out of it when negative. */
  flowW: number;
}
export interface StoreReading {
  /** 0 to 1. */
  level: number;
  charging: boolean;
  energyJ: number;
  capacityJ: number;
  flowW: number;
  capacitor: boolean;
}
export interface ShipStores {
  instruments?: ReadonlyMap<string, Instrument>;
  /** Reactors by mount: does it run. */
  reactors: ReadonlyMap<string, boolean>;
  /** Batteries and capacitors by mount. */
  stores: ReadonlyMap<string, StoreReading>;
  /** Capacity-weighted charge and net direction, at the precision of the helm. */
  capacitors?: { percent: number; direction: number };
  /** All batteries together. */
  battery?: { level: number; energyJ: number; flowW: number };
}
interface PowerPart extends Partial<
  Pick<ShipComponentDefinition, "fluids" | "ports">
> {
  power: { generationKw: number; storageKwh: number };
}

const componentOf = (definition: string) =>
  definition.split("/").at(-1)!.split("@")[0]!;

export function shipStoreReader(
  part: (component: string) => PowerPart | undefined,
) {
  const parts = new Map<string, PowerPart | undefined>();
  const powerOf = (definition: string) => {
    if (!parts.has(definition))
      parts.set(definition, part(componentOf(definition)));
    return parts.get(definition);
  };
  let previousBank:
    | { shipId: string; capacityJ: number; percent: number; direction: number }
    | undefined;
  // Flow can reverse between meter steps. Require a visible change in charge
  // before reversing the arrow, and ignore small oscillations near empty.
  function bankReading(
    shipId: string,
    bank?: { capacityJ: number; level: number; flowW: number },
  ) {
    if (!bank) {
      previousBank = undefined;
      return;
    }
    const { capacityJ, level, flowW } = bank;
    const percent = Math.round(level * 100);
    const prev =
      previousBank?.shipId === shipId && previousBank.capacityJ === capacityJ
        ? previousBank
        : undefined;
    let direction = Math.sign(flowW);
    if (percent === 0 || percent === 100) direction = 0;
    else if (prev) {
      const delta = percent - prev.percent;
      if (Math.abs(delta) < 2)
        direction = direction === prev.direction ? direction : 0;
      else if (
        Math.sign(delta) !== direction ||
        (prev.percent === 0 && percent <= 5)
      )
        direction = 0;
    }
    const anchor =
      prev &&
      percent > 0 &&
      percent < 100 &&
      Math.abs(percent - prev.percent) < 2
        ? prev.percent
        : percent;
    previousBank = { shipId, capacityJ, percent: anchor, direction };
    return { percent, direction };
  }
  let shown: ShipStores | undefined,
    key = "";
  /** The same object as before while it would show the same. */
  return (
    rows: Iterable<PowerDeviceRow>,
    shipId: string,
  ): ShipStores | undefined => {
    const reactors = new Map<string, boolean>(),
      stores = new Map<string, StoreReading>(),
      instruments = new Map<string, Instrument>();
    for (const row of rows) {
      const def = row.shipId === shipId ? powerOf(row.definition) : undefined;
      if (!def) continue;
      const { power, fluids, ports } = def;
      const instrument = fluids && ports && partReading(row, { fluids, ports });
      if (instrument) instruments.set(row.mountId, instrument);
      if (power.generationKw > 0) reactors.set(row.mountId, row.running);
      if (!(power.storageKwh > 0)) continue;
      const capacityJ = power.storageKwh * 3_600_000,
        { energyJ, flowW } = row;
      stores.set(row.mountId, {
        level: Math.max(0, Math.min(1, energyJ / capacityJ)),
        charging: flowW > 0,
        energyJ,
        capacityJ,
        flowW,
        capacitor: componentOf(row.definition).startsWith("capacitor."),
      });
    }
    const next = JSON.stringify([
      shipId,
      [...reactors],
      [...stores],
      [...instruments],
    ]);
    if (next !== key) {
      key = next;
      const totals = (capacitor: boolean) => {
        let capacityJ = 0,
          energyJ = 0,
          flowW = 0;
        for (const store of stores.values())
          if (store.capacitor === capacitor) {
            capacityJ += store.capacityJ;
            energyJ += store.energyJ;
            flowW += store.flowW;
          }
        return capacityJ
          ? { level: energyJ / capacityJ, capacityJ, energyJ, flowW }
          : undefined;
      };
      const battery = totals(false),
        capacitors = bankReading(shipId, totals(true));
      shown =
        reactors.size || stores.size || instruments.size
          ? {
              instruments,
              reactors,
              stores,
              battery,
              capacitors,
            }
          : undefined;
    }
    return shown;
  };
}

/** "40 s", "5 min", "1.5 h": in steps that a player can read. */
export function roughTime(seconds: number) {
  if (seconds < 60) return `${Math.max(10, Math.round(seconds / 10) * 10)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  // Short, or the line at the helm leaves no room for its bars.
  return `${Math.round(minutes / 30) / 2} h`;
}
/** Until it is empty, or full while it charges. Undefined when neither comes nearer. */
export function storeTime(
  store: Pick<StoreReading, "energyJ" | "capacityJ" | "flowW">,
) {
  const { energyJ, capacityJ, flowW } = store;
  if (flowW < 0 && energyJ > 0) return roughTime(energyJ / -flowW);
  if (flowW > 0 && energyJ < capacityJ)
    return roughTime((capacityJ - energyJ) / flowW);
  return undefined;
}

/** Where the power comes from, also when no reactor runs. */
export const powerText = (
  grid: { demandW: number; generationW: number; energyJ: number },
  /** What the running reactors can give. */
  availableKw: number,
) => {
  const use = kilowatts(grid.demandW / 1000);
  return availableKw > 0
    ? `${use} of ${kilowatts(availableKw)}`
    : grid.generationW > 0
      ? `${use} from the station`
      : grid.energyJ > 0
        ? `${use} from the batteries`
        : `${use} needed`;
};
/** What the running reactors of a ship can give, in kW. */
export function reactorsKw(
  shipId: string,
  devices: Iterable<Pick<PowerDeviceRow, "shipId" | "definition" | "running">>,
) {
  let kw = 0;
  for (const { shipId: of, definition, running } of devices)
    if (running && of === shipId)
      kw +=
        prefabComponentDefinition(
          componentOf(definition),
          definition.slice(0, definition.lastIndexOf("/")),
        )?.power.generationKw ?? 0;
  return kw;
}

/** What the helm says instead of the load of the reactors, when none of them runs. */
export function batteryReading(
  stores: ShipStores | undefined,
  grid: { generationW: number } | undefined,
) {
  if (!grid || !stores || [...stores.reactors.values()].some(Boolean))
    return undefined;
  // No reactor, and yet there is power: it comes through the berth.
  if (grid.generationW > 0) return { source: "station" as const };
  const { battery } = stores;
  return {
    source: "battery" as const,
    level: battery?.level ?? 0,
    left:
      battery && battery.flowW < 0
        ? roughTime(battery.energyJ / -battery.flowW)
        : undefined,
  };
}

/** What the light of the rooms does: normal, low on the last of the batteries or while the
 * supply is short, and out without any power. */
export function roomPower(
  stores: ShipStores | undefined,
  grid: { generationW: number; energyJ: number; brownout: boolean } | undefined,
): "normal" | "low" | "out" | undefined {
  if (!grid) return undefined;
  if (grid.generationW === 0 && grid.energyJ === 0) return "out";
  const last =
    batteryReading(stores, grid)?.source === "battery" &&
    (stores?.battery?.level ?? 0) <= WARN_AT[0];
  return grid.brownout || last ? "low" : "normal";
}

/** Parts of a ship that stand still and dark in the picture, by object: switched off, or without
 * any power. A part that gets a little still turns. */
export function restingParts(
  shipId: string,
  switches: Iterable<{ shipId: string; mountId: string; enabled: boolean }>,
  grid: { shortJson: string } | undefined,
): ReadonlySet<string> {
  const resting = new Set<string>();
  for (const s of switches)
    if (s.shipId === shipId && !s.enabled) resting.add(`mount:${s.mountId}`);
  for (const [id, share] of Object.entries(
    JSON.parse(grid?.shortJson || "{}") as Record<string, number>,
  ))
    if (share <= 0) resting.add(id);
  return resting;
}

const WARN_AT = [0.25, 0.1] as const;
/** One warning each time a battery that drains falls below a quarter, and below a tenth. */
export function batteryWarnings() {
  let ship: string | undefined,
    before = 1;
  return (shipId: string, battery: ShipStores["battery"]) => {
    if (!battery) return undefined;
    const from = ship === shipId ? before : 1,
      { level, flowW } = battery;
    // Seen for the first time, it warns too if it is low and drains.
    if (ship === shipId || flowW < 0) {
      ship = shipId;
      before = level;
    }
    if (flowW >= 0) return undefined;
    const crossed = WARN_AT.filter((at) => from > at && level <= at).at(-1);
    return crossed === undefined
      ? undefined
      : { low: crossed === WARN_AT[1], level };
  };
}

function batteryNotice({ low, level }: { low: boolean; level: number }) {
  return {
    title: low ? "Batteries almost empty" : "Batteries low",
    short: "Start a reactor, or dock",
    ...({ icon: "battery", tone: "warning", rank: low ? 2 : 1 } as const),
    lines: [
      `${Math.round(level * 100)}% left, and no reactor fills them.`,
      "Start a reactor, or dock at a station.",
    ],
  };
}

export const NO_POWER_NOTICE: ContextNotice = {
  title: "The ship has no power",
  short: "Start a reactor by hand",
  ...{ icon: "power", tone: "danger", rank: 2 },
  lines: [
    "Doors still open. Gravity, air supply and engines are off.",
    "Go to a reactor and hold the key shown there to start it by hand.",
  ],
};
/** What to tell the player about the power of the ship: a new notice, null when the last one is
 * over, nothing while it still holds. */
export function powerNews() {
  const warn = batteryWarnings();
  let dead: string | undefined, airNotice: string | undefined;
  return (
    shipId: string,
    stores: ShipStores | undefined,
    lights: ReturnType<typeof roomPower>,
  ) => {
    if (!lights) return undefined;
    if (lights === "out") {
      if (dead === shipId) return undefined;
      airNotice = undefined;
      dead = shipId;
      return NO_POWER_NOTICE;
    }
    const over = dead !== undefined || !((stores?.battery?.flowW ?? 0) < 0);
    dead = undefined;
    const low = warn(shipId, stores?.battery);
    if (low) {
      airNotice = undefined;
      return batteryNotice(low);
    }
    const warning = [...(stores?.instruments?.values() ?? [])].find(
      (r) => r.airWarning,
    )?.airWarning;
    if (warning) {
      const key = shipId + warning;
      if (airNotice === key) return undefined;
      airNotice = key;
      return {
        title: warning,
        short: "Look at Ship systems",
        ...({ icon: "oxygen", tone: "warning" } as const),
        lines:
          warning === "Air motor hot"
            ? [
                "Life support is running at reduced capacity.",
                "Land or dock to let the motor cool.",
              ]
            : [
                "Check oxygen, water and filters in Ship systems.",
                "Dock for supplies. Use a patch kit for filters.",
              ],
      };
    }
    const cleared = airNotice !== undefined;
    airNotice = undefined;
    return over || cleared ? null : undefined;
  };
}

/** Lines on the card of a battery, a capacitor or a reactor. */
export function powerCard(
  mountId: string,
  stores: ShipStores | undefined,
  switchedOn: boolean | undefined,
): {
  stats: { label: string; value: string; meter?: number }[];
  status?: string;
} {
  const store = stores?.stores.get(mountId);
  if (store) {
    const kw = Math.abs(store.flowW) / 1000,
      time = storeTime(store);
    return {
      stats: [
        {
          label: "Charge",
          value: Math.round(store.level * 100) + "%",
          meter: store.level,
        },
        {
          label: store.flowW > 0 ? "Filling" : "In use",
          value: !store.flowW
            ? "At rest"
            : `${kw < 10 ? kw.toFixed(1) : Math.round(kw)} kW` +
              (time
                ? ` · ${store.flowW > 0 ? "full" : "empty"} in ${time}`
                : ""),
        },
      ],
      ...(store.capacitor && {
        status:
          "Feeds pulse weapons and shield recovery first. Fills from spare generation.",
      }),
    };
  }
  const running = stores?.reactors.get(mountId);
  if (running === undefined) return { stats: [] };
  // The grid measures total generation. Only the running state belongs to this reactor.
  return {
    stats: [
      {
        label: "Reactor",
        value: running
          ? "Running"
          : switchedOn === false
            ? "Switched off"
            : "Stopped",
      },
    ],
    ...(!running &&
      switchedOn !== false && {
        status: "Needs power to start, or a start by hand.",
      }),
  };
}

/** Join by installed device UUID. A replacement in the same mount cannot
 * inherit a reading from the old device, even during a subscription change. */
export function* meteredDevices(
  db: DbConnection["db"],
): IterableIterator<PowerDeviceRow> {
  for (const row of db.ownShipPowerDevices.iter()) {
    const sample = db.ownShipInstruments?.id.find(row.id);
    yield sample ? { ...row, ...sample } : row;
  }
}

/** Keep the device join and its readings until one of the two inputs changes. */
export function shipStoreSource(
  connection: DbConnection,
  shipId: string,
  read: ReturnType<typeof shipStoreReader>,
) {
  const sources = [
    connection.db.ownShipPowerDevices,
    connection.db.ownShipInstruments,
  ];
  let current: ShipStores | undefined;
  let listening = false,
    fresh = false;
  return {
    now() {
      // A read before React subscribes cannot rely on notifications.
      if (!fresh) {
        current = read(meteredDevices(connection.db), shipId);
        fresh = listening;
      }
      return current;
    },
    subscribe(notify: () => void) {
      listening = true;
      fresh = false;
      const changed = () => {
        fresh = false;
        notify();
      };
      for (const table of sources) {
        table.onInsert(changed);
        table.onUpdate(changed);
        table.onDelete(changed);
      }
      const subscription = connection
        .subscriptionBuilder()
        .onApplied(changed)
        .subscribe([tables.ownShipPowerDevices, tables.ownShipInstruments]);
      return () => {
        listening = fresh = false;
        for (const table of sources) {
          table.removeOnInsert(changed);
          table.removeOnUpdate(changed);
          table.removeOnDelete(changed);
        }
        if (subscription.isActive()) subscription.unsubscribe();
      };
    },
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
    return shipStoreSource(
      connection,
      shipId,
      shipStoreReader((id) => prefabComponentDefinition(id, revision)),
    );
  }, [connection, shipId, revision]);
  return useSyncExternalStore(store?.subscribe ?? never, store?.now ?? nothing);
}
const never = () => () => {};
const nothing = () => undefined;
