import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
const strikes: { victim: string; amount: number; kind: string }[] = [];
vi.mock("./ship-strike", async (original) => ({
  ...(await original<typeof import("./ship-strike")>()),
  applyShipStrike: (
    _: unknown,
    __: string,
    victim: string,
    ___: unknown,
    amount: number,
    kind: string,
  ) => (
    strikes.push({ victim, amount, kind }),
    { damage: amount, offsetM: 0, structural: 0, cell: undefined }
  ),
}));
vi.mock("./combat-damage", async (original) => ({
  ...(await original<typeof import("./combat-damage")>()),
  isShipDestroyed: () => false,
}));
// Loaded apart: the modules behind it lead back to the one under test.
vi.mock("./ship-logic", () => ({
  shipPrefabBinding: () => WREN,
}));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabEvaModel } from "@sidereal/sim/eva";
import {
  applyStationStrike,
  markStationAttack,
  stepStationDefence,
} from "./station-defence";
import { stepStationGuns } from "./station-guns";
import { changeStationFault } from "./station-power";

const WREN = {
  eva: prefabEvaModel(
    prefabById("fed.s.wren")!,
    defaultPrefabComponentCatalog(),
  ),
};
let writes = 0;
function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    iter: () => [...rows.values()],
    insert: (r: any) => (writes++, rows.set(r[primary], r), r),
    [primary]: {
      find: (id: any) => rows.get(id),
      update: (r: any) => (writes++, rows.set(r[primary], r), r),
      delete: (id: any) => (writes++, rows.delete(id)),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) => [...rows.values()].filter((r) => r[column] === v),
    };
  return t;
}
const SECOND = 1_000_000n,
  ID = "station:keystone",
  byStation = { by_station: "stationId" },
  byShip = { by_ship: "shipId" };
let ctx: any;
/** Ship at a point of the plan; the station stands at the origin of its system. */
const ship = (shipId: string, [x, y]: readonly [number, number]) =>
  ctx.db.shipWorldMotion.insert({
    shipId,
    systemId: "sol",
    x,
    y,
    heading: 0,
    vx: 0,
    vy: 0,
    omega: 0,
  });
beforeEach(() => {
  strikes.length = 0;
  ctx = {
    timestamp: { microsSinceUnixEpoch: 60n * SECOND },
    db: {
      stationPlanHost: table("stationId", { by_system: "systemId" }),
      stationAttacker: table("id", { ...byShip, ...byStation }),
      stationPower: table("stationId"),
      stationPowerDevice: table("id", byStation),
      stationPowerFault: table("id", byStation),
      stationSectionPower: table("id", byStation),
      shieldSector: table("key", byShip),
      shieldImpact: table("key", byShip),
      shipComponentDamage: table("id", byShip),
      shipWorldMotion: table("shipId", { by_system: "systemId" }),
      bodyWorldMotion: table("bodyId", { by_system: "systemId" }),
      shipMissileFlight: table("id", { by_system: "systemId" }),
      shipOrdnanceImpact: table("id"),
      shipWeaponCycle: table("key"),
      shipWeaponCharge: table("key"),
      shipMountActivation: table("key"),
      shipMountTrace: table("key", byShip),
      shipReserve: table("key"),
      shipAmmoSpent: table("key"),
      shipAmmoTest: table("shipId"),
      shipRailCharge: table("key"),
      shipDisruption: table("key", byShip),
      shipSystemsState: table("shipId"),
      station: table("shipId"),
      ship: table("id"),
    },
  };
  ctx.db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 1,
    systemId: "sol",
    stage: "testers",
    x: 0,
    y: 0,
    heading: 0,
  });
});
const pass = (seconds: number) => {
  // World steps, twenty a second.
  for (let i = 0; i < Math.round(seconds * 20); i++) {
    ctx.timestamp.microsSinceUnixEpoch += SECOND / 20n;
    stepStationDefence(ctx);
    stepStationGuns(ctx);
  }
};
const gunsOn = () => {
  for (const { targetId } of [...ctx.db.stationPowerFault.iter()])
    changeStationFault(ctx, "keystone", "off", targetId, false);
};
const attack = (id = "raider") => markStationAttack(ctx, ID, id);
const shotsOf = (kind: string) =>
  [...ctx.db.shipWeaponCycle.iter()].filter((c: any) => c.key.includes(kind));
// 150 m ahead of the north-east arm, clear of every lane.
const arm = KEYSTONE_PLAN.outside!.find(({ id }) => id === "turret-4")!,
  aim = (arm.rotationDeg! * Math.PI) / 180;
const ahead = (m: number): [number, number] => [
  arm.at[0] + m * Math.cos(aim),
  arm.at[1] + m * Math.sin(aim),
];

