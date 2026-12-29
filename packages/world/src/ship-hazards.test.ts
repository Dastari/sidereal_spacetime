import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
const seen = vi.hoisted(() => ({
  pilot: true,
  ship: { shipId: "ship", x: 0, y: 0, vx: 0, vy: 0 },
  ignite: vi.fn(),
  wear: vi.fn(),
  hurt: vi.fn(),
  strikes: undefined as any,
  rocks: [] as any[],
  roll: 0,
}));
vi.mock("./ship-fire", () => ({ ignitePart: seen.ignite }));
vi.mock("./crew-radiation", () => ({
  radiationStep: () => ({ outside: vi.fn(), aboard: vi.fn(), finish: vi.fn() }),
}));
vi.mock("./eva-docking", () => ({ shipsDockedTo: () => false }));
vi.mock("./own-station", () => ({ isOwnStation: () => false }));
vi.mock("./pilot-intent-guard", () => ({ pilotHoldsHelm: () => seen.pilot }));
vi.mock("./ship-motion", () => ({ shipMotionsIn: () => [seen.ship] }));
vi.mock("./combat-damage", () => ({
  wearComponent: seen.wear,
  damageComponent: seen.hurt,
}));
vi.mock("./shared-world-views", () => ({
  ownWorldAdmission: () => [],
  visibleShipIds: () => ["ship"],
}));
vi.mock("./ship-lost", () => ({ isShipLost: () => false }));
vi.mock("./station-berths", () => ({ isShipClamped: () => false }));
vi.mock("./ship-lamps", () => ({ lampsAreOn: () => true }));
vi.mock("./ship-running-dark", () => ({ isRunningDark: () => false }));
vi.mock("./asteroid-fields", () => ({ fieldRocksAlong: () => seen.rocks }));
vi.mock("./zones", () => ({
  areaHazardsOf: () =>
    seen.strikes
      ? [
          {
            ...{ id: "field", strikes: seen.strikes },
            ...{ depth: () => 500, share: () => 1, wear: () => 0 },
          },
        ]
      : [],
}));
vi.mock("@sidereal/sim/prefab-deck-objects", () => ({
  prefabShipObjects: () => [
    { id: "mount:gun", kind: "component", attach: "top" },
  ],
  prefabComponentDefinition: () => ({ integrity: { hp: 200 } }),
}));
vi.mock("@sidereal/sim/ship-defense", () => ({
  partPoint: () => [3, 8],
  impactedMount: () => "mount:gun",
}));
vi.mock("./ship-logic", () => ({
  shipPrefabBinding: () => ({
    eva: { radiusM: 15 },
    catalog: { revision: "any" },
    doc: {
      mounts: [
        { id: "gun", attach: "top" },
        { id: "sofa", attach: "floor" },
        { id: "worn", attach: "face" },
      ],
    },
  }),
}));
import { stepShipHazards } from "./ship-hazards";

function table(key: string) {
  const rows = new Map<string, any>(),
    write = vi.fn((row: any) => rows.set(row[key], row));
  return {
    rows,
    write,
    insert: write,
    count: () => BigInt(rows.size),
    iter: () => rows.values(),
    [key]: {
      find: (id: string) => rows.get(id),
      update: write,
      delete: (id: string) => rows.delete(id),
    },
    by_ship: { filter: () => [...rows.values()] },
  } as any;
}
/** `charge` of each of the eight sides. The generators stand still in these tests. */
function world(charge = 100) {
  const db: any = {
    worldSystem: { iter: () => [{ id: "sys" }] },
    systemBody: {
      by_system: {
        filter: () => [
          { id: "sun", kind: "star", appearance: "star-yellow-r001" },
        ],
      },
    },
    bodyWorldMotion: { bodyId: { find: () => ({ x: 0, y: 0 }) } },
    shipTransit: { shipId: { find: () => undefined } },
    station: { shipId: { find: () => ({ occupantId: "pilot" }) } },
    character: table("id"),
    shipRadiation: table("shipId"),
    shipLightning: table("shipId"),
    shipDisruption: table("key"),
    shieldImpact: table("key"),
    shieldImpactDue: table("key"),
    shipMountActivation: { by_ship: { filter: () => [] } },
    shieldSector: table("key"),
    shipComponentDamage: {
      id: {
        find: (id: string) =>
          id.endsWith("worn") ? { hp: 25, maxHp: 100 } : undefined,
      },
    },
    shipPowerState: { shipId: { find: () => undefined } },
    shipRest: { shipId: { find: () => undefined, delete: () => false } },
  };
  for (let i = 0; i < 8; i++)
    db.shieldSector.rows.set(`ship|${i}`, {
      ...{ key: `ship|${i}`, shipId: "ship", sector: i, powered: true },
      ...{ chargeHp: charge, capacityHp: charge, delayMicros: 5_000_000n },
    });
  const ctx: any = {
    db,
    random: () => seen.roll,
    // Not on a full second: late steps must not meet the right moments by luck.
    timestamp: { microsSinceUnixEpoch: 1_000_050_000n },
  };
  return {
    db,
    wait(seconds: number, stepMs = 50) {
      for (let i = 0; i < (seconds * 1000) / stepMs; i++) {
        const previous = ctx.timestamp.microsSinceUnixEpoch;
        ctx.timestamp.microsSinceUnixEpoch += BigInt(stepMs * 1000);
        stepShipHazards(ctx, previous);
      }
    },
    shields: () =>
      [...db.shieldSector.rows.values()].reduce((n, r) => n + r.chargeHp, 0),
  };
}
beforeEach(() => {
  seen.pilot = true;
  seen.wear.mockClear();
  seen.hurt.mockClear();
  Object.assign(seen, { strikes: undefined, rocks: [], roll: 0 });
  seen.ship = { ...seen.ship, x: 0 };
});

