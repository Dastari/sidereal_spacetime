/** Fills the ship window from what the server already shows the owner of a ship and its crew: every part
 * with its place, state and figures, and what this player may do with it. */
import type { ShipMapPicture, ShipMapWish } from "@sidereal/render";
import type { ControlEntry } from "@sidereal/canvas-ui/component-control";
import type {
  OpenShipWindow,
  ShipWindowPart,
  ShipWindowReading,
} from "@sidereal/canvas-ui";
import { G } from "@sidereal/content/construction-grammar";
import { shipPartIcon } from "@sidereal/content/item-models";
import {
  distance,
  partPurpose,
  tractorFacts,
} from "@sidereal/content/part-purposes";
import { economyFactors } from "@sidereal/content/economy-factors";
import { capacitorPulseJ, PULSE_FALLBACK } from "@sidereal/content/pulse-power";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { tables, type DbConnection } from "@sidereal/net";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { kilowatts } from "@sidereal/sim/component-control";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { addComponentSignature } from "@sidereal/sim/sensor-signature";
import { shipAboard, shipFitments, shipSwitch } from "./component-control-ship";
import { gameAudio } from "./game-audio";
import { shieldShare, shipNumbers } from "./ship-numbers";
import { partDamageDirectoryEntries } from "./ship-repair-fit";
import { meteredDevices, roughTime, storeTime } from "./ship-stores";
import { partSpots } from "./ship-window-place";

type Db = DbConnection["db"];
type Def = ShipComponentDefinition;
/** The renderer's picture of the own ship. */
interface ShipMap {
  read(wish: ShipMapWish): ShipMapPicture | undefined;
  watch(tell: () => void): () => void;
}
const SIZES: Record<Def["sizeClass"], string> = {
  SM: "Small",
  MD: "Medium",
  LG: "Large",
  XL: "Extra large",
  XXL: "Largest",
};
const count = (value: number) => Math.round(value).toLocaleString("en-GB");
const kilojoules = (j: number) => `${count(j / 1000)} kJ`;

