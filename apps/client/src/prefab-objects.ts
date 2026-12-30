import {
  componentGrade,
  SIGNATURE_GRADES,
} from "@sidereal/content/component-grades";
import { furnitureName } from "@sidereal/content/furniture-names";
import {
  readFurnishingOverrides,
  furnishingRestriction,
  FURNISHING_DEFAULT,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import { isWayfarerGameplay } from "@sidereal/content/wayfarer-authored-gameplay";
/**
 * Details panel state for a selected prefab-ship object (component, module, furniture, door).
 *
 * Inputs are only rows the client is already authorised to read: the construction document from
 * `own_construction_instances` (owned ships and accepted passenger visits), live power state from
 * `own_authored_flight_power_fittings` and throttles from `own_actuator_outputs` (owner flight
 * only). Catalog stats are public content. The owner sees full stats and live state; a passenger
 * sees what is visibly there (name, size class, category) and nothing about the owner's systems.
 * Remote ships expose no document, so nothing of theirs can be inspected.
 */
import type { ObjectDetailsState } from "@sidereal/canvas-ui";
import {
  prefabOrigin,
  sharedShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { shipEngines } from "./engine-names";
import { powerCard, type ShipStores } from "./ship-stores";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  prefabComponentDefinition,
  prefabShipObjects,
  type PrefabShipObject,
} from "@sidereal/sim/prefab-deck-objects";
import { switchedByHand } from "@sidereal/sim/component-control";

export const PREFAB_OBJECT_PREFIX = "prefab:";

/** The trusted prefab binding of the visited construction instance, if it is a prefab ship. */
export function prefabShipOf(
  documentJson: string | undefined,
  furnishingsJson?: string,
):
  | {
      doc: ShipPrefabDocumentV1;
      catalog: PrefabComponentCatalog;
      furnishings: FurnishingOverrides;
    }
  | undefined {
  if (!documentJson) return;
  try {
    const binding = (
      JSON.parse(documentJson) as {
        prefab?: { document?: unknown; catalog?: unknown };
      }
    ).prefab;
    if (!binding || typeof binding.catalog !== "string") return;
    return {
      doc: sharedShipPrefab(binding.document, binding.catalog),
      catalog: prefabComponentCatalogFor(binding.catalog),
      furnishings: readFurnishingOverrides(furnishingsJson),
    };
  } catch {
    return;
  }
}

export type PrefabInspectAccess = "owner" | "passenger";
type BayStatus = {
  canTransfer: boolean;
  shipId: string;
  mountId: string;
  deviceId: string;
  componentId: string;
  enabled: boolean;
  revision: bigint;
  manufacturing: string;
  remainingMs: number;
  patches: number;
  dronesJson: string;
};
export function bayAction(row: BayStatus) {
  return (
    "repair-bay:" +
    JSON.stringify([row.deviceId, row.enabled, String(row.revision)])
  );
}
export interface PrefabLiveState {
  repairBays?: readonly BayStatus[];
  /** What its batteries hold and which reactors run. */
  stores?: ShipStores;
  switches?: readonly {
    shipId: string;
    mountId: string;
    deviceId: string;
    reachable: boolean;
    atConsole: boolean;
    enabled: boolean;
    revision: bigint;
  }[];
  tanks?: readonly { mountId: string; remainingL: number; capacityL: number }[];
  weaponRows?: readonly { mountId: string; component: string }[];
  doorReadings?: ReadonlyMap<string, string>;
  travel?: readonly { id: string; open: number }[];
  /** own_authored_flight_power_fittings rows of the actor's ship. */
  powerFittings?: readonly {
    kind: string;
    sourceDeviceId: string;
    powered: boolean;
  }[];
  /** Actuator throttles of the actor's ship by placed object id (`<shipId>:mount-<id>`). */
  throttles?: readonly { actuatorId: string; throttle: number }[];
  shipId?: string;
  /** own_ship_component_damage rows of the actor's ship (owner only; absent = pristine). */
  damage?: readonly {
    objectId: string;
    hp: number;
    maxHp: number;
    state: string;
    performance: number;
  }[];
  /** True only while the user is inside the in-game developer mode. */
  developer?: boolean;
}

const kw = (v: number) =>
  v >= 1000 ? `${(v / 1000).toFixed(2)} MW` : `${Math.round(v * 10) / 10} kW`;
const mass = (kg: number) =>
  kg >= 1000 ? `${(kg / 1000).toFixed(2)} t` : `${Math.round(kg)} kg`;
const metres = (m: number) => `${m.toFixed(2)} m`;
const title = (s: string) =>
  s.replace(/[-_.]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const DOOR_NAMES: Record<string, string> = {
  "door.standard": "Door",
  "door.sliding": "Sliding door",
  "door.airlock": "Airlock hatch",
  "door.blast": "Blast door",
  "door.forcefield": "Forcefield door",
};

function deckCrate(doc: ShipPrefabDocumentV1, object: PrefabShipObject) {
  return (
    object.kind === "furniture" &&
    object.designId === "cargo.standard.medium" &&
    (!isWayfarerGameplay(doc) || object.sourceId.startsWith("Cargo_crate_"))
  );
}

function distanceToCasing(
  object: PrefabShipObject,
  ox: number,
  oy: number,
  actor?: { localX: number; localY: number },
) {
  const px = (actor?.localY ?? Infinity) + ox,
    py = -(actor?.localX ?? Infinity) + oy;
  return Math.hypot(
    Math.max(object.min[0] - px, 0, px - object.max[0]),
    Math.max(object.min[1] - py, 0, py - object.max[1]),
  );
}

// Build on layout changes. The press and drag paths need neither an
// inspector model nor a second scene pick.
export function deckCrates(ship: NonNullable<ReturnType<typeof prefabShipOf>>) {
  const { doc, catalog, furnishings } = ship;
  const [ox, oy] = prefabOrigin(doc);
  return new Map(
    prefabShipObjects(doc, catalog, furnishings)
      .filter((o) => deckCrate(doc, o))
      .map(
        (o) =>
          [
            PREFAB_OBJECT_PREFIX + o.id,
            {
              name: furnitureName(o.designId!),
              reachable: (actor?: { localX: number; localY: number }) =>
                distanceToCasing(o, ox, oy, actor) <= 3,
            },
          ] as const,
      ),
  );
}

/** Measured bounds for the inspector schematic (plan X is fore-aft). */
function schematic(o: PrefabShipObject) {
  return {
    widthM: o.max[1] - o.min[1],
    depthM: o.max[0] - o.min[0],
    heightM: o.max[2] - o.min[2],
  };
}

export function prefabObjectDetails(
  selectedId: string | undefined,
  doc: ShipPrefabDocumentV1 | undefined,
  catalog: PrefabComponentCatalog | undefined,
  access: PrefabInspectAccess | undefined,
  live: PrefabLiveState = {},
  actor?: { localX: number; localY: number },
  furnishings: FurnishingOverrides = {},
): (ObjectDetailsState & { draggableCrate?: boolean }) | undefined {
  if (
    !selectedId?.startsWith(PREFAB_OBJECT_PREFIX) ||
    !doc ||
    !catalog ||
    !access
  )
    return;
  const objectId = selectedId.slice(PREFAB_OBJECT_PREFIX.length);
  const object = prefabShipObjects(doc, catalog, furnishings).find(
    (o) => o.id === objectId,
  );
  if (!object) return;
  const room = (id: string | null) =>
    doc.rooms.find((r) => r.id === id)?.label ?? null;
  const [ox, oy] = prefabOrigin(doc);
  const distance = actor
    ? Math.hypot(
        actor.localX + ((object.min[1] + object.max[1]) / 2 - oy),
        actor.localY - ((object.min[0] + object.max[0]) / 2 - ox),
      )
    : undefined;
  const relativePosition = actor
    ? {
        x: oy - (object.min[1] + object.max[1]) / 2 - actor.localX,
        y: (object.min[0] + object.max[0]) / 2 - ox - actor.localY,
      }
    : undefined;
  const owner = access === "owner";
  const restricted = "Crew systems are visible to the ship's owner";
  if (object.kind === "door") {
    const edge = doc.edges.find((e) => e.id === object.sourceId);
    const mount = doc.mounts.find((m) => m.id === object.sourceId);
    const type = edge?.type ?? (mount ? "door.airlock" : "door.standard");
    const exterior = !!mount;
    const reading = live.doorReadings?.get(object.sourceId);
    const travel = live.travel?.find((d) => d.id === object.sourceId)?.open;
    const state =
      reading ??
      (exterior
        ? "Unknown"
        : travel === undefined
          ? "Automatic"
          : travel >= 1
            ? "Open"
            : travel <= 0
              ? "Closed · Automatic"
              : "Moving");
    return {
      placementId: selectedId,
      schematic: schematic(object),
      name: DOOR_NAMES[type] ?? "Door",
      category: exterior ? "Exterior hatch" : "Interior door",
      stats: [
        { label: "Opening", value: "1.50 m clear" },
        ...(room(object.room)
          ? [{ label: "Room", value: room(object.room)! }]
          : []),
        {
          label: "State",
          value: state,
        },
      ],
      relativePosition,
      distance,
      status:
        state === "Unknown"
          ? "Awaiting door state"
          : state === "Blocked"
            ? "Clear the doorway"
            : state === "Cycling"
              ? "Wait for the airlock cycle"
              : reading || exterior
                ? "Controlled by ship logic"
                : "Opens on approach",
      actions: [],
    };
  }
  if (object.kind === "furniture") {
    const crate = deckCrate(doc, object);
    const restriction = crate
      ? undefined
      : isWayfarerGameplay(doc)
        ? furnishingRestriction(object.sourceId)
        : "Furniture";
    const state = furnishings[object.sourceId] ?? FURNISHING_DEFAULT;
    const reach = distanceToCasing(object, ox, oy, actor);
    const editable = owner && !restriction;
    return {
      placementId: selectedId,
      schematic: schematic(object),
      name: furnitureName(object.designId),
      category: restriction ?? "Furniture",
      stats: [
        ...(room(object.room)
          ? [{ label: "Room", value: room(object.room)! }]
          : []),
        ...(live.developer
          ? [
              {
                label: "Collision",
                value: state.lift
                  ? "Stacked"
                  : object.blocks
                    ? "Solid"
                    : "Walk-through seat",
              },
            ]
          : []),
      ],
      relativePosition,
      distance,
      draggableCrate: crate && editable && reach <= 3,
      actions:
        editable && !crate
          ? [
              {
                id: "furnishing-move",
                label: "Move / rotate",
                enabled: reach <= 3,
              },
              { id: "furnishing-delete", label: "Delete", enabled: reach <= 3 },
              {
                id: "furnishing-snap",
                label: `Snapping: ${state.snap ? "on" : "off"}`,
                enabled: reach <= 3,
              },
            ]
          : [],
    };
  }
  const bay = owner
    ? live.repairBays?.find(
        (r) => r.shipId === live.shipId && r.mountId === objectId,
      )
    : undefined;
  const installed =
    object.attach === "top" && owner
      ? live.weaponRows?.find((r) => r.mountId === object.sourceId)?.component
      : undefined;
  const def = prefabComponentDefinition(
    bay?.componentId ?? installed ?? object.componentId ?? "",
    catalog.revision,
  );
  const spec = catalog.get(object.componentId ?? "");
  const model =
    def?.name ?? spec?.label ?? title(object.componentId ?? "Component");
  // The owner reads the same name here as in the ship systems window.
  const engine =
    owner && object.kind === "component"
      ? shipEngines(live.powerFittings ?? [], doc).find(
          (e) => e.mountId === object.sourceId,
        )
      : undefined;
  const name = engine?.label ?? model;
  const sizeClass = def?.sizeClass ?? spec?.sizeClass ?? "—";
  const category = title(def?.family ?? spec?.category ?? "component");
  const where =
    object.attach === "interior"
      ? (room(object.room) ?? "Interior")
      : object.attach === "top"
        ? "Roof hardpoint"
        : object.attach === "edge"
          ? "Hull opening"
          : "Hull face";
  if (!owner || !def)
    return {
      placementId: selectedId,
      schematic: schematic(object),
      name,
      category,
      stats: [
        { label: "Size class", value: sizeClass },
        { label: "Location", value: where },
      ],
      relativePosition,
      distance,
      status: owner
        ? live.developer
          ? "Catalog entry unavailable"
          : undefined
        : restricted,
      actions: [],
    };
  const control =
    object.kind === "component" &&
    live.switches?.find(
      (row) => row.shipId === live.shipId && row.mountId === object.sourceId,
    );
  // The server grants the action. Distance alone cannot establish a clear path or access.
  const casing =
    owner &&
    actor &&
    object.attach === "interior" &&
    object.componentId?.startsWith("reactor.")
      ? distanceToCasing(object, ox, oy, actor)
      : undefined;
  const sourceDeviceId = `mount-${object.sourceId}`;
  const power = live.powerFittings?.find(
    (f) => f.sourceDeviceId === sourceDeviceId,
  );
  const throttle = live.throttles?.find(
    (t) =>
      t.actuatorId === `${live.shipId}:${sourceDeviceId}` ||
      t.actuatorId === sourceDeviceId,
  );
  const flow =
    owner && object.kind === "component"
      ? powerCard(object.id, live.stores, control ? control.enabled : undefined)
      : undefined;
  const stats: { label: string; value: string; meter?: number }[] = [
    ...(engine ? [{ label: "Model", value: model }] : []),
    { label: "Size class", value: sizeClass },
    { label: "Location", value: where },
    { label: "Mass", value: mass(def.massKg) },
  ];
  if (bay && def.tool?.kind === "drone-bay") {
    const drones = JSON.parse(bay.dronesJson) as { phase: string }[];
    const active = drones.filter((d) => d.phase !== "docked").length;
    stats.unshift(
      {
        label: "Drones",
        value: drones.length + " / " + def.tool.drones,
        meter: drones.length / def.tool.drones,
      },
      { label: "Deployed", value: String(active) },
      { label: "Patch kits", value: String(bay.patches) },
    );
    if (bay.manufacturing)
      stats.unshift({
        label:
          bay.manufacturing === "repair-drone"
            ? "Building drone"
            : "Making patches",
        value: Math.ceil(bay.remainingMs / 1000) + " s",
      });
  }
  if (def.power.generationKw > 0)
    stats.push({ label: "Rated output", value: kw(def.power.generationKw) });
  if (def.power.activeKw > 0)
    stats.push({
      label: "Rated draw",
      value:
        def.power.idleKw > 0 && def.power.idleKw !== def.power.activeKw
          ? `${kw(def.power.activeKw)} (idle ${kw(def.power.idleKw)})`
          : kw(def.power.activeKw),
    });
  if (def.power.storageKwh > 0)
    stats.push({ label: "Storage", value: `${def.power.storageKwh} kWh` });
  if (def.heat.activeKw > 0)
    stats.push({ label: "Rated heat", value: kw(def.heat.activeKw) });
  if (def.heat.rejectionKw > 0)
    stats.push({ label: "Rated cooling", value: kw(def.heat.rejectionKw) });
  if (def.propulsion)
    stats.push({
      label: def.propulsion.role === "main" ? "Thrust" : "Manoeuvre thrust",
      value: `${def.propulsion.thrustKn.toFixed(1)} kN`,
    });
  if (def.weapon)
    stats.push(
      {
        label: "Damage",
        value: `${def.weapon.damagePerShot} ${def.weapon.damageType}${def.weapon.projectilesPerShot > 1 ? ` x${def.weapon.projectilesPerShot}` : ""}`,
      },
      { label: "Rate", value: `${def.weapon.shotsPerMinute}/min` },
      { label: "Range", value: `${mountTraceRange(def.weapon)} m` },
    );
  const grade = componentGrade(def);
  const signal = SIGNATURE_GRADES[grade];
  stats.push(
    { label: "Signature grade", value: title(grade) },
    {
      label: "Thermal / EM",
      value:
        Math.round(signal.thermal * 100) +
        "% / " +
        Math.round(signal.em * 100) +
        "%",
    },
  );
  if (def.sensor && def.sensor.rangeM > 0)
    stats.push(
      {
        label: "Scan limit",
        value: def.sensor.rangeM + " m · " + def.sensor.arcDeg + "°",
      },
      {
        label: "Sensitivity",
        value: Math.round(signal.sensitivity * 100) + "%",
      },
    );
  if (def.access)
    stats.push({
      label: "Opening",
      value: `${def.access.openingWidthM} x ${def.access.openingHeightM} m`,
    });
  if (def.crew.berths > 0)
    stats.push({ label: "Berths", value: `${def.crew.berths}` });
  if (def.crew.operators > 0 || def.crew.station)
    stats.push({
      label: "Crew",
      value: `${def.crew.operators || 0}${def.crew.station ? ` ${def.crew.station}` : ""} · ${def.crew.automation}`,
    });
  if (def.fluids.crewSupported > 0)
    stats.push({
      label: "Life support",
      value: `${def.fluids.crewSupported} crew`,
    });
  const damage = live.damage?.find((d) => d.objectId === object.id);
  const hp = damage ? Math.ceil(damage.hp) : def.integrity.hp;
  const tank = live.tanks?.find(
    (t) => t.mountId === object.id || t.mountId === object.sourceId,
  );
  const instrument = live.stores?.instruments?.get(object.id);
  if (instrument) stats.unshift(...instrument.figures);
  else if (tank && tank.capacityL > 0)
    stats.unshift({
      label: "Fuel",
      value: Math.floor(tank.remainingL) + " / " + tank.capacityL + " L",
      meter: tank.remainingL / tank.capacityL,
    });
  if (flow) stats.unshift(...flow.stats);
  stats.unshift({
    label: "Integrity",
    meter: hp / def.integrity.hp,
    value: `${hp} / ${def.integrity.hp} hp${def.integrity.armor ? ` · armour ${def.integrity.armor}` : ""}`,
  });
  stats.push({
    label: "Condition",
    value: damage
      ? `${title(damage.state)}${damage.performance < 1 ? ` · ${Math.round(damage.performance * 100)}% function` : ""}`
      : "Pristine",
  });
  stats.push({
    label: "State",
    value:
      damage?.state === "destroyed"
        ? "Destroyed"
        : engine
          ? engine.on
            ? "Switched on"
            : "Switched off"
          : power
            ? power.powered
              ? "Powered"
              : "Unpowered"
            : "Installed",
  });
  if (throttle)
    stats.push({
      label: "Throttle",
      value: `${Math.round(throttle.throttle * 100)}%`,
    });
  // Its switch does nothing without power to start it. The handle always works.
  const handStart =
    control &&
    object.componentId?.startsWith("reactor.") &&
    damage?.state !== "destroyed" &&
    live.stores?.reactors.get(object.id) === false &&
    (control.enabled ||
      [...live.stores.stores.values()].every((s) => s.energyJ <= 0))
      ? control
      : undefined;
  return {
    placementId: selectedId,
    schematic: schematic(object),
    name,
    category,
    stats,
    relativePosition,
    distance: casing ?? distance,
    status: bay
      ? bay.enabled
        ? "Automatic repairs enabled"
        : "Launches paused · recall ordered"
      : object.station === "pilot"
        ? "Pilot station · use the helm to fly"
        : damage?.state === "destroyed"
          ? undefined
          : flow?.status,
    actions: [
      ...(bay
        ? [
            {
              id: bayAction(bay),
              label: bay.enabled
                ? "Recall and pause repairs"
                : "Resume repairs",
              enabled: true,
            },
            {
              id: "repair-stock",
              label: "Open",
              object: "Repair fabricator",
              enabled: bay.canTransfer,
            },
          ]
        : []),
      ...(handStart
        ? [
            {
              id: HAND_START + handStart.deviceId,
              label: "Hold to start by hand",
              object: name,
              enabled: handStart.reachable,
            },
          ]
        : []),
      ...(control
        ? [
            {
              id: deviceSwitchAction(control),
              label: control.enabled ? "Switch off" : "Switch on",
              object: name,
              enabled: control.reachable || control.atConsole,
              remote: !control.reachable && control.atConsole,
              ...(!control.atConsole &&
                !switchedByHand(object.attach, object.componentId ?? "") && {
                  why: "Only at a console",
                }),
            },
          ].filter(() => !handStart || control.enabled)
        : []),
      ...(object.componentId?.startsWith("console.") &&
      (owner || live.switches?.length)
        ? [
            {
              id: "component-control",
              label: "Machines and lines",
              enabled: true,
            },
          ]
        : []),
    ],
  };
}

export const HAND_START = "hand-start:";
export function deviceSwitchAction(control: {
  deviceId: string;
  enabled: boolean;
  revision: bigint;
}) {
  return (
    "switch:" +
    JSON.stringify([
      control.deviceId,
      control.enabled,
      control.revision.toString(),
    ])
  );
}

/** Display name of a placed prefab object (impact feedback). */
export function prefabObjectName(
  doc: ShipPrefabDocumentV1 | undefined,
  catalog: PrefabComponentCatalog | undefined,
  objectId: string,
): string | undefined {
  if (!doc || !catalog) return;
  const object = prefabShipObjects(doc, catalog).find((o) => o.id === objectId);
  if (!object) return;
  if (object.kind === "furniture") return furnitureName(object.designId);
  if (object.kind === "door") return "Door";
  return (
    prefabComponentDefinition(object.componentId ?? "", catalog.revision)
      ?.name ??
    catalog.get(object.componentId ?? "")?.label ??
    title(object.componentId ?? "Component")
  );
}
