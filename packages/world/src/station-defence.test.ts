import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
import { tellShields } from "./ship-shots-told";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./shared-world-views", async (original) => ({
  ...(await original<typeof import("./shared-world-views")>()),
  spaceObserver: (ctx: any) => ({ point: ctx.point, sees: () => true }),
}));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { stationBatteries } from "@sidereal/sim/station-guns";
import { castEvaHullBeam } from "@sidereal/sim/eva";
import {
  applyStationStrike,
  isStationContact,
  ownStationCautions,
  ownStationWarnings,
  stationContacts,
  noteStationHit,
  stepStationDefence,
  visibleStationShieldImpacts,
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
      stationDelivery: table("id"),
      stationTester: table("owner"),
      stationAttacker: table("id", {
        by_ship: "shipId",
        by_station: "stationId",
      }),
      stationCaution: table("id", { by_ship: "shipId" }),
      stationBerthClaim: table("shipId"),
      ship: table("id"),
      shipWorldMotion: table("shipId"),
      activeCharacterSession: table("owner"),
      character: table("id", { by_owner: "owner" }),
      stationPower: table("stationId"),
      stationPowerDevice: table("id", byStation),
      stationPowerFault: table("id", byStation),
      stationSectionPower: table("id", byStation),
      shieldSector: table("key", { by_ship: "shipId" }),
      shieldImpact: table("key", { by_ship: "shipId" }),
      shieldImpactDue: table("key"),
      shipDisruption: table("key", { by_ship: "shipId" }),
      shipComponentDamage: table("id", { by_ship: "shipId" }),
    },
  };
  ctx.db.stationPlanHost.insert({
    stationId: "keystone",
    planId: "keystone",
    planRevision: 3,
    systemId: "sol",
    stage: "testers",
    x: 1000,
    y: 500,
    heading: 0,
  });
  ctx.db.stationTester.insert({ owner: tester, addedMicros: 0n });
  for (const [owner, id] of [
    [tester, "wren"],
    [stranger, "mule"],
  ] as const) {
    ctx.db.ship.insert({ id, owner });
    ctx.db.shipWorldMotion.insert({
      shipId: id,
      systemId: "sol",
      x: 1100,
      y: 900,
    });
    ctx.db.activeCharacterSession.insert({ owner, characterId: `on-${id}` });
    ctx.db.character.insert({ id: `on-${id}`, owner, shipId: id });
  }
  stepStationPower(ctx, "keystone");
});
const near = { x: 1100, y: 900 };
const sectors = () => ctx.db.shieldSector.iter();
const total = () =>
  sectors().reduce((sum: number, s: any) => sum + s.chargeHp, 0);
const emitter = KEYSTONE_SERVICES.equipment.find((e) => e.id === "emitter-12")!,
  /** The outer wall under it. */
  wall = [emitter.at[0], 0] as const;
