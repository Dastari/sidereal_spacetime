/** The Ship Hall simulator. Nothing here has a world id, an inventory or a reward path. */
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import {
  prefabMountArcs,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { DT, type Intent, type Motion } from "./index";
import { compileFlightDefinition } from "./flight-definition";
import { toAuthoredFrameMotion, toCenterOfMassMotion } from "./flight-frame";
import { pilotDesiredMotion, solveFlight, steerableTurnRate } from "./ifcs";
import { catalogAfterBuild } from "./prefab-catalog";
import {
  prefabFlightInput,
  prefabFlightModel,
  PREFAB_FLIGHT_PROFILE as profile,
} from "./prefab-flight";
import { prefabSourceMountId } from "./prefab-flight-supply";
import {
  compilePrefabShipSystems,
  shipSystemsAvailability,
} from "./prefab-ship-systems";
import { ammoCapacity, ammoStore } from "./ship-ammo-store";
import {
  mountDamageFactor,
  mountOrigin,
  scanBearing,
  traceMount,
  turnMount,
  weaponCycle,
} from "./ship-defense";
import { powerDevices, stepPower, type PowerDeviceState } from "./ship-power";
import { shipToWorld } from "./eva";

export interface DraftControls extends Intent {
  fire: boolean;
  target: number;
}
export const rangeTargets = [
  { id: "1", x: 0, y: 95, radius: 5 },
  { id: "2", x: 65, y: 155, radius: 5 },
  { id: "3", x: -65, y: 155, radius: 5 },
];
export interface DraftFrame {
  motion: Motion;
  seconds: number;
  massKg: number;
  powerKw: number;
  heatKw: number;
  fuel: number;
  health: number[];
  rounds: number;
  weapons: number;
  heat: number;
  shots: { x: number; y: number; toX: number; toY: number }[];
}
const deviceOf = (source: string) => "mount:" + prefabSourceMountId(source);
export function compileDraftFlight(doc: ShipPrefabDocumentV1, pin: string) {
  const catalog = catalogAfterBuild(pin, doc),
    model = prefabFlightModel(doc, catalog),
    systems = compilePrefabShipSystems(doc, catalog.revision),
    { input, report } = systems,
    fed = shipSystemsAvailability(systems, "cruise");
  if (!model.station) throw Error("Fit a working helm and pilot chair first");
  const flight = compileFlightDefinition(
    prefabFlightInput(model, (s) => s, {
      fittings: model.fittings.map((f) => ({
        ...f,
        id: "fit:" + f.sourceId,
        placedObjectId: f.sourceId,
        installed: true,
        powered: true,
        availability: fed[deviceOf(f.sourceId)]?.fuel ?? 0,
      })),
      crew: [{ characterId: "pilot", massKg: 80, position: model.station }],
    }),
  );
  if (flight.status !== "ready")
    throw Error("Check the drives and flight computer before flying");
  const { mass, actuators, envelope, computers, hull } = flight;
  if (!computers.length) throw Error("Fit a flight computer first");
  if (!envelope.forward)
    throw Error("Connect the engines to power and fuel first");
  if (!envelope.angularPositive || !envelope.angularNegative)
    throw Error("Fit manoeuvring thrusters to turn both ways");
  const guns = prefabMountArcs(doc, catalog).flatMap((arc) => {
    const part = input.catalog.components.find((p) => p.id === arc.component);
    if (!part?.weapon) return [];
    const store = ammoStore(part),
      cycle = weaponCycle(part);
    return [
      { arc, cycle, rounds: store ? ammoCapacity(store, store.items[0]!) : 0 },
    ];
  });
  return {
    doc,
    mass,
    actuators,
    envelope,
    computers,
    guns,
    radius: hull.radius,
    networks: report.networks,
    cruise: powerDevices(input, "cruise"),
    combat: powerDevices(input),
    heat: report.heat,
    fuel: report.fuel,
  };
}
export type DraftModel = ReturnType<typeof compileDraftFlight>;
export function atDraftHelm(model: DraftModel, seconds: number) {
  const power: PowerDeviceState[] = model.cruise.map((d) => ({
    id: d.id,
    uuid: d.id,
    running: true,
    energyJ: d.capacityJ,
  }));
  const frame: DraftFrame = {
    motion: { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 },
    seconds,
    massKg: model.mass.massKg,
    powerKw: 0,
    heatKw: 0,
    fuel: model.fuel.capacityL,
    health: rangeTargets.map(() => 100),
    rounds: model.guns.reduce((n, g) => n + g.rounds, 0),
    weapons: model.guns.length,
    heat: 0,
    shots: [],
  };
  return {
    frame,
    power,
    heatKj: 0,
    guns: model.guns.map(({ arc, rounds, cycle }) => ({
      pulse: cycle.energyPerShotJ,
      rounds,
      bearing: arc.boresightRad,
      heatJ: 0,
      wait: 0,
      charge: 0,
    })),
  };
}
export type DraftState = ReturnType<typeof atDraftHelm>;
function fireGuns(
  model: DraftModel,
  state: DraftState,
  controls: DraftControls,
  supply: Record<string, number>,
  dt: number,
) {
  const { frame } = state,
    { motion } = frame,
    target = rangeTargets[controls.target];
  frame.heat = 0;
  for (const [i, { arc, cycle }] of model.guns.entries()) {
    const gun = state.guns[i]!;
    gun.wait -= dt;
    gun.heatJ = Math.max(0, gun.heatJ - dt * cycle.coolingW);
    frame.heat = Math.max(
      frame.heat,
      gun.heatJ / Math.max(1, cycle.heatCapacityJ),
    );
    if (
      !controls.fire ||
      !target ||
      !frame.health[controls.target] ||
      (supply["mount:" + arc.mount] ?? 0) < 1
    ) {
      gun.charge = 0;
      continue;
    }
    const aim = scanBearing(motion, model.doc, arc, target);
    if (aim === undefined) continue;
    gun.bearing = turnMount(arc, gun.bearing, aim, dt);
    if (
      gun.bearing !== aim ||
      gun.wait > 0 ||
      gun.rounds < cycle.roundsPerShot ||
      gun.heatJ + cycle.heatPerShotJ > cycle.heatCapacityJ
    )
      continue;
    gun.charge += dt;
    if (gun.charge * 1000 < cycle.chargeMs) continue;
    const hit = traceMount(
      motion,
      model.doc,
      arc,
      aim,
      [],
      rangeTargets.filter((_, j) => frame.health[j]! > 0),
    );
    if (hit.ownHull) continue;
    if (gun.pulse < cycle.energyPerShotJ) continue;
    gun.pulse -= cycle.energyPerShotJ;
    gun.wait = cycle.cooldownMs / 1000;
    gun.charge = 0;
    gun.heatJ += cycle.heatPerShotJ;
    gun.rounds -= cycle.roundsPerShot;
    frame.rounds -= cycle.roundsPerShot;
    const index = rangeTargets.findIndex((t) => t.id === hit.blockedBy);
    if (index >= 0)
      frame.health[index] = Math.max(
        0,
        frame.health[index]! -
          cycle.damagePerShot * mountDamageFactor(arc, hit.distanceM),
      );
    const [x, y] = shipToWorld(motion, mountOrigin(model.doc, arc));
    frame.shots.push({
      x,
      y,
      toX: x - Math.sin(motion.heading + aim) * hit.distanceM,
      toY: y + Math.cos(motion.heading + aim) * hit.distanceM,
    });
  }
}

/** Advance only elapsed server time. Three IFCS integrations per 20 Hz power step. */
export function stepDraftFlight(
  m: DraftModel,
  state: DraftState,
  controls: DraftControls,
  steps: number,
) {
  const f = state.frame,
    mode = controls.fire ? "combat" : "cruise";
  f.shots = [];
  for (let i = 0; i < steps; i++) {
    const dt = DT * 3;
    // As in ship-power, a laser has one pulse, charged by supply above idle and mount draw.
    const devices = m[mode].slice();
    const charging: ((supply: Record<string, number>) => void)[] = [];
    for (const [i, { arc, cycle }] of m.guns.entries()) {
      if (!cycle.energyPerShotJ) continue;
      const gun = state.guns[i]!,
        at = devices.findIndex((d) => d.id === "mount:" + arc.mount);
      const device = devices[at];
      if (!device) continue;
      const held = device.idleW + (device.mountW ?? 0);
      const demandW = Math.min(
        device.demandW,
        held + (cycle.energyPerShotJ - gun.pulse) / dt,
      );
      devices[at] = { ...device, demandW };
      charging.push((supply) => {
        gun.pulse = Math.min(
          cycle.energyPerShotJ,
          gun.pulse +
            dt * Math.max(0, demandW * (supply[device.id] ?? 0) - held),
        );
      });
    }
    const p = stepPower(devices, m.networks, state.power, dt);
    for (const charge of charging) charge(p.supply);
    state.power = p.devices;
    f.powerKw = p.networks.reduce((w, n) => w + n.loadJ / dt / 1000, 0);
    f.heatKw = -m.heat.modes[mode].balanceKw;
    state.heatKj = Math.max(0, state.heatKj + f.heatKw * dt);
    if (state.heatKj > m.heat.sinkMj * 1000) return "The copy overheated";
    const burn = m.fuel.modes[mode].burnLps;
    f.fuel = Math.max(0, f.fuel - burn * dt);
    const enabled =
      (!burn || f.fuel > 0) &&
      m.computers.some((c) => p.supply[deviceOf(c.placedObjectId)] === 1);
    const actuators = m.actuators.map((a) => ({
      ...a,
      availability:
        a.availability * (p.supply[deviceOf(a.placedObjectId)] ?? 0),
    }));
    for (let k = 0; k < 3; k++) {
      const body = toCenterOfMassMotion(f.motion, m.mass);
      const desired = pilotDesiredMotion(
        body,
        controls,
        SHIP_FLIGHT_SPEED.forward,
        SHIP_FLIGHT_SPEED.reverse,
        profile.maxAngularSpeed,
        steerableTurnRate(profile, m.envelope),
      );
      f.motion = toAuthoredFrameMotion(
        solveFlight(
          body,
          desired,
          m.mass,
          actuators,
          enabled,
          profile,
          m.envelope,
        ).motion,
        m.mass,
      );
    }
    fireGuns(m, state, controls, p.supply, dt);
    if (
      rangeTargets.some(
        (t, j) =>
          f.health[j] &&
          Math.hypot(f.motion.x - t.x, f.motion.y - t.y) < t.radius + m.radius,
      )
    )
      return "The copy hit a target and was destroyed";
  }
}
