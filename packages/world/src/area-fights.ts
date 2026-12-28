/**
 * What a fight shows to everybody near it, worked out once for all of them (#2544).
 * Wiki: Architecture/Specs/Sight, Sensors and Area Keys, "Step 1".
 *
 * Each list comes in two parts, like the motion of ships (area-passes.ts): `area_*` takes a pass and is
 * shared by everybody who shows it, and `near_*` is for those without passes, or whose page has not said
 * that its areas have answered. A row says nothing about its reader. A missile or an impact names no
 * shooter in either part: `own_ship_ordnance` tells those aboard which ones are theirs.
 */
import type {
  AnonymousViewCtx,
  InferSchema,
  ViewCtx,
} from "spacetimedb/server";
import { nearView, sharedView, shipsIn } from "./area-passes";
import type world from "./index";
import * as missiles from "./missile-flight";
import { shotOf } from "./ship-shots-told";
import { areaOf, areaText } from "./ship-area";
import { shipsShotFrom } from "./ship-mount-activation";
import { shieldImpactsOf, shipsWithShields } from "./ship-shields";
import { visibleShipWounds } from "./ship-wounds";
import * as stations from "./station-defence";

type Schema = InferSchema<typeof world>;
type View = Pick<ViewCtx<Schema>, "db" | "sender">;
type Db = View["db"] | AnonymousViewCtx<Schema>["db"];

export const areaMissiles = sharedView((db, cell) => {
  const area = areaText(cell);
  return (
    [...db.shipMissileFlight.by_area.filter(area)]
      // What is elsewhere by now is not told here.
      .filter((row) => areaOf(db, row.systemId, row) === area)
      .map(missiles.shownMissile)
  );
});
export const nearMissiles = nearView<ReturnType<typeof missiles.shownMissile>>(
  missiles.nearbyMissiles,
);
export const areaOrdnanceImpacts = sharedView((db, cell) =>
  [...db.shipOrdnanceImpact.by_area.filter(areaText(cell))]
    .filter(missiles.tellable)
    .map(missiles.shownImpact),
);
export const nearOrdnanceImpacts = nearView<
  ReturnType<typeof missiles.shownImpact>
>(missiles.nearbyImpacts);

/** The last shot of each gun, with the barrel it came from. */
const shotsOf = (db: Db, shipId: string) =>
  [...db.shipTraceTold.by_ship.filter(shipId)].map((trace) =>
    shotOf(trace, db.shipBarrelTold.key.find(trace.key)),
  );
export const areaShipShots = sharedView((db, cell) =>
  [...shipsIn(db, cell)].flatMap(({ shipId }) => shotsOf(db, shipId)),
);
const shotsOfShips = nearView((ctx: View) =>
  shipsShotFrom(ctx).flatMap((shipId) => shotsOf(ctx.db, shipId)),
);
/** Passes know nothing of stations: their guns, shields and wounds stay in this part for everybody. */
export function nearShipShots(ctx: View) {
  const barrels = new Map(
    stations.visibleStationBarrels(ctx).map((b) => [b.key, b]),
  );
  return [
    ...shotsOfShips(ctx),
    ...stations
      .visibleStationTraces(ctx)
      .map((trace) => shotOf(trace, barrels.get(trace.key))),
  ];
}

export const areaShieldImpacts = sharedView((db, cell) =>
  [...shipsIn(db, cell)].flatMap(({ shipId }) => shieldImpactsOf(db, shipId)),
);
const shieldsOfShips = nearView((ctx: View) =>
  shipsWithShields(ctx).flatMap((shipId) => shieldImpactsOf(ctx.db, shipId)),
);
export const nearShieldImpacts = (ctx: View) => [
  ...shieldsOfShips(ctx),
  ...stations.visibleStationShieldImpacts(ctx),
];

export const areaShipWounds = sharedView((db, cell) =>
  [...shipsIn(db, cell)].flatMap(({ shipId }) => {
    const row = db.shipWound.shipId.find(shipId);
    return row ? [{ shipId, wounds: row.wounds }] : [];
  }),
);
const woundsOfShips = nearView(visibleShipWounds);
export const nearShipWounds = (ctx: View) => [
  ...woundsOfShips(ctx),
  ...stations.visibleStationGunWounds(ctx),
];
