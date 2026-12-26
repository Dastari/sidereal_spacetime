/**
 * The patrol ships of a station in developer mode (#876): whether it sends one against pirates, and how
 * many are ready. A step of `developer-live.ts`, like the opening of a shop.
 */
import { SenderError } from "spacetimedb/server";
import type {
  DeveloperChange,
  DeveloperPatrol,
} from "@sidereal/sim/developer-change";
import { PATROL } from "@sidereal/sim/ship-patrol";
import type { Context } from "./developer-drafts";
import type { Notes } from "./developer-shops";
import { stockOf } from "./patrol-ships";

type Db = Context["db"];
type Change = Extract<DeveloperChange, { do: "patrol" }>;
export interface PatrolEffect {
  did: "patrol";
  id: string;
  before: Change;
}
const ready = (db: Db, stationId: string, now: bigint) => {
  const row = db.stationPatrol.stationId.find(stationId);
  return row
    ? { on: row.on, ...stockOf(row, now) }
    : // What it gets with its first patrol.
      { on: false, stock: PATROL.ships, stockMicros: now };
};
export function patrolOf(
  { db, timestamp }: Pick<Context, "db" | "timestamp">,
  stationId: string,
): DeveloperPatrol {
  const { on, stock } = ready(db, stationId, timestamp.microsSinceUnixEpoch);
  return {
    ...{ on, ships: stock, most: PATROL.ships },
    flying: [...db.patrolShip.iter()].flatMap((p) =>
      p.stationId === stationId ? [p.stage] : [],
    ),
  };
}
const ships = (n: number) => (n === 1 ? "1 ship is" : `${n || "no"} ships are`);
export function setPatrol(w: Notes, change: Change): PatrolEffect {
  const { db, timestamp } = w.ctx,
    { id, on, ships: stock } = change,
    now = timestamp.microsSinceUnixEpoch,
    host = db.stationPlanHost.stationId.find(id);
  if (!host) throw new SenderError("That station is not there any more");
  if (stock > PATROL.ships)
    throw new SenderError(`A station keeps at most ${PATROL.ships} ships`);
  const old = ready(db, id, now),
    row = {
      ...{ stationId: id, on, stock },
      // One that is half built is not begun again.
      stockMicros: stock === old.stock ? old.stockMicros : now,
    };
  if (on === old.on && stock === old.stock)
    throw new SenderError("That is so already");
  if (db.stationPatrol.stationId.find(id))
    db.stationPatrol.stationId.update(row);
  else db.stationPatrol.insert(row);
  if (on !== old.on)
    w.lines.push(
      on
        ? `${host.name} sends a patrol ship when pirates threaten a ship near it`
        : `${host.name} sends no patrol ships any more`,
    );
  if (stock !== old.stock)
    w.lines.push(
      `${ships(stock)} ready at ${host.name} instead of ${old.stock}`,
    );
  if (!on && patrolOf(w.ctx, id).flying.some((stage) => stage !== "beaten"))
    w.warnings.push("The one that is out turns round and flies home");
  // Not how many are ready: one may leave while the question is open.
  w.basis.push(id, old.on);
  return {
    did: "patrol",
    id,
    before: { ...change, on: old.on, ships: old.stock },
  };
}
