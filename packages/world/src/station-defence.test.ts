import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { castEvaHullBeam } from "@sidereal/sim/eva";
import {
  applyStationStrike,
  isStationContact,
  markStationAttack,
  ownStationCautions,
  ownStationWarnings,
  stationContacts,
  stationsShotAt,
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
      stationTester: table("owner"),
      stationAttacker: table("id", {
        by_ship: "shipId",
        by_station: "stationId",
      }),
      ship: table("id"),
      activeCharacterSession: table("owner"),
      character: table("id", { by_owner: "owner" }),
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
  for (const [owner, id] of [
    [tester, "wren"],
    [stranger, "mule"],
  ] as const) {
    ctx.db.ship.insert({ id, owner });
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
const hit = (amount: number, kind = "thermal", at: readonly number[] = wall) =>
  applyStationStrike(ctx, ID, [at[0]!, at[1]!], amount, kind, [0, -1]) as {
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
  });
  expect(more).toEqual([]);
  expect(flash).toMatchObject({ shipId: `${ID}/${emitter.wing}` });
  // Struck from the south: it stands one offset below that wall.
  expect(flash!.localX).toBeCloseTo(wall[0]);
  expect(flash!.localY).toBeCloseTo(wall[1] - flash!.offsetM);
  expect(visibleStationShieldImpacts({ ...ctx, sender: stranger })).toEqual([]);
});

describe("who the station takes for an attacker", () => {
  // Open space 260 m north of the station's middle, and 5 km away.
  const far = { x: 6000, y: 500 };
  const shoot = (ship: string, from = near, hit = "") => {
    const shot = stationsShotAt(ctx, ship, "sol", from, hit);
    shot.mark();
    return shot.blocked;
  };
  const marks = () => ctx.db.stationAttacker.iter();
  const warnings = (sender: Identity) => ownStationWarnings({ ...ctx, sender });
  const T = 60n * SECOND;

  it("marks a shot near it and a hit from afar, not a miss from afar", () => {
    expect(shoot("wren", far)).toBe(false);
    expect(marks()).toEqual([]);
    shoot("wren", far, ID);
    expect(marks()).toEqual([
      {
        id: "keystone/wren",
        stationId: "keystone",
        shipId: "wren",
        sinceMicros: T,
        untilMicros: T + 120n * SECOND,
      },
    ]);
    marks().forEach((m: any) => ctx.db.stationAttacker.id.delete(m.id));
    shoot("wren", near);
    expect(marks()).toHaveLength(1);
  });

  it("only warns of the first shot that hits nobody, and marks for the second", () => {
    ctx.db.stationCaution = table("id", { by_ship: "shipId" });
    const cautions = (sender: Identity) =>
        ownStationCautions({ ...ctx, sender }),
      later = (seconds: number) =>
        (ctx.timestamp.microsSinceUnixEpoch += BigInt(seconds) * SECOND);
    // Three guns, and the trigger held a little: one stray shot.
    for (let i = 0; i < 3; i++) shoot("wren");
    later(2);
    shoot("wren");
    expect(marks()).toEqual([]);
    expect(cautions(tester)).toEqual([
      { stationId: "keystone", shipId: "wren", warnedMicros: T },
    ]);
    expect(cautions(stranger)).toEqual([]);
    // Somebody was hit, or a missile is on its way: no forgiveness.
    shoot("wren", near, "mule");
    expect(marks()).toHaveLength(1);
    ctx.db.stationAttacker.id.delete("keystone/wren");
    stationsShotAt(ctx, "wren", "sol", near, "", true).mark();
    expect(marks()).toHaveLength(1);
    ctx.db.stationAttacker.id.delete("keystone/wren");
    // A second stray shot within ten minutes counts as before.
    later(500);
    shoot("wren");
    expect(marks()).toHaveLength(1);
    // After that the ship has a clean record again.
    later(98);
    stepStationDefence(ctx);
    expect(cautions(tester)).toEqual([]);
    ctx.db.stationAttacker.id.delete("keystone/wren");
    shoot("wren");
    expect(marks()).toEqual([]);
  });

  it("does not mark before the shot has gone off", () => {
    stationsShotAt(ctx, "wren", "sol", near);
    expect(marks()).toEqual([]);
  });

  it("leaves people alone who do not know the station yet", () => {
    shoot("mule", near, ID);
    expect(marks()).toEqual([]);
  });

  it("warns once per fight, and writes at most once a second", () => {
    shoot("wren");
    writes = 0;
    for (let i = 0; i < 50; i++) {
      ctx.timestamp.microsSinceUnixEpoch += SECOND / 10n;
      shoot("wren");
    }
    expect(writes).toBe(5);
    expect(marks()[0].sinceMicros).toBe(T);
    expect(marks()[0].untilMicros).toBe(T + 125n * SECOND);
  });

  it("counts a missile that hits, wherever its ship is by then", () => {
    markStationAttack(ctx, ID, "wren");
    expect(marks()).toHaveLength(1);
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
