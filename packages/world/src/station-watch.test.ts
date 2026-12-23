import { beforeEach, describe, expect, test, vi } from "vitest";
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
vi.mock("./auth", () => ({ requireGame: () => {} }));
import { damageCharacter } from "./combat-damage";
import { droneInRay, dronesNear, hitDrone, visibleDrones } from "./drones";
import { beforeStationWalk, onStationLeave } from "./station-hooks";
import { attackedPerson } from "./station-watch";
import { stationDeckId } from "@sidereal/sim/station-structure";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";

vi.mock("./station-ways", async (original) => ({
  ...(await original<object>()),
  stepStationWaysFor: () => {},
}));
// All of it: the real file brings the real doors back in through the hooks.
vi.mock("./station-power", () => ({ stepStationPower: () => {} }));
vi.mock("./armoury", () => ({ eraseTestItems: () => {} }));

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    writes: 0,
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], r);
      return r;
    },
    [primary]: {
      find: (id: string) => rows.get(id),
      update: (r: any) => {
        if (!rows.has(r[primary])) throw Error("missing");
        t.writes++;
        rows.set(r[primary], r);
      },
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          typeof v === "object" && v?.isEqual
            ? v.isEqual(r[column])
            : r[column] === v,
        ),
    };
  return t;
}
const STATION = "keystone-test";
const HALL: [number, number] = [134, 114];
const MEDICAL: [number, number] = [94, 52];
function world() {
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    characterVitals: table("characterId"),
    characterProgress: table("characterId"),
    stationPlanHost: table("stationId"),
    stationVisit: table("characterId", { by_station: "stationId" }),
    droneArena: table("arenaId"),
    droneGroup: table("id", { by_arena: "arenaId" }),
    stationDrone: table("id", { by_arena: "arenaId", by_group: "groupId" }),
    droneScore: table("id", { by_arena: "arenaId" }),
    droneBoard: table("arenaId"),
    arenaFighter: table("characterId", { by_owner: "owner" }),
    watchPerson: table("characterId", {
      by_owner: "owner",
      by_station: "stationId",
    }),
    inventoryItem: table("id", { by_character: "characterId" }),
    evaBody: table("characterId"),
    evaAirlockCycle: table("characterId"),
    input: table("characterId"),
    combatAim: table("characterId"),
    couchSeat: table("characterId"),
    station: table("shipId"),
    constructionPilotSeat: table("characterId"),
    constructionInstance: table("id"),
    tractorBeam: table("characterId"),
  };
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: "keystone",
    planRevision: 1,
    stage: "testers",
  });
  let uuid = 0;
  const ctx: any = {
    db,
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
    newUuidV4: () => ({
      toString: () =>
        (Math.imul(++uuid, 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") +
        "-0000-4000-8000-000000000000",
    }),
  };
  return {
    db,
    ctx,
    add(n: number, [x, y]: [number, number]) {
      const id = `c${n}`,
        owner = Identity.fromString(String(n).repeat(64));
      db.character.insert({
        id,
        name: `Tester ${n}`,
        owner,
        connected: true,
        shipId: STATION,
        localX: x,
        localY: y,
      });
      db.stationVisit.insert({
        characterId: id,
        owner,
        stationId: STATION,
        deck: 2,
        z: 0,
      });
    },
    as(n: number) {
      ctx.sender = Identity.fromString(String(n).repeat(64));
      return ctx;
    },
    run(ms: number, each?: () => void) {
      for (let t = 0; t < ms; t += 50) {
        ctx.timestamp = {
          microsSinceUnixEpoch: ctx.timestamp.microsSinceUnixEpoch + 50_000n,
        };
        beforeStationWalk(ctx, STATION);
        each?.();
      }
    },
  };
}
let w: ReturnType<typeof world>;
beforeEach(() => {
  w = world();
  w.add(1, HALL);
  w.run(2_000);
});
const seen = (n = 1) => visibleDrones(w.as(n)) as any[];
const stage = (n = 1) =>
  w.db.watchPerson.characterId.find(`c${n}`)?.stage ?? "";
const shoot = (damage = 5, n = 1) =>
  hitDrone(w.ctx, {
    droneId: seen()[0].id,
    characterId: `c${n}`,
    from: { x: HALL[0], y: HALL[1] },
    damage,
    distanceM: 12,
    weaponId: "rifle",
    how: "shot",
  });
const health = (n = 1) =>
  w.db.characterVitals.characterId.find(`c${n}`)?.health ?? 100;
const hurt = (by: number, whom: number, damage = 5) => {
  damageCharacter(w.ctx, `c${whom}`, damage, {
    causationId: "test",
    actorId: `c${by}`,
  });
  attackedPerson(w.ctx, `c${by}`, `c${whom}`);
};

describe("the patrol at the checkpoint", () => {
  test("two drones in the colours of the Watch, seen from the hall and not from Medical", () => {
    w.add(2, MEDICAL);
    w.run(1_000);
    expect(seen()).toHaveLength(2);
    expect(seen()[0]).toMatchObject({
      paint: "security",
      signal: "patrol",
      notice: "",
      deck: 2,
    });
    expect(seen(2)).toHaveLength(0);
  });
  test("they keep going round and leave a person alone", () => {
    const before = seen().map((d) => [d.x, d.y]);
    w.run(20_000);
    seen().forEach((d, i) =>
      expect(
        Math.hypot(d.x - before[i]![0], d.y - before[i]![1]),
      ).toBeGreaterThan(5),
    );
    expect(health()).toBe(100);
    expect(stage()).toBe("");
  });
  test("warn first, answer a second attack, stop after ten quiet seconds", () => {
    shoot();
    expect(stage()).toBe("warned");
    w.run(4_100);
    expect(seen()[0]).toMatchObject({ signal: "alarm", notice: "warned" });
    expect(health()).toBe(100);
    shoot();
    expect(stage()).toBe("answered");
    // Heal as they fire, so that the ten seconds run out before the person does.
    const heal = () => w.db.characterVitals.characterId.delete("c1");
    let aimed = false,
      wounded = false;
    w.run(6_000, () => {
      wounded ||= health() < 100;
      heal();
      if (!wounded)
        aimed ||= seen().some((d) => d.intent === "aim" && d.signal === "aim");
    });
    expect(aimed).toBe(true);
    expect(wounded).toBe(true);
    w.run(4_500, heal);
    expect(stage()).toBe("warned");
    w.run(11_000);
    expect(health()).toBe(100);
    expect(stage()).toBe("");
    expect(seen()[0].signal).toBe("patrol");
  });
  test("they never shoot somebody who is down", () => {
    shoot();
    w.run(4_100);
    shoot();
    w.db.characterVitals.insert({
      characterId: "c1",
      health: 0,
      state: "dead",
      hitSequence: 0n,
      lastHitDamage: 0,
      lastDamageMicros: 0n,
      checkpointMicros: 0n,
    });
    const shots = seen().map((d) => d.shotSequence);
    w.run(5_000);
    expect(seen().map((d) => d.shotSequence)).toEqual(shots);
    expect(stage()).toBe("");
  });
  test("a destroyed drone is replaced after a while", () => {
    const { id } = seen()[0];
    shoot(1_000);
    expect(seen().find((d) => d.id === id)).toMatchObject({
      intent: "dead",
      signal: "off",
    });
    w.run(40_000);
    expect(seen().some((d) => d.id === id)).toBe(true);
    w.run(6_000);
    expect(seen()).toHaveLength(2);
    expect(seen().every((d) => d.intent !== "dead")).toBe(true);
  });
  test("shots and blasts of players find them", () => {
    const d = seen()[0],
      from = { id: "c1", shipId: STATION, localX: d.x, localY: d.y - 6 };
    expect(droneInRay(w.ctx, from, 0, 30, 0)?.droneId).toBe(d.id);
    expect(
      dronesNear(w.ctx, { shipId: STATION, deckId: stationDeckId(STATION, 2) }),
    ).toHaveLength(2);
    expect(
      dronesNear(w.ctx, { shipId: STATION, deckId: stationDeckId(STATION, 1) }),
    ).toHaveLength(0);
  });
});

describe("people against people", () => {
  beforeEach(() => w.add(2, [136, 114]));
  test("the attacker is warned and then answered, the victim may hit back", () => {
    hurt(1, 2);
    w.run(500);
    hurt(2, 1);
    expect([stage(1), stage(2)]).toEqual(["warned", ""]);
    w.run(600);
    hurt(1, 2);
    expect([stage(1), stage(2)]).toEqual(["answered", ""]);
    const own = health(2);
    w.run(6_000);
    expect(health(1)).toBeLessThan(95);
    expect(health(2)).toBeGreaterThanOrEqual(own);
  });
  test("a fight where no patrol looks is not theirs", () => {
    w.db.character.id.update({
      ...w.db.character.id.find("c1"),
      localX: MEDICAL[0],
      localY: MEDICAL[1],
    });
    w.db.character.id.update({
      ...w.db.character.id.find("c2"),
      localX: MEDICAL[0] + 1,
      localY: MEDICAL[1],
    });
    hurt(1, 2);
    expect(stage(1)).toBe("");
  });
});

test("whoever leaves the station is forgotten, and an empty hall costs nothing", () => {
  shoot();
  onStationLeave(w.ctx, "c1", STATION);
  expect(w.db.watchPerson.iter()).toHaveLength(0);
  w.db.stationVisit.characterId.delete("c1");
  w.run(1_000);
  const count = () => [
    w.db.stationDrone.writes,
    w.db.droneArena.writes,
    w.db.watchPerson.writes,
  ];
  const writes = count();
  w.run(5_000);
  expect(count()).toEqual(writes);
});