/** What a part can do, from its numbers as `shipNumbers` gives them. */
export function partFacts(
  def: Def,
  /** What it adds to the shield of this ship. */
  share = { hp: 0, perS: 0 },
): [label: string, value: string][] {
  const { weapon, tool, shield, sensor, power, heat, fluids, propulsion } = def,
    pulse = capacitorPulseJ(def),
    rows: [string, string | false | 0 | null | undefined][] = [
      ["Reach", weapon && distance(mountTraceRange(weapon))],
      ["Each shot", !!pulse && `${kilojoules(pulse)} from the capacitor`],
      ["Reach", tool && tool.rangeM > 0 && distance(tool.rangeM)],
      ...tractorFacts(def),
      [
        "Pulls",
        tool?.kind === "tractor" &&
          tool.maxTargetMassKg > 0 &&
          `up to ${count(tool.maxTargetMassKg / 1000)} t`,
      ],
      ["Drones", tool && tool.drones > 0 && String(tool.drones)],
      ["Reach", sensor && sensor.rangeM > 0 && distance(sensor.rangeM)],
      ["Shield", share.hp > 0 && count(share.hp)],
      [
        "Refills",
        shield &&
          share.perS > 0 &&
          `${count(share.perS)} a second, ${shield.rechargeDelayS} s after a hit`,
      ],
      [
        "Thrust",
        propulsion &&
          propulsion.thrustKn > 0 &&
          `${count(propulsion.thrustKn)} kN`,
      ],
      [
        "Makes",
        power.generationKw > 0 && `up to ${kilowatts(power.generationKw)}`,
      ],
      [
        "Holds",
        power.storageKwh > 0 &&
          (def.kind === "capacitor"
            ? kilojoules(power.storageKwh * 3.6e6)
            : `${count(power.storageKwh)} kWh`),
      ],
      [
        "Gives",
        power.storageKwh > 0 &&
          power.maxDischargeKw > 0 &&
          `up to ${kilowatts(power.maxDischargeKw)}`,
      ],
      ["Cooling", heat.rejectionKw > 0 && kilowatts(heat.rejectionKw)],
      ["Fuel", fluids.fuelCapacityL > 0 && `${count(fluids.fuelCapacityL)} l`],
      [
        "Jump fuel",
        !!fluids.quantumFuelCapacityL &&
          `${count(fluids.quantumFuelCapacityL)} l`,
      ],
      [
        "Air for",
        fluids.crewSupported > 0 &&
          `${fluids.crewSupported} ${fluids.crewSupported === 1 ? "person" : "people"}`,
      ],
      [
        "Power",
        power.activeKw > 0 &&
          !power.generationKw &&
          (power.idleKw === power.activeKw
            ? kilowatts(power.activeKw)
            : power.idleKw > 0
              ? `${kilowatts(power.idleKw)} at rest, ${kilowatts(power.activeKw)} at work`
              : `${kilowatts(power.activeKw)} at work`),
      ],
    ];
  return rows.flatMap(([label, value]) =>
    value ? [[label, value] as [string, string]] : [],
  );
}
/** The state of a part in words for a player. */
export function partState(
  entry: Pick<ControlEntry, "tone" | "state" | "missing" | "on">,
  performance: number,
  gone: boolean,
  /** Nothing on the ship has power. That is one trouble, and not one of every part. */
  asleep = false,
): Pick<ShipWindowPart, "tone" | "state" | "why"> {
  if (gone)
    return {
      tone: "danger",
      state: "Gone",
      why: "It is no longer on the ship. Fit a new one.",
    };
  const why = entry.missing.length
    ? entry.missing.map((m) => `${m}.`).join(" ")
    : undefined;
  if (entry.tone === "off") return { tone: "off", state: "Switched off" };
  if (
    asleep &&
    performance >= 0.995 &&
    entry.missing.every((m) => /^(There is no power|No \w+ arrives)/.test(m))
  )
    return {
      tone: "off",
      state: "No power",
      why: "It wakes up when a generator runs.",
    };
  if (entry.tone !== "danger" && performance < 0.995)
    return {
      tone: "warning",
      state: `Damaged, works at ${Math.max(1, Math.round(performance * 100))}%`,
      why,
    };
  return {
    tone: entry.tone,
    state: /^(In place|On|Runs)$/.test(entry.state)
      ? entry.missing.length
        ? "Needs help"
        : "Works"
      : entry.state,
    why,
  };
}

/** All that a pilot is told of a part: whether a generator runs, and how full a store is. */
function pilotsState(
  row: { running: boolean; energyJ: number } | undefined,
  { power }: Def,
  fullJ: number,
): Pick<ShipWindowPart, "tone" | "state"> {
  if (row && power.generationKw > 0)
    return row.running
      ? { tone: "good", state: "Runs" }
      : { tone: "off", state: "Stands still" };
  if (row && fullJ > 0)
    return {
      tone: "good",
      state: `${Math.round((row.energyJ / fullJ) * 100)}% charged`,
    };
  return { tone: "unknown", state: "No reading" };
}

/** The ship that this player may look at in the window: the owner and the crew all of it, a pilot what
 * the server tells whoever flies. */
function shipShown(db: Db) {
  const aboard = shipAboard(db);
  if (!aboard) return undefined;
  const { owner, may } = aboard.rights,
    access = owner
      ? ("owner" as const)
      : may("machines")
        ? ("crew" as const)
        : may("fly")
          ? ("pilot" as const)
          : undefined;
  return access && { ...aboard, access };
}

