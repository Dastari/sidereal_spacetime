import { it, expect } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileFlightDefinition } from "@sidereal/sim/flight-definition";
import {
  prefabFlightInput,
  prefabFlightModel,
  PREFAB_FLIGHT_PROFILE,
} from "@sidereal/sim/prefab-flight";
import {
  pilotDesiredMotion,
  solveFlight,
  straightCruise,
} from "@sidereal/sim/ifcs";
import {
  flightInput,
  createAutopilot,
  cruiseSpeed,
  guidance,
} from "./autopilot";

const ship = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
it("wraps headings, finishes at rest and requests no boost in a drift", () => {
  expect(
    guidance({ ...ship, heading: Math.PI * 2 - 0.04 }, { x: 0, y: 1e4 }, 5)
      .turn,
  ).toBeGreaterThan(0);
  expect(guidance({ ...ship, vx: 5 }, { x: 0, y: 1e4 }, 5).sprint).toBe(false);
  expect(guidance({ ...ship, vy: 55 }, { x: 0, y: 2 }, 5).stage).toBe(
    "Braking",
  );
  expect(guidance(ship, ship, 5).stage).toBe("Arrived");
});
it("disarms on input, failed authority, changed ship, map edits and invalid data", () => {
  const a = createAutopilot();
  for (const [scope, relation, override] of [
    ["s", "seat", true],
    ["s", undefined, false],
    ["s", "seat2", false],
    ["t", "seat", false],
  ] as const) {
    a.set("s", { x: 100, y: 100 });
    a.toggle("s", "seat");
    expect(a.active).toBe(true);
    expect(a.step(scope, relation, ship, 5, override)).toBeUndefined();
    expect(a.active).toBe(false);
  }
  a.toggle("s", "seat");
  a.set("s", { x: NaN, y: 10 });
  expect(a.active).toBe(false);
  expect(a.waypoint).toBeUndefined();
});
it("steers a compiled Wren off axis, crosses the normal limit and brakes for arrival", () => {
  const model = prefabFlightModel(
    PREFAB_SHIPS.find((p) => p.id === "fed.s.wren")!,
    defaultPrefabComponentCatalog(),
  );
  const d = compileFlightDefinition(
    prefabFlightInput(model, (s) => s, {
      fittings: model.fittings.map((f) => ({
        id: "fit:" + f.sourceId,
        placedObjectId: f.sourceId,
        definitionId: f.definitionId,
        definitionRevision: f.definitionRevision,
        installed: true,
        powered: true,
        availability: 1,
      })),
    }),
  );
  if (d.status !== "ready") throw Error(d.reason);
  let m = { ...ship },
    peak = 0;
  const goal = { x: 900, y: -1200 },
    stages = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const cmd = guidance(m, goal, d.envelope.reverse);
    stages.add(cmd.stage);
    if (cmd.stage === "Arrived") break;
    for (let j = 0; j < 3; j++) {
      const desired = pilotDesiredMotion(
        m,
        cmd,
        straightCruise(m, cmd) ? cruiseSpeed : 30,
        12,
        1.1,
      );
      m = solveFlight(
        m,
        desired,
        d.mass,
        d.actuators,
        true,
        PREFAB_FLIGHT_PROFILE,
        d.envelope,
      ).motion;
    }
    peak = Math.max(peak, Math.hypot(m.vx, m.vy));
  }
  expect(peak).toBeGreaterThan(30);
  expect(stages.has("Aligning") && stages.has("Cruising")).toBe(true);
  expect(Math.hypot(goal.x - m.x, goal.y - m.y)).toBeLessThan(4);
  expect(stages.has("Arrived")).toBe(true);
}, 15000);

it("eases down through cruise without dropping the speed modifier at every braking sample", () => {
  const goal = { x: 0, y: 370 };
  const a = createAutopilot();
  a.set("s", goal);
  a.toggle("s", "seat");
  for (const vy of [51, 49, 46, 44]) {
    const cmd = a.step("s", "seat", { ...ship, vy }, 5.53, false)!;
    expect(cmd.sprint).toBe(true);
    expect(a.requestedSpeed).toBeGreaterThan(30);
    expect(a.requestedSpeed).toBeLessThan(44);
  }
});
it("keeps guidance through modal windows, clears held keys and yields on fresh manual input or suspension", () => {
  const pilot = createAutopilot();
  pilot.set("wren", { x: 0, y: 10000 });
  pilot.toggle("wren", "helm");
  const keys = new Set(["KeyD"]);
  function step(open: boolean, suspended = false) {
    const { interrupt } = flightInput(keys, true, false, suspended, open);
    return pilot.step("wren", "helm", ship, 5, interrupt);
  }
  expect(step(true)?.throttle).toBeGreaterThan(0);
  expect(keys.size).toBe(0);
  expect(step(false)?.throttle).toBeGreaterThan(0);
  keys.add("KeyA");
  expect(step(false)).toBeUndefined();
  expect(pilot.active).toBe(false);
  pilot.toggle("wren", "helm");
  expect(step(true, true)).toBeUndefined();
  expect(pilot.active).toBe(false);
});
