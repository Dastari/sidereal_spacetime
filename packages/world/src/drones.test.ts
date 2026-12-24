import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { burnStep } from "@sidereal/sim/item-effects";
import { visibleActiveEffects } from "./item-effects";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { startShotEffects, stepItemEffects } from "./item-effect-steps";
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
import { anglesOf, sideOf } from "@sidereal/sim/first-shot";
import { DRONES, MAX_DRONES } from "@sidereal/sim/drones";
import {
  arenaBoard,
  clearDrones,
  droneInRay,
  hitDrone,
  leaveArena,
  nothingIsLost,
  setArenaAmmo,
  shotsAreFree,
  spawnDrones,
  stepStationDrones,
  visibleDrones,
} from "./drones";
import { releaseForDeath } from "./character-death";
import { ownStationNotices } from "./station-sight";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";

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
const READY: [number, number] = [110, 47];
const ARENA: [number, number] = [122, 48];
const MEDICAL: [number, number] = [94, 52];
type World = ReturnType<typeof world>;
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
    constructionLocation: table("characterId"),
    constructionTraversal: table("characterId"),
    constructionStairWalk: table("characterId"),
    stationDrone: table("id", { by_arena: "arenaId", by_group: "groupId" }),
    itemEffect: table("itemId"),
    itemRoll: table("itemId"),
    activeEffect: table("id", { by_target: "targetId", by_arena: "arenaId" }),
    droneScore: table("id", { by_arena: "arenaId" }),
    droneBoard: table("arenaId"),
    arenaFighter: table("characterId", { by_owner: "owner" }),
    stationNotice: table("id", { by_group: "groupId", by_owner: "owner" }),
    stationCameraFault: table("id", { by_station: "stationId" }),
    stationCameraWatch: table("id", { by_station: "stationId" }),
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
    characterStruck: table("characterId"),
    activeCharacterSession: table("owner"),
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
  const add = (n: number, [x, y]: [number, number], deck = 2) => {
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
      deck,
      z: 0,
    });
    return id;
  };
  return {
    db,
    ctx,
    add,
    as(n: number) {
      ctx.sender = Identity.fromString(String(n).repeat(64));
      return ctx;
    },
    move(n: number, [x, y]: [number, number]) {
      db.character.id.update({
        ...db.character.id.find(`c${n}`),
        localX: x,
        localY: y,
      });
    },
    /** World steps of 50 ms. */
    run(ms: number, each?: () => void) {
      for (let t = 0; t < ms; t += 50) {
        ctx.timestamp = {
          microsSinceUnixEpoch: ctx.timestamp.microsSinceUnixEpoch + 50_000n,
        };
        stepStationDrones(ctx, STATION);
        each?.();
      }
    },
  };
}
const order = {
  droneType: "trooper",
  count: 3,
  level: 1,
  behaviour: "cover",
  armourId: "none",
  fire: "full",
  returns: "never",
};
let w: World;
beforeEach(() => {
  w = world();
  w.add(1, READY);
});
const board = (n: number) => arenaBoard(w.as(n))[0];
const drones = () => w.db.stationDrone.iter();
const shoot = (droneId: string, damage: number, n = 1) => {
  const body = w.db.character.id.find(`c${n}`);
  return hitDrone(w.ctx, {
    droneId,
    characterId: body.id,
    from: { x: body.localX, y: body.localY },
    damage,
    distanceM: 12,
    weaponId: "rifle",
    how: "shot",
  });
};

describe("asking for drones", () => {
  test("needs a console room, known choices and room in the arena", () => {
    w.move(1, ARENA);
    expect(() => spawnDrones(w.as(1), order)).toThrow(/console/);
    w.move(1, READY);
    for (const wrong of [
      { droneType: "tank" },
      { behaviour: "dance" },
      { armourId: "nope" },
      { fire: "double" },
      { returns: "always" },
      { count: 0 },
      { count: MAX_DRONES + 1 },
      { level: 51 },
    ])
      expect(() => spawnDrones(w.as(1), { ...order, ...wrong })).toThrow();
    expect(drones()).toHaveLength(0);
    spawnDrones(w.as(1), { ...order, count: 18 });
    expect(() => spawnDrones(w.as(1), order)).toThrow(/Room for 2/);
    expect(drones()).toHaveLength(18);
    clearDrones(w.as(1));
    expect(drones()).toHaveLength(0);
  });
  test("armour sets of the game work as drone armour", () => {
    for (const armourId of ["none", "light", "heavy", "crew-security"])
      spawnDrones(w.as(1), { ...order, count: 1, armourId });
    const [none, light, heavy, security] = drones().map((d: any) => d.armour);
    expect(none).toBe(0);
    expect(light).toBeGreaterThan(0.1);
    expect(security).toBeGreaterThan(light);
    expect(heavy).toBeGreaterThan(security);
  });
});

