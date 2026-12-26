import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  HAND_MACHINES,
  handDesign,
  handPlace,
  type HandTurns,
} from "./hand-machines";
import { stationStructure, stationToWing } from "./station-structure";

test("every small machine stands in every turn where the outline showed it", () => {
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!,
    room = station.rooms.get("factory")!,
    wing = station.plan.wings.find((w) => w.id === room.wing)!,
    [x0, y0, x1, y1] = station.plan.rooms.find((r) => r.id === room.id)!.rect,
    at = { deck: room.deck, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  expect(handPlace(station, "fabricator_lg", at, 0, 5)).toHaveProperty("wrong");
  withEconomyFactors({ "setting:workshop:technology": { price: 5 } }, () => {
    const advanced = handPlace(station, "fabricator_lg", at, 0, 5);
    if ("wrong" in advanced) throw new Error(advanced.wrong);
    expect(handDesign(advanced.designId)?.layout.machines[0]).toMatchObject({
      facility: "fabricator_lg",
      size: "sm",
      technology: 5,
    });
    expect(handPlace(station, "recycler", at, 0, 5)).toHaveProperty("wrong");
  });
  for (const facility of HAND_MACHINES)
    for (const turns of [0, 1, 2, 3] as HandTurns[]) {
      const place = handPlace(station, facility, at, turns);
      if ("wrong" in place) throw new Error(place.wrong);
      // The design refuses a machine whose ports miss the belt grid.
      const { origin, layout } = handDesign(place.designId)!,
        [machine] = layout.machines,
        [x, y] = stationToWing(wing, place.at);
      expect([
        origin[0] + machine!.x,
        origin[1] + machine!.y,
        machine!.turns,
      ]).toEqual([x, y, turns]);
    }
});
