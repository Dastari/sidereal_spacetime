import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationToWorld } from "@sidereal/sim/station-docking";
import {
  airlockBearings,
  stationAirlockAction,
  stationHatchCues,
} from "./station-airlock";

const station = {
  stationId: "k",
  planId: plan.id,
  planRevision: plan.revision,
  systemId: "sol",
  name: "Keystone",
  x: 1000,
  y: -400,
  heading: 0.6,
};
const ask = (input: object) =>
  stationAirlockAction({ stations: [station], suited: true, ...input })?.label;

it("offers the way out at both airlocks, on the dock deck only", () => {
  const at = (x: number, y: number, deck = 2) => ({
    here: { station, deck, x, y },
  });
  expect(ask(at(59, 21))).toBe("Go out into space");
  expect(ask(at(72, 136))).toBe("Go out into space");
  expect(ask(at(59, 26))).toBeUndefined();
  expect(ask(at(59, 21, 1))).toBeUndefined();
  expect(ask({ ...at(59, 21), suited: false })).toContain("space suit");
});

it("offers the way in to somebody who floats at the hatch", () => {
  const at = (x: number, y: number, v = 0) => {
    const [wx, wy] = stationToWorld(station, [x, y]);
    return { body: { systemId: "sol", x: wx, y: wy, vx: v, vy: 0 } };
  };
  expect(ask(at(59, 17))).toBe("Go into Keystone");
  expect(ask(at(72, 141))).toBe("Go into Keystone");
  expect(ask(at(59, 17, 5))).toContain("Slow down");
  expect(ask(at(59, 8))).toBeUndefined();
  expect(ask(at(70, 17))).toBeUndefined();
  const elsewhere = at(59, 17);
  elsewhere.body.systemId = "other";
  expect(ask(elsewhere)).toBeUndefined();
});

it("points somebody in space to the nearest airlock and to their ship", () => {
  const body = (x: number, y: number, systemId = "sol") => {
    const [wx, wy] = stationToWorld(station, [x, y]);
    return { systemId, x: wx, y: wy };
  };
  const [sx, sy] = stationToWorld(station, [95, -70]);
  const home = { name: "Bastion", x: sx, y: sy };
  const ways = (at?: ReturnType<typeof body>) =>
    airlockBearings({ stations: [station], body: at, home }).map(
      ({ label, dx, dy }) => [label, Math.round(Math.hypot(dx, dy))],
    );
  // At the ship only the station shows, half way both, at the hatch only the ship.
  expect(ways(body(87, -68))).toEqual([["Keystone", 92]]);
  expect(ways(body(75, -25))).toEqual([
    ["Keystone", 48],
    ["Bastion", 49],
  ]);
  expect(ways(body(59, 17))).toEqual([["Bastion", 94]]);
  // North of the hull the way in is the Wharf's.
  expect(ways(body(72, 160))[0]).toEqual(["Keystone", 22]);
  expect(ways(body(75, -25, "elsewhere"))).toEqual([["Bastion", 49]]);
  expect(ways(body(75, -900))).toEqual([["Bastion", 830]]);
  expect(ways()).toEqual([]);
});

it("draws the arrows of a hatch in the frame of the ship in view", () => {
  const [x, y] = stationToWorld(station, [59, 10]),
    reference = { x: 900, y: -500, heading: 2.2 };
  const [cue, ...more] = stationHatchCues(
    [station],
    { systemId: "sol", x, y },
    reference as never,
  );
  expect(more).toEqual([]);
  const turn = (a: number, b: number): [number, number] => [
    a * Math.cos(2.2) - b * Math.sin(2.2),
    a * Math.sin(2.2) + b * Math.cos(2.2),
  ];
  const [hx, hy] = turn(cue!.x, cue!.y),
    [wx, wy] = stationToWorld(station, [59, 20]);
  expect(hx + 900).toBeCloseTo(wx, 6);
  expect(hy - 500).toBeCloseTo(wy, 6);
  // Out of the hull is south in the plan.
  const [nx, ny] = turn(cue!.nx, cue!.ny);
  expect([nx, ny]).toEqual([
    expect.closeTo(Math.sin(station.heading), 6),
    expect.closeTo(-Math.cos(station.heading), 6),
  ]);
});
