import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import type { Actuator, FlightEnvelope, FlightProfile } from "./ifcs";

/** Short overdrive of installed engines. Proposed balance, not owner-approved.
 * "burn" is the pilot's held afterburner. "brake" is the flight computer
 * shedding cruise speed. Both still push through the normal allocator, so mass,
 * damage, supply and collisions keep their ordinary effect. */
export type OverdriveMode = "" | "burn" | "brake";
export const AFTERBURNER = Object.freeze({
  /** Main drive thrust while lit. */
  thrust: 1.8,
  /** Forward speed request over the ordinary limit. */
  speed: 2,
  /** Propellant per unit of impulse, against rated burn. */
  fuel: 1.6,
  /** Electrical load against rated full thrust. */
  energy: 1.5,
  /** Pilot flame: a lit burner draws at least this share of rated burn. */
  minimumLoad: 0.5,
});
/** Cruise drop-out: retro engines aim for this deceleration, up to the limit. */
export const CRUISE_BRAKE = Object.freeze({ acceleration: 20, thrust: 8 });

/** Engine temperature as a fraction of its limit. Full ordinary thrust settles
 * near 0.45, so a hot engine lights for less time than a cold one. */
export const ENGINE_HEAT = Object.freeze({
  rated: 0.05,
  burn: 0.16,
  cooling: 0.11,
  limit: 1,
  relight: 0.6,
});
const DT = 0.05;

export interface EngineHeat {
  heat: number;
  /** Tripped at the limit. The burner stays out until the engine cools. */
  locked: boolean;
}
export function stepEngineHeat(
  state: EngineHeat,
  load: number,
  mode: OverdriveMode,
  /** Redline (#471): the burner stays lit at the limit, and the engines wear instead. */
  redline = false,
): EngineHeat {
  const gain =
    mode === "burn"
      ? ENGINE_HEAT.burn
      : ENGINE_HEAT.rated * Math.max(0, Math.min(1, load));
  let heat = Math.min(
    ENGINE_HEAT.limit,
    Math.max(0, state.heat + (gain - ENGINE_HEAT.cooling * state.heat) * DT),
  );
  // Settled or cold engines stop writing rows instead of creeping forever.
  if (mode !== "burn") {
    if (gain === 0 && heat < 0.02) heat = 0;
    else if (Math.abs(heat - state.heat) < 1e-4) heat = state.heat;
  }
  return {
    heat,
    locked:
      !(redline && mode === "burn") &&
      (heat >= ENGINE_HEAT.limit ||
        (state.locked && heat > ENGINE_HEAT.relight)),
  };
}

export type ThrustControl = {
  actuators: readonly (Actuator & { definitionId?: string })[];
  envelope?: FlightEnvelope;
  profile: FlightProfile;
  maxForwardSpeed: number;
};
/** Installed main drives. Nozzles and reversers carry a # suffix. */
export const isMainDrive = (a: Actuator & { definitionId?: string }) =>
  Math.cos(a.rotation) > 0.999999 && !a.definitionId?.includes("#");

/** Only a ship still above its ordinary forward limit, mostly nose-first. */
export function shouldBrakeCruise(
  motion: { heading: number; vx: number; vy: number },
  limit: number,
) {
  const forward =
    motion.vy * Math.cos(motion.heading) - motion.vx * Math.sin(motion.heading);
  return (
    forward > limit * 1.05 && forward > 0.7 * Math.hypot(motion.vx, motion.vy)
  );
}

/** Metres that a pilot who lets go of the controls needs from this speed to a stand: the cruise brake
 * down to ordinary speed, then the retro engines alone. With a quarter of a second to answer. */
export function cruiseBrakeM(speed: number, reverse: number) {
  const slow = Math.min(speed, SHIP_FLIGHT_SPEED.forward * 1.05),
    engines = Math.max(0.5, Math.min(8, reverse)),
    brake = Math.max(
      engines,
      Math.min(CRUISE_BRAKE.thrust * engines, CRUISE_BRAKE.acceleration),
    );
  return (
    1.05 *
      ((speed ** 2 - slow ** 2) / (2 * brake) + slow ** 2 / (2 * engines)) +
    speed * 0.25
  );
}

