import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { castEvaHullBeam } from "@sidereal/sim/eva";
import {
  applyStationStrike,
  isStationContact,
  stationContacts,
} from "./station-defence";
import { changeStationFault, stepStationPower } from "./station-power";

const keyOf = (v: any) => (v?.toHexString ? v.toHexString() : v);
let writes = 0;
function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    iter: () => [...rows.values()],
    insert: (r: any) => (writes++, rows.set(keyOf(r[primary]), r), r),
    [primary]: {
      find: (id: any) => rows.get(keyOf(id)),
      update: (r: any) => (writes++, rows.set(keyOf(r[primary]), r), r),
      delete: (id: any) => (writes++, rows.delete(keyOf(id))),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) => keyOf(r[column]) === keyOf(v)),
    };
  return t;
}
const [tester, stranger] = ["1", "2"].map((n) =>
  Identity.fromString(n.repeat(64)),
);
const ID = "station:keystone",
  SECOND = 1_000_000n;
let ctx: any;
beforeEach(() => {
  const byStation = { by_station: "stationId" };
  ctx = {
    timestamp: { microsSinceUnixEpoch: 60n * SECOND },
    db: {
      stationPlanHost: table("stationId", { by_system: "systemId" }),
      stationTester: table("owner"),
      stationPower: table("stationId"),
      stationPowerDevice: table("id", byStation),
      stationPowerFault: table("id", byStation),
      stationSectionPower: table("id", byStation),
      shieldSector: table("key", { by_ship: "shipId" }),
      shieldImpact: table("key", { by_ship: "shipId" }),
      shipDisruption: table("key", { by_ship: "shipId" }),
      shipComponentDamage: table("id", { by_ship: "shipId" }),
    },
  };
  ctx.db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 1,
    systemId: "sol",
    stage: "testers",
    x: 1000,
    y: 500,
    heading: 0,
  });
  ctx.db.stationTester.insert({ owner: tester, addedMicros: 0n });
  stepStationPower(ctx, "keystone");
});
const near = { x: 1100, y: 900 };
const sectors = () => ctx.db.shieldSector.iter();
const total = () =>
  sectors().reduce((sum: number, s: any) => sum + s.chargeHp, 0);
const emitter = KEYSTONE_SERVICES.equipment.find((e) => e.id === "emitter-12")!;
const hit = (amount: number, kind = "thermal", at = emitter.at) =>
  applyStationStrike(ctx, ID, [at[0], at[1]], amount, kind, [0, -1]) as {
    damage: number;
    offsetM: number;
  };
const broken = () =>
  ctx.db.stationPowerFault
    .iter()
    .filter((f: any) => f.kind === "broken")
    .map((f: any) => f.targetId);

describe("the station as a target", () => {
  it("stands in the way of a tester's shot, and not of anybody else's", () => {
    expect(stationContacts(ctx, "sol", stranger, near)).toEqual([]);
    expect(stationContacts(ctx, "sol", undefined, near)).toEqual([]);
    expect(stationContacts(ctx, "other", tester, near)).toEqual([]);
    expect(stationContacts(ctx, "sol", tester, { x: 90_000, y: 0 })).toEqual(
      [],
    );
    const [station] = stationContacts(ctx, "sol", tester, near);
    expect(isStationContact(station!.shipId)).toBe(true);
    // Straight south from 260 m north of the Wharf: it meets the outer wall.
    const beam = castEvaHullBeam(
      station!.hull,
      station!,
      [1150, 900],
      Math.PI,
      1000,
    )!;
    expect(beam.point[0]).toBeCloseTo(1150, 3);
    expect(beam.point[1] - 500).toBeGreaterThan(130);
    expect(beam.point[1] - 500).toBeLessThan(150);
  });

  it("takes a hit on the shield of that side, which fills again by itself", () => {
    const full = total();
    expect(sectors()).toHaveLength(8);
    expect(full).toBeCloseTo(4 * 6500);
    const { damage, offsetM } = hit(400);
    expect(damage).toBe(0);
    expect(offsetM).toBeGreaterThan(0);
    // Heat costs a field one and a half times the damage.
    expect(total()).toBeCloseTo(full - 600);
    expect(ctx.db.shieldImpact.iter()).toHaveLength(1);
    expect(ctx.db.shipComponentDamage.iter()).toEqual([]);
    // Nothing runs while it charges: the next hit finds it full again.
    writes = 0;
    ctx.timestamp.microsSinceUnixEpoch += 20n * SECOND;
    stepStationPower(ctx, "keystone");
    expect(writes).toBe(0);
    hit(100);
    expect(total()).toBeCloseTo(full - 150);
  });

  it("waits before it charges, as a ship's field does", () => {
    const full = total();
    hit(400);
    ctx.timestamp.microsSinceUnixEpoch += 3n * SECOND;
    hit(0.001);
    expect(total()).toBeCloseTo(full - 600, 1);
  });

  it("lets the rest through to the equipment there, and the network feels it", () => {
    let shots = 0;
    while (!broken().length && shots++ < 200) hit(400);
    expect(broken()).toEqual(["emitter-12"]);
    expect(ctx.db.shipComponentDamage.iter()).toMatchObject([
      {
        shipId: ID,
        componentId: "shield-emitter.lg",
        hp: 0,
        state: "destroyed",
      },
    ]);
    // The other sides still stand.
    expect(
      sectors().filter((s: any) => s.chargeHp === s.capacityHp).length,
    ).toBe(7);
  });

  it("has no field without its generators, and a new one starts empty", () => {
    const generators = KEYSTONE_SERVICES.equipment
      .filter((e) => e.component === "shield-generator.lg")
      .map((e) => e.id);
    for (const id of generators)
      changeStationFault(ctx, "keystone", "off", id, true);
    expect(total()).toBe(0);
    expect(hit(50).offsetM).toBe(0);
    expect(ctx.db.shipComponentDamage.iter()).toHaveLength(1);
    for (const id of generators)
      changeStationFault(ctx, "keystone", "off", id, false);
    expect(total()).toBe(0);
    ctx.timestamp.microsSinceUnixEpoch += 10n * SECOND;
    hit(0.001);
    // Four generators give 600 a second in all.
    expect(total()).toBeGreaterThan(5000);
    expect(total()).toBeLessThanOrEqual(6000);
  });

  it("does nothing to a wall with no equipment behind it", () => {
    for (const e of KEYSTONE_SERVICES.equipment)
      if (e.component === "shield-generator.lg")
        changeStationFault(ctx, "keystone", "off", e.id, true);
    expect(hit(5000, "kinetic", [138, 138])).toMatchObject({
      damage: 0,
      offsetM: 0,
    });
    expect(ctx.db.shipComponentDamage.iter()).toEqual([]);
  });
});
