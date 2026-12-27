import {
  DELIVERY_ROUTES,
  ROUTE_SAFETY,
  type DeliveryRoute,
} from "./shop-economy";
import type { ChitFaction } from "./currencies";
import { defineSetting, economyFactors, sumNow } from "./economy-factors";

/**
 * Jobs that a counter hands out (#716). A job is data; its rules are in `@sidereal/sim/station-jobs`.
 * Every figure is a proposal of the station team and has not been tested with many players.
 */
export interface PatrolRules {
  /** Points to fly to, one after the other. */
  points: number;
  /** How far from the middle of the station they lie (m). */
  ringM: number;
  /** A point counts this near (m), below this speed (m/s). */
  reachM: number;
  maxSpeedMs: number;
  /** Free space between a point and a rock, another station or a ship lane (m). */
  rockClearM: number;
  stationClearM: number;
  laneClearM: number;
}
export interface StationJob {
  id: string;
  /** The counter that hands it out and pays. */
  shopId: string;
  faction: ChitFaction;
  name: string;
  /** What one does for it; its sign goes by this. */
  kind: "patrol" | "escort";
  delivery?: DeliveryRoute;
  text: string;
  /** The same in a few words, for the task at the edge of the screen. */
  step: string;
  /** As the game was written; `jobWages` says what it pays now. */
  pay: { credits: number; chits: number };
  /** Time from taking one to taking the next. */
  waitMs: number;
  patrol: PatrolRules;
}
export const patrolMinutes = defineSetting({
  id: "patrol-wait",
  group: "Jobs",
  name: "Time between patrols",
  unit: "min",
  base: 15,
  min: 1,
  max: 1440,
  visible: true,
});
export const STATION_JOBS: readonly StationJob[] = [
  {
    id: "patrol-federation",
    shopId: "orion-quartermaster",
    faction: "federation",
    name: "Patrol around the station",
    kind: "patrol",
    text: "Fly to four points around the station, slow down at each one, and report back here.",
    step: "Fly past four points around the station",
    pay: { credits: 600, chits: 20 },
    get waitMs() {
      return patrolMinutes.read(economyFactors()) * 60_000;
    },
    patrol: {
      points: 4,
      ringM: 1_500,
      reachM: 200,
      maxSpeedMs: 50,
      rockClearM: 150,
      stationClearM: 600,
      laneClearM: 400,
    },
  },
];
/** These templates never appear as standing offers or in the story. Only a
 * local, recent, unclaimed loss can open one at the counter. */
export const routeJobs: readonly StationJob[] = [
  "orion-quartermaster",
  "outpost-trader",
].flatMap((shopId) =>
  (Object.keys(DELIVERY_ROUTES) as DeliveryRoute[]).flatMap((delivery) =>
    (["patrol", "escort"] as const).map((kind) => {
      const escort = kind === "escort",
        ship = DELIVERY_ROUTES[delivery].name.toLowerCase();
      const step = escort
        ? "Meet the ship and cover its approach"
        : "Check four points and report back";
      return {
        ...STATION_JOBS[0]!,
        shopId,
        delivery,
        kind,
        id: [kind, shopId, delivery].join("-"),
        name: escort
          ? "Escort the " + ship
          : "Patrol the " + delivery + " route",
        step,
        text: step,
        waitMs: 0,
        get pay() {
          return {
            credits: escort ? ROUTE_SAFETY.escort : ROUTE_SAFETY.patrol,
            chits: 0,
          };
        },
      };
    }),
  ),
);
export const stationJob = (id: string) =>
  STATION_JOBS.find((j) => j.id === id) ?? routeJobs.find((j) => j.id === id);
export const jobWages = ({ id, pay }: StationJob): StationJob["pay"] => ({
  credits: sumNow(`sum:${id}:credits`, pay.credits),
  chits: sumNow(`sum:${id}:chits`, pay.chits),
});
export const jobsAt = (shopId: string) =>
  STATION_JOBS.filter((j) => j.shopId === shopId);
