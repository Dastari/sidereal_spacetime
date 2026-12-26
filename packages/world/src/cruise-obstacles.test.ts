import { Identity } from "spacetimedb";
import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { gateRadiusM } from "@sidereal/sim/jump-gate";
import { transitLookM, transitStep } from "@sidereal/sim/supercruise";
import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import { cruiseObstacles } from "./cruise-obstacles";

const owner = Identity.fromString("1".repeat(64)),
  systemId = "sys";
/** One ship at the origin, on its way north. */
function world({
  stage = "public",
  stationY = 6000,
  gateY = 1e6,
  starY = 1e9,
} = {}) {
  const host = {
      stationId: "station",
      planId: "keystone",
      planRevision: 1,
      systemId,
      x: -150,
      y: stationY,
      heading: 0,
      stage,
    },
    in_ = (rows: object[]) => ({ by_system: { filter: () => rows } });
  const db: any = {
    ship: { id: { find: () => ({ owner }) } },
    stationPlanHost: { ...in_([host]), stationId: { find: () => host } },
    stationTester: { owner: { find: () => undefined } },
    transitGateStructure: in_([
      {
        gateId: "gate",
        x: 0,
        y: gateY,
        specJson: JSON.stringify(DEFAULT_JUMP_GATE_SPEC),
      },
    ]),
    systemZone: in_([]),
    systemBody: in_([
      { id: "sun", kind: "star", appearance: "star-yellow-r001" },
    ]),
    bodyWorldMotion: { bodyId: { find: () => ({ x: 0, y: starY }) } },
    systemMapDefinition: { id: { find: () => undefined } },
  };
  const ship = { shipId: "ship", x: 0, y: 0, heading: 0 };
  return transitStep(
    ship,
    { speed: 200_000, initialHeading: 0 },
    200,
    0,
    20,
    cruiseObstacles(db, systemId, ship, 20, transitLookM(200_000, 200, 4)),
    { reverse: 4 },
  );
}

test("supercruise ends in front of a station or a gate that it reaches in this step", () => {
  const station = world();
  expect(station.reason).toBe("Traffic");
  expect(station.y).toBeGreaterThan(5000);
  expect(station.y).toBeLessThan(6000);
  const gate = world({ stationY: 1e6, gateY: 8000 });
  expect(gate).toMatchObject({ reason: "Traffic", speed: 0 });
  expect(gate.y).toBeCloseTo(8000 - gateRadiusM(undefined) - 24);
});

test("it begins to slow down 200 km before a station", () => {
  const seen = world({ stationY: 203_000 });
  expect(seen).toMatchObject({ reason: "" });
  expect(seen.speed).toBeLessThan(200_000);
  expect(world({ stationY: 240_000 }).speed).toBe(200_000);
});

test("it flies on when they are farther away, switched off or still a secret", () => {
  for (const at of [{ stationY: 1e6 }, { stage: "off" }, { stage: "testers" }])
    expect(world(at)).toMatchObject({ reason: "", y: 10_000 });
});

test("supercruise ends in front of the radiation of a star, and may begin inside it on the way out", () => {
  const ahead = world({ stationY: 1e6, starY: 12_000 });
  expect(ahead.reason).toBe("Radiation of the star");
  expect(ahead.y).toBeLessThan(6000);
  expect(world({ stationY: 1e6, starY: -2000 }).reason).toBe("");
});