/** The same ship with some of its engines at another thrust, and the push that follows from it. */
export function scaleThrust<T extends ThrustControl>(
  control: T,
  selected: (a: ThrustControl["actuators"][number]) => boolean,
  axis: "forward" | "reverse",
  scale: number,
  massKg: number,
): T {
  const e = control.envelope;
  if (scale === 1 || !e) return control;
  let thrust = 0;
  const actuators = control.actuators.map((a) => {
    if (!selected(a)) return a;
    thrust += a.maxThrustN * a.availability;
    return { ...a, maxThrustN: a.maxThrustN * scale };
  });
  const limit =
    e[axis] + (scale - 1) * Math.min(e[axis], thrust / Math.max(1, massKg));
  return {
    ...control,
    actuators,
    envelope: { ...e, [axis]: limit },
    profile: {
      ...control.profile,
      maxAcceleration: Math.max(control.profile.maxAcceleration, limit),
    },
  };
}

/** One list for each compiled ship: the allocator keeps its preparation by the list. */
const pushedJets = new WeakMap<
  ThrustControl["actuators"],
  { scale: number; actuators: ThrustControl["actuators"] }
>();
/** Light Touch (#471): everything but the main drives pushes harder, so the ship brakes, slides and
 * turns harder. Its top speeds stay, ahead and round. */
export function pushJets<T extends ThrustControl>(
  control: T,
  scale: number,
): T {
  const e = control.envelope;
  if (scale === 1 || !e) return control;
  let jets = pushedJets.get(control.actuators);
  if (jets?.scale !== scale) {
    jets = {
      scale,
      actuators: control.actuators.map((a) =>
        isMainDrive(a) ? a : { ...a, maxThrustN: a.maxThrustN * scale },
      ),
    };
    pushedJets.set(control.actuators, jets);
  }
  // The jets of a small ship can do more than its flight computer asks of them. A tenth more is a
  // tenth more than the ship did before, so the computer asks for that much more as well.
  const { profile } = control,
    { maxAcceleration: most, maxAngularAcceleration: mostTurn } = profile,
    harder = (has: number, asked: number) => Math.min(has, asked) * scale,
    envelope = {
      ...e,
      reverse: harder(e.reverse, most),
      left: harder(e.left, most),
      right: harder(e.right, most),
      angularPositive: harder(e.angularPositive, mostTurn),
      angularNegative: harder(e.angularNegative, mostTurn),
    };
  return {
    ...control,
    actuators: jets.actuators,
    envelope,
    profile: {
      ...profile,
      maxAcceleration: Math.max(
        ...[most, envelope.reverse, envelope.left, envelope.right],
      ),
      maxAngularAcceleration: Math.max(
        ...[mostTurn, envelope.angularPositive, envelope.angularNegative],
      ),
    },
  };
}

export function overdrive<T extends ThrustControl>(
  control: T,
  mode: OverdriveMode,
  massKg: number,
): T {
  const e = control.envelope;
  if (!mode || !e) return control;
  if (mode === "burn")
    return scaleThrust(
      control,
      isMainDrive,
      "forward",
      AFTERBURNER.thrust,
      massKg,
    );
  const scale =
    e.reverse > 0
      ? Math.max(
          1,
          Math.min(CRUISE_BRAKE.thrust, CRUISE_BRAKE.acceleration / e.reverse),
        )
      : 1;
  return scaleThrust(
    control,
    (a) => Math.cos(a.rotation) < -0.999999,
    "reverse",
    scale,
    massKg,
  );
}

/** Drive load on the installed stores. Impulse already includes extra thrust. */
export function overdriveLoad(
  load: number,
  mode: OverdriveMode,
  main: boolean,
): { fuel: number; energy: number } {
  if (mode === "brake")
    return {
      fuel: Math.min(CRUISE_BRAKE.thrust, load),
      energy: Math.min(1, load),
    };
  if (mode === "burn" && main)
    return {
      fuel:
        Math.min(AFTERBURNER.thrust, Math.max(AFTERBURNER.minimumLoad, load)) *
        AFTERBURNER.fuel,
      energy: AFTERBURNER.energy,
    };
  return { fuel: Math.min(1, load), energy: Math.min(1, load) };
}
