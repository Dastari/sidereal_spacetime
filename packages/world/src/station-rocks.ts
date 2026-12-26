/** Rocks of a mapped asteroid field never move and are in no contact step, so
 * a station that stands in a field would have them in its rooms. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import {
  stationDeckElevation,
  stationDistanceM,
} from "@sidereal/sim/station-structure";
import { giantsIn, type GiantReadDb } from "./giant-asteroids";
import type world from "./index";
import { stationStructureFor } from "./station-plans";
import { stationKnownTo } from "./station-plan-host";

type Db = Pick<
  ViewCtx<InferSchema<typeof world>>["db"],
  "stationPlanHost" | "stationTester" | "stationFound"
>;
/**
 * No rock of a mapped field lies this near to a station or a jump gate (m). That
 * holds every berth, approach way, waiting ring and mooring, the ring of a gate and the way through it,
 * and it is farther than the largest mining laser reaches.
 */
export const ROCK_CLEAR_M = 500;
interface Placed {
  systemId: string;
  x: number;
  y: number;
}
/** Nor so near to the outside of a giant asteroid. */
const GIANT_CLEAR_M = 60;
export interface KeepClearDb extends GiantReadDb {
  stationPlanHost?: {
    by_system: {
      filter(systemId: string): Iterable<Host>;
    };
  };
  transitGateStructure?: {
    by_system: {
      filter(systemId: string): Iterable<Placed & { gateId: string }>;
    };
  };
}
type Host = Placed &
  Parameters<typeof stationStructureFor>[1] & {
    stationId: string;
    heading: number;
    stage: string;
  };
export interface KeepClear {
  /** Changes when a station or gate comes, goes or moves. */
  readonly key: string;
  readonly blocks: (rock: { x: number; y: number; radius: number }) => boolean;
}
/** Where a system has no field rocks. The same for everybody, because ships collide with rocks: also a
 * station that only testers know of keeps its ways free. */
export function keepClear(db: KeepClearDb, systemId: string): KeepClear {
  const hosts = [
      ...(db.stationPlanHost?.by_system.filter(systemId) ?? []),
    ].filter(({ stage }) => stage !== "off"),
    gates = [...(db.transitGateStructure?.by_system.filter(systemId) ?? [])],
    giants = giantsIn(db, systemId).map(({ row }) => row);
  let stations: { host: Host; station: Station }[] | undefined;
  return {
    key: JSON.stringify([
      hosts.map((h) => [
        h.stationId,
        h.planId,
        h.planRevision,
        h.x,
        h.y,
        h.heading,
      ]),
      gates.map((g) => [g.gateId, g.x, g.y]),
      giants.map((g) => [g.id, g.x, g.y, g.radius]),
    ]),
    blocks: (rock) => {
      const room = ROCK_CLEAR_M + rock.radius;
      return (
        gates.some((g) => Math.hypot(g.x - rock.x, g.y - rock.y) < room) ||
        giants.some(
          (g) =>
            Math.hypot(g.x - rock.x, g.y - rock.y) <
            g.radius + rock.radius + GIANT_CLEAR_M,
        ) ||
        (stations ??= hosts.flatMap((host) => {
          const station = stationStructureFor(db as Db, host);
          return station ? [{ host, station }] : [];
        })).some(
          ({ host, station }) => stationDistanceM(host, rock, station) < room,
        )
      );
    },
  };
}
type Station = NonNullable<ReturnType<typeof stationStructureFor>>;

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
