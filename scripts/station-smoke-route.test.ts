import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "../packages/content/src/station-furnish";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { shopLayout } from "../packages/content/src/station-shop-layout";
import { STATION_SHOPS } from "../packages/content/src/station-shops";
import {
  stationStructure,
  wingToStation,
} from "../packages/sim/src/station-structure";
import { WAY_TO_THE_PANEL } from "./station-power-smoke";
import { roundFurniture } from "./station-smoke-route";

const station = stationStructure("keystone", 3)!;
it("walks round the seats of the Arrivals hall and straight where nothing stands", () => {
  // Two rows of seats stand at 117.7, 122.7.
  const route = roundFurniture(station, 2, [118, 126], [118, 119]);
  expect(route.length).toBeGreaterThan(1);
  expect(route.at(-1)![0]).toBeCloseTo(118, 0);
  expect(route.at(-1)![1]).toBeCloseTo(119, 0);
  expect(roundFurniture(station, 2, [128.5, 122], [128.5, 112])).toEqual([
    [128.5, 112],
  ]);
});

it("goes through a door, never through the window beside it", () => {
  const route = [
    [123.2, 129.5],
    ...roundFurniture(station, 2, [123.2, 129.5], [123.2, 121.5]),
  ] as const;
  expect(route.at(-1)![1]).toBeCloseTo(121.5, 0);
  route.forEach((b, i) => {
    const a = route[i - 1];
    if (!a || a[1] > 128 === b[1] > 128) return;
    const x = a[0] + ((128 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    expect(x).toBeGreaterThan(115.3);
    expect(x).toBeLessThan(120.7);
  });
});

it("goes down the stair to the power console, and does not stop short", () => {
  const foot = WAY_TO_THE_PANEL.findIndex(([, y]) => y === 98);
  WAY_TO_THE_PANEL.slice(1).forEach((to, i) => {
    const route = roundFurniture(
        station,
        i < foot ? 2 : 1,
        WAY_TO_THE_PANEL[i]!,
        to,
      ),
      end = route.at(-1)!;
    expect(Math.hypot(end[0] - to[0], end[1] - to[1])).toBeLessThan(0.8);
    // Straight down: a way round the stair stays on the upper deck.
    if (i === foot - 1) expect(route).toEqual([to]);
  });
});

it("leads from the till of every Keystone shop to all it shows", () => {
  const shut: string[] = [];
  for (const shop of STATION_SHOPS) {
    const layout =
        shop.planId === plan.id && !shop.closed
          ? shopLayout({ plan, furnish: KEYSTONE_FURNISH }, shop)
          : undefined,
      desk = layout?.desks.find(({ service }) => service === "shop");
    if (!layout || !desk) continue;
    const wing = plan.wings.find(({ id }) => id === layout.wing)!,
      till = wingToStation(wing, desk.at);
    // One place of each shelf: the others are beside it.
    for (const { id, at, reachM, slot } of layout.displays) {
      if (slot !== 1) continue;
      const to = wingToStation(wing, at),
        end = roundFurniture(station, layout.deck, till, to).at(-1) ?? till,
        left = Math.hypot(end[0] - to[0], end[1] - to[1]);
      if (left > reachM) shut.push(`${shop.id}: ${id} ${left.toFixed(1)} m`);
    }
  }
  expect(shut).toEqual([]);
});

it("leaves both aisles between the reactor platforms open to the switchboards", () => {
  for (const [aisle, board] of [
    [167.25, 156.5],
    [180.75, 191.5],
  ] as const) {
    const corner: [number, number] = [aisle, 121.5];
    expect(roundFurniture(station, 1, [aisle, 109], corner)).toEqual([corner]);
    const end = roundFurniture(station, 1, corner, [board, 126]).at(-1)!;
    expect(end[0]).toBeCloseTo(board, 0);
    expect(end[1]).toBeCloseTo(126, 0);
  }
});