/** Everything the window shows. Undefined for somebody whom the server tells nothing of the machines. */
export function readShip(db: Db): ShipWindowReading | undefined {
  const aboard = shipShown(db);
  if (!aboard) return undefined;
  const {
      shipId,
      access,
      rights,
      source: { doc, catalogRevision },
    } = aboard,
    /** The server tells the state of the parts. */
    told = access !== "pilot",
    here = <T extends { shipId: string }>(rows: Iterable<T> | undefined) =>
      [...(rows ?? [])].filter((row) => row.shipId === shipId),
    catalog = prefabComponentCatalogFor(catalogRevision),
    slots = here(db.ownShipMountSlots.iter()),
    fitted = new Map(doc.mounts.map((m) => [m.id, m.component]));
  for (const slot of slots)
    fitted.set(
      slot.mountId,
      slot.socketedItemId ? slot.componentDefinitionId : "",
    );
  const spots = spotsOf(doc, catalog, fitted),
    entries = new Map(
      told
        ? shipFitments(db, {
            ...aboard,
            crew: access === "crew",
          }).fitments.map((e) => [e.id, e])
        : [],
    ),
    hits = here(db.ownShipComponentDamage.iter()),
    damage = new Map(hits.map((d) => [d.objectId, d])),
    { parts: numbers, cooling } = shipNumbers(
      doc,
      catalogRevision,
      slots,
      hits,
      new Set([...entries.values()].filter((e) => !e.on).map((e) => e.id)),
    ),
    repairs = new Map(
      rights.may("repair")
        ? partDamageDirectoryEntries(db, shipId, doc, catalog).flatMap((e) =>
            e.partRepair ? [[e.partRepair.targetId, e.partRepair]] : [],
          )
        : [],
    ),
    guns = new Map(here(db.ownShipWeapons?.iter()).map((g) => [g.mountId, g])),
    grid = here(db.ownShipPower.iter())[0],
    devices = here(meteredDevices(db)).map((row) => {
      const number = numbers.get(row.mountId),
        // A pilot is told of stores and generators in rooms that they do not see.
        def =
          number?.def ??
          prefabComponentDefinition(
            row.definition.split("/").at(-1)!.split("@")[0]!,
            catalogRevision,
          );
      return {
        row,
        def,
        works: number?.works ?? true,
        fullJ: number?.device.capacityJ ?? (def?.power.storageKwh ?? 0) * 3.6e6,
      };
    }),
    metered = new Map(devices.map(({ row }) => [row.mountId, row])),
    throttles = new Map<string, number>();
  for (const a of here(db.ownAuthoredFlightActuators?.iter())) {
    // `ship:mount-engine-p:…`
    const mount = prefabSourceMountId(
      a.placedObjectId.slice(shipId.length + 1),
    );
    if (mount)
      throttles.set(mount, Math.max(throttles.get(mount) ?? 0, a.throttle));
  }
  const load =
      grid && grid.demandW > 0
        ? Math.min(1, Math.max(0, grid.generationW) / grid.demandW)
        : 0,
    parts: ShipWindowPart[] = [];
  const dark =
    !!grid &&
    !grid.corePowered &&
    grid.generationW <= 0 &&
    devices.every(({ row }) => !row.running && row.energyJ < 1);
  let beds = 0;
  for (const spot of spots.values()) {
    const id = `mount:${spot.id}`,
      number = numbers.get(id),
      def = number?.def,
      use = def && partPurpose(def, mountTraceRange),
      entry = entries.get(id);
    if (!def || !use || (told && !entry)) continue;
    const hit = damage.get(id),
      gone = hit?.state === "detached",
      whole = !gone && hit?.state !== "destroyed",
      { works } = number,
      state = entry
        ? partState(
            entry,
            gone ? 0 : (hit?.performance ?? 1),
            gone,
            dark && !def.power.generationKw,
          )
        : pilotsState(metered.get(id), def, number.device.capacityJ),
      repair = repairs.get(id),
      gun = guns.get(spot.id),
      { propulsion, power, heat } = def,
      signal = { thermal: 0, em: 0, mass: 0 };
    if (told)
      addComponentSignature(
        signal,
        def,
        +(works && state.tone !== "danger"),
        propulsion ? (throttles.get(spot.id) ?? 0) : def.weapon ? 0 : load,
        gun?.heatJ ?? 0,
      );
    if (whole) beds += def.crew.berths;
    parts.push({
      id,
      kind: def.id,
      name: def.name,
      size: "",
      group: use.group,
      does: use.does,
      words: `${use.words} ${SIZES[def.sizeClass]}`,
      place: spot.place,
      inside: spot.inside,
      box: spot.box,
      ...state,
      facts: [
        // A destroyed one can do nothing.
        ...(whole
          ? partFacts(def, def.shield ? shieldShare(def, doc) : undefined)
          : []),
        ...(gun && whole && gun.ammoCapacity > 0 && !gun.unlimited
          ? [
              [
                "Rounds",
                `${count(gun.ammoLeft)} of ${count(gun.ammoCapacity)}`,
              ] as const,
            ]
          : []),
        ["Size", SIZES[def.sizeClass]] as const,
      ],
      picture: shipPartIcon(def.id),
      needsKw: works ? number.device.demandW / 1000 : 0,
      makes:
        (prefabComponentDefinition(def.id, catalogRevision)?.power
          .generationKw ?? 0) > 0,
      heatKw: works ? heat.activeKw : 0,
      coolsKw: works ? heat.rejectionKw : 0,
      loud: signal.thermal + signal.em + signal.mass,
      drive:
        propulsion?.role === "main"
          ? "main"
          : propulsion && propulsion.role !== "jump"
            ? "side"
            : undefined,
      switch:
        entry?.switchable && whole && shipSwitch(db, shipId, id)
          ? { on: entry.on, refusal: entry.refusal }
          : undefined,
      repair: repair && {
        ...repair,
        broken: !(hit!.hp > 0),
      },
    });
  }
  // The order of the groups, and equal parts together from the bow to the stern.
  parts.sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) || b.box.y - a.box.y || a.box.x - b.box.x,
  );

  /** Batteries, or capacitors, as one. */
  const store = (capacitor: boolean) => {
    let holds = 0,
      full = 0,
      flow = 0,
      gives = 0;
    for (const { row, def, works, fullJ } of devices) {
      if (!works || !fullJ || (def?.kind === "capacitor") !== capacitor)
        continue;
      holds += row.energyJ;
      full += fullJ;
      flow += row.flowW;
      gives += def?.power.maxDischargeKw ?? 0;
    }
    return full
      ? {
          share: Math.max(0, Math.min(1, holds / full)),
          holds: holds / 1000,
          full: full / 1000,
          flowKw: flow / 1000,
          givesKw: gives,
          time: storeTime({ energyJ: holds, capacityJ: full, flowW: flow }),
        }
      : undefined;
  };
  const sectors = here(db.ownShipShields?.iter()),
    hp = sectors.reduce((n, s) => n + s.chargeHp, 0),
    fullHp = sectors.reduce((n, s) => n + s.capacityHp, 0),
    filling = sectors.some(
      (s) =>
        s.powered &&
        // Only the owner is told how fast.
        (s.rechargePerS > 0 || access !== "owner") &&
        s.chargeHp < s.capacityHp - 1,
    );
  // What works of each kind.
  const kinds = [...new Set(parts.map((p) => p.kind))].flatMap((kind) => {
      const all = parts.flatMap((p) => {
        const number = p.kind === kind ? numbers.get(p.id) : undefined;
        return number?.works ? [number] : [];
      });
      return all[0] ? [{ kind, def: all[0].def, all }] : [];
    }),
    pulses = kinds
      .filter(({ def }) => capacitorPulseJ(def) > 0)
      .sort((a, b) => capacitorPulseJ(b.def) - capacitorPulseJ(a.def)),
    generators = kinds.filter(({ def }) => (def.shield?.rechargePerS ?? 0) > 0),
    several = (n: number, name: string) =>
      (n > 1 ? `${n} × ` : "") + name.toUpperCase(),
    bank = store(true),
    battery = store(false),
    makers = devices.filter(
      ({ row, def, works }) =>
        works && row.running && (def?.power.generationKw ?? 0) > 0,
    );
  return {
    access,
    parts,
    makers: {
      count: makers.length,
      // How damaged they are is not for a pilot, so neither is what they can give.
      kw: told
        ? makers.reduce((n, { def }) => n + def!.power.generationKw, 0)
        : undefined,
    },
    cooling: told ? cooling : undefined,
    capacitor: bank && {
      ...bank,
      slow: PULSE_FALLBACK.read(economyFactors()) < 100,
      shot: pulses[0] && {
        name: pulses[0].def.kind.replace(/-/g, " "),
        kj: capacitorPulseJ(pulses[0].def) / 1000,
      },
      draws: [
        ...generators.map(({ kind, def, all }) => ({
          kind,
          name: several(all.length, def.name),
          words: `Fills the shield after a hit, up to ${kilowatts(
            all.reduce((n, { device }) => n + (device.peakW ?? 0), 0) / 1000,
          )}`,
          now: filling ? "Filling" : undefined,
        })),
        ...pulses.map(({ kind, def, all }) => ({
          kind,
          name: several(all.length, def.name),
          words: `${kilojoules(capacitorPulseJ(def))} for each shot`,
        })),
      ],
    },
    battery: battery && {
      ...battery,
      // What runs now goes on running from it.
      lasts:
        battery.holds > 0 && grid && grid.demandW > 0
          ? roughTime((battery.holds * 1000) / grid.demandW)
          : undefined,
    },
    shield: fullHp
      ? {
          hp,
          full: fullHp,
          on: sectors.some((s) => s.powered),
          delayS: Math.max(
            0,
            ...generators.map(({ def }) => def.shield!.rechargeDelayS),
          ),
        }
      : undefined,
    sizeClass: G.blueprintSizeClasses[doc.sizeClass]?.label,
    beds,
  };
}
type Spots = ReturnType<typeof partSpots>;
const places = new WeakMap<object, { key: string; spots: Spots }>();
/** Worked out once for a plan and what is fitted in it. */
function spotsOf(...args: Parameters<typeof partSpots>): Spots {
  const [doc, , fitted] = args,
    key = JSON.stringify([...fitted]);
  let known = places.get(doc);
  if (known?.key !== key) {
    known = { key, spots: partSpots(...args) };
    places.set(doc, known);
  }
  return known.spots;
}
const plans = new WeakMap<object, number>();
let counted = 0;
/** Another key: the ship looks different. A new plan, another part, a part shot away. */
export function lookOf(db: Db, parts: readonly ShipWindowPart[]) {
  // The ship can go away while its window still stands there.
  const aboard = shipShown(db);
  if (!aboard) return undefined;
  const { doc } = aboard.source;
  if (!plans.has(doc)) plans.set(doc, ++counted);
  return `${aboard.shipId} ${plans.get(doc)} ${parts
    .map(
      (p) =>
        `${p.id} ${p.kind}${/^(Gone|Destroyed)$/.test(p.state) ? " lost" : ""}`,
    )
    .join(",")}`;
}

