import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "./station-furnish";
import { kioskFaults } from "./station-kiosk-rule";
import { KEYSTONE_PLAN } from "./station-plan";
import { STATION_SHOPS, stationShop } from "./station-shops";

const keystone = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };
const kiosks = STATION_SHOPS.filter((shop) => shop.kind === "kiosk");

it("places every kiosk where people wait, out of the way (#923)", () => {
  for (const shop of kiosks) {
    expect(kioskFaults(keystone, shop, STATION_SHOPS), shop.name).toEqual([]);
  }
});
it("has a kiosk for every kiosk body on the plan", () => {
  expect(
    KEYSTONE_PLAN.fixtures
      .filter((f) => f.kind === "kiosk-shop")
      .map((f) => f.id)
      .sort(),
  ).toEqual(
    kiosks
      .map((shop) => ("fixture" in shop.place ? shop.place.fixture : ""))
      .sort(),
  );
});
/** The rule finds what the owner saw: these are the places of before, and
 * one in front of the board of the berths. */
it("refuses blocked kiosk placements", () => {
  const cases: [string, string, [number, number], ...RegExp[]][] = [
    ["kiosk-2", "promw", [97, 80], /shop door/, /guide line|same/],
    ["kiosk-1", "row", [168.5, 79.2], /shop door/, /door row--paint/],
    ["kiosk-2", "wharf", [151, 134], /straight way/, /sells the same/],
    ["kiosk-9", "lobby", [140, 57], /straight way/, /guide line|straight/],
    ["kiosk-2", "wharf", [180, 133.8], /hides the board berth-board-3/],
  ];
  for (const [id, room, at, ...why] of cases) {
    const shop = stationShop(id)!,
      fixture = "fixture" in shop.place ? shop.place.fixture : "";
    const plan = {
      ...KEYSTONE_PLAN,
      fixtures: KEYSTONE_PLAN.fixtures.map((f) =>
        f.id === fixture ? { ...f, room, at } : f,
      ),
    };
    const faults = kioskFaults({ ...keystone, plan }, shop, STATION_SHOPS);
    for (const reason of why) expect(faults.join("; "), id).toMatch(reason);
  }
});
