/**
 * "Dock for me" at a station that a player owns: the autopilot of the ship brings it to a free lock, and
 * there the two collars close by the same rule as for a ship flown by hand. The way is worked out in
 * `packages/sim/src/collar-dock.ts`; the order is held by `ship-autopilot.ts`.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { collarCommand, collarRun } from "@sidereal/sim/collar-dock";
import { evaluateDockingAlignment } from "@sidereal/sim/eva-docking";
import type { RouteObstacle } from "@sidereal/sim/autopilot";
import { coupleAtStation, shipsDockedTo } from "./eva-docking";
import type world from "./index";
import {
  isOwnStation,
  requireOpenCollar,
  unfoldingCore,
  welcomeAt,
} from "./own-station";
import type { ShipMotionRow } from "./shared-world";
import type { AutopilotOrder } from "./ship-autopilot-order";
import { flyRun, type Definition } from "./ship-dock-pilot";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
/** So far away the station answers (m). */
const CALL_M = 3_000;
const KEY = "own-station";
/** The order names the station, its lock and the door of the ship. */
export const lockOf = ({ dock }: Pick<AutopilotOrder, "dock">) => {
  const [key, stationId, lockId, doorId] = dock.split("/");
  return key === KEY && stationId && lockId && doorId
    ? { stationId, lockId, doorId }
    : undefined;
};

function wayTo(
  { db }: Context,
  shipId: string,
  at: { stationId: string; lockId: string; doorId: string },
) {
  const host = shipMotionOf<ShipMotionRow>(db, at.stationId),
    station = shipPrefabBinding(db, at.stationId)?.eva,
    ship = shipPrefabBinding(db, shipId)?.eva,
    lock = station?.entries.find(({ id }) => id === at.lockId),
    door = ship?.entries.find(({ id }) => id === at.doorId);
  if (!host || !station || !ship || !lock?.airlock || !door?.airlock) return;
  return { host, lock, door, run: collarRun(station, lock, ship, door) };
}
const taken = ({ db }: Context, collar: string) =>
  !!db.shipDockingLink.collarAKey.find(collar) ||
  !!db.shipDockingLink.collarBKey.find(collar);

/** The free lock with the shortest way for this ship, for the order of the pilot. */
export function lockAhead(
  ctx: Context,
  actor: Parameters<typeof welcomeAt>[2],
  ship: ShipMotionRow,
  stationId: string,
) {
  const { db } = ctx,
    { shipId } = ship,
    host = isOwnStation(db, stationId) && shipMotionOf(db, stationId);
  if (!host || host.systemId !== ship.systemId)
    throw new SenderError("There is no such station here");
  requireOpenCollar(db, stationId, actor);
  if (Math.hypot(host.x - ship.x, host.y - ship.y) > CALL_M)
    throw new SenderError(`Come within ${CALL_M / 1000} km of the station`);
  const free = (id: string) =>
    (shipPrefabBinding(db, id)?.eva.entries ?? []).filter(
      ({ airlock, id: entry }) => airlock && !taken(ctx, `${id}/${entry}`),
    );
  const locks = free(stationId),
    doors = free(shipId);
  if (!doors.length) throw new SenderError("Your ship has no free airlock");
  if (!locks.length)
    throw new SenderError("Wait for a free airlock at the station");
  const ways = locks.flatMap(({ id: lockId }) =>
    doors.flatMap(({ id: doorId }) => {
      const way = wayTo(ctx, shipId, { stationId, lockId, doorId });
      if (!way) return [];
      const [x, y] = way.run.front,
        c = Math.cos(host.heading),
        s = Math.sin(host.heading),
        at = { x: host.x + x * c - y * s, y: host.y + x * s + y * c };
      return [
        {
          ...at,
          dock: [KEY, stationId, lockId, doorId].join("/"),
          m: Math.hypot(at.x - ship.x, at.y - ship.y),
        },
      ];
    }),
  );
  const best = ways.sort((a, b) => a.m - b.m || (a.dock < b.dock ? -1 : 1))[0];
  if (!best) throw new SenderError("Your ship cannot dock there");
  return best;
}

/** What the ship should do in this step. Undefined: the lock is gone or taken, or it has just docked. */
export function lockSteering(
  ctx: Context,
  order: AutopilotOrder,
  ship: ShipMotionRow,
  definition: Definition,
  solid: readonly RouteObstacle[],
) {
  const at = lockOf(order),
    way = at && wayTo(ctx, ship.shipId, at),
    pilot = ctx.db.character.id.find(order.orderedBy);
  if (
    !way ||
    !pilot ||
    unfoldingCore(ctx.db, at.stationId) ||
    taken(ctx, `${at.stationId}/${at.lockId}`) ||
    !welcomeAt(ctx.db, at.stationId, pilot)
  )
    return;
  if (
    evaluateDockingAlignment(way.host, way.lock, ship, way.door).ok &&
    // As near as it comes: the collars then close without a jump that one sees.
    nearlyThere(way, ship)
  ) {
    coupleAtStation(ctx, pilot, {
      ...{ stationId: at.stationId, stationEntryId: at.lockId },
      ...{ shipId: ship.shipId, entryId: at.doorId },
    });
    return;
  }
  return flyRun(ctx, way, ship, definition, solid, {
    command: collarCommand,
    // They lie at their own locks, and the way leaves them room.
    ignore: (id) => id === at.stationId || shipsDockedTo(ctx.db, id),
  });
}
function nearlyThere(
  { host, run }: { host: ShipMotionRow; run: ReturnType<typeof collarRun> },
  ship: ShipMotionRow,
) {
  const { x, y } = run.fit.pose,
    c = Math.cos(host.heading),
    s = Math.sin(host.heading);
  return (
    Math.hypot(
      host.x + x * c - y * s - ship.x,
      host.y + x * s + y * c - ship.y,
    ) < 1
  );
}