describe("telling drones apart", () => {
  const numbers = () => drones().map((d: any) => d.number);
  test("they count up through a fight, and from 1 again in the next", () => {
    spawnDrones(w.as(1), order);
    spawnDrones(w.as(1), { ...order, count: 2 });
    expect(numbers()).toEqual([1, 2, 3, 4, 5]);
    shoot(drones()[1].id, 1000);
    w.run(1_000);
    expect(board(1)!.deaths).toMatchObject([{ number: 2 }]);
    clearDrones(w.as(1));
    spawnDrones(w.as(1), order);
    expect(numbers()).toEqual([1, 2, 3]);
  });
  test("match mine takes the player's own level", () => {
    spawnDrones(w.as(1), { ...order, count: 1, level: 0 });
    w.db.characterProgress.insert({ characterId: "c1", experience: 10n ** 9n });
    spawnDrones(w.as(1), { ...order, count: 1, level: 0 });
    const [first, second] = drones().map((d: any) => d.level);
    expect(first).toBe(1);
    expect(second).toBeGreaterThan(20);
    expect(second).toBeLessThanOrEqual(50);
  });
});

describe("a fight", () => {
  test("three Troopers take cover, shoot back, and fall with the numbers on the board", () => {
    w.add(2, ARENA);
    spawnDrones(w.as(1), order);
    const spawned = new Map(drones().map((d: any) => [d.id, [d.x, d.y]]));
    let shots = 0,
      hidden = 0;
    w.run(25_000, () => {
      for (const d of drones()) {
        shots = Math.max(shots, d.shotSequence);
        if (d.stance === "hide") hidden++;
        expect(d.x).toBeGreaterThan(116);
        expect(d.x).toBeLessThan(172);
        expect(d.y).toBeGreaterThan(8);
        expect(d.y).toBeLessThan(52);
      }
    });
    expect(shots).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);
    for (const d of drones()) {
      const [x, y] = spawned.get(d.id) as [number, number];
      expect(Math.hypot(d.x - x, d.y - y)).toBeGreaterThan(1);
    }
    expect(w.db.characterVitals.characterId.find("c2").health).toBeLessThan(
      100,
    );
    for (const d of drones()) while (shoot(d.id, 40, 2) > 0);
    w.run(1_000);
    const [score] = board(2)!.scores;
    expect(score).toMatchObject({ own: true, kills: 3, damage: 300 });
    expect(score!.bestDps).toBeGreaterThan(0);
    expect(board(2)!.deaths).toHaveLength(3);
    expect(board(2)!.deaths[0]).toMatchObject({
      droneType: "trooper",
      weaponId: "rifle",
      how: "shot",
    });
    w.run(6_000);
    expect(drones()).toHaveLength(0);
    expect(w.db.droneGroup.iter()).toHaveLength(0);
  });
  test("training fire never kills", () => {
    w.add(2, [140, 20]);
    spawnDrones(w.as(1), {
      ...order,
      droneType: "brute",
      count: 6,
      behaviour: "hunt",
      fire: "training",
    });
    w.run(60_000);
    expect(w.db.characterVitals.characterId.find("c2")).toMatchObject({
      state: "active",
    });
    expect(
      w.db.characterVitals.characterId.find("c2").health,
    ).toBeGreaterThanOrEqual(1);
    expect(w.db.characterVitals.characterId.find("c2").health).toBeLessThan(50);
  });
  test("a hit says its side, and a drone keeps its full damage (#887)", () => {
    w.add(2, [140, 20]);
    spawnDrones(w.as(1), {
      ...order,
      droneType: "brute",
      behaviour: "hunt",
    });
    const vitals = () => w.db.characterVitals.characterId.find("c2");
    let seen = 0;
    for (let i = 0; i < 400 && !seen; i++) {
      w.run(50);
      const row = w.db.characterStruck.characterId.find("c2");
      if (!row) continue;
      seen++;
      const shooters = drones().map(
        (d: any) => anglesOf(1 << sideOf(Math.atan2(d.x - 140, d.y - 20)))[0],
      );
      for (const side of anglesOf(row.sides)) expect(shooters).toContain(side);
      expect(row).toMatchObject({ space: false, openedMicros: 0n });
    }
    expect(seen).toBe(1);
    expect(vitals()?.health ?? 100).toBeLessThan(100);
  });
  test("fire off is quiet, and nobody in the arena is left alone", () => {
    spawnDrones(w.as(1), order);
    w.run(5_000);
    expect(drones().every((d: any) => d.shotSequence === 0)).toBe(true);
    clearDrones(w.as(1));
    w.add(2, ARENA);
    spawnDrones(w.as(1), { ...order, fire: "off", behaviour: "hunt" });
    w.run(10_000);
    expect(drones().every((d: any) => d.shotSequence === 0)).toBe(true);
  });
  test("the Shield's front takes the hit until it fires or is flanked", () => {
    w.add(2, ARENA);
    spawnDrones(w.as(1), {
      ...order,
      droneType: "shield",
      count: 1,
      behaviour: "still",
      fire: "off",
    });
    w.run(4_000);
    const [d] = drones();
    expect(shoot(d.id, 20, 2)).toBe(0);
    expect(drones()[0].guard).toBe(DRONES.shield.guardHealth! - 20);
    const behind = { x: 2 * d.x - ARENA[0], y: 2 * d.y - ARENA[1] };
    expect(
      hitDrone(w.ctx, {
        droneId: d.id,
        characterId: "c2",
        from: behind,
        damage: 20,
        distanceM: 5,
        weaponId: "rifle",
        how: "shot",
      }),
    ).toBe(20);
    w.run(1_000);
    expect(board(2)!.scores[0]).toMatchObject({ blocked: 20, damage: 20 });
  });
});

