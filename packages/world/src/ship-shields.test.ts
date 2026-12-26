import { describe, it, expect, vi } from "vitest";
vi.mock("./shared-world-views", () => ({
  visibleShipMotion: (ctx: { contacts: string[] }) =>
    ctx.contacts.map((shipId) => ({ shipId })),
  visibleShipIds: (ctx: { contacts: string[] }) => ctx.contacts,
}));
vi.mock("./game-ship-access-authority", () => ({
  ownGameShipAccess: (ctx: { access?: string }) =>
    ctx.access ? [{ shipId: ctx.access, characterId: "pilot" }] : [],
}));
import {
  tickShipShields,
  shieldCharging,
  resolveShipStrike,
  mountDisabled,
  drainShipShields,
  loadShipShields,
  ownShipShields,
  visibleShieldImpacts,
  suspendShipShields,
} from "./ship-shields";

function table() {
  const rows = new Map<string, any>();
  const update = vi.fn((r: any) => rows.set(r.key, r));
  return {
    rows,
    insert: (r: any) => {
      expect(rows.has(r.key)).toBe(false);
      rows.set(r.key, r);
    },
    key: {
      find: (k: string) => rows.get(k),
      update,
      delete: (k: string) => rows.delete(k),
    },
    by_ship: {
      filter: (id: string) => [...rows.values()].filter((r) => r.shipId === id),
    },
  };
}
function rig() {
  const db = {
    shieldSector: table(),
    shieldImpact: table(),
    shipDisruption: table(),
    character: { id: { find: () => ({ connected: true }) } },
  };
  const ctx: any = {
    db,
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
    contacts: [],
    access: "home",
  };
  const step = (dt: number, powered = true, capacity = 800) => {
    ctx.timestamp.microsSinceUnixEpoch += BigInt(Math.round(dt * 1e6));
    tickShipShields(ctx, "home", capacity, 40, 2, powered);
  };
  const front = () => db.shieldSector.key.find("home|0");
  /** Cold start: 800 HP at 40 HP/s. */
  const charge = (shipId = "home") => {
    for (let i = 0; i < 420; i++) {
      ctx.timestamp.microsSinceUnixEpoch += 50_000n;
      tickShipShields(ctx, shipId, 800, 40, 2, true);
    }
    expect(db.shieldSector.key.find(shipId + "|0").chargeHp).toBe(100);
    db.shieldSector.key.update.mockClear();
  };
  return { ctx, db, step, front, charge };
}

