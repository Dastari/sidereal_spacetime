import type { RigidBody } from "@sidereal/sim/collision";
import { toCenterOfMassMotion } from "@sidereal/sim/flight-frame";
import type {
  SystemFlightControl,
  SystemSpaceStep,
} from "@sidereal/sim/system-space";
import {
  LET_GO,
  transitStep,
  type TransitObstacle,
} from "@sidereal/sim/supercruise";
import { SUPERCRUISE_SPEED } from "@sidereal/sim/flight-definition";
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
  holdTicks?: number;
  /** Why the field is running down. */
  ending?: string;
};
export interface TransitHooks {
  read(shipId: string): TransitRow | null | undefined;
  write(row: TransitRow): void;
  arrival?(flight: TransitFlight, update?: TransitRow): void;
  ready(shipId: string): boolean;
  /** True while nothing has actually been lost: the pilot still holds the seat
   * and power has not been solved as off. Compiles may be pending. */
  holds?(shipId: string, characterId: string): boolean;
}
export type TransitFlight = {
  row: TransitRow;
  ship: ShipMotionRow;
  ceiling: number;
  turn: number;
  control: Pick<SystemFlightControl, "mass" | "actuators">;
  /** What the ordinary brakes can do, m/s². */
  reverse?: number;
  /** A reading is missing this tick. Coast the field without burning. */
  hold?: boolean;
  /** What stands along the way it can fly in this step. */
  ahead?: readonly TransitObstacle[];
};

type EndingDb<R> = {
  shipTransit?: {
    shipId: { find(id: string): R | null | undefined; update(row: R): unknown };
  };
};
type EndingRow = Pick<TransitRow, "speed" | "reason"> & { ending: string };
/** The field runs down from now on and hands the ship over to ordinary cruise. False when there is none.
 * An emergency goes before letting go, and the first emergency is the one that is told. */
export function endField<R extends EndingRow>(
  db: EndingDb<R>,
  shipId: string,
  ending: string = LET_GO,
) {
  const row = db.shipTransit?.shipId.find(shipId);
  if (!row || row.reason) return false;
  if (!row.ending || (row.ending === LET_GO && ending !== LET_GO))
    db.shipTransit!.shipId.update({ ...row, ending });
  return true;
}
/** A shot that hits breaks the field. Not before it is there: who only runs up the engines gets away. */
export function hitInField<R extends EndingRow>(
  db: EndingDb<R>,
  shipId: string,
) {
  const row = db.shipTransit?.shipId.find(shipId);
  if (row && row.speed > SUPERCRUISE_SPEED) endField(db, shipId, "Hit");
}

const envelope = (b: RigidBody) =>
  b.radius +
  b.halfLength +
  Math.hypot(b.longitudinalOffset ?? 0, b.lateralOffset ?? 0);
/** Transit ships never inject field momentum into the contact island. Reserve
 * both ends of traffic moves, including earlier arrivals in this same tick. */
export function advanceTransit(
  flights: Map<string, TransitFlight>,
  bodies: RigidBody[],
  /** Parked ships, which the contact step leaves out. */
  parked: readonly TransitObstacle[],
  result: SystemSpaceStep,
) {
  const completed = new Map(result.bodies.map((b) => [b.id, b]));
  const moved: RigidBody[] = [];
  const updates: TransitRow[] = [];
  for (const id of [...flights.keys()].sort()) {
    const { row, ship, ceiling, turn, control, hold, ahead, reverse } =
      flights.get(id)!;
    const body = bodies.find((b) => b.id === id)!;
    const obstacles = [...parked, ...(ahead ?? [])];
    for (const other of bodies) {
      if (other.id === id || (other.solidFor && !other.solidFor.has(id)))
        continue;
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
      { hold, ending: row.ending, reverse },
    );
    const final = {
      ...body,
      ...toCenterOfMassMotion(
        {
          x: next.x,
          y: next.y,
          // The field stores no velocity in the ship. At its end the ship has that of ordinary cruise.
          vx: next.reason ? -Math.sin(next.heading) * next.leaves : 0,
          vy: next.reason ? Math.cos(next.heading) * next.leaves : 0,
          heading: next.heading,
          omega: 0,
        },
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
    const holdTicks = hold ? (row.holdTicks ?? 0) + 1 : 0;
    if (
      next.reason ||
      next.speed !== row.speed ||
      holdTicks !== (row.holdTicks ?? 0)
    )
      updates.push({
        ...row,
        speed: next.speed,
        reason: next.reason,
        ...(row.holdTicks !== undefined || holdTicks ? { holdTicks } : {}),
      });
    if (hold) continue;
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
  }
  result.bodies = [...result.bodies, ...moved];
  return updates;
}
