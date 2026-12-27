import {
  stationLinkOpening,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { expect, it } from "vitest";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import {
  PINNED_STATION_PLANS,
  wingToStation,
  STATION_BODY_RADIUS_M,
  stationStructure,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import {
  settleStationWalk,
  stationWaysPassages,
} from "./station-ways-passages";

for (const { plan } of PINNED_STATION_PLANS) {
  for (const stair of plan.links.filter((l) => l.kind === "stair")) {
    it(`${plan.id}: a walker can climb ${stair.id} and go back down with local collision`, () => {
      const station = stationStructure(plan.id, plan.revision)!;
      const wing = plan.wings.find((w) => w.id === stair.wing)!;
      const floors = stair.stops.map((s) => s.deck);
      const lower = Math.min(...floors),
        upper = Math.max(...floors);
      const outside = (deck: number): StationPoint => {
        const { side, a, b } = stationLinkOpening(stair, deck)!;
        const [dx, dy] = (
          { n: [0, 1], e: [1, 0], s: [0, -1], w: [-1, 0] } as const
        )[side];
        return [(a[0] + b[0]) / 2 + dx * 0.6, (a[1] + b[1]) / 2 + dy * 0.6];
      };
      const foot = outside(lower),
        top = outside(upper);
      const turn: StationPoint =
        stair.up === "w" || stair.up === "e"
          ? [top[0], foot[1]]
          : [foot[0], top[1]];
      const [sx, sy] = wingToStation(wing, foot);
      const live = {
        door: () => undefined,
        lift: () => undefined,
        gate: () => undefined,
      };
      const passages = stationWaysPassages(station, live, [], 0n);
      let at = { deck: lower, x: sx, y: sy, linkId: "", z: 0 };
      function walk(point: StationPoint) {
        const [tx, ty] = wingToStation(wing, point);
        for (let i = 0; i < 80; i++) {
          const { deck, x, y, linkId } = at;
          const frame = stationDeckFrame(
            station,
            "s",
            deck,
            passages,
            { x, y },
            linkId,
          )!;
          const start = {
            shipId: "s",
            deckId: frame.deckId,
            position: [x, y] as [number, number],
          };
          expect(
            canOccupyDeck(frame, start, STATION_BODY_RADIUS_M),
            JSON.stringify(at),
          ).toBe(true);
          const distance = Math.hypot(tx - x, ty - y);
          if (distance < 1e-6) return;
          const scale = Math.min(1, 0.24 / distance);
          const [nx, ny] = walkDeckCircle(
            frame,
            start,
            [(tx - x) * scale, (ty - y) * scale],
            STATION_BODY_RADIUS_M,
          ).position;
          at = {
            x: nx,
            y: ny,
            ...settleStationWalk(
              station,
              live,
              { deck, x: nx, y: ny },
              0n,
              linkId,
            ),
          };
        }
        throw new Error("Stopped at " + JSON.stringify(at));
      }
      walk(turn);
      walk(top);
      expect(at).toMatchObject({ deck: upper, linkId: "" });
      walk(turn);
      walk(foot);
      expect(at).toMatchObject({ deck: lower, linkId: "" });
    });
  }
}
