import type { RigidBody } from "@sidereal/sim/collision";
import { toCenterOfMassMotion } from "@sidereal/sim/flight-frame";
import type {
  SystemFlightControl,
  SystemSpaceStep,
} from "@sidereal/sim/system-space";
import { transitStep, type TransitObstacle } from "@sidereal/sim/supercruise";
import type { ShipMotionRow } from "./shared-world";
export type TransitRow = {
  shipId: string;
  systemId: string;
  characterId: string;
  connectionId: string;
  initialHeading: number;
  goalX: number | undefined;
  goalY: number | undefined;
  speed: number;
  reason: string;
};
export interface TransitHooks {
  read(shipId: string): TransitRow | null | undefined;
  write(row: TransitRow): void;
  ready(shipId: string): boolean;
}
export type TransitFlight = {
  row: TransitRow;
  ship: ShipMotionRow;
  ceiling: number;
  turn: number;
  control: SystemFlightControl;
};

const envelope = (b: RigidBody) =>
  b.radius +
  b.halfLength +
  Math.hypot(b.longitudinalOffset ?? 0, b.lateralOffset ?? 0);
/** Transit ships never inject field momentum into the contact island. Reserve
 * both ends of traffic moves, including earlier arrivals in this same tick. */
export function advanceTransit(
  flights: Map<string, TransitFlight>,
  bodies: RigidBody[],
  fixed: TransitObstacle[],
  result: SystemSpaceStep,
) {
  const completed = new Map(result.bodies.map((b) => [b.id, b]));
  const moved: RigidBody[] = [];
  const updates: TransitRow[] = [];
  for (const id of [...flights.keys()].sort()) {
    const { row, ship, ceiling, turn, control } = flights.get(id)!;
    const body = bodies.find((b) => b.id === id)!;
    const obstacles = fixed.slice();
    for (const other of bodies) {
      if (other.id === id) continue;
      const end = completed.get(other.id);
      const radius = envelope(other) + 3;
      obstacles.push({
        x: other.x,
        y: other.y,
        radius:
          radius +
          (end && !flights.has(other.id)
            ? Math.hypot(end.x - other.x, end.y - other.y)
            : 0),
        kind: "Traffic",
      });
      if (end && flights.has(other.id))
        obstacles.push({ x: end.x, y: end.y, radius, kind: "Traffic" });
    }
    const next = transitStep(
      ship,
      row,
      ceiling,
      turn,
      envelope(body) + Math.hypot(control.mass.centerX, control.mass.centerY),
      obstacles,
    );
    const final = {
      ...body,
      ...toCenterOfMassMotion(
        { x: next.x, y: next.y, vx: 0, vy: 0, heading: next.heading, omega: 0 },
        control.mass,
      ),
    };
    completed.set(id, final);
    moved.push(final);
    result.changedBodyIds.push(id);
    result.trace.push({
      bodyId: id,
      from: { x: ship.x, y: ship.y },
      to: { x: next.x, y: next.y },
      kind: "drift",
    });
    const burn = next.x !== ship.x || next.y !== ship.y;
    const actuators = control.actuators.map((a) => ({
      id: a.id,
      throttle:
        burn && Math.cos(a.rotation) > 0.999999 && a.availability > 0 ? 1 : 0,
    }));
    result.commands.push({ bodyId: id, actuators });
    result.consumption.push({
      bodyId: id,
      actuators: actuators.map(({ id, throttle }, i) => {
        const a = control.actuators[i];
        return {
          id,
          newtonSeconds: throttle * a.maxThrustN * a.availability * 0.05,
        };
      }),
    });
    if (next.reason || next.speed !== row.speed)
      updates.push({ ...row, speed: next.speed, reason: next.reason });
  }
  result.bodies = [...result.bodies, ...moved];
  return updates;
}
