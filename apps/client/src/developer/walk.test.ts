import { expect, test } from "vitest";
import { EDITABLE_PREFAB_SHIPS, SHIP_PLANS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  hasStationPlan,
  pinnedStationPlan,
} from "@sidereal/sim/station-structure";
import { shipDraftToWalk, stationDraftToWalk } from "./walk";

test("a station draft that somebody walks through never stands in for a plan of the game", () => {
  const { id, revision } = KEYSTONE_PLAN,
    draft = {
      ...KEYSTONE_PLAN,
      rooms: KEYSTONE_PLAN.rooms.map((r) =>
        r.id === "wharf" ? { ...r, name: "The Outer Wharf" } : r,
      ),
    };
  const first = stationDraftToWalk(draft, "wharf"),
    again = stationDraftToWalk(draft);
  expect(first.walk.room).toBe("The Outer Wharf");
  const shown = first.input.station!;
  expect(shown.planRevision).not.toBe(revision);
  expect(hasStationPlan(id, shown.planRevision)).toBe(true);
  expect(pinnedStationPlan(id, revision)!.plan).toBe(KEYSTONE_PLAN);
  // The renderer builds anew for each walk: the draft may have changed.
  expect(again.key).not.toBe(first.key);
  expect(again.input.station!.planRevision).not.toBe(shown.planRevision);
});

test("a ship draft that nobody could stand in says so", () => {
  const catalog = defaultPrefabComponentCatalog(),
    wren = [...EDITABLE_PREFAB_SHIPS, ...SHIP_PLANS].find(
      (p) => p.id === "fed.s.wren-plan",
    )!;
  expect(shipDraftToWalk(wren, catalog).input.construction).toBeDefined();
  expect(() =>
    shipDraftToWalk({ ...wren, volumes: [], rooms: [], edges: [] }, catalog),
  ).toThrow();
});
