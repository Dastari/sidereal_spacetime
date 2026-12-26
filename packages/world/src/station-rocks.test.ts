import { readFileSync } from "node:fs";
import { Identity } from "spacetimedb";
import { expect, test, vi } from "vitest";
vi.mock("./character-sight", () => ({ syncSight: () => {} }));
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { KEYSTONE_FIELD } from "@sidereal/content/mapped-fields";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import {
  fieldRocksInCell,
  fieldWorldBounds,
} from "@sidereal/sim/asteroid-fields";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { LEGACY_SYSTEM_SEED } from "@sidereal/content/shared-system";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import { joinSharedSystem } from "./shared-world";
import {
  stepSharedWorld,
  type SharedPhysicsContext,
} from "./shared-world-physics";
import { fixture, owner } from "./shared-world-test-fixture";
import { stationBodies } from "./station-hull";
import {
  nearbyFieldPhysicsBodies,
  nearbyProceduralFieldRocks,
  resolveProceduralFieldRock,
} from "./asteroid-fields";
import {
  keepClear,
  type KeepClearDb,
  ROCK_CLEAR_M,
  rockInStation,
} from "./station-rocks";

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
      planRevision: 3,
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
    // From the south against the wall of the large landing pad, with nobody near.
    place({ x: far + 20, y: far - 86, vy: 6 });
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
  expect(seen({ ...rock, x: far - 19 })).toBe(true);
  expect(seen({ ...rock, x: far - 21 })).toBe(false);
  expect(rockInStation(db, stranger, system)(rock)).toBe(false);
});

test("a field drawn over a station and a gate leaves both and every way to them free, for everybody", () => {
  const gate = { gateId: "g", systemId: system, x: 3_000, y: -2_000 },
    host = {
      ...{ stationId: "keystone", planId: "keystone", planRevision: 3 },
      ...{ systemId: system, x: 0, y: 0, heading: 0.7, stage: "testers" },
    },
    doc = {
      ...newSystemMap(system),
      fields: [
        {
          ...{ ...KEYSTONE_FIELD, x: 0, y: 0, height: 0, depth: 2 },
          ...{ innerRadius: 0, outerRadius: 4_000, arcSweepRad: 7 },
        },
      ],
    },
    row = { id: system, revision: 1n, documentJson: JSON.stringify(doc) },
    db: any = {
      systemMapDefinition: { id: { find: () => row } },
      stationPlanHost: { by_system: { filter: () => [host] } },
      transitGateStructure: { by_system: { filter: () => [gate] } },
    },
    rocks = () => {
      const all = new Map<string, { x: number; y: number; radius: number }>();
      for (let x = -4_000; x <= 4_000; x += 400)
        for (let y = -4_000; y <= 4_000; y += 400)
          for (const rock of nearbyProceduralFieldRocks(
            db,
            system,
            { x, y },
            () => false,
          ))
            all.set(rock.id, rock);
      return all;
    },
    toGate = (r: { x: number; y: number }) =>
      Math.hypot(r.x - gate.x, r.y - gate.y),
    free = rocks();
  expect(free.size).toBeGreaterThan(300);
  for (const rock of free.values()) {
    expect(stationDistanceM(host, rock) - rock.radius).toBeGreaterThan(499);
    expect(toGate(rock) - rock.radius).toBeGreaterThan(499);
  }
  // Without them the field goes on there, and a rock of it is gone for the ship as well as for the eye.
  host.stage = "off";
  gate.x = 90_000;
  const more = [...rocks()].filter(([id]) => !free.has(id));
  expect(more.length).toBeGreaterThan(20);
  const [id, rock] = more.find(([, r]) => stationDistanceM(host, r) < 300)!,
    solid = () =>
      nearbyFieldPhysicsBodies(
        db,
        system,
        [{ id: "ship", kind: "ship", x: rock.x, y: rock.y }],
        50,
      ).some((body) => body.id === id);
  expect([solid(), !!resolveProceduralFieldRock(db, system, id)]).toEqual([
    true,
    true,
  ]);
  host.stage = "public";
  expect([solid(), !!resolveProceduralFieldRock(db, system, id)]).toEqual([
    false,
    false,
  ]);
});

test("the free space round a station holds its ways and is farther than a mining laser reaches", () => {
  const host = {
      ...{ stationId: "keystone", planId: "keystone", planRevision: 3 },
      ...{ x: 0, y: 0, heading: 0 },
    },
    plan = KEYSTONE_PLAN;
  for (const [x, y] of [
    ...plan.lanes.flatMap(({ points }) => points),
    ...(plan.outside ?? []).map(({ at }) => at),
  ])
    // Room for the largest ship beside the end of its way.
    expect(stationDistanceM(host, { x, y })).toBeLessThan(ROCK_CLEAR_M - 150);
  const lasers = ["sm", "md", "lg", "xl"].flatMap((size) => {
    const tool = prefabComponentDefinition(`mining-laser.${size}`)?.tool;
    return tool?.kind === "mining" ? [tool.rangeM] : [];
  });
  expect(lasers.length).toBeGreaterThan(2);
  expect(Math.max(...lasers)).toBeLessThan(ROCK_CLEAR_M);
  for (const look of Object.values(GATE_LOOKS))
    expect(Math.max(look.reachM, look.outM)).toBeLessThan(ROCK_CLEAR_M - 150);
});

test.each(["home", "acubens"])(
  "the kept map %s loses no rock to the free space round its station and gate",
  (name) => {
    const doc = JSON.parse(
        readFileSync(
          new URL(`../../content/src/systems/${name}.json`, import.meta.url),
          "utf8",
        ),
      ) as SystemMapDocument,
      bodies = new Map(doc.bodies.map((b) => [b.id, b])),
      gates = doc.gates!.map(({ id, x, y }) => ({ gateId: id, x, y })),
      keystone = {
        ...{ stationId: "keystone", planId: "keystone", planRevision: 3 },
        ...{ x: 599_880, y: 554_185, heading: 0, stage: "public" },
      },
      { blocks } = keepClear(
        {
          stationPlanHost: {
            by_system: { filter: () => (name === "home" ? [keystone] : []) },
          },
          transitGateStructure: { by_system: { filter: () => gates } },
        } as unknown as KeepClearDb,
        doc.id,
      );
    let rocks = 0,
      gone = 0;
    for (const field of doc.fields.filter(({ procedural }) => procedural)) {
      const { minX, maxX, minY, maxY } = fieldWorldBounds(field, bodies);
      for (let x = Math.floor(minX / 400); x <= maxX / 400; x++)
        for (let y = Math.floor(minY / 400); y <= maxY / 400; y++)
          for (const rock of fieldRocksInCell(field, bodies, x, y)) {
            rocks++;
            if (blocks(rock)) gone++;
          }
    }
    expect(gates.length).toBeGreaterThan(0);
    // In front of a gate, and just out of its way.
    for (const { x, y } of gates) {
      expect(blocks({ x, y: y + ROCK_CLEAR_M, radius: 10 })).toBe(true);
      expect(blocks({ x, y: y + ROCK_CLEAR_M + 11, radius: 10 })).toBe(false);
    }
    expect(gone).toBe(0);
    expect(rocks).toBeGreaterThan(200);
  },
);