describe("what drones see (#728)", () => {
  const still = { ...order, count: 1, behaviour: "still", fire: "off" };
  const notice = (n: number) =>
    w.db.stationNotice.iter().find((r: any) => r.characterId === `c${n}`);
  /** One drone in the middle that looks north and does not turn. */
  function watching() {
    spawnDrones(w.as(1), still);
    w.run(1_000);
    const pose = () => {
      const [d] = drones();
      w.db.stationDrone.id.update({ ...d, x: 131, y: 30, yaw: 0, side: 0 });
    };
    pose();
    return pose;
  }
  test("somebody behind its back is not noticed, somebody ahead soon is", () => {
    const pose = watching();
    w.add(2, [131, 22]);
    w.run(3_000, pose);
    expect(notice(2)).toBeUndefined();
    expect(drones()[0].targetId).toBe("");
    w.move(2, [131, 42]);
    w.run(200, pose);
    expect(notice(2)).toMatchObject({ seen: true, alerted: false });
    w.run(1_500, pose);
    expect(notice(2)).toMatchObject({ alerted: true });
    expect(ownStationNotices(w.as(2))).toMatchObject([
      { group: "arena", watcherKind: "trooper", watcherId: drones()[0].id },
    ]);
    // Nobody learns that somebody else was noticed.
    expect(ownStationNotices(w.as(1))).toEqual([]);
  });
  test("a hit tells them all where the shooter is", () => {
    const pose = watching();
    w.add(2, [131, 22]);
    w.run(500, pose);
    shoot(drones()[0].id, 5, 2);
    expect(notice(2)).toMatchObject({ alerted: true });
  });
  test("whoever leaves the arena is forgotten, and rows are written seldom", () => {
    const pose = watching();
    w.add(2, [131, 42]);
    w.run(2_000, pose);
    const writes = w.db.stationNotice.writes;
    w.run(5_000, pose);
    expect(w.db.stationNotice.writes).toBe(writes);
    w.move(2, MEDICAL);
    w.run(400, pose);
    expect(notice(2)).toBeUndefined();
  });
});

