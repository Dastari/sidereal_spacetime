import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "../packages/content/src/station-furnish";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { shopLayout } from "../packages/content/src/station-shop-layout";
import { STATION_SHOPS } from "../packages/content/src/station-shops";
import {
  STATION_BODY_RADIUS_M,
  stationDeckId,
  stationStructure,
  wingToStation,
} from "../packages/sim/src/station-structure";
import { WAY_TO_THE_PANEL } from "./station-power-smoke";
import { STARTER_CATALOG, STARTER_PREFAB } from "./native-starter-smoke";
import { walkDeckCircle } from "../packages/sim/src/construction-collision";
import { prefabEvaModel } from "../packages/sim/src/eva";
import {
  berthBoarding,
  berthPassages,
  shipToStation,
} from "../packages/sim/src/station-berth-floor";
import { fitBerth, shipDockProfile } from "../packages/sim/src/station-docking";
import { padStairs, padStand } from "../packages/sim/src/station-pad";
import { stationDeckFrame } from "../packages/sim/src/station-walk";
import { climbNear, coverStart } from "./station-cover-smoke";
import { boardingStep, roundFurniture } from "./station-smoke-route";

const station = stationStructure("keystone", 3)!;
it("must move to cover even at the edge of the Arrivals stopping tolerance", () => {
  const door = plan.doors.find(
    (d) =>
      d.deck === 2 &&
      d.kind !== "window" &&
      [d.a, d.b].includes("wharf") &&
      [d.a, d.b].includes("arrivals"),
  )!;
  const [x, y] = coverStart(door.at);
  for (const [dx, dy] of [
    [0, 0],
    [0, 0.49],
    [0, -0.49],
    [-0.3, -0.39],
    [0.3, -0.39],
  ] as const) {
    const from: [number, number] = [x + dx, y + dy];
    expect(station.roomAt(2, ...from)?.id).toBe("arrivals");
    const { spot } = climbNear(from, "test");
    const end = roundFurniture(station, 2, from, spot!.at).at(-1)!;
    expect(Math.hypot(end[0] - from[0], end[1] - from[1])).toBeGreaterThan(0.5);
  }
});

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

it("backs out of the hull and rail corner and boards through the open hatch after a missed turn", () => {
  const model = prefabEvaModel(STARTER_PREFAB, STARTER_CATALOG),
    result = fitBerth(
      plan,
      "P1",
      shipDockProfile(model, STARTER_PREFAB.sizeClass),
    );
  if (!result.ok) throw Error(result.code);
  const { fit } = result,
    door = model.entries.find((d) => d.id === fit.entryId)!,
    { foot } = padStairs(fit.pose, door, padStand(model)),
    home = shipToStation(fit.pose, door.inside),
    ships = [
      {
        ...fit,
        shipId: "wren",
        model,
        openEntries: new Set([fit.entryId]),
        open: true,
      },
    ],
    { extra } = berthPassages(plan, ships),
    frame = stationDeckFrame(station, plan.id, -1, {
      doors: new Set(),
      extra,
    })!;
  let position: [number, number] = [29.69999997720926, -7.3000001];
  const walk = (delta: [number, number]) =>
    walkDeckCircle(
      frame,
      { shipId: plan.id, deckId: stationDeckId(plan.id, -1), position },
      delta,
      STATION_BODY_RADIUS_M,
    );
  expect(walk([0.1, 0.1]).contacts).toHaveLength(2);
  for (let sample = 0; sample < 40; sample++) {
    const step = boardingStep(position, home, foot);
    // Hold the same direction for several simulation ticks between snapshots.
    for (let tick = 0; tick < 5; tick++) {
      position = walk([step[0] * 0.15, step[1] * 0.15]).position;
      if (berthBoarding(ships, position, step)) return;
    }
  }
  throw Error("never boarded from " + position.join());
});