describe("server shield banks", () => {
  it("stores only fitted banks, stays write-free at steady state, and survives an unsolved interval", () => {
    const { ctx, db, step, front, charge } = rig();
    step(0, false, 0);
    expect(db.shieldSector.rows.size).toBe(0);
    expect(shieldCharging(ctx, "home")).toBe(true);
    charge();
    expect(db.shieldSector.rows.size).toBe(8);
    expect(shieldCharging(ctx, "home")).toBe(false);
    step(0.05);
    expect(db.shieldSector.key.update).not.toHaveBeenCalled();
    const hit = resolveShipStrike(
      ctx,
      "home",
      [0, 7],
      40,
      "energy",
      "mount:gun",
    );
    expect(hit).toMatchObject({ physical: 0, absorbed: 40, disabled: false });
    expect(front().chargeHp).toBe(40);
    expect(db.shieldSector.key.find("home|4").chargeHp).toBe(100);
    expect(shieldCharging(ctx, "home")).toBe(false);
    step(2);
    expect(shieldCharging(ctx, "home")).toBe(true);
    expect(front().chargeHp).toBe(40);
    step(0.05);
    expect(front().chargeHp).toBe(42);
    suspendShipShields(ctx, "home");
    expect(front().powered).toBe(false);
    expect(
      resolveShipStrike(ctx, "home", [0, 7], 60, "energy", "gun").physical,
    ).toBe(60);
    step(60);
    expect(front().chargeHp).toBe(42);
    step(0.05);
    expect(front().chargeHp).toBe(44);
    step(0.05, false, 0);
    step(0.05);
    expect(front().chargeHp).toBe(0);
  });
  it("charges from empty at the generator rate on activation and after a switch-off", () => {
    const { ctx, step, front } = rig();
    step(0);
    expect(front()).toMatchObject({ powered: true, chargeHp: 0 });
    expect(shieldCharging(ctx, "home")).toBe(true);
    const hit = () =>
      resolveShipStrike(ctx, "home", [0, 7], 10, "energy", "gun");
    for (let i = 0; i < 20; i++) step(0.05);
    // One second of 40 HP/s shared by eight sectors.
    expect(front().chargeHp).toBeCloseTo(5);
    step(0.05, false);
    expect(front()).toMatchObject({ powered: false, chargeHp: 0 });
    expect(hit()).toMatchObject({ physical: 10, absorbed: 0 });
    step(60, false);
    step(0.05);
    expect(front()).toMatchObject({ powered: true, chargeHp: 0 });
    step(0.05);
    expect(front().chargeHp).toBeCloseTo(0.25);
  });
  it("loses the same on every side to radiation, and recharges after the usual wait", () => {
    const { ctx, step, front, charge } = rig();
    charge();
    expect(drainShipShields(ctx, "home", 200)).toBe(600);
    expect(front().chargeHp).toBe(75);
    expect(drainShipShields(ctx, "home", 5000)).toBe(0);
    step(1);
    expect(front().chargeHp).toBe(0);
    step(1.05);
    step(1);
    expect(front().chargeHp).toBeGreaterThan(0);
  });
  it("stands under a storm that the generators can outdo, and falls to a stronger one", () => {
    // 40 HP/s over the eight sides of 118 m².
    const recharge = 40 / 944,
      storm = (share: number) => {
        const { ctx, step, front, charge } = rig();
        charge();
        const load = { kind: "radiation", perM2S: recharge * share };
        let last = { through: 0, holds: false, failsInS: 0 };
        for (let s = 0; s < 40; s++) {
          last = loadShipShields(ctx, "home", load, 1);
          for (let i = 0; i < 20; i++) step(0.05);
        }
        return { ...last, charge: front().chargeHp, load, ctx };
      };
    const under = storm(0.8);
    expect(under).toMatchObject({ through: 0, holds: true });
    expect(under.charge).toBeCloseTo(100);
    // 800 HP lose 40 more than they get in each second.
    const over = storm(2);
    expect(over).toMatchObject({ holds: false, charge: expect.any(Number) });
    expect(over.through).toBeGreaterThan(0);
    expect(over.through).toBeLessThan(over.load.perM2S);
    // A shot stops the generators, as always.
    resolveShipStrike(under.ctx, "home", [0, 7], 1, "energy", "gun");
    expect(under.ctx.db.shieldSector.key.find("home|0").rechargePerS).toBe(0);
  });
  it("lets all of a storm through without a shield, and writes nothing for it", () => {
    const { ctx, db } = rig();
    expect(
      loadShipShields(ctx, "home", { kind: "plasma", perM2S: 0.1 }, 2),
    ).toEqual({ through: 0.2, holds: false, failsInS: 0 });
    expect(db.shieldSector.key.update).not.toHaveBeenCalled();
  });
  it("shares the grid budget across charging sectors, never uses the reserve on the opposite side", () => {
    const { ctx, db, step, front, charge } = rig();
    charge();
    expect(
      resolveShipStrike(ctx, "home", [0, 3], 100, "plasma", "a").physical,
    ).toBe(20);
    expect(front().chargeHp).toBe(0);
    resolveShipStrike(ctx, "home", [0, -3], 50, "ballistic", "a");
    step(2.05);
    expect(front().chargeHp).toBe(1);
    expect(db.shieldSector.key.find("home|4").chargeHp).toBe(63.5);
  });
  it("dissipates EMP on charge first and expires interference without touching component health", () => {
    const { ctx, db, step, charge } = rig();
    charge();
    const fire = (n: number) =>
      resolveShipStrike(ctx, "home", [0, 6], n, "emp", "mount:weapon");
    expect(fire(50)).toMatchObject({ physical: 0, disabled: false });
    expect(fire(60)).toMatchObject({ physical: 0, disabled: true });
    fire(1);
    step(2);
    expect(mountDisabled(ctx, "home", "weapon")).toBe(true);
    expect(mountDisabled(ctx, "home", "mount:weapon")).toBe(true);
    expect(mountDisabled(ctx, "guest", "weapon")).toBe(false);
    expect(mountDisabled(ctx, "home", "engine")).toBe(false);
    step(2);
    expect(mountDisabled(ctx, "home", "weapon")).toBe(false);
    expect(db.shipDisruption.rows.size).toBe(0);
  });
  it("cleans up expired feedback and disruption while the grid is invalid", () => {
    const { ctx, db, step, charge } = rig();
    charge();
    resolveShipStrike(ctx, "home", [0, 1], 60, "emp", "gun");
    expect(db.shieldImpact.rows.size).toBe(1);
    expect(db.shipDisruption.rows.size).toBe(1);
    ctx.timestamp.microsSinceUnixEpoch += 3_000_000n;
    suspendShipShields(ctx, "home");
    expect(db.shieldImpact.rows.size).toBe(0);
    expect(db.shipDisruption.rows.size).toBe(0);
    expect(ownShipShields(ctx).every((r) => !r.powered)).toBe(true);
  });
  it("exposes the arc flash only to observers, with a new sequence per simultaneous shot", () => {
    const { ctx, db, step, charge } = rig();
    charge();
    charge("other");
    const fire = (id: string) =>
      resolveShipStrike(ctx, id, [0, 5], 10, "thermal", "gun", [3, 4]);
    fire("home");
    const first = visibleShieldImpacts(ctx)[0];
    expect(first).toMatchObject({
      localX: 0.27,
      localY: 5.36,
      absorbed: 10,
      kind: "thermal",
      strength: 0.85,
    });
    fire("home");
    fire("other");
    expect(visibleShieldImpacts(ctx)).toHaveLength(1);
    expect(visibleShieldImpacts(ctx)[0].sequence).toBe(first.sequence + 1n);
    ctx.contacts = ["other", "home"];
    expect(visibleShieldImpacts(ctx)).toHaveLength(2);
    expect(ownShipShields(ctx)).toHaveLength(8);
    expect(ownShipShields(ctx)[0]).not.toHaveProperty("delayMicros");
    ctx.access = undefined;
    expect(ownShipShields(ctx)).toEqual([]);
    step(2.1);
    expect(db.shieldImpact.rows.size).toBe(1);
  });

  it("ends a tow home with a hit, even one the shield stops (#248)", () => {
    const { ctx, charge } = rig(),
      gone = vi.fn();
    ctx.db.shipTow = { shipId: { delete: gone } };
    charge();
    resolveShipStrike(ctx, "home", [0, 7], 0, "energy", "mount:gun");
    expect(gone).not.toHaveBeenCalled();
    resolveShipStrike(ctx, "home", [0, 7], 5, "energy", "mount:gun");
    expect(gone).toHaveBeenCalledWith("home");
  });
});