describe("coming back", () => {
  test("after five seconds, one for one", () => {
    spawnDrones(w.as(1), { ...order, count: 2, returns: "after5" });
    const [first] = drones();
    shoot(first.id, 1000);
    w.run(4_500);
    expect(drones().filter((d: any) => d.intent !== "dead")).toHaveLength(1);
    w.run(1_000);
    expect(drones()).toHaveLength(2);
    expect(drones().some((d: any) => d.id === first.id)).toBe(false);
  });
  test("waves grow by one drone and one level, up to the limit", () => {
    spawnDrones(w.as(1), { ...order, count: 19, returns: "waves" });
    for (const [wave, count, level] of [
      [2, 20, 2],
      [3, 20, 3],
    ] as const) {
      for (const d of drones()) shoot(d.id, 10_000);
      w.run(4_500);
      const alive = drones().filter((d: any) => d.intent !== "dead");
      expect(alive).toHaveLength(count);
      expect(alive.every((d: any) => d.level === level)).toBe(true);
      expect(board(1)).toMatchObject({ wave, room: 0 });
    }
  });
  test("they go home when nobody comes for a minute", () => {
    spawnDrones(w.as(1), { ...order, returns: "waves" });
    w.move(1, MEDICAL);
    w.run(59_000);
    expect(drones()).toHaveLength(3);
    w.run(2_000);
    expect(drones()).toHaveLength(0);
    expect(w.db.droneArena.iter()).toHaveLength(0);
  });
});

describe("an arena after the fight (#501)", () => {
  test("stays open for who is near, almost without writing", () => {
    spawnDrones(w.as(1), { ...order, count: 1 });
    shoot(drones()[0].id, 10_000);
    w.run(6_000);
    expect(drones()).toHaveLength(0);
    const tables = ["droneArena", "droneBoard", "arenaFighter", "droneGroup"];
    const writes = () => tables.reduce((n, name) => n + w.db[name].writes, 0);
    const before = writes();
    w.run(100_000);
    expect(writes() - before).toBeLessThanOrEqual(10);
    expect(w.db.droneArena.iter()).toHaveLength(1);
    w.move(1, MEDICAL);
    w.run(62_000);
    expect(w.db.droneArena.iter()).toHaveLength(0);
  });
  test("the next drones start with an ordinary step", () => {
    spawnDrones(w.as(1), { ...order, count: 1 });
    shoot(drones()[0].id, 10_000);
    w.run(15_000);
    spawnDrones(w.as(1), order);
    expect(w.db.droneArena.iter()[0].steppedMs).toBe(
      Number(w.ctx.timestamp.microsSinceUnixEpoch) / 1000,
    );
  });
});

describe("what a player may know and lose", () => {
  test("drones are sent only to who can see into the arena", () => {
    w.add(2, ARENA);
    w.add(3, MEDICAL);
    spawnDrones(w.as(1), order);
    w.run(150);
    expect(visibleDrones(w.as(2))).toHaveLength(3);
    expect(visibleDrones(w.as(3))).toHaveLength(0);
    expect(board(3)).toBeUndefined();
    expect(board(1)).toMatchObject({
      usable: true,
      standing: 3,
      room: 17,
    });
    expect(board(2)!.usable).toBe(false);
    // Where it hides and whom it wants stays on the server.
    expect(Object.keys(visibleDrones(w.as(2))[0]!)).not.toEqual(
      expect.arrayContaining(["targetId"]),
    );
  });
  test("free shots only for who chose them, only in the arena", () => {
    setArenaAmmo(w.as(1), { endless: true });
    expect(shotsAreFree(w.ctx, "c1")).toBe(false);
    w.move(1, ARENA);
    expect(shotsAreFree(w.ctx, "c1")).toBe(true);
    expect(nothingIsLost(w.ctx, "c1")).toBe(true);
    leaveArena(w.ctx, "c1");
    expect(shotsAreFree(w.ctx, "c1")).toBe(false);
  });
  test("a fall in the arena counts and leaves no body behind", () => {
    spawnDrones(w.as(1), order);
    w.move(1, ARENA);
    const spy = vi.fn();
    w.db.salvageItem = new Proxy({}, { get: () => spy });
    releaseForDeath(w.ctx, "c1");
    expect(spy).not.toHaveBeenCalled();
    w.run(1_000);
    expect(board(1)!.scores[0]).toMatchObject({ falls: 1, own: true });
  });
  test("a walk or a volley does not make anybody's views run again", () => {
    w.add(2, ARENA);
    spawnDrones(w.as(1), { ...order, fire: "off", behaviour: "still" });
    w.run(1_000);
    const places = w.db.arenaFighter.writes,
      boards = w.db.droneBoard.writes;
    w.run(1_900, () => {
      w.move(2, [ARENA[0] + Math.random(), ARENA[1]]);
      shoot(drones()[0].id, 0.1, 2);
    });
    expect(w.db.arenaFighter.writes).toBe(places);
    expect(w.db.droneBoard.writes - boards).toBeLessThanOrEqual(2);
    // Out of sight, gone at once.
    w.move(2, MEDICAL);
    w.run(150);
    expect(visibleDrones(w.as(2))).toHaveLength(0);
    expect(board(2)).toBeUndefined();
  });
  test("a player's ray stops at the first drone and not at a wreck", () => {
    spawnDrones(w.as(1), { ...order, count: 1, behaviour: "still" });
    const [d] = drones();
    w.move(1, [d.x, d.y - 4]);
    const actor = w.db.character.id.find("c1");
    expect(droneInRay(w.ctx, actor, 0, 30, 0)).toMatchObject({ droneId: d.id });
    expect(droneInRay(w.ctx, actor, 0, 2, 0)).toBeUndefined();
    shoot(d.id, 1000);
    expect(droneInRay(w.ctx, actor, 0, 30, 0)).toBeUndefined();
  });
});

