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
import { distance, partPurpose } from "@sidereal/content/part-purposes";
import { capacitorPulseJ } from "@sidereal/content/pulse-power";
import type { ShipComponentDefinition } from "@sidereal/content/ship-components";
import { tables, type DbConnection } from "@sidereal/net";
import { kilowatts } from "@sidereal/sim/component-control";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { addComponentSignature } from "@sidereal/sim/sensor-signature";
import { shipFitments, shipHere, shipSwitch } from "./component-control-ship";
import { gameAudio } from "./game-audio";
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
const whole = (value: number) => Math.round(value).toLocaleString("en-GB");
const kilojoules = (j: number) => `${whole(j / 1000)} kJ`;

/** What a part can do, from its own numbers. */
export function partFacts(def: Def): [label: string, value: string][] {
  const { weapon, tool, shield, sensor, power, heat, fluids, propulsion } = def,
    pulse = capacitorPulseJ(def),
    rows: [string, string | false | 0 | null | undefined][] = [
      ["Reach", weapon && distance(weapon.rangeM)],
      ["Each shot", !!pulse && `${kilojoules(pulse)} from the capacitor`],
      ["Reach", tool && tool.rangeM > 0 && distance(tool.rangeM)],
      [
        "Pulls",
        tool?.kind === "tractor" &&
          tool.maxTargetMassKg > 0 &&
          `up to ${whole(tool.maxTargetMassKg / 1000)} t`,
      ],
      ["Drones", tool && tool.drones > 0 && String(tool.drones)],
      ["Reach", sensor && sensor.rangeM > 0 && distance(sensor.rangeM)],
      ["Shield", shield && shield.capacityHp > 0 && whole(shield.capacityHp)],
      [
        "Refills",
        shield &&
          shield.rechargePerS > 0 &&
          `${whole(shield.rechargePerS)} a second, ${shield.rechargeDelayS} s after a hit`,
      ],
      [
        "Thrust",
        propulsion &&
          propulsion.thrustKn > 0 &&
          `${whole(propulsion.thrustKn)} kN`,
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
            : `${whole(power.storageKwh)} kWh`),
      ],
      [
        "Gives",
        power.storageKwh > 0 &&
          power.maxDischargeKw > 0 &&
          `up to ${kilowatts(power.maxDischargeKw)}`,
      ],
      ["Cooling", heat.rejectionKw > 0 && kilowatts(heat.rejectionKw)],
      ["Fuel", fluids.fuelCapacityL > 0 && `${whole(fluids.fuelCapacityL)} l`],
      [
        "Jump fuel",
        !!fluids.quantumFuelCapacityL &&
          `${whole(fluids.quantumFuelCapacityL)} l`,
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

/** Everything the window shows. Undefined for somebody whom the server tells nothing of the machines. */
export function readShip(db: Db): ShipWindowReading | undefined {
  const aboard = shipHere(db);
  if (!aboard) return undefined;
  const {
      shipId,
      source: { doc, catalogRevision },
    } = aboard,
    here = <T extends { shipId: string }>(rows: Iterable<T> | undefined) =>
      [...(rows ?? [])].filter((row) => row.shipId === shipId),
    catalog = prefabComponentCatalogFor(catalogRevision),
    defs = new Map(
      shipComponentCatalogFor(catalogRevision).components.map((d) => [d.id, d]),
    ),
    fitted = new Map(doc.mounts.map((m) => [m.id, m.component]));
  for (const slot of here(db.ownShipMountSlots.iter()))
    fitted.set(
      slot.mountId,
      slot.socketedItemId ? slot.componentDefinitionId : "",
    );
  const spots = spotsOf(doc, catalog, fitted),
    entries = new Map(shipFitments(db, aboard).fitments.map((e) => [e.id, e])),
    damage = new Map(
      here(db.ownShipComponentDamage.iter()).map((d) => [d.objectId, d]),
    ),
    repairs = new Map(
      partDamageDirectoryEntries(db, shipId, doc, catalog).flatMap((e) =>
        e.partRepair ? [[e.partRepair.targetId, e.partRepair]] : [],
      ),
    ),
    guns = new Map(here(db.ownShipWeapons?.iter()).map((g) => [g.mountId, g])),
    grid = here(db.ownShipPower.iter())[0],
    devices = here(meteredDevices(db)),
    throttles = new Map<string, number>();
  for (const a of here(db.ownAuthoredFlightActuators?.iter())) {
    // `ship:mount-engine-p:…`
    const mount = [...fitted.keys()].find((id) =>
      a.placedObjectId.slice(shipId.length + 1).startsWith(`mount-${id}`),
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
    devices.every((d) => !d.running && d.energyJ < 1);
  let beds = 0;
  for (const spot of spots.values()) {
    const id = `mount:${spot.id}`,
      def = defs.get(spot.component),
      use = def && partPurpose(def),
      entry = entries.get(id);
    if (!def || !use || !entry) continue;
    const hit = damage.get(id),
      gone = hit?.state === "detached",
      performance = gone ? 0 : (hit?.performance ?? 1),
      state = partState(
        entry,
        performance,
        gone,
        dark && !def.power.generationKw,
      ),
      works = !gone && state.tone !== "danger" && entry.on,
      repair = repairs.get(id),
      gun = guns.get(spot.id),
      { propulsion, power, heat } = def,
      signal = { thermal: 0, em: 0, mass: 0 };
    addComponentSignature(
      signal,
      def,
      +works,
      propulsion ? (throttles.get(spot.id) ?? 0) : def.weapon ? 0 : load,
      gun?.heatJ ?? 0,
    );
    if (!gone) beds += def.crew.berths;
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
        ...partFacts(def),
        ...(gun && !gone && gun.ammoCapacity > 0 && !gun.unlimited
          ? [
              [
                "Rounds",
                `${whole(gun.ammoLeft)} of ${whole(gun.ammoCapacity)}`,
              ] as const,
            ]
          : []),
        ["Size", SIZES[def.sizeClass]] as const,
      ],
      picture: shipPartIcon(def.id),
      needsKw: power.generationKw ? 0 : power.activeKw,
      makesKw: power.generationKw * performance,
      heatKw: heat.activeKw,
      coolsKw: works ? heat.rejectionKw * performance : 0,
      loud: signal.thermal + signal.em + signal.mass,
      drive:
        propulsion?.role === "main"
          ? "main"
          : propulsion && propulsion.role !== "jump"
            ? "side"
            : undefined,
      switch:
        entry.switchable && !gone && shipSwitch(db, shipId, id)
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
    for (const row of devices) {
      const def = defs.get(
        fitted.get(row.mountId.replace(/^mount:/, "")) ?? "",
      );
      if (
        !def?.power.storageKwh ||
        (def.kind === "capacitor") !== capacitor ||
        damage.get(`mount:${row.mountId.replace(/^mount:/, "")}`)?.state ===
          "detached"
      )
        continue;
      holds += row.energyJ;
      full += def.power.storageKwh * 3.6e6;
      flow += row.flowW;
      gives += def.power.maxDischargeKw;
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
      (s) => s.powered && s.rechargePerS > 0 && s.chargeHp < s.capacityHp - 1,
    );
  const kinds = [...new Set(parts.map((p) => p.kind))]
      .map((kind) => ({
        kind,
        def: defs.get(kind)!,
        all: parts.filter((p) => p.kind === kind && p.state !== "Gone"),
      }))
      .filter(({ all }) => all.length),
    pulses = kinds
      .filter(({ def }) => capacitorPulseJ(def) > 0)
      .sort((a, b) => capacitorPulseJ(b.def) - capacitorPulseJ(a.def)),
    generators = kinds.filter(({ def }) => (def.shield?.rechargePerS ?? 0) > 0),
    several = (n: number, name: string) =>
      (n > 1 ? `${n} × ` : "") + name.toUpperCase(),
    bank = store(true),
    battery = store(false);
  return {
    parts,
    capacitor: bank && {
      ...bank,
      shot: pulses[0] && {
        name: pulses[0].def.kind.replace(/-/g, " "),
        kj: capacitorPulseJ(pulses[0].def) / 1000,
      },
      draws: [
        ...generators.map(({ kind, def, all }) => ({
          kind,
          name: several(all.length, def.name),
          words: `Fills the shield after a hit, up to ${kilowatts(def.power.activeKw * all.length)}`,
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
function lookOf(db: Db, parts: readonly ShipWindowPart[]) {
  const aboard = shipHere(db)!,
    { doc } = aboard.source;
  if (!plans.has(doc)) plans.set(doc, ++counted);
  return `${aboard.shipId} ${plans.get(doc)} ${parts
    .map(
      (p) =>
        `${p.id} ${p.kind}${/^(Gone|Destroyed)$/.test(p.state) ? " lost" : ""}`,
    )
    .join(",")}`;
}

/** Reads while the window is open. */
export const shipWindowOf =
  (connection: DbConnection, map: () => ShipMap | undefined): OpenShipWindow =>
  (invalidate, close) => {
    const { db } = connection;
    gameAudio.prepare("engine-switch");
    let disposed = false,
      known: ShipWindowReading | undefined,
      pending: string | undefined,
      error: string | undefined;
    const refresh = () => {
      if (disposed) return;
      known = undefined;
      invalidate();
    };
    const drawn = map(),
      // A new picture changes nothing in the readings.
      unwatch = drawn?.watch(invalidate);
    const timer = setInterval(refresh, 1000);
    const watched = [
      db.ownShipSwitches,
      db.ownShipMountSlots,
      db.ownShipComponentDamage,
      db.ownShipServiceRoutes,
    ];
    for (const table of watched) {
      table.onInsert(refresh);
      table.onUpdate?.(refresh);
      table.onDelete(refresh);
    }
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
      refresh();
      try {
        await work();
      } catch (reason) {
        error = reason instanceof Error ? reason.message : "That failed.";
      } finally {
        pending = undefined;
        refresh();
      }
    }
    const read = () => {
      known ??= readShip(db);
      return known && { ...known, pending, error };
    };
    return {
      read,
      picture(long) {
        const parts = read()?.parts;
        return (
          parts &&
          map()?.read({
            key: lookOf(db, parts),
            parts: parts.map(({ id, inside }) => ({ id, inside })),
            long,
          })
        );
      },
      flip: (id, on) =>
        void run(id, async () => {
          const aboard = shipHere(db),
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
        for (const table of watched) {
          table.removeOnInsert(refresh);
          table.removeOnUpdate?.(refresh);
          table.removeOnDelete(refresh);
        }
        if (subscription.isActive()) subscription.unsubscribe();
      },
    };
  };
