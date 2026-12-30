/**
 * What somebody inside a station sees of space (#797): only what shows through the glass, the open
 * mouths and the open hatches of the rooms in view, and the ships at the berths. The rule is
 * `station-outlook.ts` of the simulation; the client darkens the rest of the picture by it.
 *
 * The world step writes what each of them sees to `station_outlook` (station-outlook.ts). Without a
 * row, which is for less than a step after they came, they see nothing of space.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { berthHoldsShip, worldToStation } from "@sidereal/sim/station-docking";
import {
  NO_OUTLOOK,
  outlookShows,
  type StationOutlook,
} from "@sidereal/sim/station-outlook";
import { inOwnHangar } from "@sidereal/sim/station-pad";
import type world from "./index";
import { stationStructureFor } from "./station-plans";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type SightDb = Partial<Pick<Db, "stationOutlook" | "stationBerthClaim">>;
type Host = NonNullable<ReturnType<Db["stationPlanHost"]["stationId"]["find"]>>;
type Point = { x: number; y: number };

/** From the middle of a ship to its bow: that of the largest that a berth takes. */
const SHIP_REACH_M = 40;
const NO_OUTLOOK_JSON = JSON.stringify(NO_OUTLOOK);
/** People in suits, crates and beams. */
const THING_REACH_M = 5;

/** What of space is in sight of one person on a station. Rows are read on use. */
export function sightFromStation(
  db: SightDb,
  host: Pick<
    Host,
    "stationId" | "planId" | "planRevision" | "x" | "y" | "heading"
  >,
  characterId: string,
) {
  const { stationId } = host,
    station = stationStructureFor(db, host);
  let outlook: StationOutlook | undefined,
    held: ReadonlySet<string> | undefined;
  let source: string | undefined;
  const readSource = () => {
    const row = db.stationOutlook?.characterId.find(characterId);
    return row?.stationId === stationId ? row.outlookJson : NO_OUTLOOK_JSON;
  };
  const read = () => JSON.parse((source ??= readSource())) as StationOutlook;
  const claims = () =>
    [...(db.stationBerthClaim?.by_station.filter(stationId) ?? [])].filter(
      ({ kind, phase }) => !inOwnHangar(kind, phase),
    );
  /** A ship at a collar or gate is known to everybody on the station and part of the way aboard;
   * one in a bay belongs to the bay. */
  const heldShips = () =>
    (held ??= new Set(
      claims().flatMap((claim) => {
        const room = station?.plan.berths.find(
          ({ id }) => id === claim.berthId,
        )?.room;
        return berthHoldsShip(claim.phase) &&
          (claim.kind === "collar" ||
            claim.kind === "gate" ||
            (room && (outlook ??= read()).bays.includes(room)))
          ? [claim.shipId]
          : [];
      }),
    ));
  const thing = ({ x, y }: Point, reachM = THING_REACH_M) =>
    !!station &&
    outlookShows(
      station,
      (outlook ??= read()),
      worldToStation(host, [x, y]),
      reachM,
    );
  return {
    thing,
    // Read both dependencies before dropping the motion subscription. The next
    // window, open hatch or held ship must wake the view even if nobody moves.
    // Recognize only the exact empty row that station-outlook writes. Old or
    // malformed rows still take the normal per-contact validation path.
    enclosed: () =>
      (source ??= readSource()) === NO_OUTLOOK_JSON && !heldShips().size,
    ship: (ship: Point & { shipId: string }) =>
      thing(ship, SHIP_REACH_M) || heldShips().has(ship.shipId),
    /** Ships that the boards name, in sight or not, as `visible_station_berths` gives them: a
     * reservation names nobody. */
    named: () =>
      claims().flatMap(({ berthId, phase, shipId }) =>
        berthId && phase !== "assigned" ? [shipId] : [],
      ),
  };
}
