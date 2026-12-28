import { expect, it } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { stationDeckFrame } from "@sidereal/sim/station-walk";
import { SWEEPERS, sweeperAt } from "./station-small-life";

it("drives the lost cleaner round without a jump and through nothing", () => {
  for (const [planId, { room: id, way }] of Object.entries(SWEEPERS)) {
    const plan = STATION_PLANS.find((p) => p.id === planId)!,
      station = stationStructure(plan.id, plan.revision)!,
      room = plan.rooms.find((r) => r.id === id)!,
      wing = plan.wings.find((w) => w.id === room.wing)!,
      floor = stationDeckFrame(station, "here", room.deck, {
        doors: new Set(),
      } as never)!,
      seconds = way.reduce((sum, [, , , s]) => sum + s, 0);
    let last = sweeperAt(way, 0);
    // One round and a bit: the end meets the beginning.
    for (let s = 0; s <= seconds + 1; s += 0.05) {
      const now = sweeperAt(way, s),
        [x, y] = wingToStation(wing, [now.x, now.y]),
        turn = ((now.faceDeg - last.faceDeg + 540) % 360) - 180;
      expect(Math.hypot(now.x - last.x, now.y - last.y)).toBeLessThan(0.05);
      expect(Math.abs(turn)).toBeLessThan(9);
      expect(
        canOccupyDeck(floor, { ...floor, position: [x, y] }, 0.2),
        `${s.toFixed(2)} s`,
      ).toBe(true);
      last = now;
    }
  }
});