/** A change of these shows at once. All other readings are taken once a second. */
const AT_ONCE = new Set<string | symbol>([
  "ownShips",
  "ownPassengerGrants",
  "ownShipInventoryGrants",
  "ownShipSwitches",
  "ownShipMountSlots",
  "ownShipComponentDamage",
  "ownShipServiceRoutes",
]);
type Listened = Record<
  "onInsert" | "onDelete" | "removeOnInsert" | "removeOnDelete",
  (tell: () => void) => void
> &
  Partial<Record<"onUpdate" | "removeOnUpdate", (tell: () => void) => void>>;

/** Reads while the window is open. */
export const shipWindowOf =
  (connection: DbConnection, map: () => ShipMap | undefined): OpenShipWindow =>
  (invalidate, close) => {
    gameAudio.prepare("engine-switch");
    let disposed = false,
      stale = false,
      known: { reading: ShipWindowReading | undefined } | undefined,
      look: string | undefined,
      pending: string | undefined,
      error: string | undefined,
      drawn: ShipMap | undefined,
      unwatch: (() => void) | undefined;
    const refresh = () => {
      if (disposed) return;
      known = undefined;
      stale = false;
      invalidate();
    };
    const later = () => void (stale = true);
    // It listens to every table that it has read, so nothing is read again until something changed.
    const watched = new Map<string | symbol, () => void>();
    const db = new Proxy(connection.db, {
      get(tables, name) {
        const table = Reflect.get(tables, name, tables) as Listened | undefined;
        if (!disposed && table?.onInsert && !watched.has(name)) {
          const tell = AT_ONCE.has(name) ? refresh : later;
          table.onInsert(tell);
          table.onUpdate?.(tell);
          table.onDelete(tell);
          watched.set(name, () => {
            table.removeOnInsert(tell);
            table.removeOnUpdate?.(tell);
            table.removeOnDelete(tell);
          });
        }
        return table;
      },
    });
    /** The picture may come later than the window: the renderer starts by itself. */
    const pictures = () => {
      const now = map();
      if (now !== drawn) {
        unwatch?.();
        drawn = now;
        // A new picture changes nothing in the readings.
        unwatch = now?.watch(invalidate);
      }
      return now;
    };
    pictures();
    const timer = setInterval(() => {
      if (stale) refresh();
      else if (map() !== drawn) invalidate();
    }, 1000);
    const subscription = connection
      .subscriptionBuilder()
      .onApplied(() => {
        if (disposed) subscription.unsubscribe();
        else refresh();
      })
      .onError(() => {
        error = "The machines give no reading. Reconnect and try again.";
        refresh();
      })
      .subscribe([
        tables.ownShipPower,
        tables.ownShipPowerDevices,
        tables.ownShipInstruments,
        tables.ownShipSwitches,
        tables.ownShipServiceRoutes,
        tables.ownShipServiceFeedthroughs,
        tables.ownShipServiceGraphState,
        tables.ownShipMountSlots,
        tables.ownAuthoredFlightPowerFittings,
        tables.ownShipComponentDamage,
        tables.ownRepairBays,
      ]);
    async function run(id: string, work: () => Promise<unknown>) {
      if (pending || disposed || !connection.isActive) return;
      pending = id;
      error = undefined;
      invalidate();
      try {
        await work();
      } catch (reason) {
        error = reason instanceof Error ? reason.message : "That failed.";
      } finally {
        pending = undefined;
        refresh();
      }
    }
    const reading = () => {
      if (!known) {
        known = { reading: readShip(db) };
        look = known.reading && lookOf(db, known.reading.parts);
      }
      return known.reading;
    };
    return {
      read() {
        const now = reading();
        return now && { ...now, pending, error };
      },
      picture(long) {
        const parts = reading()?.parts;
        return parts && look
          ? pictures()?.read({
              key: look,
              parts: parts.map(({ id, inside }) => ({ id, inside })),
              long,
            })
          : undefined;
      },
      flip: (id, on) =>
        void run(id, async () => {
          const aboard = shipShown(db),
            control = aboard && shipSwitch(db, aboard.shipId, id);
          if (!control) throw new Error("That machine has no switch");
          await connection.reducers.setShipDeviceEnabled({
            shipId: control.shipId,
            mountId: control.mountId,
            deviceId: control.deviceId,
            enabled: on,
            expectedRevision: control.revision,
          });
          if (!disposed) gameAudio.play("engine-switch", 0.69);
        }),
      repair: (targetId, withKits) =>
        void run(targetId, async () => {
          await connection.reducers.startHandRepair({ targetId, withKits });
          // The work shows on the display, and moving away ends it.
          if (!disposed) close();
        }),
      aimDrones: (targetId, first) =>
        void run(targetId, () =>
          connection.reducers.aimRepairDrones({
            objectId: first ? targetId : "",
          }),
        ),
      dispose() {
        if (disposed) return;
        disposed = true;
        clearInterval(timer);
        unwatch?.();
        for (const stop of watched.values()) stop();
        if (subscription.isActive()) subscription.unsubscribe();
      },
    };
  };
