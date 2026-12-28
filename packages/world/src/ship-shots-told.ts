/**
 * The last shot of each gun, as those around it see and hear it.
 *
 * A shot changes the row of the gun twice and that of its trace once, and each change ran two lists for
 * everybody within sight. Here the finished rows are brought along by the world step, once for all shots
 * since the last one. Whoever is aboard reads the live rows, so their own shot is there at once.
 */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { barrelFields } from "./ship-fire-control-tables";
import { traceFields } from "./ship-mount-activation-tables";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
export const shipTraceTold = table(
  {
    name: "ship_trace_told",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  traceFields,
);
export const shipBarrelTold = table(
  {
    name: "ship_barrel_told",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  barrelFields,
);
/** Guns with something new to tell since the last step. */
export const shipShotDue = table(
  { name: "ship_shot_due" },
  { key: t.string().primaryKey() },
);

export function noteShot(
  db: Partial<Pick<Db, "shipShotDue">>,
  key: string,
): void {
  if (db.shipShotDue && !db.shipShotDue.key.find(key))
    db.shipShotDue.insert({ key });
}

/** What the lists tell of a gun: the row without its heat, its times and its receipts. */
export const barrelOf = ({
  key,
  shipId,
  mountId,
  sequence,
  component,
  barrelMask,
}: NonNullable<ReturnType<Db["shipWeaponCycle"]["key"]["find"]>>) => ({
  key,
  shipId,
  mountId,
  sequence,
  component,
  barrelMask,
});

type Trace = NonNullable<ReturnType<Db["shipTraceTold"]["key"]["find"]>>;
/** A shot with the barrel it came from, unless the gun was changed since. */
export function shotOf(
  { key, shipId, mountId, sequence, activatedMicros, ...way }: Trace,
  barrel:
    | Pick<ReturnType<typeof barrelOf>, "sequence" | "component" | "barrelMask">
    | null
    | undefined,
) {
  const { localHeading, distanceM, hit } = way,
    same = barrel?.sequence === sequence;
  return {
    ...{ key, shipId, mountId, sequence, activatedMicros },
    ...{ localHeading, distanceM, hit },
    component: same ? barrel!.component : "",
    barrelMask: same ? barrel!.barrelMask : 0,
  };
}

/** The shields that were hit since the last step. */
export function tellShields({
  db,
}: {
  db: Pick<Db, "shieldImpact" | "shieldImpactDue">;
}) {
  for (const row of [...db.shieldImpactDue.iter()]) {
    db.shieldImpactDue.key.delete(row.key);
    if (db.shieldImpact.key.find(row.key)) db.shieldImpact.key.update(row);
    else db.shieldImpact.insert(row);
  }
}
/** World step, after every gun that fires in it. */
export function stepShotsTold({ db }: { db: Db }) {
  tellShields({ db });
  for (const { key } of [...db.shipShotDue.iter()]) {
    db.shipShotDue.key.delete(key);
    const trace = db.shipMountTrace.key.find(key),
      cycle = db.shipWeaponCycle.key.find(key);
    if (!trace) db.shipTraceTold.key.delete(key);
    else if (db.shipTraceTold.key.find(key)) db.shipTraceTold.key.update(trace);
    else db.shipTraceTold.insert(trace);
    // Without a shot there is no barrel to tell of: the ship is gone, or has other guns now.
    if (!trace || !cycle?.sequence) db.shipBarrelTold.key.delete(key);
    else if (db.shipBarrelTold.key.find(key))
      db.shipBarrelTold.key.update(barrelOf(cycle));
    else db.shipBarrelTold.insert(barrelOf(cycle));
  }
}
