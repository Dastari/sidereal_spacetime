import { DT, type Motion, type Intent } from "./index";
import {
  balanceMinimumEffort,
  minimumNewtonAllocation,
  prepareSimplex,
  prepareBalance,
} from "./ifcs-allocation";
import { wrapFlightHeading } from "./flight-angle";

export type MassElement = {
  id: string;
  massKg: number;
  x: number;
  y: number;
  inertiaKgM2: number;
};
export type MassProperties = {
  massKg: number;
  centerX: number;
  centerY: number;
  inertiaKgM2: number;
};
export type Actuator = {
  id: string;
  x: number;
  y: number;
  rotation: number;
  maxThrustN: number;
  availability: number;
};
export type Wrench = { fx: number; fy: number; torque: number };
export type DesiredMotion = {
  vx: number;
  vy: number;
  heading?: number;
  angularVelocity?: number;
  /** Body-frame vector from mass centre to the point the pilot steers. */
  pivot?: readonly [number, number];
  /** Full-installed-thrust deadbeat stop: bypasses profile comfort cap and exponential tail. */
  brake?: boolean;
};
export type FlightProfile = {
  velocityGain: number;
  headingGain: number;
  angularGain: number;
  maxAcceleration: number;
  maxAngularAcceleration: number;
  maxAngularSpeed: number;
  torqueLengthMeters?: number;
  /** Dimensionless tie-breaker, applied only after exact wrench and minimum N. */
  effortWeight?: number;
};
export type FlightEnvelope = {
  forward: number;
  reverse: number;
  left: number;
  right: number;
  angularPositive: number;
  angularNegative: number;
  /** Forward speed request ceiling under straight cruise (m/s). Older saves omit it. */
  cruiseSpeed?: number;
};
export const DEFAULT_EFFORT_WEIGHT = 1e-6;
export const STANDARD_FLIGHT: FlightProfile = {
  velocityGain: 1.5,
  headingGain: 2,
  angularGain: 4,
  maxAcceleration: 4,
  maxAngularAcceleration: 1,
  maxAngularSpeed: 1,
};
const finite = (values: number[]) => {
  if (!values.every(Number.isFinite))
    throw new Error("Non-finite flight state");
};
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
function unique<T extends { id: string }>(rows: readonly T[]): T[] {
  if (
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    rows.some((r) => !r.id)
  )
    throw new Error("Duplicate or empty physical part ID");
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Include every installed part AND all actual contents/crew/fuel exactly once.
 * Inertia is about each element's own centroid; parallel-axis terms are added here. */
export function compileMass(elements: readonly MassElement[]): MassProperties {
  const parts = unique(elements);
  let massKg = 0,
    mx = 0,
    my = 0;
  for (const p of parts) {
    finite([p.massKg, p.x, p.y, p.inertiaKgM2]);
    if (p.massKg < 0 || p.inertiaKgM2 < 0)
      throw new Error("Negative mass/inertia");
    massKg += p.massKg;
    mx += p.massKg * p.x;
    my += p.massKg * p.y;
  }
  if (massKg <= 0) throw new Error("An assembly needs positive mass");
  const centerX = mx / massKg,
    centerY = my / massKg;
  const inertiaKgM2 = parts.reduce(
    (total, p) =>
      total +
      p.inertiaKgM2 +
      p.massKg * ((p.x - centerX) ** 2 + (p.y - centerY) ** 2),
    0,
  );
  finite([massKg, centerX, centerY, inertiaKgM2]);
  if (inertiaKgM2 <= 0) throw new Error("An assembly needs positive inertia");
  return { massKg, centerX, centerY, inertiaKgM2 };
}

/** +Y is the unrotated thrust direction; exhaust points -Y. Rotation and mirroring
 * must transform both mount and force axis in the assembly compiler. */
export function actuatorWrench(a: Actuator, mass: MassProperties): Wrench {
  finite([
    a.x,
    a.y,
    a.rotation,
    a.maxThrustN,
    a.availability,
    mass.centerX,
    mass.centerY,
  ]);
  if (a.maxThrustN < 0 || a.availability < 0 || a.availability > 1)
    throw new Error("Invalid actuator envelope");
  const force = a.maxThrustN * a.availability,
    fx = -Math.sin(a.rotation) * force,
    fy = Math.cos(a.rotation) * force;
  return {
    fx,
    fy,
    torque: (a.x - mass.centerX) * fy - (a.y - mass.centerY) * fx,
  };
}

/** Whoever lets go of a turn stands after at most this angle: the flight computer turns no ship faster
 * than its jets can stop. `Infinity` gives back the turning before release 51. */
export const TURN_SWING_RAD = Math.PI / 4;
/** Even a ship whose jets can hardly stop it turns this fast, rad/s. */
const LEAST_TURN_RATE = 0.12;

/** The fastest turn that this ship can stop within `swing`. */
export function steerableTurnRate(
  profile: FlightProfile,
  envelope: Pick<FlightEnvelope, "angularPositive" | "angularNegative">,
  swing = TURN_SWING_RAD,
): number {
  const most = profile.maxAngularSpeed;
  if (!Number.isFinite(swing)) return most;
  const braking = Math.min(
      profile.maxAngularAcceleration,
      envelope.angularPositive,
      envelope.angularNegative,
    ),
    // Below this rate the loop no longer asks for the full push.
    fade = profile.angularGain > 0 ? braking / profile.angularGain : 0;
  return clamp(
    Math.sqrt(Math.max(0, 2 * braking * swing - fade ** 2)),
    Math.min(LEAST_TURN_RATE, most),
    most,
  );
}

/** Safe yaw rate toward a signed shortest-angle error. Leave room for the
 * angular rate loop and any command delay before full counter-torque takes
 * effect: |error| >= rate * delay + rate² / (2 * opposing acceleration). */
export function headingCaptureRate(
  error: number,
  profile: FlightProfile,
  envelope?: FlightEnvelope,
  commandDelayS = 0,
): number {
  const braking = Math.min(
    profile.maxAngularAcceleration,
    (error >= 0 ? envelope?.angularNegative : envelope?.angularPositive) ??
      Infinity,
  );
  if (braking <= 0 || profile.angularGain <= 0 || error === 0) return 0;
  const delay = 1 / profile.angularGain + commandDelayS;
  const remaining = Math.abs(error);
  const stoppingRate =
    (2 * remaining) /
    (delay + Math.sqrt(delay * delay + (2 * remaining) / braking));
  // Critical damping near the setpoint avoids chasing tiny bearing errors.
  const gain = Math.min(
    profile.headingGain,
    profile.angularGain / (4 + profile.angularGain * commandDelayS),
  );
  return (
    Math.sign(error) *
    Math.min(profile.maxAngularSpeed, remaining * gain, stoppingRate)
  );
}

/** Guidance requests motion; limits are accelerations in the authored body axes. */
export function desiredWrench(
  state: Motion,
  desired: DesiredMotion,
  mass: MassProperties,
  profile: FlightProfile = STANDARD_FLIGHT,
  envelope?: FlightEnvelope,
): Wrench {
  const numericProfile = [
    profile.velocityGain,
    profile.headingGain,
    profile.angularGain,
    profile.maxAcceleration,
    profile.maxAngularAcceleration,
    profile.maxAngularSpeed,
    profile.torqueLengthMeters ?? Math.sqrt(mass.inertiaKgM2 / mass.massKg),
    profile.effortWeight ?? DEFAULT_EFFORT_WEIGHT,
  ];
  finite([
    state.x,
    state.y,
    state.vx,
    state.vy,
    state.heading,
    state.omega,
    desired.vx,
    desired.vy,
    desired.heading ?? 0,
    desired.angularVelocity ?? 0,
    ...(desired.pivot ?? []),
    mass.massKg,
    mass.inertiaKgM2,
    ...numericProfile,
    ...Object.values(envelope ?? {}),
  ]);
  if (
    mass.massKg <= 0 ||
    mass.inertiaKgM2 <= 0 ||
    numericProfile.some((v) => v < 0) ||
    Object.values(envelope ?? {}).some((v) => v < 0) ||
    (profile.torqueLengthMeters !== undefined &&
      profile.torqueLengthMeters <= 0)
  )
    throw new Error("Invalid flight controller");
  const c = Math.cos(state.heading),
    s = Math.sin(state.heading);
  const error =
    desired.heading === undefined
      ? 0
      : Math.atan2(
          Math.sin(desired.heading - state.heading),
          Math.cos(desired.heading - state.heading),
        );
  const positive = Math.min(
    profile.maxAngularAcceleration,
    envelope?.angularPositive ?? Infinity,
  );
  const negative = Math.min(
    profile.maxAngularAcceleration,
    envelope?.angularNegative ?? Infinity,
  );
  const capture = headingCaptureRate(error, profile, envelope);
  // Facing and velocity are separate pilot intents (fly-by-wire): the yaw-rate setpoint is
  // limited only by the flight computer's rate limit, and the torque that realises it is
  // clamped below to what the installed actuators can deliver. No kinematic turn exists:
  // heading changes only through the allocated torque integrated in `integrateWrench`.
  const omega = clamp(
    (desired.angularVelocity ?? 0) + capture,
    -profile.maxAngularSpeed,
    profile.maxAngularSpeed,
  );
  if (desired.brake) {
    // Space brake: full installed thrust to exact zero in one substep when reachable,
    // no comfort cap and no exponential tail. Preserves heading capture (flip-and-burn)
    // or manual pilot yaw rate, and stops residual spin deadbeat when not steering.
    const localVx = state.vx * c + state.vy * s;
    const localVy = -state.vx * s + state.vy * c;
    const localX = clamp(
      -localVx / DT,
      -(envelope?.left ?? Infinity),
      envelope?.right ?? Infinity,
    );
    const localY = clamp(
      -localVy / DT,
      -(envelope?.reverse ?? Infinity),
      envelope?.forward ?? Infinity,
    );
    const stopSpin =
      desired.heading === undefined && !(desired.angularVelocity ?? 0);
    const brakePos =
      envelope?.angularPositive ?? profile.maxAngularAcceleration;
    const brakeNeg =
      envelope?.angularNegative ?? profile.maxAngularAcceleration;
    const alpha = stopSpin
      ? clamp(-state.omega / DT, -brakeNeg, brakePos)
      : clamp((omega - state.omega) * profile.angularGain, -negative, positive);
    return {
      fx: localX * mass.massKg,
      fy: localY * mass.massKg,
      torque: alpha * mass.inertiaKgM2,
    };
  }
  // Heading guidance holds a fixed world velocity. Pilot rate guidance rotates its velocity target.
  const feedforward = desired.angularVelocity === undefined ? 0 : omega;
  const ax =
    (desired.vx - state.vx) * profile.velocityGain - feedforward * desired.vy;
  const ay =
    (desired.vy - state.vy) * profile.velocityGain + feedforward * desired.vx;
  let localX = ax * c + ay * s,
    localY = -ax * s + ay * c;
  const alpha = clamp(
    (omega - state.omega) * profile.angularGain,
    -negative,
    positive,
  );
  if (desired.pivot) {
    // The contact solver drifts with the new velocity. Cancel the previous
    // chord from velocity feedback, then request the opposite of the next
    // chord's acceleration. As DT tends to zero this compensates both
    // tangential and centripetal acceleration. Saturation still causes slip.
    const [x, y] = desired.pivot;
    const a = state.omega * DT,
      b = (state.omega + alpha * DT) * DT;
    const prevX = ((1 - Math.cos(a)) * x - Math.sin(a) * y) / DT;
    const prevY = (Math.sin(a) * x + (1 - Math.cos(a)) * y) / DT;
    const nextX = ((Math.cos(b) - 1) * x - Math.sin(b) * y) / DT;
    const nextY = (Math.sin(b) * x + (Math.cos(b) - 1) * y) / DT;
    localX += (prevX - nextX) / DT - profile.velocityGain * prevX;
    localY += (prevY - nextY) / DT - profile.velocityGain * prevY;
  }
  const scale = Math.min(
    1,
    profile.maxAcceleration / Math.max(1e-12, Math.hypot(localX, localY)),
  );
  localX *= scale;
  localY *= scale;
  localX = clamp(
    localX,
    -(envelope?.left ?? Infinity),
    envelope?.right ?? Infinity,
  );
  localY = clamp(
    localY,
    -(envelope?.reverse ?? Infinity),
    envelope?.forward ?? Infinity,
  );
  return {
    fx: localX * mass.massKg,
    fy: localY * mass.massKg,
    torque: alpha * mass.inertiaKgM2,
  };
}

interface Allocation {
  commands: { id: string; throttle: number }[];
  achieved: Wrench;
  residual: Wrench;
  passes: number;
  converged: boolean;
}
const copyOf = (answer: Allocation): Allocation => ({
  ...answer,
  commands: answer.commands.map((command) => ({ ...command })),
  achieved: { ...answer.achieved },
  residual: { ...answer.residual },
});
interface PreparedAllocation {
  centerX: number;
  centerY: number;
  torqueLengthMeters: number;
  parts: Actuator[];
  columns: Wrench[];
  scale: number;
  vectors: number[][];
  costs: number[];
  simplex: ReturnType<typeof prepareSimplex>;
  balance: ReturnType<typeof prepareBalance>;
  /** The last answer. A ship on a steady course asks for the same thrust at every step. */
  last?: { requested: Wrench; effortWeight: number; answer: Allocation };
}
const PREPARED_ALLOCATION = new WeakMap<
  readonly Actuator[],
  PreparedAllocation
>();
function prepareAllocation(
  actuators: readonly Actuator[],
  mass: MassProperties,
  torqueLengthMeters: number,
): PreparedAllocation {
  const cached = PREPARED_ALLOCATION.get(actuators);
  if (
    cached &&
    cached.centerX === mass.centerX &&
    cached.centerY === mass.centerY &&
    cached.torqueLengthMeters === torqueLengthMeters
  ) {
    return cached;
  }
  const sorted = unique(actuators).map((a) => ({
    a,
    w: actuatorWrench(a, mass),
  }));
  // IDs only break ties between identical physical columns; row order and renamed IDs cannot retune flight.
  sorted.sort(
    (a, b) =>
      a.w.fx - b.w.fx ||
      a.w.fy - b.w.fy ||
      a.w.torque - b.w.torque ||
      a.a.maxThrustN * a.a.availability - b.a.maxThrustN * b.a.availability ||
      (a.a.id < b.a.id ? -1 : a.a.id > b.a.id ? 1 : 0),
  );
  const parts = sorted.map((v) => v.a),
    columns = sorted.map((v) => v.w),
    n = parts.length;
  let scale = 1;
  for (let i = 0; i < n; i++) {
    const w = columns[i];
    const ax = Math.abs(w.fx),
      ay = Math.abs(w.fy),
      at = Math.abs(w.torque / torqueLengthMeters);
    if (ax > scale) scale = ax;
    if (ay > scale) scale = ay;
    if (at > scale) scale = at;
  }
  const vectors = columns.map((w) => [
    w.fx / scale,
    w.fy / scale,
    w.torque / torqueLengthMeters / scale,
  ]);
  const costs = parts.map((a) => (a.maxThrustN * a.availability) / scale);
  const prepared: PreparedAllocation = {
    centerX: mass.centerX,
    centerY: mass.centerY,
    torqueLengthMeters,
    parts,
    columns,
    scale,
    vectors,
    costs,
    simplex: prepareSimplex(vectors),
    balance: prepareBalance(n),
  };
  PREPARED_ALLOCATION.set(actuators, prepared);
  return prepared;
}
/** Lexicographic allocation: attitude, translation residual, actual newtons,
 * then dimensionless quadratic balancing on the complete minimum-newton face.
 * A blended finite penalty cannot preserve exact reachable requests. */
export function allocateThrust(
  actuators: readonly Actuator[],
  mass: MassProperties,
  requested: Wrench,
  torqueLengthMeters = Math.sqrt(mass.inertiaKgM2 / mass.massKg),
  effortWeight = DEFAULT_EFFORT_WEIGHT,
): Allocation {
  finite([
    requested.fx,
    requested.fy,
    requested.torque,
    torqueLengthMeters,
    effortWeight,
  ]);
  if (torqueLengthMeters <= 0 || effortWeight < 0 || actuators.length > 256)
    throw new Error("Invalid allocation budget");
  const prepared = prepareAllocation(actuators, mass, torqueLengthMeters),
    { parts, columns, scale, vectors, costs, last } = prepared;
  // Exactly the same request, zero of either sign included.
  if (
    last?.effortWeight === effortWeight &&
    Object.is(last.requested.fx, requested.fx) &&
    Object.is(last.requested.fy, requested.fy) &&
    Object.is(last.requested.torque, requested.torque)
  )
    return copyOf(last.answer);
  const n = parts.length;
  const target = [
    requested.fx / scale,
    requested.fy / scale,
    requested.torque / torqueLengthMeters / scale,
  ];
  // First try the exact request: the common path needs no residual iteration.
  let solution = minimumNewtonAllocation(prepared.simplex, target, costs),
    passes = solution.passes;
  let commands = solution.values,
    converged = solution.converged;
  if (!solution.feasible) {
    let minTorque = 0,
      maxTorque = 0;
    for (let i = 0; i < n; i++) {
      const t = vectors[i][2];
      if (t < 0) minTorque += t;
      else maxTorque += t;
    }
    const torque = clamp(target[2], minTorque, maxTorque);
    commands = new Array<number>(n).fill(0);
    let remaining = torque;
    for (let i = 0; i < n; i++)
      if (vectors[i][2] * remaining > 0) {
        commands[i] = Math.min(1, remaining / vectors[i][2]);
        remaining -= commands[i] * vectors[i][2];
      }
    let res0 = target[0],
      res1 = target[1];
    for (let i = 0; i < n; i++) {
      res0 -= vectors[i][0] * commands[i];
      res1 -= vectors[i][1] * commands[i];
    }
    // Feasible pair directions span the tangent cone of one torque equality and a box.
    // Exact torque is retained throughout; no final polish can introduce unrequested yaw.
    converged = false;
    const update = (i: number, j: number, di: number, dj: number) => {
      const vi = vectors[i];
      const vx = vi[0] * di + (j < 0 ? 0 : vectors[j][0] * dj);
      const vy = vi[1] * di + (j < 0 ? 0 : vectors[j][1] * dj);
      const norm = vx * vx + vy * vy;
      if (norm < 1e-24) return;
      let lo = -Infinity,
        hi = Infinity;
      if (Math.abs(di) > 1e-15) {
        const a = -commands[i] / di,
          b = (1 - commands[i]) / di;
        if (a < b) {
          if (a > lo) lo = a;
          if (b < hi) hi = b;
        } else {
          if (b > lo) lo = b;
          if (a < hi) hi = a;
        }
      }
      if (j >= 0 && Math.abs(dj) > 1e-15) {
        const a = -commands[j] / dj,
          b = (1 - commands[j]) / dj;
        if (a < b) {
          if (a > lo) lo = a;
          if (b < hi) hi = b;
        } else {
          if (b > lo) lo = b;
          if (a < hi) hi = a;
        }
      }
      const step = clamp((vx * res0 + vy * res1) / norm, lo, hi);
      commands[i] = clamp(commands[i] + di * step, 0, 1);
      if (j >= 0) commands[j] = clamp(commands[j] + dj * step, 0, 1);
      res0 -= vx * step;
      res1 -= vy * step;
    };
    const maxPasses = 80 - passes;
    for (let pass = 0; pass < maxPasses; pass++) {
      const before = res0 * res0 + res1 * res1;
      for (let i = 0; i < n; i++) {
        const ti = vectors[i][2];
        const absTi = Math.abs(ti);
        if (absTi < 1e-12) update(i, -1, 1, 0);
        else
          for (let j = i + 1; j < n; j++) {
            const tj = vectors[j][2];
            const absTj = Math.abs(tj);
            if (absTj >= 1e-12) {
              const normal = absTi > absTj ? absTi : absTj;
              update(i, j, tj / normal, -ti / normal);
            }
          }
      }
      if (before - res0 * res0 - res1 * res1 < 1e-14) {
        passes += pass + 1;
        converged = true;
        break;
      }
      if (pass === maxPasses - 1) passes = 80;
    }
    if (passes < 80) {
      let at0 = 0,
        at1 = 0,
        at2 = 0;
      for (let i = 0; i < n; i++) {
        const c = commands[i];
        at0 += vectors[i][0] * c;
        at1 += vectors[i][1] * c;
        at2 += vectors[i][2] * c;
      }
      solution = minimumNewtonAllocation(
        prepared.simplex,
        [at0, at1, at2],
        costs,
        80 - passes,
      );
      passes += solution.passes;
      if (solution.feasible) commands = solution.values;
      converged &&= solution.converged;
    }
  }
  if (effortWeight > 0 && passes < 80) {
    const balanced = balanceMinimumEffort(
      vectors,
      costs,
      commands,
      80 - passes,
      solution.optimalFace,
      prepared.balance,
    );
    commands = balanced.values;
    passes += balanced.passes;
    converged &&= balanced.converged;
  }
  const achieved: Wrench = { fx: 0, fy: 0, torque: 0 };
  for (const axis of ["fx", "fy", "torque"] as const) {
    let sum = 0,
      correction = 0,
      absolute = 0;
    for (let i = 0; i < n; i++) {
      const value = columns[i][axis] * commands[i],
        next = sum + value;
      correction +=
        Math.abs(sum) >= Math.abs(value)
          ? sum - next + value
          : value - next + sum;
      sum = next;
      absolute += Math.abs(value);
    }
    const total = sum + correction;
    // Only discard arithmetic cancellation uncertainty on a requested ZERO
    // axis. This is no physical dead zone: genuine tiny requested wrenches and
    // uncovered-axis side effects remain intact, and motion is never damped.
    const roundoff = 8 * Number.EPSILON * n * absolute;
    achieved[axis] =
      requested[axis] === 0 && Math.abs(total) <= roundoff ? 0 : total;
  }
  const answer: Allocation = {
    commands: parts
      .map((a, i) => ({ id: a.id, throttle: commands[i] }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    achieved,
    residual: {
      fx: requested.fx - achieved.fx,
      fy: requested.fy - achieved.fy,
      torque: requested.torque - achieved.torque,
    },
    passes,
    converged,
  };
  prepared.last = { requested: { ...requested }, effortWeight, answer };
  return copyOf(answer);
}

/** Pure-axis maxima require zero force/torque on the other axes. Cached only for
 * immutable actuator inputs; authority supplies a new list after compilation. */
const envelopes = new WeakMap<
  readonly Actuator[],
  { key: string; envelope: FlightEnvelope }
>();
export function deriveEnvelope(
  actuators: readonly Actuator[],
  mass: MassProperties,
): FlightEnvelope {
  finite([mass.massKg, mass.inertiaKgM2, mass.centerX, mass.centerY]);
  if (mass.massKg <= 0 || mass.inertiaKgM2 <= 0 || actuators.length > 256)
    throw new Error("Invalid flight envelope");
  unique(actuators);
  const key = JSON.stringify([mass, actuators]);
  const cached = envelopes.get(actuators);
  if (cached?.key === key) return cached.envelope;
  const sum = actuators.reduce((n, a) => n + a.maxThrustN * a.availability, 0);
  const torque = actuators.reduce(
    (n, a) => n + Math.abs(actuatorWrench(a, mass).torque),
    0,
  );
  // Add a bounded ray variable and maximise it under all three wrench
  // equalities. This computes the exact supporting-ray endpoint in one LP.
  const maximum = (axis: number, sign: number, upper: number) => {
    if (upper === 0) return 0;
    const scale = Math.max(
      1,
      sum,
      torque / Math.sqrt(mass.inertiaKgM2 / mass.massKg),
    );
    const length = Math.sqrt(mass.inertiaKgM2 / mass.massKg);
    const vectors = actuators.map((a) => {
      const w = actuatorWrench(a, mass);
      return [w.fx / scale, w.fy / scale, w.torque / length / scale];
    });
    const ray = [0, 0, 0];
    ray[axis] = (-upper * sign) / scale / (axis === 2 ? length : 1);
    vectors.push(ray);
    const result = minimumNewtonAllocation(
      prepareSimplex(vectors),
      [0, 0, 0],
      [...new Array<number>(actuators.length).fill(0), -1],
    );
    // An exhausted numerical budget can only understate the envelope.
    return (
      (result.values[actuators.length] * upper) /
      (axis === 2 ? mass.inertiaKgM2 : mass.massKg)
    );
  };
  const envelope = {
    forward: maximum(1, 1, sum),
    reverse: maximum(1, -1, sum),
    left: maximum(0, -1, sum),
    right: maximum(0, 1, sum),
    angularPositive: maximum(2, 1, torque),
    angularNegative: maximum(2, -1, torque),
  };
  envelopes.set(actuators, { key, envelope });
  return envelope;
}

/** Physics-only integration of the ACHIEVED wrench at the center of mass.
 * Authority adapters must gate actuators/resources and call at fixed DT. */
export function integrateWrench(
  state: Motion,
  mass: MassProperties,
  wrench: Wrench,
): Motion {
  finite([
    state.x,
    state.y,
    state.vx,
    state.vy,
    state.heading,
    state.omega,
    mass.massKg,
    mass.inertiaKgM2,
    wrench.fx,
    wrench.fy,
    wrench.torque,
  ]);
  if (mass.massKg <= 0 || mass.inertiaKgM2 <= 0)
    throw new Error("Invalid inertial body");
  const c = Math.cos(state.heading),
    s = Math.sin(state.heading);
  const vx = state.vx + ((wrench.fx * c - wrench.fy * s) / mass.massKg) * DT,
    vy = state.vy + ((wrench.fx * s + wrench.fy * c) / mass.massKg) * DT;
  const omega = state.omega + (wrench.torque / mass.inertiaKgM2) * DT;
  return {
    x: state.x + vx * DT,
    y: state.y + vy * DT,
    vx,
    vy,
    heading: wrapFlightHeading(state.heading + omega * DT),
    omega,
  };
}

export type HelmIntent = Intent & { strafe?: number };
/** Pilot axes request a yaw rate, lateral speed and speed
 * along the current heading (how fast to go). Released keys request rest, so opposing
 * engines brake residual motion. The IFCS realises both through allocated thrust only. */
export function pilotDesiredMotion(
  state: Motion,
  intent: HelmIntent,
  maxForwardSpeed: number,
  maxReverseSpeed: number,
  maxAngularSpeed: number,
  /** `steerableTurnRate` of the ship. */
  turnRate = maxAngularSpeed,
): DesiredMotion {
  finite([
    intent.throttle,
    intent.turn,
    intent.strafe ?? 0,
    maxForwardSpeed,
    maxReverseSpeed,
    maxAngularSpeed,
  ]);
  if (Math.min(maxForwardSpeed, maxReverseSpeed, maxAngularSpeed) < 0)
    throw new Error("Invalid pilot flight envelope");
  const throttle = clamp(intent.throttle, -1, 1);
  // Starboard is local +X. Use the manoeuvring speed limit astern and
  // sideways, and keep diagonal input inside the same speed envelope.
  const side = clamp(intent.strafe ?? 0, -1, 1);
  const scale = side ? Math.max(1, Math.hypot(throttle, side)) : 1;
  const across = (side * maxReverseSpeed) / scale;
  const speed =
    (throttle * (throttle >= 0 ? maxForwardSpeed : maxReverseSpeed)) / scale;
  const angularVelocity = clamp(
    clamp(intent.turn, -1, 1) * maxAngularSpeed,
    -turnRate,
    turnRate,
  );
  return {
    vx: -Math.sin(state.heading) * speed + Math.cos(state.heading) * across,
    vy: Math.cos(state.heading) * speed + Math.sin(state.heading) * across,
    angularVelocity,
  };
}

/** A disabled computer or lost authority cuts actuation, including assistance.
 * Keep solving zero input while authorized: zero requested rates are braking. */
export function solveFlight(
  state: Motion,
  desired: DesiredMotion,
  mass: MassProperties,
  actuators: readonly Actuator[],
  enabled: boolean,
  profile: FlightProfile = STANDARD_FLIGHT,
  envelope?: FlightEnvelope,
) {
  const desiredRequest = enabled
    ? desiredWrench(
        state,
        desired,
        mass,
        profile,
        envelope ?? deriveEnvelope(actuators, mass),
      )
    : { fx: 0, fy: 0, torque: 0 };
  const allocation = allocateThrust(
    enabled ? actuators : [],
    mass,
    desiredRequest,
    profile.torqueLengthMeters,
    profile.effortWeight,
  );
  // The controller publishes a jointly reachable request. The raw guidance
  // shortfall remains explicit, rather than being mislabeled allocator error.
  const requested = { ...allocation.achieved };
  return {
    requested,
    guidanceRequested: desiredRequest,
    guidanceResidual: allocation.residual,
    ...allocation,
    residual: { fx: 0, fy: 0, torque: 0 },
    motion: integrateWrench(state, mass, allocation.achieved),
  };
}

/** Extra commanded forward speed only. The ordinary allocator, mass, thrust and collision limits remain in effect. */
export const CRUISE_SPEED_FACTOR = 3;
/** The pilot asks for cruise speed along the bow, on a straight course or in a turn. The velocity
 * follows the bow as fast as the thrust allows, so a sharp turn drifts for a while. */
export const holdsCruise = (input: { sprint: boolean; throttle: number }) =>
  input.sprint && input.throttle > 0;
/** Steady on a straight course at cruise: what supercruise and the autopilot wait for. */
export function straightCruise(
  motion: { heading: number; vx: number; vy: number; omega: number },
  input: { sprint: boolean; throttle: number; turn: number },
) {
  if (
    !input.sprint ||
    input.throttle <= 0 ||
    input.turn !== 0 ||
    Math.abs(motion.omega) > 0.035
  )
    return false;
  const c = Math.cos(motion.heading),
    s = Math.sin(motion.heading);
  const forward = motion.vy * c - motion.vx * s;
  const lateral = motion.vx * c + motion.vy * s;
  return forward >= -0.25 && Math.abs(lateral) <= Math.max(0.5, forward * 0.04);
}
