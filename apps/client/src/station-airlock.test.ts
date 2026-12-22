import { expect, it } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { stationAirlockAction } from "./station-airlock";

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
