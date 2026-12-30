/** The Ship Hall simulator. Nothing here has a world id, an inventory or a reward path. */
import { economyFactors } from "@sidereal/content/economy-factors";
import { PULSE_FALLBACK, PULSE_UNBANKED } from "@sidereal/content/pulse-power";
import { FUEL_RULES } from "@sidereal/content/ship-fuel";
import {
  PHYSICAL_CATALOG,
  CREW_BODY_DEFINITION,
  SHIP_FLIGHT_SPEED,
} from "@sidereal/content/physical-definitions";
import {
  prefabMountArcs,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { DT, type Intent, type Motion } from "./index";
import { deriveEnvelope, holdsCruise } from "./ifcs";
import {
  compileFlightDefinition,
  compiledCruiseSpeed,
} from "./flight-definition";
import { toAuthoredFrameMotion, toCenterOfMassMotion } from "./flight-frame";
import { stepSystemSpace, SYSTEM_SPACE_LIMITS } from "./system-space";
import {
  overdriveLoad,
  stepEngineHeat,
  cruiseBrakes,
  pilotDrive,
  type OverdriveMode,
} from "./afterburner";
import {
  applySpaceBrake,
  EMERGENCY_BRAKE_LOAD_CAP,
  IDLE_FLIP_MEMORY,
  type BrakeMode,
  type FlipMemory,
} from "./space-brake";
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

export interface DraftControls extends Intent {
  fire: boolean;
  /** Range index, or free aim at the cursor. No hit or ship pose is accepted. */
  target: number;
  aimX: number;
  aimY: number;
  boost: boolean;
  cruise: boolean;
  brake?: boolean;
}
export const rangeTargets = [
  { id: "practice-1", x: 0, y: 100, radius: 6 },
  { id: "practice-2", x: -150, y: 200, radius: 9 },
  { id: "practice-3", x: 300, y: 400, radius: 13 },
];
export function targetsAt(seconds: number) {
  return rangeTargets.map((t, i) => ({
    ...t,
    x: t.x + (i === 1 ? 32 * Math.sin(seconds / 8) : 0),
    vx: i === 1 ? 4 * Math.cos(seconds / 8) : 0,
  }));
}
export interface FlightResult {
  speed: number;
  stop?: { seconds: number; metres: number };
  turn: number;
  heat: number;
  spareKw: number;
  fired: number;
  hits: number;
}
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
  elapsed: number;
  hull: number;
  generationKw: number;
  capacityL: number;
  boosting: boolean;
  locked: boolean;
  brakeMode?: BrakeMode;
  flipping?: boolean;
  jets: number[];
  result: FlightResult;
  shots: {
    mountId: string;
    componentId: string;
    localHeading: number;
    distanceM: number;
    hit: boolean;
    sequence: number;
  }[];
}
const deviceOf = (source: string) => "mount:" + prefabSourceMountId(source);
export function compileDraftFlight(doc: ShipPrefabDocumentV1, pin: string) {
  const catalog = catalogAfterBuild(pin, doc),
    model = prefabFlightModel(doc, catalog),
    systems = compilePrefabShipSystems(doc, catalog.revision),
    { input, report } = systems,
    fed = shipSystemsAvailability(systems, "cruise");
  if (!model.station) throw Error("Fit a working helm and pilot chair first");
  const pilot = PHYSICAL_CATALOG.definitions.find(
    (d) => d.id === CREW_BODY_DEFINITION,
  )!;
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
      crew: [
        {
          characterId: "pilot",
          massKg: pilot.massKg,
          inertiaKgM2: pilot.inertiaKgM2,
          position: model.station,
        },
      ],
    }),
  );
  if (flight.status !== "ready")
    throw Error("Check the drives and flight computer before flying");
  const { mass, actuators, envelope, computers, hull } = flight;
  if (actuators.length > SYSTEM_SPACE_LIMITS.actuatorsPerControl)
    throw Error("Too many thruster nozzles to fly this ship");
  if (!computers.some((c) => fed[deviceOf(c.placedObjectId)]?.power))
    throw Error("Fit a flight computer first");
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
    hull,
    drives: input.components.flatMap((c) => {
      const part = input.catalog.components.find((d) => d.id === c.componentId);
      if (!part?.propulsion?.thrustKn) return [];
      return [
        {
          id: c.id,
          thrustN: part.propulsion.thrustKn * 1000,
          burnLps:
            part.kind === "ion-drive"
              ? 0
              : part.fluids.fuelActiveLps * FUEL_RULES.use,
          nozzles: actuators
            .filter((a) => deviceOf(a.placedObjectId) === c.id)
            .map((a) => ({
              id: a.id,
              scale: /#(port|starboard)$/.test(a.placedObjectId)
                ? (systems.lateralRcsMultiplier ?? 1)
                : 1,
            })),
        },
      ];
    }),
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
    elapsed: 0,
    hull: 100,
    generationKw: model.cruise.reduce((n, d) => n + d.generationW / 1000, 0),
    capacityL: model.fuel.capacityL,
    boosting: false,
    locked: false,
    brakeMode: "",
    flipping: false,
    jets: [],
    result: { speed: 0, turn: 0, heat: 0, spareKw: 0, fired: 0, hits: 0 },
  };
  return {
    frame,
    power,
    heatKj: 0,
    impactWait: 0,
    reset: rangeTargets.map(() => 0),
    braking: undefined as { seconds: number; metres: number } | undefined,
    loads: model.drives.map(() => 0),
    driveMode: "" as OverdriveMode,
    boosted: {} as Record<string, number>,
    flipping: false,
    flipMemory: IDLE_FLIP_MEMORY as FlipMemory,
    engine: { heat: 0, locked: false },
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
    targets = targetsAt(frame.elapsed),
    target = targets[controls.target] ?? { x: controls.aimX, y: controls.aimY };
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
      (targets[controls.target] && !frame.health[controls.target]) ||
      (supply["mount:" + arc.mount] ?? 0) < 1
    ) {
      gun.charge = 0;
      continue;
    }
    if (!controls.fire) gun.charge = 0;
    const aim = scanBearing(motion, model.doc, arc, target);
    if (aim === undefined) continue;
    gun.bearing = turnMount(arc, gun.bearing, aim, dt);
    if (
      !controls.fire ||
      Math.abs(gun.bearing - aim) > 0.001 ||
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
      targets.filter((_, j) => frame.health[j]! > 0),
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
    if (index >= 0) {
      frame.result.hits++;
      if (!frame.health[index]) state.reset[index] = frame.elapsed + 5;
    }
    frame.shots.push({
      mountId: arc.mount,
      componentId: arc.component,
      localHeading: aim,
      distanceM: hit.distanceM,
      hit: index >= 0,
      sequence: ++frame.result.fired,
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
    const dt = DT * 3,
      targets = targetsAt(f.elapsed),
      r = f.result;
    for (const [j, t] of targets.entries()) {
      if (
        !f.health[j] &&
        f.elapsed >= state.reset[j]! &&
        Math.hypot(t.x - f.motion.x, t.y - f.motion.y) >
          t.radius + m.hull.radius + m.hull.halfLength + 1
      )
        f.health[j] = 100;
    }
    f.elapsed += dt;
    state.impactWait -= dt;
    const braking = !!controls.brake;
    const cruising =
      !braking &&
      holdsCruise({
        sprint: controls.cruise,
        throttle: controls.throttle,
      });
    const brakes = cruising
      ? []
      : cruiseBrakes(f.motion, SHIP_FLIGHT_SPEED.forward);
    // As in ship-power, each energy weapon has one pulse, charged by supply above idle and mount draw.
    const devices = m[mode].slice();
    // As on the ship, the previous solve's delivered impulse sets each drive's
    // electrical load and fuel draw, including the side nozzles of an RCS cluster.
    let burning = 0;
    for (const [j, drive] of m.drives.entries()) {
      const boosted = state.boosted?.[drive.id];
      const load = overdriveLoad(
        boosted ?? state.loads[j]!,
        state.driveMode ?? "",
        boosted !== undefined,
        boosted === undefined ? 0 : state.loads[j]!,
        state.frame.brakeMode === "emergency"
          ? EMERGENCY_BRAKE_LOAD_CAP
          : undefined,
      );
      const at = devices.findIndex((d) => d.id === drive.id),
        device = devices[at]!;
      devices[at] = {
        ...device,
        demandW:
          Math.min(device.idleW, device.demandW) +
          Math.max(0, device.demandW - device.idleW) * load.energy,
      };
      burning += drive.burnLps * load.fuel;
    }
    f.fuel = Math.max(0, f.fuel - burning * dt);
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
            dt *
              Math.max(
                0,
                (p.limitedW?.[device.id] ?? demandW) *
                  (supply[device.id] ?? 0) -
                  held,
              ),
        );
      });
    }
    const p = stepPower(
      devices,
      m.networks,
      state.power,
      dt,
      PULSE_FALLBACK.read(economyFactors()) / 100,
      PULSE_UNBANKED.read(economyFactors()) / 100,
    );
    for (const charge of charging) charge(p.supply);
    state.power = p.devices;
    f.powerKw = p.networks.reduce((w, n) => w + n.loadJ / dt / 1000, 0);
    const spare = f.generationKw - f.powerKw;
    r.spareKw = f.elapsed === dt ? spare : Math.min(r.spareKw, spare);
    f.heatKw = -m.heat.modes[mode].balanceKw;
    state.heatKj = Math.max(0, state.heatKj + f.heatKw * dt);
    if (state.heatKj > m.heat.sinkMj * 1000) return "The copy overheated";

    const enabled = m.computers.some(
      (c) => p.supply[deviceOf(c.placedObjectId)] === 1,
    );
    let availabilityChanged = false;
    const actuators = m.actuators.map((a) => {
      const nextAvailability =
        a.availability *
        (p.supply[deviceOf(a.placedObjectId)] ?? 0) *
        (f.fuel <= 0 &&
        m.drives.some((d) => d.burnLps && d.id === deviceOf(a.placedObjectId))
          ? 0
          : 1);
      if (nextAvailability !== a.availability) availabilityChanged = true;
      return { ...a, availability: nextAvailability };
    });
    const liveEnvelope = availabilityChanged
      ? deriveEnvelope(actuators, m.mass)
      : m.envelope;
    const burnerAllowed =
      controls.boost &&
      !state.engine.locked &&
      !p.networks.some((n) => n.brownout);
    const baseFlightControl = {
      bodyId: "draft",
      intent: { throttle: controls.throttle, turn: controls.turn },
      enabled,
      actuators,
      mass: m.mass,
      envelope: liveEnvelope,
      profile,
      maxForwardSpeed: cruising
        ? compiledCruiseSpeed(actuators)
        : SHIP_FLIGHT_SPEED.forward,
      maxReverseSpeed: SHIP_FLIGHT_SPEED.reverse,
    };
    let control, driveMode: OverdriveMode, engines: ReadonlySet<string>;
    let brakeMode: BrakeMode = "";
    let flipping = false;
    let flipMemory: FlipMemory = IDLE_FLIP_MEMORY;
    let allBoosted = false;
    if (braking) {
      const stopped = applySpaceBrake(
        baseFlightControl,
        f.motion,
        SHIP_FLIGHT_SPEED.forward,
        {
          brake: true,
          emergency: burnerAllowed,
          emergencyRequested: controls.boost,
          prevFlip: state.flipMemory ?? IDLE_FLIP_MEMORY,
        },
      );
      control = stopped.control;
      driveMode = stopped.mode;
      engines = stopped.engines;
      brakeMode = stopped.brakeMode;
      flipping = stopped.flipping;
      flipMemory = stopped.flipMemory;
      allBoosted = stopped.allBoosted;
    } else {
      const driven = pilotDrive(
        baseFlightControl,
        brakes,
        burnerAllowed,
        SHIP_FLIGHT_SPEED.forward,
      );
      control = driven.control;
      driveMode = driven.mode;
      engines = driven.engines;
    }
    f.boosting = driveMode === "burn";
    f.brakeMode = brakeMode;
    f.flipping = flipping;
    state.flipping = flipping;
    state.flipMemory = flipMemory;
    state.driveMode = driveMode;
    const result = stepSystemSpace(
      [
        {
          ...m.hull,
          ...toCenterOfMassMotion(f.motion, m.mass),
          id: "draft",
          massKg: m.mass.massKg,
          inertia: m.mass.inertiaKgM2,
        },
        ...targets
          .filter((_, i) => f.health[i])
          .map((t) => ({
            ...t,
            heading: 0,
            omega: 0,
            vy: 0,
            massKg: 1e7,
            inertia: 12500,
            halfLength: 0,
          })),
      ],
      [control],
    );
    const speedBefore = Math.hypot(f.motion.vx, f.motion.vy);
    if (result.impacts && state.impactWait <= 0) {
      f.hull = Math.max(
        0,
        f.hull - Math.min(50, Math.max(6, Math.ceil(speedBefore * 1.5))),
      );
      state.impactWait = 1;
      if (!f.hull) return "The copy was destroyed";
    }
    const throttles = new Map(
      result.commands[0]?.actuators.map((a) => [a.id, a.throttle]),
    );
    f.jets = m.actuators.map((a) => throttles.get(a.id) ?? 0);
    if (result.exhausted && result.reason !== "contact-budget")
      return "This design reached the flight simulator limit";
    const { x, y, vx, vy, heading, omega } = result.bodies.find(
      (b) => b.id === "draft",
    )!;
    f.motion = toAuthoredFrameMotion({ x, y, vx, vy, heading, omega }, m.mass);
    const impulses = new Map(
      result.consumption[0]?.actuators.map((a) => [a.id, a.newtonSeconds]),
    );
    state.boosted = {};
    state.loads = m.drives.map((d) => {
      let ordinary = 0;
      for (const n of d.nozzles) {
        const load = (impulses.get(n.id) ?? 0) / (n.scale * dt * d.thrustN);
        if (f.boosting && engines.has(n.id) && (!allBoosted || load > 0))
          state.boosted[d.id] = (state.boosted[d.id] ?? 0) + load;
        else ordinary += load;
      }
      return ordinary;
    });
    const main = Math.max(
      0,
      ...f.jets.filter((_, j) => engines.has(m.actuators[j]!.id)),
    );
    state.engine = stepEngineHeat(state.engine, main, driveMode);
    f.locked = state.engine.locked;
    fireGuns(m, state, controls, p.supply, dt);
    f.heat = Math.max(
      f.heat,
      state.engine.heat,
      state.heatKj / Math.max(1, m.heat.sinkMj * 1000),
    );
    const speed = Math.hypot(f.motion.vx, f.motion.vy);
    r.heat = Math.max(r.heat, f.heat);
    r.turn = Math.max(r.turn, (Math.abs(omega) * 180) / Math.PI);
    if (speed > r.speed) {
      r.speed = speed;
      r.stop = undefined;
    }
    // Only count an uninterrupted hands-off stop from the highest speed.
    if ((controls.throttle && !braking) || result.impacts)
      state.braking = undefined;
    else if (
      !r.stop &&
      !state.braking &&
      speedBefore >= r.speed - 0.05 &&
      speedBefore > 1
    )
      state.braking = { seconds: 0, metres: 0 };
    if (state.braking) {
      state.braking.seconds += dt;
      state.braking.metres += ((speedBefore + speed) * dt) / 2;
      if (speed < 0.2) {
        r.stop = state.braking;
        state.braking = undefined;
      }
    }
  }
}
