import {
  placeMount,
  prefabBounds,
  prefabOrigin,
  volumeGeometry,
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
} from "@sidereal/content/ship-prefab";
import { cruiseSpeed } from "@sidereal/sim/autopilot";
import {
  prefabFlightModel,
  PREFAB_FLIGHT_PROFILE as profile,
} from "@sidereal/sim/prefab-flight";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import {
  addComponentSignature,
  hullSignature,
} from "@sidereal/sim/sensor-signature";
import { steerableTurnRate, type FlightEnvelope } from "@sidereal/sim/ifcs";
import type { FlightReading } from "@sidereal/canvas-ui";

type Design = { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
type Physics = {
  massKg: number;
  centerX: number;
  centerY: number;
  inertiaKgM2: number;
  status: string;
};
type Grid = {
  signalEm?: number;
  signalThermal?: number;
  generationW: number;
  demandW: number;
  energyJ: number;
  corePowered: boolean;
  brownout: boolean;
};
type Mount = { mountId: string; componentDefinitionId: string };
type Weapon = {
  mountId: string;
  heatJ: number;
  heatCapacityJ: number;
  powered: boolean;
};
type Actuator = { placedObjectId: string; throttle: number };

// Minimum rest-to-rest time: accelerate, coast at the computer limit if reached, then brake.
export function turnTime(angle: number, positive: number, negative: number) {
  const a = Math.min(positive, profile.maxAngularAcceleration),
    b = Math.min(negative, profile.maxAngularAcceleration);
  if (!(a > 0 && b > 0)) return;
  const inverse = 1 / a + 1 / b;
  const peak = Math.min(
    steerableTurnRate(profile, { angularPositive: a, angularNegative: b }),
    Math.sqrt((2 * angle) / inverse),
  );
  return angle / peak + (peak * inverse) / 2;
}

function designPlan({ doc, catalog }: Design) {
  const volumes = doc.volumes.map(volumeGeometry);
  const [x0, y0, x1, y1] = prefabBounds(volumes);
  const [ox, oy] = prefabOrigin(doc);
  // Prefab +X is forward. Ship metres use +Y forward and +X starboard.
  const project = ([x, y]: readonly [number, number]): [number, number] => [
    oy - y,
    x - ox,
  ];
  const model = prefabFlightModel(doc, catalog);
  const masses = new Map(
    model.catalog.definitions.map((d) => [d.id, d.massKg]),
  );
  const dry = model.parts.reduce(
    (sum, p) => sum + (masses.get(p.definitionId) ?? 0),
    0,
  );
  const hulls = volumes.flatMap((v) =>
    v.outline
      ? [
          {
            plate: v.volume.kind === "plate",
            rings: [v.outline.outer, ...v.outline.holes].map((loop) =>
              loop.map(project),
            ),
          },
        ]
      : [],
  );
  const mounts = doc.mounts.map((m) => {
    const [a, b, u, v] = placeMount(
      m,
      catalog.get(m.component),
      volumes,
      doc,
    ).rect;
    return {
      id: m.id,
      component: m.component,
      attach: m.attach,
      x: oy - v,
      y: u - ox,
      w: v - b,
      h: u - a,
    };
  });
  return {
    dry,
    hulls,
    mounts,
    length: x1 - x0,
    beam: y1 - y0,
    cx: oy - (y1 + y0) / 2,
    cy: (x0 + x1) / 2 - ox,
  };
}
const plans = new WeakMap<
  ShipPrefabDocumentV1,
  ReturnType<typeof designPlan>
>();
export function flightReading(
  design: Design,
  ship: { id: string; vx: number; vy: number; omega: number },
  physics: Physics | undefined,
  e: FlightEnvelope | undefined,
  grid: Grid | undefined,
  slots: readonly Mount[],
  weapons: readonly Weapon[],
  actuators: readonly Actuator[],
  damage: readonly { objectId: string; hp: number }[],
): FlightReading {
  let plan = plans.get(design.doc);
  if (!plan) {
    plan = designPlan(design);
    plans.set(design.doc, plan);
  }
  const slotsById = new Map(
    slots.map((s) => [s.mountId, s.componentDefinitionId]),
  );
  const guns = new Map(weapons.map((g) => [g.mountId, g]));
  const destroyed = new Set(
    damage.filter((r) => r.hp <= 0).map((r) => r.objectId),
  );
  const drives = new Map<string, number>();
  for (const a of actuators) {
    const mount = prefabSourceMountId(
      a.placedObjectId.slice(ship.id.length + 1),
    );
    if (mount) drives.set(mount, Math.max(drives.get(mount) ?? 0, a.throttle));
  }
  const signal = hullSignature();
  const measured =
    grid?.signalThermal !== undefined &&
    grid.signalThermal >= 0 &&
    grid.signalEm !== undefined &&
    grid.signalEm >= 0;
  if (measured) {
    signal.thermal = grid.signalThermal!;
    signal.em = grid.signalEm!;
  }
  const load =
    grid && grid.demandW > 0 ? Math.min(1, grid.generationW / grid.demandW) : 0;
  let heat = 0,
    rejection = 0,
    storage = 0,
    installed = 0;
  const systems = plan.mounts.flatMap((m) => {
    const id = slotsById.get(m.id) ?? m.component;
    const part = id && prefabComponentDefinition(id, design.catalog.revision);
    if (!part) return [];
    installed++;
    const broken = destroyed.has("mount:" + m.id),
      gun = guns.get(m.id);
    const online = !!grid?.corePowered && !broken && (gun?.powered ?? true);
    const throttle = drives.get(m.id) ?? 0;
    const activity = part.propulsion
      ? throttle
      : part.weapon
        ? 0
        : part.sensor
          ? 1
          : load;
    const draw = (rate: { idleKw: number; activeKw: number }) =>
      online ? rate.idleKw + (rate.activeKw - rate.idleKw) * activity : 0;
    addComponentSignature(
      signal,
      part,
      measured ? 0 : +online,
      activity,
      gun?.heatJ ?? 0,
    );
    const thermal = draw(part.heat);
    heat += thermal;
    if (!broken) {
      rejection += part.heat.rejectionKw;
      storage += part.power.storageKwh;
    }
    return [
      {
        ...m,
        name: part.name,
        drive: !!part.propulsion,
        weapon: !!part.weapon,
        draw: draw(part.power),
        thermal,
        broken,
        throttle,
      },
    ];
  });
  const f =
    physics?.status === "ready" && physics.massKg > 0 && e
      ? {
          mass: physics.massKg,
          cx: physics.centerX,
          cy: physics.centerY,
          acceleration: [e.forward, e.reverse, e.left, e.right].map((a) =>
            Math.min(a, profile.maxAcceleration),
          ),
          force: [e.forward, e.reverse, e.left, e.right].map(
            (a) => a * physics.massKg,
          ),
          cw: e.angularNegative * physics.inertiaKgM2,
          ccw: e.angularPositive * physics.inertiaKgM2,
          half: turnTime(Math.PI, e.angularPositive, e.angularNegative),
          full: turnTime(2 * Math.PI, e.angularPositive, e.angularNegative),
          speed: cruiseSpeed(e),
        }
      : undefined;
  return {
    id: ship.id,
    plan,
    systems,
    installed,
    flight: f,
    status: physics?.status ?? "pending",
    speed: Math.hypot(ship.vx, ship.vy),
    turn: (ship.omega * 180) / Math.PI,
    power: grid && {
      generation: grid.generationW / 1000,
      demand: grid.demandW / 1000,
      stored: grid.energyJ / 3600000,
      storage,
      brownout: grid.brownout,
      online: grid.corePowered,
    },
    heat: grid ? heat : undefined,
    rejection,
    signal: grid ? signal : undefined,
    weaponHeat: weapons.reduce((s, g) => s + g.heatJ, 0) / 1000,
    weaponCapacity: weapons.reduce((s, g) => s + g.heatCapacityJ, 0) / 1000,
    nozzles: actuators.length,
    firing: actuators.filter((a) => a.throttle > 0.001).length,
  };
}
