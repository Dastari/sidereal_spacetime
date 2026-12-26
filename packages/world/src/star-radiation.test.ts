import { beforeEach, expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
const seen = vi.hoisted(() => ({
  pilot: true,
  ship: { shipId: "ship", x: 0, y: 0, vx: 0, vy: 0 },
  wear: vi.fn(),
}));
vi.mock("./pilot-intent-guard", () => ({ pilotHoldsHelm: () => seen.pilot }));
vi.mock("./ship-motion", () => ({ shipMotionsIn: () => [seen.ship] }));
vi.mock("./combat-damage", () => ({ wearComponent: seen.wear }));
vi.mock("./shared-world-views", () => ({ ownWorldAdmission: () => [] }));
vi.mock("./lifecycle", () => ({ authorityTick: (ctx: any) => ctx.tick }));
vi.mock("./ship-logic", () => ({
  shipPrefabBinding: () => ({
    doc: {
      mounts: [
        { id: "gun", attach: "top" },
        { id: "sofa", attach: "floor" },
        { id: "worn", attach: "face" },
      ],
    },
  }),
}));
import { stepStarRadiation } from "./star-radiation";

function table(key: string) {
  const rows = new Map<string, any>(),
    write = vi.fn((row: any) => rows.set(row[key], row));
  return {
    rows,
    write,
    insert: write,
    count: () => BigInt(rows.size),
    [key]: {
      find: (id: string) => rows.get(id),
      update: write,
      delete: (id: string) => rows.delete(id),
    },
    by_ship: { filter: () => [...rows.values()] },
  } as any;
}
function world() {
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
    shipRadiation: table("shipId"),
    shieldSector: table("key"),
    shipComponentDamage: {
      id: {
        find: (id: string) =>
          id.endsWith("worn") ? { hp: 26, maxHp: 100 } : undefined,
      },
    },
    shipPowerState: { shipId: { find: () => undefined } },
    shipRest: { shipId: { find: () => undefined, delete: () => false } },
  };
  for (let i = 0; i < 8; i++)
    db.shieldSector.rows.set(`ship|${i}`, {
      ...{ key: `ship|${i}`, shipId: "ship", sector: i, powered: true },
      ...{ chargeHp: 20, capacityHp: 100, delayMicros: 5_000_000n },
    });
  const ctx: any = {
    db,
    tick: 0n,
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
  };
  return {
    db,
    wait(seconds: number) {
      for (let i = 0; i < seconds * 20; i++) {
        ctx.tick++;
        ctx.timestamp.microsSinceUnixEpoch += 50_000n;
        stepStarRadiation(ctx);
      }
    },
    shields: () =>
      [...db.shieldSector.rows.values()].reduce((n, r) => n + r.chargeHp, 0),
  };
}
beforeEach(() => {
  seen.pilot = true;
  seen.wear.mockClear();
  seen.ship = { ...seen.ship, x: 0 };
});

test("the pilot has twenty seconds, then the shields wear, then the outside parts", () => {
  const { db, wait, shields } = world();
  seen.ship.x = 1000;
  wait(20);
  expect(db.shipRadiation.rows.size).toBe(1);
  expect(shields()).toBe(160);
  wait(3);
  expect(shields()).toBeLessThan(160);
  expect(shields()).toBeGreaterThan(0);
  expect(seen.wear).not.toHaveBeenCalled();
  wait(20);
  expect(shields()).toBe(0);
  // Neither the furniture nor a part that is worn down already.
  expect(new Set(seen.wear.mock.calls.map(([, , id]) => id))).toEqual(
    new Set(["mount:gun"]),
  );
});
test("without a connected pilot nothing happens, and a pilot who comes back has the whole time again", () => {
  const { db, wait, shields } = world();
  seen.ship.x = 1000;
  wait(15);
  seen.pilot = false;
  wait(60);
  expect([db.shipRadiation.rows.size, shields()]).toEqual([0, 160]);
  seen.pilot = true;
  wait(19);
  expect(shields()).toBe(160);
});
test("nothing is written while nobody is near a star", () => {
  const { db, wait } = world();
  seen.ship.x = 20_000;
  wait(30);
  expect(db.shipRadiation.write).not.toHaveBeenCalled();
  expect(db.shieldSector.write).not.toHaveBeenCalled();
});
