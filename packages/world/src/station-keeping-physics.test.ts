import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", () => ({ SenderError: class extends Error {} }));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { joinSharedSystem } from "./shared-world";
import {
  stepSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import { fixture, other } from "./shared-world-test-fixture";

const berth = { x: 850, y: 0, heading: 0 };
const catalog = defaultPrefabComponentCatalog();
const flight = compilePrefabFlight(prefabById("fed.s.sentinel")!, catalog);
if (flight.status !== "ready") throw Error("Sentinel flight");
function rig(keeping = true) {
  const f = fixture();
  joinSharedSystem(f.ctx(), f.args());
  joinSharedSystem(f.ctx(2, other), f.args(2));
  const place = (n: number, row: object) =>
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship" + n),
      vx: 0,
      vy: 0,
      omega: 0,
      heading: 0,
      ...row,
    });
  place(1, berth);
  place(2, { x: 850, y: 400 });
  let now = 100_000n;
  const step = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) {
      now += 50_000n;
      const ctx = {
        ...f.ctx(),
        timestamp: { microsSinceUnixEpoch: now },
      } as unknown as SharedPhysicsContext;
      const report = stepSharedWorld(ctx, undefined, {
        compileDirty: () => {},
        recordConsumption: () => {},
        canPilot: () => false,
        stationKeeping: (id) => (keeping && id === "ship1" ? berth : undefined),
        // Both hulls have no usable power, the state the live platform was in.
        definitionForShip: () =>
          ({
            status: "ready",
            reason: "",
            stationId: "",
            deckId: "",
            mass: flight.mass,
            profile: PREFAB_FLIGHT_PROFILE,
            speed: { forward: 50, reverse: 20 },
            hull: flight.hull,
            computer: { installed: true, powered: false },
            envelope: flight.envelope,
            actuators: [],
          }) as never,
      });
      expect(report.status).not.toBe("exhausted");
    }
  };
  const ship = (n = 1) => f.db.shipWorldMotion.shipId.find("ship" + n);
  return { f, step, place, ship };
}

test("an unpowered drifting, spinning platform stops and persists its brake", () => {
  const { step, place, ship } = rig();
  place(1, { x: 600231, y: 554967, vx: 0.5, vy: -20.7, omega: -2.87 });
  step(30);
  expect(Math.hypot(ship().vx, ship().vy)).toBeLessThan(0.1);
  expect(Math.abs(ship().omega)).toBeLessThan(0.05);
  expect(ship().heading).toBeCloseTo(0, 1);
  expect(Math.hypot(ship().x - 600231, ship().y - 554967)).toBeLessThan(120);
});
test("a kick that ends exactly at rest is still written", () => {
  const { step, place, ship } = rig();
  place(1, { x: 600231, y: 554967, vx: 0.01 });
  step(0.05);
  expect(Math.abs(ship().vx)).toBeLessThan(1e-9);
});
test("ramming barely moves the platform and it settles back at the berth", () => {
  const ram = (keeping: boolean) => {
    const r = rig(keeping);
    r.place(2, { x: 853, y: 14, vy: -40 });
    r.step(1);
    expect(r.ship(2).vy).toBeGreaterThan(-39);
    return r;
  };
  const free = ram(false),
    kept = ram(true);
  expect(Math.hypot(free.ship().vx, free.ship().vy)).toBeGreaterThan(10);
  expect(Math.hypot(kept.ship().vx, kept.ship().vy)).toBeLessThan(1);
  kept.step(60);
  expect(Math.hypot(kept.ship().x - 850, kept.ship().y)).toBeLessThan(0.2);
  expect(Math.abs(kept.ship().omega)).toBeLessThan(0.02);
  free.step(60);
  expect(Math.hypot(free.ship().x - 850, free.ship().y)).toBeGreaterThan(500);
});
