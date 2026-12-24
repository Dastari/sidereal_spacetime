import { expect, test, vi } from "vitest";
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import type { SystemActuatorConsumption } from "@sidereal/sim/system-space";
import { shownThrottles } from "./shown-figures";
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
interface Supply {
  keeping?: boolean;
  computer?: { installed: boolean; powered: boolean };
  /** Compiled availability: zero when power or propellant is gone. */
  availability?: number;
  status?: "ready" | "dormant";
}
function rig(supply: Supply = {}) {
  const {
    keeping = true,
    computer = { installed: true, powered: true },
    availability = 1,
    status = "ready",
  } = supply;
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
  const burned = { ns: 0 };
  const actuators = flight.actuators.map((a) => ({
    ...a,
    availability: a.availability * availability,
  }));
  const step = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) {
      now += 50_000n;
      const ctx = {
        ...f.ctx(),
        timestamp: { microsSinceUnixEpoch: now },
      } as unknown as SharedPhysicsContext;
      const report = stepSharedWorld(ctx, undefined, {
        compileDirty: () => {},
        recordConsumption: (
          _tick,
          usage: readonly SystemActuatorConsumption[],
        ) => {
          for (const s of usage) {
            if (s.bodyId !== "ship1") continue;
            for (const a of s.actuators) burned.ns += a.newtonSeconds;
          }
        },
        canPilot: () => false,
        stationKeeping: (id) => (keeping && id === "ship1" ? berth : undefined),
        // ship2 is an unpiloted hull with no usable flight at all.
        definitionForShip: (id) =>
          ({
            status: id === "ship1" ? status : "ready",
            reason: "",
            stationId: "",
            deckId: "",
            mass: flight.mass,
            profile: PREFAB_FLIGHT_PROFILE,
            speed: { forward: 50, reverse: 20 },
            hull: flight.hull,
            computer:
              id === "ship1" ? computer : { installed: false, powered: false },
            envelope: flight.envelope,
            actuators: id === "ship1" ? actuators : [],
          }) as never,
      });
      expect(report.status).not.toBe("exhausted");
    }
  };
  const ship = (n = 1) => f.db.shipWorldMotion.shipId.find("ship" + n);
  const outputs = () => {
    const now = shownThrottles(f.db, "ship1");
    return [...f.db.actuatorOutput.by_ship.filter("ship1")].map((row) => ({
      throttle: now(row.actuatorId),
    }));
  };
  return { f, step, place, ship, burned, outputs };
}
const speed = (m: { vx: number; vy: number }) => Math.hypot(m.vx, m.vy);

test("a powered platform brakes through its own engines and debits the burn", () => {
  const { step, place, ship, burned, outputs } = rig();
  place(1, { x: 600231, y: 554967, vx: 0.5, vy: -20.7, omega: -2.87 });
  step(1);
  // Bounded by real thrust: one second cannot erase 20 m/s of a heavy hull.
  const early = speed(ship());
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(20.8);
  expect(burned.ns).toBeGreaterThan(0);
  expect(outputs().some((o) => o.throttle > 0)).toBe(true);
  step(120);
  expect(speed(ship())).toBeLessThan(speed({ vx: 0.5, vy: -20.7 }));
});
test("a shoved powered platform returns to its berth on its own thrust", () => {
  const { step, place, ship, burned } = rig();
  place(1, { x: 900, vx: 2 });
  step(120);
  expect(Math.hypot(ship().x - 850, ship().y)).toBeLessThan(1);
  expect(speed(ship())).toBeLessThan(0.1);
  expect(burned.ns).toBeGreaterThan(0);
});
for (const [name, supply] of [
  ["no installed computer", { computer: { installed: false, powered: false } }],
  ["an unpowered computer", { computer: { installed: true, powered: false } }],
  ["no power or propellant", { availability: 0 }],
  ["a dormant flight definition", { status: "dormant" }],
  ["no berth", { keeping: false }],
] as const)
  test(`with ${name} the platform coasts on its own inertia`, () => {
    const { step, place, ship, burned, outputs } = rig(supply as Supply);
    place(1, { x: 600231, y: 554967, vx: 0.5, vy: -20.7 });
    step(5);
    expect(ship().vx).toBeCloseTo(0.5, 6);
    expect(ship().vy).toBeCloseTo(-20.7, 6);
    expect(ship().omega).toBe(0);
    expect(burned.ns).toBe(0);
    expect(outputs().every((o) => o.throttle === 0)).toBe(true);
  });
test("station ballast resists a ram even without active guidance", () => {
  const ram = (supply: Supply) => {
    const r = rig(supply);
    r.place(2, { x: 853, y: 14, vy: -40 });
    r.step(1);
    return r;
  };
  const dead = ram({ computer: { installed: true, powered: false } });
  const free = ram({ keeping: false });
  expect(speed(free.ship())).toBeGreaterThan(1);
  expect(speed(dead.ship())).toBeGreaterThan(0);
  expect(speed(dead.ship())).toBeLessThan(1);
  expect(dead.burned.ns).toBe(0);
});
