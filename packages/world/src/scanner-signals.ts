/**
 * What there is to receive in a system, looked at once a second for every open map (#1325).
 *
 * The scanner plot shows far ships on the map, to the nearest 100 m. It ran at every world step,
 * because it measured from exact positions and from the heat and power of every ship. Now everybody
 * measures from the same picture of the system, which is at most a second old. Whose map it is,
 * whether a scanner works, and what may be said about a ship are still decided in the view for every
 * reader, and a change of those shows at once.
 *
 * The picture is made by the first view that asks after the mark of the system changed (view-marks.ts).
 * It lives in the memory of the module only.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { SOLAR_SYSTEM_BODY_LIMIT } from "@sidereal/content/shared-system";
import { gravityRangeM, type Signature } from "@sidereal/sim/sensor-signature";
import { darkHeat } from "@sidereal/sim/running-dark";
import type world from "./index";
import {
  allShipMotions,
  shipMotionsIn,
  type ShipMotionRow,
} from "./ship-motion";
import { remembers } from "./ship-place";
import { shipRestOf } from "./ship-rest";
import { noteChange, sharedRows } from "./view-marks";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const topicOf = (systemId: string) => "signals/" + systemId;
/** The picture is out of date: a ship was put somewhere else, or tries not to be found. */
export const signalsChanged = (db: object, systemId: string) =>
  noteChange(db, topicOf(systemId));

/** World step, once a second: systems in which somebody looks out and something goes on. */
export function refreshSignals(
  { db, timestamp }: ReducerCtx<InferSchema<typeof world>>,
  moved: ReadonlySet<string>,
) {
  const watched = new Set([...db.spaceContacts.iter()].map((c) => c.systemId));
  if (!watched.size) return;
  // Heat goes away with time, also in a ship where nothing else happens.
  const cooling = new Set<string>();
  for (const row of db.shipWeaponCycle.iter())
    if (row.heatJ) cooling.add(row.shipId);
  for (const row of db.shipRunningDark.iter())
    if (darkHeat(row, timestamp.microsSinceUnixEpoch)) cooling.add(row.shipId);
  const busy = new Set(moved);
  for (const row of allShipMotions(db)) {
    const { shipId, systemId } = row as unknown as ShipMotionRow;
    if (busy.has(systemId)) continue;
    // A ship at rest burns, charges and heats nothing (ship-rest.ts).
    const rest = shipRestOf(db, shipId);
    if (!rest?.power || !rest.flight || cooling.has(shipId)) busy.add(systemId);
  }
  for (const id of watched) if (busy.has(id)) signalsChanged(db, id);
}

/** What a scanner in this system could receive. `signatureOf` is asked once for each target. */
export function signalsFor(ctx: ReadContext, systemId: string) {
  const read = () => {
    const bodies = [];
    let count = 0;
    for (const body of ctx.db.systemBody.by_system.filter(systemId)) {
      if (++count > SOLAR_SYSTEM_BODY_LIMIT) break;
      if (!gravityRangeM(body, 1) || body.systemId !== systemId) continue;
      const motion = ctx.db.bodyWorldMotion.bodyId.find(body.id);
      if (motion?.systemId === systemId) bodies.push({ body, motion });
    }
    const signatures = new Map<string, Signature>();
    return {
      ships: [...shipMotionsIn<ShipMotionRow>(ctx.db, systemId)],
      bodies,
      signatureOf(id: string, station: boolean, measure: () => Signature) {
        const key = id + "|" + station;
        let signature = signatures.get(key);
        if (!signature) signatures.set(key, (signature = measure()));
        return signature;
      },
    };
  };
  return remembers(ctx.db)
    ? sharedRows(ctx.db, topicOf(systemId), read)
    : read();
}