describe("station guns", () => {
  it("warn first, then shoot at the attacker with every weapon, and at nobody else", () => {
    ship("raider", ahead(150));
    // In reach as well, and to the side of the line.
    ship("trader", [arm.at[0], arm.at[1] + 80]);
    attack();
    gunsOn();
    pass(4.9);
    expect(strikes).toEqual([]);
    pass(5);
    expect(new Set(strikes.map(({ victim }) => victim))).toEqual(
      new Set(["raider"]),
    );
    expect(new Set(strikes.map(({ kind }) => kind))).toEqual(
      new Set(["thermal", "kinetic", "pdc"]),
    );
    // A large laser gives a pulse of 220 every two seconds, as on a ship, and
    // less from a battery that is far away.
    expect(
      Math.max(
        ...strikes
          .filter(({ kind }) => kind === "thermal")
          .map(({ amount }) => amount),
      ),
    ).toBeCloseTo(220);
    const [laser] = shotsOf("gun-4-laser");
    expect(laser.sequence).toBeGreaterThanOrEqual(2n);
    expect(laser.sequence).toBeLessThanOrEqual(3n);
  });

  it("hold fire while nobody has switched them on, and cost nothing in peace", () => {
    ship("raider", ahead(150));
    pass(1);
    expect(writes).toBeGreaterThan(0);
    writes = 0;
    pass(5);
    expect(writes).toBe(0);
    attack();
    pass(10);
    expect(strikes).toEqual([]);
  });

  it("stop when the station's computers are off, and when the ship is out of reach", () => {
    ship("raider", ahead(150));
    attack();
    gunsOn();
    const cores = KEYSTONE_SERVICES.equipment.filter(({ component }) =>
      component.startsWith("computer-core."),
    );
    for (const { id } of cores)
      changeStationFault(ctx, "keystone", "broken", id, true);
    pass(8);
    expect(strikes).toEqual([]);
    for (const { id } of cores)
      changeStationFault(ctx, "keystone", "broken", id, false);
    ctx.db.shipWorldMotion.shipId.update({
      ...ctx.db.shipWorldMotion.shipId.find("raider"),
      x: 9000,
    });
    pass(3);
    expect(strikes).toEqual([]);
  });

  it("warn again when the power comes back during a fight", () => {
    ship("raider", ahead(150));
    attack();
    gunsOn();
    pass(8);
    // The computers were without power; the network finds its way back just now.
    for (const id of ["core-1", "core-2"]) {
      const row = ctx.db.stationPowerDevice.id.find(`keystone/${id}`);
      ctx.db.stationPowerDevice.id.update({ ...row, supply: 0 });
    }
    pass(3);
    strikes.length = 0;
    const row = ctx.db.stationPower.stationId.find("keystone"),
      now = ctx.timestamp.microsSinceUnixEpoch;
    ctx.db.stationPower.stationId.update({ ...row, dueMicros: now });
    pass(4.9);
    expect(strikes).toEqual([]);
    pass(2);
    expect(strikes.length).toBeGreaterThan(0);
  });

  it("do not shoot through a ship that only passes", () => {
    ship("raider", ahead(150));
    ship("trader", ahead(40));
    // Every other arm looks past the trader or cannot see the raider.
    attack();
    gunsOn();
    pass(8);
    expect(strikes.every(({ victim }) => victim === "raider")).toBe(true);
    expect(shotsOf("gun-4-laser")).toEqual([]);
  });

  it("break up missiles of the attacker without detonating them", () => {
    attack();
    gunsOn();
    pass(5.1);
    const [x, y] = ahead(120);
    ctx.db.shipMissileFlight.insert({
      id: "m",
      shipId: "raider",
      mountId: "pod",
      sequence: 1n,
      systemId: "sol",
      x,
      y,
      payload: "he",
    });
    pass(0.5);
    expect(ctx.db.shipMissileFlight.iter()).toEqual([]);
    expect(ctx.db.shipOrdnanceImpact.iter()).toMatchObject([
      { payload: "intercept" },
    ]);
    expect(strikes).toEqual([]);
  });

  it("empty the magazine of their own arm, which fills again after the fight", () => {
    ship("raider", ahead(150));
    attack();
    gunsOn();
    pass(8);
    const spent = () =>
      ctx.db.shipReserve.iter().map(({ key }: { key: string }) => key);
    expect(spent()).toContain(`${ID}/gun-4-magazine`);
    ctx.db.shipWorldMotion.shipId.delete("raider");
    pass(115);
    expect(ctx.db.stationAttacker.iter()).toEqual([]);
    expect(spent()).toEqual([]);
    expect(ctx.db.stationPower.stationId.find("keystone").mode).toBe(
      "industry",
    );
  });

  it("are hit on their platform, one after the other, and a broken one is silent", () => {
    ship("raider", ahead(150));
    attack();
    gunsOn();
    const edge = ahead(4.6),
      broken = () =>
        ctx.db.stationPowerFault
          .iter()
          .filter(({ kind }: any) => kind === "broken")
          .map(({ targetId }: any) => targetId);
    for (let i = 0; i < 200 && broken().length < 4; i++)
      applyStationStrike(ctx, ID, edge, 400, "kinetic", [1, 1]);
    expect(broken().sort()).toEqual([
      "gun-4-cannon",
      "gun-4-defence",
      "gun-4-laser",
      "gun-4-magazine",
    ]);
    pass(8);
    expect(shotsOf("gun-4-")).toEqual([]);
  });
});