test("burns and stuns with the effects of the gun that hit it", () => {
  spawnDrones(w.as(1), { ...order, count: 1 });
  w.run(1500);
  const [target] = drones(),
    definition = LAB_WEAPONS.carbine!;
  w.db.itemEffect.insert({
    itemId: "gun",
    effectsJson: '["burning","knockout"]',
    ruleRevision: 1,
  });
  w.db.itemRoll.insert({ itemId: "gun", seed: "seed" });
  const shoot = (sequence: bigint) =>
    startShotEffects(w.as(1), {
      deckId: "",
      actor: { id: "c1", shipId: STATION, localX: READY[0], localY: READY[1] },
      item: { id: "gun", definitionId: "carbine" },
      definition,
      sequence,
      hits: [
        {
          kind: "drone",
          targetId: target.id,
          distanceM: 6,
          point: [READY[0], READY[1] + 6],
        },
      ],
      stun: () => expect.unreachable(),
    });
  for (let n = 0n; w.db.activeEffect.rows.size < 2; n++) shoot(n);
  expect(w.db.stationDrone.id.find(target.id).intent).toBe("wake");
  const { health } = w.db.stationDrone.id.find(target.id);
  w.run(4000, () => stepItemEffects(w.ctx));
  const left = w.db.stationDrone.id.find(target.id).health;
  expect(left).toBeLessThan(health);
  expect(health - left).toBeLessThanOrEqual(burnStep(definition) * 3 + 1e-6);
});

test("the large effect of the Scour stuns the drones around the target, with a pause for the shooter", () => {
  spawnDrones(w.as(1), { ...order, count: 3 });
  w.run(1500);
  const [target, near, far] = drones();
  for (const [d, x] of [
    [near, target.x + 2],
    [far, target.x + 6],
  ] as const)
    w.db.stationDrone.id.update({ ...d, x, y: target.y });
  w.db.itemEffect.insert({
    itemId: "gun",
    effectsJson: '["groundfault"]',
    ruleRevision: 1,
  });
  w.db.itemRoll.insert({ itemId: "gun", seed: "seed" });
  const effects = (effect: string) =>
      w.db.activeEffect.iter().filter((e: any) => e.effect === effect),
    shoot = (sequence: bigint) =>
      startShotEffects(w.as(1), {
        deckId: stationDeckId(STATION, 2),
        actor: {
          id: "c1",
          shipId: STATION,
          localX: READY[0],
          localY: READY[1],
        },
        item: { id: "gun", definitionId: "legend-ps16-scour" },
        definition: LAB_WEAPONS["legend-ps16-scour"]!,
        sequence,
        hits: [
          {
            kind: "drone",
            targetId: target.id,
            distanceM: 6,
            point: [target.x, target.y],
          },
        ],
        stun: () => expect.unreachable(),
      });
  let n = 0n;
  while (!effects("groundfault").length) shoot(n++);
  expect(
    effects("knockout")
      .map((e: any) => e.targetId)
      .sort(),
  ).toEqual([target.id, near.id].sort());
  // It is kept under the shooter, but nobody is told who that is.
  expect(effects("groundfault")[0].id).toBe("c1|groundfault");
  const seen = visibleActiveEffects({ db: w.db } as never, undefined, [
    target.arenaId,
  ]);
  expect(seen).toHaveLength(3);
  expect(seen.map((e) => e.id).join()).not.toContain("c1");
  // The pause outlives the target.
  w.db.stationDrone.id.delete(target.id);
  stepItemEffects(w.ctx);
  expect(effects("groundfault")).toHaveLength(1);
  expect(effects("knockout")).toHaveLength(1);
});
