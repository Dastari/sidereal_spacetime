import {
  KEYSTONE_PLAN,
  type StationPoint,
} from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { expect, it } from "vitest";
import { roundBlocked } from "./station-round-ways";
import { stationStructure } from "./station-structure";

it("leads down Freight Street past the crates, not into them", () => {
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    ways = stationWays(KEYSTONE_PLAN),
    street = KEYSTONE_PLAN.rooms.find(({ id }) => id === "street")!,
    blocked: string[] = [];
  let seen = 0;
  for (const from of ["inspect", "exchange", "cargo", "atrium"])
    for (const to of ["inspect", "exchange", "cargo", "atrium"]) {
      const room = KEYSTONE_PLAN.rooms.find(({ id }) => id === from)!,
        [x0, y0, x1, y1] = room.rect;
      const guide =
        from !== to &&
        stationGuide(
          ways,
          {
            wing: room.wing,
            deck: room.deck,
            room: from,
            at: [(x0 + x1) / 2, (y0 + y1) / 2],
          },
          to,
        );
      for (const leg of (guide && guide.legs) || []) {
        if (leg.room !== street.id) continue;
        // The doors themselves are left out: their leaves stand in the way until somebody comes.
        for (let i = 1; i < leg.points.length; i++) {
          const [a, b] = [leg.points[i - 1]!, leg.points[i]!],
            long = Math.hypot(b[0] - a[0], b[1] - a[1]),
            cut = (t: number) =>
              [
                a[0] + ((b[0] - a[0]) * t) / long,
                a[1] + ((b[1] - a[1]) * t) / long,
              ] as StationPoint;
          if (long < 3) continue;
          seen++;
          const c = cut(1),
            d = cut(long - 1);
          if (
            roundBlocked(station, {
              party: "way",
              behindS: 0,
              everyMinutes: 0,
              deck: leg.deck,
              stops: [],
              ways: [[c, d, c]],
            })
          )
            blocked.push(`${from} > ${to}: ${a} > ${b}`);
        }
      }
    }
  expect(seen).toBeGreaterThan(4);
  expect(blocked).toEqual([]);
});
