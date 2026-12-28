import { test, expect, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { advanceArrival, endArrival } from "./arrival-flight";
import { cruiseArrival } from "./arrival-cruise";
import { arrivalDuration, arrivalReady } from "./arrival-ready";
import { newAsteroidField, newSystemMap } from "@sidereal/content/system-map";
import { ownArrivalScenery } from "./arrival-scenery";

function flight(index = 0) {
  const sender = new Identity(BigInt(index + 1)),
    shipId = "ship" + index,
    systemId = "next",
    id = "crew" + index;
  const actor = { connected: true, owner: sender, shipId, id };
  const admission = {
    owner: sender,
    shipId,
    characterId: id,
    systemId: "start",
  };
  const drive = {
    phase: "transit",
    phaseStartedAtMicros: 100n,
    phaseDurationMicros: 10000n,
  };
  const rows = new Map();
  const station = {
    planId: "test",
    planRevision: 1,
    heading: 0,
    x: 10,
    y: 0,
    factionId: "",
    routes: ["private"],
  };
  const stations = ["public", "testers", "off", "found"].map((stage) => ({
    ...station,
    stage,
    stationId: stage,
  }));
  const rocks = Array.from({ length: 128 }, (_, i) => ({
    systemId,
    id: i === 1 ? "next:keystone-ice:1" : "rock" + i,
    x: i + 5,
    y: 0,
    height: 0,
    radius: i === 80 ? 50 : 1,
    seed: i,
    ore: "private",
  }));
  let sample: unknown;
  const db = {
    evaBody: { characterId: { find: (): unknown => undefined } },
    shipArrivalRocks: {
      shipId: {
        find: () => sample,
        delete: () => {
          sample = undefined;
        },
      },
      insert: (row: unknown) => {
        sample = row;
      },
    },
    activeCharacterSession: { owner: { find: () => ({ characterId: id }) } },
    character: {
      id: { find: () => actor },
      by_ship: { filter: () => [actor] },
    },
    worldAdmission: { characterId: { find: () => admission } },
    worldSystem: { id: { find: () => ({}) } },
    shipWorldMotion: { shipId: { find: () => ({ systemId: "start" }) } },
    shipJumpDrive: { shipId: { find: () => drive } },
    shipTransit: {
      shipId: {
        find: () => ({
          systemId: "start",
          goalX: 1000,
          goalY: 0,
          reason: "",
          ending: "",
        }),
      },
    },
    stationVisit: { characterId: { find: () => undefined } },
    stationPlanHost: {
      iter: () => stations,
      by_system: { filter: () => stations },
    },
    stationTester: { owner: { find: (): unknown => undefined } },
    transitGateStructure: { by_system: { filter: () => [] } },
    systemMapDefinition: {
      id: { find: (): { documentJson: string } | undefined => undefined },
    },
    systemBody: {
      by_system: {
        filter: () =>
          [true, false].map((charted) => ({
            charted,
            id: charted ? "sun" : "private",
            kind: "star",
            seed: 3,
            radius: 50,
            height: 0,
            appearance: "star",
            starJson: "",
            goods: "private",
          })),
      },
    },
    bodyWorldMotion: { bodyId: { find: () => ({ systemId, x: 20, y: 0 }) } },
    fieldAsteroid: {
      by_cell: {
        filter: ([, x, y]: [string, bigint, bigint]) =>
          x === 0n && y === 0n ? rocks : [],
      },
    },
    shipArrival: {
      shipId: {
        find: (key: string) => rows.get(key),
        update: vi.fn((row) => rows.set(shipId, row)),
        delete: () => rows.clear(),
      },
      insert: (row: unknown) => rows.set(shipId, row),
    },
  };
  const timestamp = { microsSinceUnixEpoch: 100n };
  const ctx = { sender, db, timestamp } as unknown as Parameters<
    typeof advanceArrival
  >[0];
  const tick = (elapsed: number) => {
    timestamp.microsSinceUnixEpoch = 100n + BigInt(elapsed);
    advanceArrival(ctx, shipId, "drive", systemId, 0, 0, drive);
    return ownArrivalScenery(ctx);
  };
  return {
    tick,
    ctx,
    timestamp,
    actor,
    admission,
    db,
    drive,
    read: () => ownArrivalScenery(ctx),
    end: () => endArrival(ctx, shipId),
  };
}

test("arrival scenery uses the same station visibility as the destination chart", () => {
  const { tick, db, read } = flight();
  const doc = newSystemMap("next");
  doc.fields = [
    {
      ...newAsteroidField("keystone-ice", 2000, 0),
      name: "Keystone ice field",
    },
  ];
  db.systemMapDefinition.id.find = () => ({
    documentJson: JSON.stringify(doc),
  });
  db.stationPlanHost.iter().find((s) => s.stage === "testers")!.planId =
    "keystone";
  tick(0);
  const region = tick(1000)[1]!.regionsJson;
  expect(region).not.toMatch(/keystone/i);
  expect(JSON.parse(region).charted).toHaveLength(1);
  db.stationTester.owner.find = () => true;
  expect(read()[1]!.regionsJson).toContain("Keystone ice field");
});

test("Only connected crew on the committed crossing receive the public scenery in stable pages", () => {
  const { tick, actor, admission, db, drive, read, end } = flight();
  expect(read()).toEqual([]);
  const first = tick(0);
  expect(first).toHaveLength(1);
  expect(first[0]?.stations.map((s) => s.id)).toEqual(["public"]);
  expect(tick(500)).toEqual(first);
  expect(db.shipArrival.shipId.update).not.toHaveBeenCalled();
  const second = tick(1000);
  expect(second[1]?.bodies.map((b) => b.id)).toEqual(["sun"]);
  const all = tick(5000);
  expect(all.slice(0, 2)).toEqual(second);
  expect(all.map((p) => p.rocks.length)).toEqual([0, 0, 32, 32, 32, 32]);
  expect(all[2]?.rocks[0]?.id).toBe("rock80");
  const ice = all.flatMap((p) => p.rocks).find((r) => r.seed === 1)!;
  expect(ice.id).toMatch(/^next:@[a-f0-9]+:1$/);
  expect(db.shipArrivalRocks.shipId.find()).toMatchObject({
    rocks: expect.arrayContaining([
      expect.objectContaining({ id: "next:keystone-ice:1" }),
    ]),
  });
  expect(
    JSON.stringify(all, (_, v) => (typeof v === "bigint" ? String(v) : v)),
  ).not.toContain("private");
  db.stationTester.owner.find = () => true;
  expect(read()[0]?.stations.map((s) => s.id)).toEqual(["public", "testers"]);
  db.stationTester.owner.find = () => undefined;
  expect(read()).toEqual(all);
  db.evaBody.characterId.find = () => true;
  expect(read()).toEqual([]);
  db.evaBody.characterId.find = () => undefined;
  db.fieldAsteroid.by_cell.filter = () => [];
  expect(read()).toEqual(all);
  actor.connected = false;
  expect(read()).toEqual([]);
  actor.connected = true;
  actor.shipId = "other";
  expect(read()).toEqual([]);
  actor.shipId = admission.shipId;
  drive.phase = "charging";
  expect(read()).toEqual([]);
  drive.phase = "transit";
  drive.phaseStartedAtMicros++;
  expect(read()).toEqual([]);
  drive.phaseStartedAtMicros--;
  expect(read()).toEqual(all);
  end();
  expect(read()).toEqual([]);
});
test("sixty simultaneous crossings stay bounded by one row per ship per stage", () => {
  const trips = Array.from({ length: 60 }, (_, i) => flight(i));
  const times = [];
  for (let page = 0; page < 6; page++) {
    if (page === 2) {
      // Same 50 ms ticks as the server, across the staggered rock page.
      let peak = 0;
      for (let tick = 1200; tick < 2000; tick += 50) {
        const from = performance.now();
        const count = trips.filter((t) => {
          const before = t.db.shipArrival.shipId.update.mock.calls.length;
          t.tick(tick);
          return t.db.shipArrival.shipId.update.mock.calls.length !== before;
        }).length;
        if (count) peak = Math.max(peak, performance.now() - from);
        expect(count).toBeLessThan(16);
      }
      console.info(
        "60 travellers, peak field sample tick including projection (ms)",
        peak,
      );
    }
    const start = performance.now();
    const results = trips.map((t) => t.tick(page * 1000));
    times.push(performance.now() - start);
    expect(results.every((rows) => rows.length === page + 1)).toBe(true);
  }
  console.info("60 travellers, projection ms by page", times);
  expect(
    trips.every((t) => t.db.shipArrival.shipId.update.mock.calls.length === 5),
  ).toBe(true);
});

test("a slow crew can extend only the final approach, never past the server maximum", () => {
  const { tick, drive, ctx, timestamp, db, actor } = flight();
  drive.phaseDurationMicros = 10_000_000n;
  tick(0);
  arrivalReady(ctx, 100n);
  expect(db.shipArrival.shipId.update).not.toHaveBeenCalled();
  tick(6_000_000);
  const approach = (
    duration = drive.phaseDurationMicros,
    left = 1_450_000n,
  ) => {
    timestamp.microsSinceUnixEpoch = 100n + duration - left;
    return arrivalDuration(ctx, actor.shipId, 100n, duration);
  };
  const normal = drive.phaseDurationMicros;
  expect(approach(normal, 1_000_000n)).toBe(normal);
  expect(approach(normal, 2_000_000n)).toBe(normal);
  expect(approach()).toBe(normal + 500_000n);
  let length = normal;
  for (let i = 0; i < 20; i++) length = approach(length);
  expect(length - normal).toBe(2_000_000n);
  arrivalReady(ctx, 99n);
  expect(approach()).toBeGreaterThan(normal);
  actor.connected = false;
  arrivalReady(ctx, 100n);
  expect(approach()).toBe(normal);
  actor.connected = true;
  expect(approach()).toBeGreaterThan(normal);
  arrivalReady(ctx, 100n);
  arrivalReady(ctx, 100n);
  expect(approach()).toBe(normal);
  expect(db.shipArrival.shipId.update.mock.calls).toHaveLength(2);
});

test("a guided run pages only the final approach and drops the preview immediately on exit", () => {
  const { ctx, timestamp, read, actor } = flight();
  const row = {
    shipId: actor.shipId,
    systemId: "start",
    goalX: 1000,
    goalY: 0,
    reason: "",
    ending: "",
    speed: 200000,
  };
  const ship = { systemId: "start", x: -4_000_000, y: 0, heading: 0 };
  const run = { row, ship, ceiling: 200 } as Parameters<
    typeof cruiseArrival
  >[1];
  cruiseArrival(ctx, run);
  expect(read()).toEqual([]);
  ship.x += 1000;
  cruiseArrival(ctx, run);
  expect(read()).toHaveLength(1);
  timestamp.microsSinceUnixEpoch += 10_000_000n;
  cruiseArrival(ctx, run);
  expect(read()).toHaveLength(6);
  cruiseArrival(ctx, run, { ...run.row, reason: "Arrived" });
  expect(read()).toEqual([]);
});
