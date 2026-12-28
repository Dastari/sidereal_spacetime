import { describe, expect, it, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./shared-world-views", () => ({ visibleShipMotion: () => [] }));
vi.mock("./game-ship-access-authority", () => ({ ownGameShipAccess: vi.fn() }));
vi.mock("./ship-logic", async () => {
  const { prefabById } = await import("@sidereal/content/prefabs");
  const { defaultPrefabComponentCatalog } =
    await import("@sidereal/content/ship-prefab-catalog");
  const { prefabEvaModel } = await import("@sidereal/sim/eva");
  const catalog = defaultPrefabComponentCatalog(),
    doc = prefabById("fed.l.bastion")!;
  const binding = { doc, catalog, eva: prefabEvaModel(doc, catalog) };
  return { shipPrefabBinding: () => binding };
});
import { shieldRangePulse } from "./shield-range";
import { tickShipShields } from "./ship-shields";
import { SHIP_OPERATOR } from "./ship-operator";
import { every } from "@sidereal/content/test-every";

type Args = Parameters<typeof shieldRangePulse>[1];
function table(primary: string) {
  const rows = new Map<string, any>();
  const save = (r: any) => rows.set(r[primary], r);
  return {
    rows,
    insert: save,
    [primary]: {
      find: (k: string) => rows.get(k),
      update: save,
      delete: (k: string) => rows.delete(k),
    },
    by_ship: {
      filter: (id: string) => [...rows.values()].filter((r) => r.shipId === id),
    },
  } as any;
}
function rig(charged = true) {
  const owner = { isEqual: (o: unknown) => o === owner };
  // Deliberately no damage, magazine, projectile or defense tables. Touching
  // one of those from a test pulse throws.
  const db = {
    shieldSector: table("key"),
    shieldImpact: table("key"),
    shieldImpactDue: table("key"),
    shipDisruption: table("key"),
    shipOperatorOperation: table("operationId"),
    character: {
      id: { find: () => ({ id: "pilot", shipId: "bastion", owner }) },
    },
    ship: { id: { find: () => ({ owner }) } },
    gameShipAccess: { shipId: { find: () => ({ characterId: "pilot" }) } },
  };
  const ctx: any = {
    db,
    sender: { toHexString: () => SHIP_OPERATOR },
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
  };
  // A refitted LG generator: 812.5 HP per sector, 150 HP/s, 6 s delay.
  const tick = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 20); i++) {
      ctx.timestamp.microsSinceUnixEpoch += 50_000n;
      tickShipShields(ctx, "bastion", 6500, 150, 6, true);
    }
  };
  tick(charged ? 45 : 0.05);
  let n = 0;
  const pulse = (args: Partial<Args> = {}) => {
    const operationId = args.operationId ?? "range-test-" + ++n;
    shieldRangePulse(ctx, {
      operationId,
      characterId: "pilot",
      shipId: "bastion",
      sector: 0,
      weapons: ["autocannon.md"],
      compare: true,
      ...args,
    });
    return JSON.parse(
      db.shipOperatorOperation.rows.get(operationId).summaryJson,
    );
  };
  const bank = (sector = 0) => db.shieldSector.rows.get("bastion|" + sector);
  return { ctx, db, tick, pulse, bank };
}

describe("shield test range", () => {
  it("compares weapons from an equal charge with live rules and leaves the bank as it was", () => {
    const { pulse, bank, db } = rig();
    const before = bank();
    const weapons = [
      "autocannon.md",
      "laser-cannon.md",
      "plasma-turret.md",
      "railgun.lg",
      "flak-cannon.md",
      "missile-pod.md:he",
      "missile-pod.md:emp",
      "missile-pod.md:cluster",
    ];
    const summary = pulse({ weapons });
    expect(summary.capacityHp).toBe(812.5);
    const by = Object.fromEntries(
      summary.pulses.map((p: any) => [p.weapon, p]),
    );
    for (const p of summary.pulses) {
      expect(p.beforeHp).toBe(812.5);
      expect(p.beforeHp - p.afterHp).toBe(p.drainedHp);
    }
    expect(by["autocannon.md"]).toMatchObject({
      kind: "kinetic",
      damage: 104,
      drainedHp: 39,
      hullOverflow: 26,
    });
    expect(by["laser-cannon.md"]).toMatchObject({
      drainedHp: 75,
      hullOverflow: 0,
    });
    expect(by["plasma-turret.md"].drainedHp).toBe(162.5);
    expect(by["railgun.lg"]).toMatchObject({
      drainedHp: 356.25,
      hullOverflow: 237.5,
    });
    expect(by["flak-cannon.md"].kind).toBe("flak");
    expect(by["missile-pod.md:he"].drainedHp).toBe(64);
    expect(by["missile-pod.md:emp"].drainedHp).toBe(160);
    expect(by["missile-pod.md:cluster"].drainedHp).toBeCloseTo(46.08);
    expect(bank()).toEqual(before);
    expect(db.shieldImpactDue.rows.size).toBe(1);
    expect(pulse({ weapons }).pulses).toEqual(summary.pulses);
  });
  it("reaches each sector alone", () =>
    every([0, 1, 2, 3, 4, 5, 6, 7], (sector) => {
      const { pulse, bank } = rig();
      pulse({ sector, compare: false });
      for (let s = 0; s < 8; s++)
        expect(bank(s).chargeHp).toBe(s === sector ? 773.5 : 812.5);
    }));
  it("keeps cumulative drain, waits out the delay and recovers at the generator rate", () => {
    const { pulse, bank, tick } = rig();
    const { pulses } = pulse({
      weapons: Array(4).fill("laser-cannon.md"),
      compare: false,
    });
    expect(pulses.map((p: any) => p.afterHp)).toEqual([
      737.5, 662.5, 587.5, 512.5,
    ]);
    tick(5.9);
    expect(bank().chargeHp).toBe(512.5);
    tick(1.1);
    expect(bank().chargeHp).toBeCloseTo(662.5, 0);
    tick(1);
    expect(bank().chargeHp).toBe(812.5);
  });
  it("reports overflow without disrupting or damaging anything", () => {
    const { pulse, db, bank } = rig();
    const { pulses } = pulse({
      weapons: Array(6).fill("missile-pod.md:emp"),
      compare: false,
    });
    expect(pulses.at(-1)).toMatchObject({ afterHp: 0, hullOverflow: 0 });
    expect(bank().chargeHp).toBe(0);
    expect(db.shipDisruption.rows.size).toBe(0);
  });
  it("replays safely and refuses other callers, cold shields and bad requests", () => {
    const { pulse, bank, ctx } = rig();
    const operationId = "range-replay";
    pulse({ operationId, compare: false });
    const after = bank().chargeHp;
    pulse({ operationId, compare: false });
    expect(bank().chargeHp).toBe(after);
    expect(() => pulse({ operationId })).toThrow("different ship maintenance");
    expect(() => pulse({ sector: 8 })).toThrow("sector");
    expect(() => pulse({ weapons: [] })).toThrow("pulses");
    expect(() => pulse({ weapons: ["reactor.sm"] })).toThrow("Unknown");
    expect(() => pulse({ weapons: ["autocannon.md:emp"] })).toThrow("payload");
    expect(() => pulse({ shipId: "other" })).toThrow("owned ship");
    expect(bank().chargeHp).toBe(after);
    ctx.sender = { toHexString: () => "player" };
    expect(() => pulse()).toThrow("operator required");
    expect(() => rig(false).pulse()).toThrow("no charge");
  });
});