test("the pilot has twenty seconds, then the shields wear, then the outside parts", () => {
  const { db, wait, shields } = world();
  seen.ship.x = 1000;
  wait(20);
  expect(db.shipRadiation.rows.size).toBe(1);
  expect(shields()).toBe(800);
  wait(3);
  expect(shields()).toBeLessThan(800);
  expect(shields()).toBeGreaterThan(0);
  expect(seen.wear).not.toHaveBeenCalled();
  wait(20);
  expect(shields()).toBe(0);
  // Neither the furniture nor a part that is worn down already.
  expect(new Set(seen.wear.mock.calls.map(([, , id]) => id))).toEqual(
    new Set(["mount:gun"]),
  );
});
test("an unattended ship is safe and a returning pilot gets the whole warning again", () => {
  const { db, wait, shields } = world();
  seen.ship.x = 1000;
  wait(15);
  seen.pilot = false;
  wait(60);
  expect([db.shipRadiation.rows.size, shields()]).toEqual([0, 800]);
  seen.pilot = true;
  wait(19);
  expect(shields()).toBe(800);
});
test("nothing is written while nobody is near a star", () => {
  const { db, wait } = world();
  seen.ship.x = 20_000;
  wait(30);
  expect(db.shipRadiation.write).not.toHaveBeenCalled();
  expect(db.shieldSector.write).not.toHaveBeenCalled();
});
test.each([100, 150, 200])(
  "a server that needs %i ms for a step takes as much as one in time",
  (stepMs) => {
    const loss = (ms: number) => {
      const { wait, shields } = world(400);
      seen.ship.x = 4500;
      wait(24, ms);
      const before = shields();
      wait(30, ms);
      const lost = before - shields();
      seen.ship.x = 1000;
      wait(12, ms);
      seen.wear.mockClear();
      wait(24, ms);
      return [lost, seen.wear.mock.calls.length];
    };
    const [lost, worn] = loss(50);
    expect(lost).toBeGreaterThan(100);
    expect(worn).toBe(6);
    const late = loss(stepMs);
    expect(late[0]).toBeCloseTo(lost!);
    expect(late[1]).toBe(worn);
  },
);

describe("lightning", () => {
  const until = (w: ReturnType<typeof world>) => {
    seen.ship.x = 20_000;
    seen.strikes = { perMinute: 0.25, damage: 90 };
    w.wait(19);
    expect(w.db.shipLightning.rows.size).toBe(0);
    for (let i = 0; i < 100 && !w.db.shipLightning.rows.size; i++) w.wait(0.05);
  };
  test("is seen before it hits, never comes before the pilot was told, and the shield takes it", () => {
    const w = world(200);
    until(w);
    w.wait(1.4);
    expect(w.shields()).toBe(1600);
    w.wait(0.2);
    // One side, at the cost of an energy hit.
    expect(w.shields()).toBe(1600 - 90 * 1.5);
    expect(seen.hurt).not.toHaveBeenCalled();
    w.wait(20);
    expect(w.shields()).toBe(1600 - 90 * 1.5);
    // So a client knows this hit from a shot.
    const [impact] = [...w.db.shieldImpactDue.rows.values()],
      [strike] = [...w.db.shipLightning.rows.values()];
    expect(impact.activatedMicros).toBe(strike.hitMicros);
  });
  test("without a shield it hurts one outside part a little, which stands still for a while", () => {
    const w = world();
    w.db.shieldSector.rows.clear();
    until(w);
    w.wait(2);
    expect(seen.hurt.mock.calls.map((c) => c.slice(1, 4))).toEqual([
      ["ship", "mount:gun", 200 * 0.15],
    ]);
    expect(w.db.shipDisruption.rows.has("ship|gun")).toBe(true);
    expect(seen.ignite).toHaveBeenCalledWith(
      expect.anything(),
      "ship",
      "mount:gun",
      "short",
    );
  });
  test("a big rock beside the ship catches it", () => {
    const w = world();
    seen.rocks = [{ x: 20_040, y: 0, radius: 20 }];
    until(w);
    expect(w.db.shipLightning.rows.get("ship").caught).toBe(true);
    w.wait(3);
    expect(w.shields()).toBe(800);
    expect(seen.hurt).not.toHaveBeenCalled();
  });
});