const hit = (
  amount: number,
  kind = "thermal",
  at: readonly number[] = wall,
) => {
  const result = applyStationStrike(
    ctx,
    ID,
    [at[0]!, at[1]!],
    amount,
    kind,
    [0, -1],
  );
  tellShields(ctx);
  return result as { damage: number; offsetM: number };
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

  it("stops at a selected station gun after the shield, without jumping to a neighbour when the gun is gone", () => {
    const battery = stationBatteries(KEYSTONE_PLAN, KEYSTONE_SERVICES).find(
      (b) => b.arm === "turret-3",
    )!;
    const gun = battery.guns.at(-1)!;
    const entry = KEYSTONE_PLAN.outside!.find((o) => o.id === battery.arm)!.at;
    for (let i = 0; i < 100; i++)
      applyStationStrike(
        ctx,
        ID,
        [entry[0], 0],
        10000,
        "thermal",
        [0, -1],
        gun.at,
      );
    expect(broken()).toEqual([gun.mount]);
  });

  it("reaches the guns that stand on the roof behind the wall", () => {
    const { at } = KEYSTONE_PLAN.outside!.find(({ id }) => id === "turret-3")!,
      guns = KEYSTONE_SERVICES.equipment
        .filter(({ arm }) => arm === "turret-3")
        .map(({ id }) => id);
    // The laser stands nearest; then the others, though they are farther away.
    let shots = 0;
    while (broken().length < guns.length && shots++ < 600)
      hit(400, "thermal", [at[0], 0]);
    expect(broken().sort()).toEqual(guns.sort());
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

it("shows the flash of a field where the wall is, to those who know the station", () => {
  ctx.db.worldAdmission = table("characterId");
  for (const id of ["on-wren", "on-mule"])
    ctx.db.worldAdmission.insert({ characterId: id, systemId: "sol" });
  hit(400);
  const [flash, ...more] = visibleStationShieldImpacts({
    ...ctx,
    sender: tester,
    point: near,
  });
  expect(more).toEqual([]);
  expect(flash).toMatchObject({ shipId: `${ID}/${emitter.wing}` });
  // Struck from the south: it stands one offset below that wall.
  expect(flash!.localX).toBeCloseTo(wall[0]);
  expect(flash!.localY).toBeCloseTo(wall[1] - flash!.offsetM);
  expect(
    visibleStationShieldImpacts({ ...ctx, sender: stranger, point: near }),
  ).toEqual([]);
  // Nobody sees it from the other side of the system, but whoever is aboard does (#1786).
  const far = { ...ctx, sender: tester, point: { x: 9000, y: 0 } };
  expect(visibleStationShieldImpacts(far)).toEqual([]);
  ctx.db.character.id.find("on-wren").shipId = "keystone";
  expect(visibleStationShieldImpacts(far)).toHaveLength(1);
});

describe("who the station takes for an attacker", () => {
  /** It is hit for 16 s, from the first word to the mark. */
  const shoot = (ship = "wren", hitId = ID) => {
    noteStationHit(ctx, hitId, ship);
    for (let i = 0; i < 3; i++) {
      ctx.timestamp.microsSinceUnixEpoch += 5n * SECOND;
      noteStationHit(ctx, hitId, ship);
    }
  };
  const cautions = (sender: Identity) => ownStationCautions({ ...ctx, sender });
  const marks = () => ctx.db.stationAttacker.iter();
  const warnings = (sender: Identity) => ownStationWarnings({ ...ctx, sender });
  const T = 75n * SECOND;

  it("an impact cannot identify a ship beyond sight or in a different system", () => {
    for (const [systemId, x] of [
      ["sol", 9000],
      ["elsewhere", 1000],
    ]) {
      ctx.db.shipWorldMotion.shipId.update({
        shipId: "wren",
        systemId,
        x,
        y: 500,
      });
      shoot();
    }
    expect(cautions(tester)).toEqual([]);
    expect(marks()).toEqual([]);
  });
  it("says it three times, to that ship alone, before it takes it for an attacker", () => {
    const say = (seconds: number) => {
      ctx.timestamp.microsSinceUnixEpoch += BigInt(seconds) * SECOND;
      noteStationHit(ctx, ID, "wren");
      return cautions(tester)[0]!.step;
    };
    expect([say(0), say(2), say(3), say(5)]).toEqual([1, 1, 2, 3]);
    expect(marks()).toEqual([]);
    expect(cautions(stranger)).toEqual([]);
    say(5);
    expect(marks()).toEqual([
      {
        id: "keystone/wren",
        stationId: "keystone",
        shipId: "wren",
        sinceMicros: T,
        untilMicros: T + 120n * SECOND,
      },
    ]);
  });

  it("takes a ship at its berth for the station, and no other ship", () => {
    const hitMule = () => noteStationHit(ctx, "mule", "wren");
    hitMule();
    const claim = { shipId: "mule", stationId: "keystone", phase: "assigned" };
    ctx.db.stationBerthClaim.insert(claim);
    hitMule();
    expect(cautions(tester)).toEqual([]);
    ctx.db.stationBerthClaim.shipId.update({ ...claim, phase: "docked" });
    hitMule();
    expect(cautions(tester)).toMatchObject([
      { stationId: "keystone", step: 1 },
    ]);
  });

  it("forgets what it has said after five quiet minutes", () => {
    noteStationHit(ctx, ID, "wren");
    ctx.timestamp.microsSinceUnixEpoch += 299n * SECOND;
    stepStationDefence(ctx);
    expect(cautions(tester)).toHaveLength(1);
    ctx.timestamp.microsSinceUnixEpoch += SECOND;
    stepStationDefence(ctx);
    expect(cautions(tester)).toEqual([]);
  });

  it("leaves people alone who do not know the station yet", () => {
    shoot("mule");
    expect(marks()).toEqual([]);
    expect(cautions(stranger)).toEqual([]);
  });

  it("warns once per fight, and writes at most once a second", () => {
    shoot("wren");
    writes = 0;
    for (let i = 0; i < 50; i++) {
      ctx.timestamp.microsSinceUnixEpoch += SECOND / 10n;
      noteStationHit(ctx, ID, "wren");
    }
    // The mark, and when the last hit was.
    expect(writes).toBe(10);
    expect(marks()[0].sinceMicros).toBe(T);
    expect(marks()[0].untilMicros).toBe(T + 125n * SECOND);
  });

  it("shows the warning to the people of that ship only", () => {
    shoot("wren");
    expect(warnings(tester)).toEqual([
      {
        stationId: "keystone",
        shipId: "wren",
        markMicros: T,
        hostileMicros: T + 5n * SECOND,
        untilMicros: T + 120n * SECOND,
        armed: false,
      },
    ]);
    expect(warnings(stranger)).toEqual([]);
    // Staff wake a gun a minute later: the pilot is warned before it shoots.
    ctx.timestamp.microsSinceUnixEpoch += 60n * SECOND;
    const gun = (id: string, on: boolean) =>
      changeStationFault(ctx, "keystone", "off", id, !on);
    gun("gun-4-laser", true);
    expect(warnings(tester)[0]).toMatchObject({
      armed: true,
      hostileMicros: T + 65n * SECOND,
      untilMicros: T + 120n * SECOND,
    });
    // A second gun changes nothing for them.
    ctx.timestamp.microsSinceUnixEpoch += 10n * SECOND;
    gun("gun-4-cannon", true);
    expect(warnings(tester)[0]!.hostileMicros).toBe(T + 65n * SECOND);
    // Without a working computer nobody aims the guns, so they are no threat.
    const computers = ["core-1", "core-2"];
    for (const id of computers) gun(id, false);
    expect(warnings(tester)[0]!.armed).toBe(false);
    ctx.timestamp.microsSinceUnixEpoch += 10n * SECOND;
    gun(computers[0]!, true);
    expect(warnings(tester)[0]).toMatchObject({
      armed: true,
      hostileMicros: T + 85n * SECOND,
    });
  });

  it("forgets after two quiet minutes, and writes nothing until then", () => {
    shoot("wren");
    writes = 0;
    ctx.timestamp.microsSinceUnixEpoch += 119n * SECOND;
    stepStationDefence(ctx);
    expect(writes).toBe(0);
    ctx.timestamp.microsSinceUnixEpoch += SECOND;
    stepStationDefence(ctx);
    expect(marks()).toEqual([]);
    // Back from action stations once, and then silence.
    writes = 0;
    stepStationDefence(ctx);
    expect(writes).toBe(0);
  });
});
