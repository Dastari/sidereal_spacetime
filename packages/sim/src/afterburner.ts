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
/** Cruise drop-out: retro engines aim for this deceleration, up to the limit. In a slide the side jets
 * do so too, up to `side` times their thrust; 1 gives back the slides before release 51. */
export const CRUISE_BRAKE = Object.freeze({
  acceleration: 20,
  thrust: 8,
  side: 8,
});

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

type Slide = { heading: number; vx: number; vy: number };
/** The engines that brake a ship above its ordinary limit: against its way ahead, and against a slide.
 * Main engines brake a ship that flies backwards, without help. */
export function cruiseBrakes(
  { heading, vx, vy }: Slide,
  limit: number,
): ("reverse" | "left" | "right")[] {
  const c = Math.cos(heading),
    s = Math.sin(heading),
    ahead = vy * c - vx * s,
    right = vx * c + vy * s,
    fast = limit * 1.05,
    sides = CRUISE_BRAKE.side > 1;
  return [
    ...(ahead > fast && (sides || ahead > 0.7 * Math.hypot(vx, vy))
      ? (["reverse"] as const)
      : []),
    ...(sides && Math.abs(right) > fast
      ? [right > 0 ? ("left" as const) : ("right" as const)]
      : []),
  ];
}

/** Metres that a pilot who lets go of the controls needs from this speed to a stand: the cruise brake
 * down to ordinary speed, then the ordinary engines alone. With a quarter of a second to answer.
 * `push`: of the engines against that way; `thrust`: how far the brake drives them; `share`: of the
 * whole speed, for the flight computer shares its limit between the ways of a slide. */
export function cruiseBrakeM(
  speed: number,
  push: number,
  thrust: number = CRUISE_BRAKE.thrust,
  share = 1,
) {
  const slow = Math.min(speed, SHIP_FLIGHT_SPEED.forward * 1.05),
    engines = Math.max(0.1, Math.min(8 * share, push)),
    brake = Math.max(
      engines,
      Math.min(thrust * push, CRUISE_BRAKE.acceleration * share),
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
  axis: "forward" | "reverse" | "left" | "right",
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

/** Which way an engine pushes the ship, when it pushes along one axis. */
const pushes = {
  reverse: (a: Actuator) => Math.cos(a.rotation) < -0.999999,
  left: (a: Actuator) => Math.sin(a.rotation) > 0.999999,
  right: (a: Actuator) => Math.sin(a.rotation) < -0.999999,
};
/** One list for each compiled ship: the allocator keeps its preparation by the list. */
const pushedJets = new WeakMap<
  ThrustControl["actuators"],
  { scale: number; actuators: ThrustControl["actuators"] }
>();
/** Light Touch (#471): everything but the main drives pushes harder, so the ship brakes, slides and
 * turns harder. Its top speeds stay. One that turns only as fast as it can stop turns a little faster. */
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
  brakes: ReturnType<typeof cruiseBrakes> = ["reverse"],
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
  return brakes.reduce((c, axis) => {
    const most = axis === "reverse" ? CRUISE_BRAKE.thrust : CRUISE_BRAKE.side,
      scale =
        e[axis] > 0
          ? Math.max(1, Math.min(most, CRUISE_BRAKE.acceleration / e[axis]))
          : 1;
    return scaleThrust(c, pushes[axis], axis, scale, massKg);
  }, control);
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
