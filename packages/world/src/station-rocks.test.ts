import { Identity } from "spacetimedb";
import { expect, test, vi } from "vitest";
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { LEGACY_SYSTEM_SEED } from "@sidereal/content/shared-system";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import { joinSharedSystem } from "./shared-world";
import {
  stepSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import { fixture, owner } from "./shared-world-test-fixture";
import { stationBodies } from "./station-hull";
import { rockInStation } from "./station-rocks";

const flight = compilePrefabFlight(
  prefabById("fed.s.sentinel")!,
  defaultPrefabComponentCatalog(),
);
if (flight.status !== "ready") throw Error("Sentinel flight");
/** A hull without engines. */
const idle = {
  status: "ready",
  reason: "",
  stationId: "",
  deckId: "",
  mass: flight.mass,
  profile: PREFAB_FLIGHT_PROFILE,
  speed: { forward: 50, reverse: 20 },
  hull: flight.hull,
  computer: { installed: false, powered: false },
  envelope: flight.envelope,
  actuators: [],
};
const system = LEGACY_SYSTEM_SEED.systemId,
  far = 5000;
/** Keystone 5 km from the ship, so that only rocks are near it. */
function world(stage: string) {
  const f = fixture(),
    host = {
      stationId: "keystone",
      planId: "keystone",
      planRevision: 1,
      systemId: system,
      x: far,
      y: far,
      heading: 0,
      stage,
    };
  joinSharedSystem(f.ctx(), f.args());
  f.db.stationPlanHost = {
    by_system: { filter: (id: string) => (id === system ? [host] : []) },
  };
  f.db.stationTester = { owner: { find: () => undefined } };
  const id = LEGACY_SYSTEM_SEED.bodies.find(
      ({ kind }) => kind === "asteroid",
    )!.id,
    rocks = f.db.bodyWorldMotion.bodyId,
    { radius } = f.db.systemBody.id.find(id);
  let now = 100_000n;
  return {
    host,
    radius,
    rock: () => rocks.find(id),
    away: () => stationDistanceM(host, rocks.find(id)) - radius,
    place: (row: object) =>
      rocks.update({ ...rocks.find(id), vx: 0, vy: 0, omega: 0, ...row }),
    step(seconds: number) {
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
          fixedBodies: (id, movers) => stationBodies(f.db, id, movers),
          definitionForShip: () => idle as never,
        });
        expect(report.status).not.toBe("exhausted");
      }
    },
  };
}

test.each(["testers", "public"])(
  "a loose rock cannot drift into a station, stage %s",
  (stage) => {
    const { place, step, away, rock } = world(stage);
    // From the south against the wall of the arena, with nobody near.
    place({ x: far + 144, y: far - 12, vy: 6 });
    let least = Infinity;
    for (let i = 0; i < 80; i++) {
      step(0.05);
      least = Math.min(least, away());
    }
    expect(least).toBeGreaterThan(-0.01);
    expect(rock().vy).toBeLessThan(0);
  },
);

test("a rock under a station that is put there is pushed out at once", () => {
  const { place, step, away, rock } = world("testers");
  place({ x: far + 100, y: far + 120 });
  expect(away()).toBeLessThan(0);
  step(0.1);
  expect(away()).toBeGreaterThan(-0.01);
  expect(Math.hypot(rock().vx, rock().vy)).toBeLessThan(0.01);
});

test("a station that is switched off is in nothing's way", () => {
  const { place, step, rock } = world("off");
  place({ x: far + 144, y: far - 12, vy: 6 });
  step(4);
  expect(rock().y).toBeCloseTo(far + 12, 1);
});

test("leaves field rocks out of a station, for who may know of it", () => {
  const { host } = world("testers"),
    tester = owner,
    stranger = Identity.fromString("3".repeat(64)),
    db: any = {
      stationPlanHost: { by_system: { filter: () => [host] } },
      stationTester: {
        owner: { find: (id: Identity) => (id === tester ? {} : undefined) },
      },
    },
    rock = { x: far + 100, y: far + 100, height: 0, radius: 3 };
  const seen = rockInStation(db, tester, system);
  expect(seen(rock)).toBe(true);
  // Above the roof it would still be drawn over the station; far below not.
  expect(seen({ ...rock, height: 80 })).toBe(true);
  expect(seen({ ...rock, height: -40 })).toBe(false);
  // Beside the outer wall, touching it and not.
  expect(seen({ ...rock, x: far - 2 })).toBe(true);
  expect(seen({ ...rock, x: far - 4 })).toBe(false);
  expect(rockInStation(db, stranger, system)(rock)).toBe(false);
});
