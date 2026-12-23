/** Rocks of a mapped asteroid field never move and are in no contact step, so
 * a station that stands in a field would have them in its rooms. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import {
  stationDeckElevation,
  stationDistanceM,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { stationStructureFor } from "./station-plans";
import { stationKnownTo } from "./station-plan-host";

type Db = Pick<
  ViewCtx<InferSchema<typeof world>>["db"],
  "stationPlanHost" | "stationTester"
>;
/** Is there a station in the place of this rock, as far as this account may
 * know? A rock below the lowest deck stays: the station hides it. */
export function rockInStation(db: Db, owner: Identity, systemId: string) {
  let hosts: ReturnType<typeof known> | undefined;
  const known = () =>
    [...(db.stationPlanHost?.by_system.filter(systemId) ?? [])].flatMap(
      (host) => {
        const station = stationStructureFor(db, host);
        return station && stationKnownTo(db, host, owner)
          ? [
              {
                host,
                station,
                lowest: Math.min(
                  ...[...station.decks.keys()].map((deck) =>
                    stationDeckElevation(station.plan, deck),
                  ),
                ),
              },
            ]
          : [];
      },
    );
  return (rock: { x: number; y: number; height: number; radius: number }) =>
    (hosts ??= known()).some(
      ({ host, station, lowest }) =>
        rock.height + rock.radius > lowest &&
        stationDistanceM(host, rock, station) < rock.radius,
    );
}
