import { lookOf } from "./crew-presentation";
import {
  ownCombatAction,
  roomActionOf,
  visibleCombatActions,
} from "./combat-told";
import { describe, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
// An open deck: no structure, so only character bodies stop a ray.
vi.mock("./construction-doors", () => ({
  constructionCollision: () => ({ segments: [] }),
}));
import {
  combatView,
  holdWeapon,
  fire,
  fireWithAim,
  fireAt,
  reload,
  setAim,
  stepCombat,
} from "./combat";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { blastDamage } from "@sidereal/sim/combat";
import {
  lifecycleTestTables,
  itemDefinitionTestTables,
} from "./lifecycle-test-tables";

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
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

const shooterId = Identity.fromString("1".repeat(64));
const mateId = Identity.fromString("3".repeat(64));

function fixture(weapon: string, mateAt: [number, number] = [0, 3]) {
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    ship: table("id", { by_owner: "owner" }),
    characterVitals: table("characterId"),
    constructionInstance: table("id"),
    constructionLocation: table("characterId"),
    couchSeat: table("characterId"),
    station: table("shipId"),
    inventoryItem: table("id", { by_character: "characterId" }),
    combatAim: table("characterId"),
    weaponEnergy: table("itemId"),
    combatImpact: table("characterId"),
    combatReceipt: table("id", { by_character: "characterId" }),
    combatAction: table("characterId"),
    evaBody: table("characterId"),
    evaAirlockCycle: table("characterId"),
  };
  db.ship.insert({ id: "ship", owner: shooterId, x: 0, y: 0, heading: 0 });
  db.constructionInstance.insert({
    id: "ship",
    revision: 1n,
    documentJson: "{}",
  });
  const person = (
    id: string,
    owner: Identity,
    [x, y]: [number, number],
    held: string,
  ) => {
    db.character.insert({
      id,
      owner,
      shipId: "ship",
      localX: x,
      localY: y,
      connected: true,
    });
    db.constructionLocation.insert({
      characterId: id,
      instanceId: "ship",
      deckId: "deck",
    });
    db.inventoryItem.insert({
      id: "item-" + id,
      characterId: id,
      definitionId: held,
      containerId: "",
      equipmentSlot: "hand",
    });
  };
  person("shooter", shooterId, [0, 0], weapon);
  person("mate", mateId, mateAt, "pistol");
  const ctx: any = {
    db,
    sender: shooterId,
    timestamp: { microsSinceUnixEpoch: 10_000_000n },
  };
  const at = (micros: bigint) =>
    (ctx.timestamp = { microsSinceUnixEpoch: micros });
  const as = (sender: Identity) => ({ ...ctx, sender });
  let op = 0;
  const shoot = (who = shooterId, item = "item-shooter", angle = 0) => {
    setAim(as(who), { active: true, angle });
    const revision = db.weaponEnergy.itemId.find(item)?.revision ?? 0n;
    fire(as(who), {
      itemId: item,
      expectedRevision: revision,
      operationId: "op" + ++op,
    });
  };
  const health = (id: string) =>
    db.characterVitals.characterId.find(id)?.health ?? 100;
  return { db, ctx, at, as, shoot, health };
}

test("the shotgun fires eight spread pellets; those that reach a body each deal pellet damage", () => {
  const { db, shoot, health } = fixture("shotgun");
  shoot();
  const action = db.combatAction.characterId.find("shooter");
  expect(action).toMatchObject({
    mode: "pellets",
    definitionId: "shotgun",
    shotSequence: 1n,
  });
  const points = JSON.parse(action.pointsJson) as [number, number, number][];
  expect(points).toHaveLength(8);
  // The body (radius 0.3 m at 3 m) subtends +-0.1 rad: the four middle pellets of the 0.35 rad cone.
  const struck = points.filter((p) => p[2] === 1);
  expect(struck).toHaveLength(4);
  expect(100 - health("mate")).toBe(4 * LAB_WEAPONS.shotgun.damage);
  const impact = db.combatImpact.characterId.find("shooter");
  expect(impact).toMatchObject({ kind: "character", targetId: "", damage: 28 });
  // Misses run out at the shotgun's 18 m range.
  expect(Math.hypot(points[0][0], points[0][1])).toBeCloseTo(18);
});

test("the stun gun stuns the struck character: no aiming or firing until it wears off", () => {
  const { db, at, as, shoot, health } = fixture("stun-gun");
  shoot();
  expect(100 - health("mate")).toBe(LAB_WEAPONS["stun-gun"].damage);
  const until = db.combatAction.characterId.find("mate").stunnedUntilMicros;
  expect(until).toBe(10_000_000n + 2_500_000n);
  expect(() => setAim(as(mateId), { active: true, angle: Math.PI })).toThrow(
    "You are stunned",
  );
  at(12_000_000n);
  expect(() => shoot(mateId, "item-mate", Math.PI)).toThrow("You are stunned");
  at(12_600_000n);
  shoot(mateId, "item-mate", Math.PI);
  // the stunned body's own shot comes back at the shooter
  expect(health("shooter")).toBeLessThan(100);
});

test("worn stats shorten a stun and soften a blast", () => {
  const wearing = (weapon: string, points: object) => {
    const f = fixture(weapon);
    f.db.itemRoll = table("itemId");
    f.db.inventoryItem.insert({
      id: "mate-boots",
      characterId: "mate",
      definitionId: "wardrobe-boots-cordon-common",
      containerId: "",
      equipmentSlot: "boots",
    });
    f.db.itemRoll.insert({
      itemId: "mate-boots",
      definitionId: "wardrobe-boots-cordon-common",
      quality: "common",
      itemLevel: 1,
      statsJson: JSON.stringify(points),
    });
    f.shoot();
    return f;
  };
  // 40 points are 20%.
  const stunned = wearing("stun-gun", { stun: 40 });
  expect(
    stunned.db.combatAction.characterId.find("mate").stunnedUntilMicros,
  ).toBe(10_000_000n + 2_000_000n);
  const loss = (points: object) => {
    const { db, health } = wearing("grenade", points);
    stepCombat({ db, timestamp: { microsSinceUnixEpoch: 11_300_000n } } as any);
    return 100 - health("mate");
  };
  expect(loss({ blast: 40 })).toBeCloseTo(loss({}) * 0.8, 3);
});

test("the baton only reaches 1.8 m, then hits and briefly stuns", () => {
  const far = fixture("baton");
  far.shoot();
  expect(far.db.combatImpact.characterId.find("shooter")).toMatchObject({
    kind: "none",
    distanceM: 1.8,
  });
  expect(far.health("mate")).toBe(100);
  const near = fixture("baton", [0, 1.2]);
  near.shoot();
  expect(100 - near.health("mate")).toBe(LAB_WEAPONS.baton.damage);
  expect(near.db.combatAction.characterId.find("mate").stunnedUntilMicros).toBe(
    11_000_000n,
  );
  expect(near.db.combatAction.characterId.find("shooter").mode).toBe("melee");
});

test("a grenade lands short of the first body, detonates after its fuse and hurts everyone in range", () => {
  const { db, at, shoot, health } = fixture("grenade");
  shoot();
  const action = db.combatAction.characterId.find("shooter");
  expect(action).toMatchObject({
    mode: "thrown",
    detonated: false,
    blastRadiusM: 3.5,
  });
  expect(action.detonateMicros).toBe(10_000_000n + 1_200_000n);
  // lands 0.3 m before the body's surface (2.7 m): at 2.4 m
  expect(action.landY).toBeCloseTo(2.4, 5);
  expect(db.combatImpact.characterId.find("shooter")).toMatchObject({
    kind: "thrown",
    damage: 0,
  });
  // nothing yet
  at(11_000_000n);
  stepCombat({
    ...(db && { db }),
    timestamp: { microsSinceUnixEpoch: 11_000_000n },
  } as any);
  expect(health("mate")).toBe(100);
  at(11_300_000n);
  stepCombat({ db, timestamp: { microsSinceUnixEpoch: 11_300_000n } } as any);
  expect(db.combatAction.characterId.find("shooter").detonated).toBe(true);
  const mateLoss = blastDamage(70, 0.6, 3.5, 0.35);
  const selfLoss = blastDamage(70, 2.4, 3.5, 0.35);
  expect(100 - health("mate")).toBeCloseTo(mateLoss, 5);
  expect(100 - health("shooter")).toBeCloseTo(selfLoss, 5); // friendly fire includes the thrower
  expect(db.combatImpact.characterId.find("shooter")).toMatchObject({
    kind: "blast",
  });
  expect(db.combatImpact.characterId.find("shooter").damage).toBeCloseTo(
    mateLoss + selfLoss,
    5,
  );
  // resolved once
  stepCombat({ db, timestamp: { microsSinceUnixEpoch: 12_000_000n } } as any);
  expect(100 - health("mate")).toBeCloseTo(mateLoss, 5);
});

test("a test magazine from the armoury fills a gun only until the player leaves", () => {
  const { db, ctx, at, shoot } = fixture("rifle", [5, 0]);
  db.armouryCopy = table("itemId");
  db.armouryRounds = table("weaponId", { by_character: "characterId" });
  for (const [id, x] of [
    ["test-mag", 0],
    ["own-mag", 1],
  ] as const)
    db.inventoryItem.insert({
      id,
      characterId: "shooter",
      definitionId: "ammo-mag-carbine",
      containerId: "pockets",
      equipmentSlot: "",
      x,
      y: 0,
      rotated: false,
      quantity: 1,
    });
  db.armouryCopy.insert({ itemId: "test-mag", characterId: "shooter" });
  let now = 10_000_000n;
  const again = () => {
    at((now += 5_000_000n));
    shoot();
    const { energy, revision } = db.weaponEnergy.itemId.find("item-shooter");
    at((now += 1_000_000n));
    reload(ctx, {
      itemId: "item-shooter",
      expectedRevision: revision,
      operationId: "reload-" + now,
    });
    return energy;
  };
  const left = again();
  expect(db.inventoryItem.id.find("test-mag")).toBeUndefined();
  expect(db.armouryRounds.weaponId.find("item-shooter")).toMatchObject({
    characterId: "shooter",
    own: left,
  });
  // The player's own magazine pays for the whole load.
  again();
  expect(db.inventoryItem.id.find("own-mag")).toBeUndefined();
  expect(db.armouryRounds.weaponId.find("item-shooter")).toBeUndefined();
});

describe("Half Load", () => {
  /** A rifle with 120 units and 2 s to reload, one magazine carried, both steps learned. */
  function half(nodes = ["half-load", "half-load+"]) {
    const f = fixture("rifle", [5, 0]);
    f.db.characterTalent = table("key");
    for (const node of nodes)
      f.db.characterTalent.insert({ key: JSON.stringify(["shooter", node]) });
    f.db.inventoryItem.insert({
      ...{ id: "mags", characterId: "shooter", containerId: "pockets" },
      ...{ definitionId: "ammo-mag-carbine", equipmentSlot: "", quantity: 1 },
      ...{ x: 0, y: 0, rotated: false },
    });
    let n = 0;
    const gun = () => f.db.weaponEnergy.itemId.find("item-shooter"),
      drain = (energy: number) =>
        f.db.weaponEnergy.itemId.update({ ...gun(), energy });
    const press = (micros: bigint) => {
      f.at(micros);
      reload(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: gun().revision,
        operationId: `half-${n++}`,
      });
    };
    f.at(10_000_000n);
    f.shoot();
    drain(0);
    return { ...f, gun, drain, press };
  }

  test("mastered, the rounds that were not loaded fill the gun later and cost no magazine", () => {
    const { db, gun, drain, press } = half();
    press(11_000_000n);
    expect(db.inventoryItem.id.find("mags")).toBeUndefined();
    press(12_000_000n);
    expect(gun()).toMatchObject({ energy: 60, kept: 60 });
    // Enough for what is missing: full again, with nothing left to carry.
    press(13_000_000n);
    expect(gun()).toMatchObject({ energy: 120, kept: 0 });
    // Stopped again, only what is not in yet is kept, so none is ever made.
    press(14_000_000n);
    expect(gun()).toMatchObject({ energy: 90, kept: 30 });
    // Too few, and no magazine: what there is goes in.
    drain(0);
    press(15_000_000n);
    expect(gun()).toMatchObject({ energy: 30, kept: 0 });
    expect(() => press(18_000_000n)).toThrow(/No compatible/);
  });
  test("kept rounds that do not fill the gun wait while a magazine does", () => {
    const { db, gun, drain, press } = half();
    press(11_000_000n);
    press(12_000_000n);
    drain(0);
    db.inventoryItem.insert({
      ...{ id: "more", characterId: "shooter", containerId: "pockets" },
      ...{ definitionId: "ammo-mag-carbine", equipmentSlot: "", quantity: 1 },
      ...{ x: 0, y: 0, rotated: false },
    });
    press(13_000_000n);
    expect(gun()).toMatchObject({ energy: 120, kept: 60 });
    expect(db.inventoryItem.id.find("more")).toBeUndefined();
  });
  test("without the mastery, and with free rounds, nothing is kept", () => {
    const first = half(["half-load"]);
    first.press(11_000_000n);
    first.press(12_000_000n);
    expect(first.gun()).toMatchObject({ energy: 60, kept: 0 });
    const free = half();
    free.db.armouryCopy = table("itemId", { by_character: "characterId" });
    free.db.armouryCopy.insert({ itemId: "mags", characterId: "shooter" });
    free.press(11_000_000n);
    free.press(12_000_000n);
    expect(free.gun()).toMatchObject({ energy: 60, kept: 0 });
  });
});

test("reloading a second weapon does not finish the reload of the first", () => {
  const { db, ctx, at, shoot } = fixture("rifle", [5, 0]);
  const first = db.inventoryItem.id.find("item-shooter");
  db.inventoryItem.insert({ ...first, id: "second", equipmentSlot: "back" });
  db.inventoryItem.insert({
    ...{ id: "mags", characterId: "shooter", containerId: "pockets" },
    ...{ definitionId: "ammo-mag-carbine", equipmentSlot: "", quantity: 2 },
    ...{ x: 0, y: 0, rotated: false },
  });
  const inHand = (id: string) => {
    for (const other of ["item-shooter", "second"])
      db.inventoryItem.id.update({
        ...db.inventoryItem.id.find(other),
        equipmentSlot: other === id ? "hand" : "back",
      });
  };
  const load = (itemId: string) =>
    reload(ctx, {
      itemId,
      expectedRevision: db.weaponEnergy.itemId.find(itemId).revision,
      operationId: "reload-" + itemId,
    });
  at(10_000_000n);
  shoot();
  inHand("second");
  at(10_500_000n);
  shoot(shooterId, "second");
  inHand("item-shooter");
  at(11_000_000n);
  load("item-shooter");
  inHand("second");
  at(11_200_000n);
  load("second");
  inHand("item-shooter");
  at(11_400_000n);
  expect(() => shoot()).toThrow("Reloading");
  // It is ready after its own two seconds, though the other is not.
  at(13_000_001n);
  shoot();
  inHand("second");
  expect(() => shoot(shooterId, "second")).toThrow("Reloading");
});

test("reload consumes a compatible carried magazine, refuses fire meanwhile and is a replay-safe intent", () => {
  const { db, ctx, at, shoot } = fixture("rifle", [5, 0]);
  // Carry two compatible 6.8mm Flechette magazines for the rifle
  db.inventoryItem.insert({
    id: "mag-rifle-1",
    characterId: "shooter",
    definitionId: "ammo-mag-carbine",
    containerId: "pockets",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 2,
  });
  for (let i = 0; i < 3; i++) {
    at(10_000_000n + BigInt(i) * 300_000n);
    shoot();
  }
  const energy = db.weaponEnergy.itemId.find("item-shooter");
  expect(energy.energy).toBe(120 - 3 * 10);
  const args = {
    itemId: "item-shooter",
    expectedRevision: energy.revision,
    operationId: "reload-1",
  };
  at(11_000_000n);
  reload(ctx, args);
  reload(ctx, args); // replay: no-op (must NOT consume a second magazine!)
  expect(db.inventoryItem.id.find("mag-rifle-1").quantity).toBe(1);
  const row = db.weaponEnergy.itemId.find("item-shooter");
  expect(row).toMatchObject({ energy: 120, checkpointMicros: 13_000_000n });
  expect(row.revision).toBe(energy.revision + 1n);
  expect(db.combatAction.characterId.find("shooter")).toMatchObject({
    reloadSequence: 1n,
    reloadItemId: "item-shooter",
    reloadUntilMicros: 13_000_000n,
  });
  expect(() => shoot()).toThrow("Reloading");
  expect(() =>
    reload(ctx, {
      ...args,
      expectedRevision: row.revision,
      operationId: "reload-2",
    }),
  ).toThrow("Reloading");
  at(13_000_001n);
  shoot();
  expect(db.weaponEnergy.itemId.find("item-shooter").energy).toBe(110);
  // Consumes the second (last) magazine, deleting the empty stack
  expect(() =>
    reload(ctx, {
      itemId: "item-shooter",
      expectedRevision: db.weaponEnergy.itemId.find("item-shooter").revision,
      operationId: "reload-3",
    }),
  ).not.toThrow();
  expect(db.inventoryItem.id.find("mag-rifle-1")).toBeUndefined();
  // Fire once more after reload finishes, then reload with NO magazines left -> refused!
  at(16_000_000n);
  shoot();
  expect(() =>
    reload(ctx, {
      itemId: "item-shooter",
      expectedRevision: db.weaponEnergy.itemId.find("item-shooter").revision,
      operationId: "reload-empty-bag",
    }),
  ).toThrow(/No compatible .* magazine/);
  const baton = fixture("baton");
  expect(() =>
    reload(baton.ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "reload-x",
    }),
  ).toThrow("no reload");
  const full = fixture("pistol");
  expect(() =>
    reload(full.ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "reload-y",
    }),
  ).toThrow("full");
});

test("tools and other non-weapons never fire", () => {
  for (const held of ["repair-tool", "medgun", "scanner", "grapple"]) {
    const { shoot } = fixture(held);
    expect(() => shoot(), held).toThrow("Equip a supported weapon");
  }
});

test("visible combat actions carry catalogue ids and rays, never item UUIDs or damage", () => {
  const { db, shoot } = fixture("smg");
  shoot();
  const location = { deckId: "deck" };
  const rows = visibleCombatActions({ db, sender: mateId } as any, {
    bodies: [
      { location, body: db.character.id.find("shooter") },
      { location, body: db.character.id.find("mate") },
    ],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    characterId: "shooter",
    definitionId: "smg",
    mode: "beam",
  });
  expect(
    JSON.stringify(rows, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  ).not.toMatch(/item-|damage/);
  // The shooter has the same row in a list of their own, and nobody else has it there.
  const own = (id: string) =>
    ownCombatAction({ db, sender: db.character.id.find(id).owner } as any);
  expect(own("shooter")).toEqual(rows);
  expect(own("mate")).toEqual([]);
});

test("shared room actions match the personal projection across first shots, lifts and stale rows", () => {
  const { db, shoot } = fixture("grenade");
  shoot();
  const body = db.character.id.find("shooter");
  const shipId = body.shipId;
  const deckId = shipId + "/deck-1";
  const live = {
    ...db.combatAction.characterId.find(body.id),
    deckId,
    privateItem: "private",
  };
  const [shown] = visibleCombatActions(
    { db: { combatAction: { characterId: { find: () => live } } } } as any,
    { bodies: [{ body, location: { deckId } }] },
  );
  const saved = { ...shown!, shotSequence: 42n };
  const visit = { stationId: shipId, deck: 1 };
  const key = (row: unknown) => ({
    characterId: { find: (id: string) => (id === body.id ? row : undefined) },
  });
  for (const look of [undefined, { shipId }, { shipId: "previous" }]) {
    for (const completed of [undefined, saved]) {
      for (const place of [
        visit,
        { ...visit, deck: 2 },
        { ...visit, hangarId: "private" },
        { ...visit, stationId: "elsewhere" },
        undefined,
      ]) {
        const ctx = {
          db: {
            crewLook: key(look),
            crewDeed: key(completed),
            combatAction: key(live),
            stationVisit: key(place),
          },
        } as any;
        const where =
          place && "hangarId" in place
            ? deckId + "/of-private"
            : shipId + "/deck-" + place?.deck;
        const expected =
          place?.stationId === shipId
            ? visibleCombatActions(ctx, {
                bodies: [{ body, location: { deckId: where } }],
              })[0]
            : undefined;
        const result = roomActionOf(ctx, body);
        expect(result).toEqual(expected);
        if (result) expect(result).not.toHaveProperty("privateItem");
      }
    }
  }
  const current = {
    db: {
      crewLook: key({ shipId }),
      crewDeed: key(saved),
      stationVisit: key(visit),
      combatAction: {
        characterId: {
          find: () => {
            throw Error("live shot read while a finished action exists");
          },
        },
      },
    },
  } as any;
  expect(roomActionOf(current, body)).toEqual(saved);
});

test("a throw and its impact stay on their deck, including in the shared room lists", () => {
  const { db, shoot } = fixture("grenade");
  shoot();
  const body = db.character.id.find("shooter");
  const location = { deckId: "deck" };
  const [action] = visibleCombatActions({ db } as any, {
    bodies: [{ body, location }],
  });
  expect(action).toMatchObject({ mode: "thrown", blastRadiusM: 3.5 });
  expect(action!.landY).toBeGreaterThan(0);
  expect(action!.detonateMicros).toBeGreaterThan(0n);
  const other = { deckId: "upstairs" };
  const blank = {
    deckId: "",
    definitionId: "",
    mode: "",
    shotSequence: 0n,
    shotMicros: 0n,
    originX: 0,
    originY: 0,
    pointsJson: "[]",
    landX: 0,
    landY: 0,
    detonateMicros: 0n,
    detonated: false,
    blastRadiusM: 0,
  };
  expect(
    visibleCombatActions({ db } as any, {
      bodies: [{ body, location: other }],
    })[0],
  ).toMatchObject(blank);
  const look = {
    shipId: body.shipId,
    shotSequence: action!.shotSequence,
    shotX: 2,
    shotY: 3,
    shotStruck: true,
  };
  const cached = {
    db: {
      crewLook: { characterId: { find: () => look } },
      crewDeed: { characterId: { find: () => action } },
    },
  } as any;
  expect(
    visibleCombatActions(cached, { bodies: [{ body, location: other }] })[0],
  ).toMatchObject(blank);
  expect(lookOf(cached, body, {} as any, "deck")).toEqual(look);
  expect(lookOf(cached, body, {} as any, "upstairs")).toMatchObject({
    shotSequence: 0n,
    shotX: 0,
    shotY: 0,
    shotStruck: false,
  });
  // an action recorded aboard another ship is not in this deck's frame
  db.character.id.update({
    ...db.character.id.find("shooter"),
    shipId: "elsewhere",
  });
  const moved = visibleCombatActions({ db } as any, {
    bodies: [{ location, body: db.character.id.find("shooter") }],
  });
  expect(moved[0]).toMatchObject(blank);
});

test("a grenade cannot be thrown in EVA (no deck to land on); nothing is spent", () => {
  const { db, shoot } = fixture("grenade");
  db.evaBody.insert({ characterId: "shooter", systemId: "sol", x: 0, y: 0 });
  expect(() => shoot()).toThrow("Nothing to throw at in EVA");
  expect(db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
});

/** Registry row for a published revision (what publish_definition writes). */
function publishRevision(
  db: any,
  kind: "item" | "weapon",
  definitionId: string,
  revision: bigint,
  payload: object,
) {
  db.contentDefinition.insert({
    definitionRef: `${kind}:${definitionId}@${revision}`,
    definitionKey: `${kind}:${definitionId}`,
    kind,
    definitionId,
    revision,
    status: "published",
    payloadJson: JSON.stringify(payload),
    sha256: JSON.stringify(payload),
  });
}
const pin = (db: any, weapon: string, weaponRevision: bigint) => {
  const row = {
    itemId: "item-shooter",
    definitionId: weapon,
    itemRevision: 1n,
    weaponRevision,
  };
  if (db.inventoryItemPin.itemId.find(row.itemId))
    db.inventoryItemPin.itemId.update(row);
  else db.inventoryItemPin.insert(row);
};

test("X-2: fire uses the weapon revision the item pins, not the newest publication", () => {
  const { db, at, shoot, health } = fixture("pistol");
  publishRevision(db, "weapon", "pistol", 2n, {
    ...LAB_WEAPONS.pistol,
    damage: 40,
  });
  // The shooter's pistol predates the publication: implicit pin, revision 1.
  shoot();
  expect(100 - health("mate")).toBe(LAB_WEAPONS.pistol.damage);
  // Pinned to revision 2 (a new instance, or an operator resync): the published damage.
  pin(db, "pistol", 2n);
  at(11_000_000n);
  const before = health("mate");
  shoot();
  expect(before - health("mate")).toBe(40);
  expect(db.combatActionPin.characterId.find("shooter")).toMatchObject({
    definitionId: "pistol",
    weaponRevision: 2n,
  });
});

test("X-2: a thrown charge detonates with the revision it was thrown with", () => {
  const { db, at, shoot, health } = fixture("grenade");
  publishRevision(db, "weapon", "grenade", 2n, {
    ...LAB_WEAPONS.grenade,
    damage: 10,
  });
  pin(db, "grenade", 2n);
  shoot();
  // Resynced back while the charge is in flight: the charge keeps revision 2.
  pin(db, "grenade", 1n);
  at(11_300_000n);
  stepCombat({ db, timestamp: { microsSinceUnixEpoch: 11_300_000n } } as any);
  expect(100 - health("mate")).toBeCloseTo(blastDamage(10, 0.6, 3.5, 0.35), 5);
});

test("holding a weapon releases aim, cannot authorize a shot and expires without renewal", () => {
  const { db, ctx, at } = fixture("pistol");
  const aim = () => db.combatAim.characterId.find("shooter");
  setAim(ctx, { active: true, angle: 1 });
  holdWeapon(ctx);
  expect(aim()).toMatchObject({ active: false, weaponDrawn: true });
  expect(combatView(ctx)[0].aimActive).toBe(false);
  expect(() =>
    fire(ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "held",
    }),
  ).toThrow("Aim intent expired");
  at(11_000_000n);
  stepCombat(ctx);
  expect(aim().weaponDrawn).toBe(false);
  holdWeapon(ctx);
  setAim(ctx, { active: false, angle: 1 });
  expect(aim().weaponDrawn).toBe(false);
});

test("fireWithAim atomically sets aim and fires without any prior setAim or after expired/inactive aim", () => {
  const { db, ctx, at, health } = fixture("pistol");
  // No combatAim row exists yet; legacy fire rejects, atomic fireWithAim succeeds.
  expect(() =>
    fire(ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "legacy-no-aim",
    }),
  ).toThrow("Aim intent expired");

  // Out-of-range finite angle 2*pi normalizes to 0 (straight toward mate at [0, 3]).
  fireWithAim(ctx, {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "atomic-1",
    aimAngle: 2 * Math.PI,
  });

  expect(db.combatAim.characterId.find("shooter")).toMatchObject({
    characterId: "shooter",
    active: true,
    updatedMicros: 10_000_000n,
  });
  expect(db.combatAim.characterId.find("shooter").angle).toBeCloseTo(0, 12);
  expect(db.weaponEnergy.itemId.find("item-shooter")).toMatchObject({
    energy: LAB_WEAPONS.pistol.capacity - LAB_WEAPONS.pistol.shotCost,
    revision: 1n,
    shotSequence: 1n,
  });
  expect(100 - health("mate")).toBe(LAB_WEAPONS.pistol.damage);
  expect(db.combatImpact.characterId.find("shooter")).toMatchObject({
    kind: "character",
    shotSequence: 1n,
    damage: LAB_WEAPONS.pistol.damage,
  });
  expect(combatView(ctx)[0]).toMatchObject({
    aimActive: true,
    shotSequence: 1n,
    revision: 1n,
  });

  // Even when prior combatAim is inactive and well past the 300 ms aim timeout, fireWithAim succeeds.
  db.combatAim.characterId.update({
    characterId: "shooter",
    active: false,
    angle: 1.25,
    updatedMicros: 1_000_000n,
  });
  at(12_000_000n);
  fireWithAim(ctx, {
    itemId: "item-shooter",
    expectedRevision: 1n,
    operationId: "atomic-2",
    aimAngle: 0,
  });
  expect(db.combatAim.characterId.find("shooter")).toEqual({
    characterId: "shooter",
    active: true,
    angle: 0,
    updatedMicros: 12_000_000n,
    updatedStep: 0,
    weaponDrawn: true,
  });
  expect(db.weaponEnergy.itemId.find("item-shooter").shotSequence).toBe(2n);
  expect(100 - health("mate")).toBe(2 * LAB_WEAPONS.pistol.damage);
});

test("fireWithAim supports ranged, pellets, melee, and thrown modes, and rejects thrown in EVA without mutating combatAim", () => {
  // Ranged (pellets)
  const pellets = fixture("shotgun");
  fireWithAim(pellets.ctx, {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "atomic-shotgun",
    aimAngle: 0,
  });
  expect(pellets.db.combatAction.characterId.find("shooter")).toMatchObject({
    mode: "pellets",
    shotSequence: 1n,
  });
  expect(100 - pellets.health("mate")).toBe(4 * LAB_WEAPONS.shotgun.damage);
  expect(pellets.db.combatAim.characterId.find("shooter")).toMatchObject({
    active: true,
    angle: 0,
  });

  // Melee
  const melee = fixture("baton", [0, 1.2]);
  fireWithAim(melee.ctx, {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "atomic-baton",
    aimAngle: 0,
  });
  expect(melee.db.combatAction.characterId.find("shooter")).toMatchObject({
    mode: "melee",
    shotSequence: 1n,
  });
  expect(100 - melee.health("mate")).toBe(LAB_WEAPONS.baton.damage);
  expect(melee.db.combatAim.characterId.find("shooter")).toMatchObject({
    active: true,
    angle: 0,
  });

  // Thrown on deck
  const thrown = fixture("grenade");
  fireWithAim(thrown.ctx, {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "atomic-grenade",
    aimAngle: 0,
  });
  expect(thrown.db.combatAction.characterId.find("shooter")).toMatchObject({
    mode: "thrown",
    shotSequence: 1n,
    detonated: false,
  });
  expect(thrown.db.combatAction.characterId.find("shooter").landY).toBeCloseTo(
    2.4,
    5,
  );
  expect(thrown.db.combatAim.characterId.find("shooter")).toMatchObject({
    active: true,
    angle: 0,
  });

  // Thrown in EVA: rejected cleanly with ZERO mutation to combatAim or weaponEnergy
  const evaThrown = fixture("grenade");
  evaThrown.db.evaBody.insert({
    characterId: "shooter",
    systemId: "sol",
    x: 0,
    y: 0,
  });
  expect(() =>
    fireWithAim(evaThrown.ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "atomic-eva-grenade",
      aimAngle: 0.5,
    }),
  ).toThrow("Nothing to throw at in EVA");
  expect(evaThrown.db.combatAim.characterId.find("shooter")).toBeUndefined();
  expect(evaThrown.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
});

test("fireWithAim validation failures perform zero partial mutation to combatAim or weaponEnergy", () => {
  // Invalid aimAngle (NaN / Infinity / -Infinity)
  for (const badAngle of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ]) {
    const f = fixture("pistol");
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 0n,
        operationId: "bad-angle",
        aimAngle: badAngle,
      }),
    ).toThrow("Invalid aim angle");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
  }

  // Cooldown violation
  {
    const f = fixture("pistol");
    fireWithAim(f.ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "shot-1",
      aimAngle: 0,
    });
    const aimBefore = { ...f.db.combatAim.characterId.find("shooter") };
    const energyBefore = { ...f.db.weaponEnergy.itemId.find("item-shooter") };
    f.at(10_050_000n); // 50 ms < pistol cooldown
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 1n,
        operationId: "shot-cooldown",
        aimAngle: 1.2,
      }),
    ).toThrow("Weapon cooling down");
    expect(f.db.combatAim.characterId.find("shooter")).toEqual(aimBefore);
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toEqual(energyBefore);
  }

  // Insufficient weapon energy
  {
    const f = fixture("pistol");
    f.db.weaponEnergy.insert({
      itemId: "item-shooter",
      energy: 1,
      checkpointMicros: 10_000_000n,
      lastShotMicros: 9_000_000n,
      revision: 3n,
      shotSequence: 3n,
      lastShotAngle: 0,
    });
    const energyBefore = { ...f.db.weaponEnergy.itemId.find("item-shooter") };
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 3n,
        operationId: "shot-low-energy",
        aimAngle: 0.4,
      }),
    ).toThrow("Magazine empty");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toEqual(energyBefore);
  }

  // Stale expectedRevision
  {
    const f = fixture("pistol");
    f.db.weaponEnergy.insert({
      itemId: "item-shooter",
      energy: LAB_WEAPONS.pistol.capacity,
      checkpointMicros: 10_000_000n,
      lastShotMicros: 0n,
      revision: 2n,
      shotSequence: 2n,
      lastShotAngle: 0,
    });
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 1n,
        operationId: "shot-stale-rev",
        aimAngle: 0.7,
      }),
    ).toThrow("Weapon revision conflict");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter").revision).toBe(2n);
  }

  // Stunned actor
  {
    const f = fixture("pistol");
    f.db.combatAction.insert({
      characterId: "shooter",
      shipId: "ship",
      deckId: "deck",
      definitionId: "",
      mode: "",
      shotSequence: 0n,
      shotMicros: 0n,
      originX: 0,
      originY: 0,
      pointsJson: "[]",
      landX: 0,
      landY: 0,
      detonateMicros: 0n,
      detonated: false,
      blastRadiusM: 0,
      reloadSequence: 0n,
      reloadItemId: "",
      reloadUntilMicros: 0n,
      stunnedUntilMicros: 12_000_000n,
      stunSequence: 1n,
    });
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 0n,
        operationId: "shot-stunned",
        aimAngle: 0.3,
      }),
    ).toThrow("You are stunned");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
  }

  // Dead actor
  {
    const f = fixture("pistol");
    f.db.characterVitals.insert({
      characterId: "shooter",
      health: 0,
      maxHealth: 100,
      state: "dead",
      deathMicros: 9_000_000n,
    });
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 0n,
        operationId: "shot-dead",
        aimAngle: 0.3,
      }),
    ).toThrow("You are dead");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
  }

  // Seated actor (couch seat & pilot station)
  {
    const f = fixture("pistol");
    f.db.couchSeat.insert({ characterId: "shooter", shipId: "ship" });
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 0n,
        operationId: "shot-couch",
        aimAngle: 0.3,
      }),
    ).toThrow("Stand on deck before firing");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
  }
  {
    const f = fixture("pistol");
    f.db.station.insert({ shipId: "ship", occupantId: "shooter" });
    expect(() =>
      fireWithAim(f.ctx, {
        itemId: "item-shooter",
        expectedRevision: 0n,
        operationId: "shot-station",
        aimAngle: 0.3,
      }),
    ).toThrow("Stand on deck before firing");
    expect(f.db.combatAim.characterId.find("shooter")).toBeUndefined();
    expect(f.db.weaponEnergy.itemId.find("item-shooter")).toBeUndefined();
  }
});

test("fireWithAim replays idempotently for identical operationId + aimAngle and rejects conflicting aimAngle", () => {
  const { db, ctx, at, health } = fixture("pistol");
  const args = {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "idem-op-1",
    aimAngle: 0,
  };
  fireWithAim(ctx, args);
  const aimAfterFirst = { ...db.combatAim.characterId.find("shooter") };
  const energyAfterFirst = { ...db.weaponEnergy.itemId.find("item-shooter") };
  const mateHealthAfterFirst = health("mate");

  // Exact replay at a later timestamp: no-op (does not re-fire or mutate combatAim)
  at(11_000_000n);
  fireWithAim(ctx, args);
  // Negative zero normalizes to the same canonical JSON 0: also an idempotent no-op
  fireWithAim(ctx, { ...args, aimAngle: -0 });
  expect(db.combatAim.characterId.find("shooter")).toEqual(aimAfterFirst);
  expect(db.weaponEnergy.itemId.find("item-shooter")).toEqual(energyAfterFirst);
  expect(health("mate")).toBe(mateHealthAfterFirst);

  // Conflicting replay with same operationId and a different aimAngle fails with zero mutation
  expect(() => fireWithAim(ctx, { ...args, aimAngle: 0.5 })).toThrow(
    "Operation ID already used",
  );
  expect(db.combatAim.characterId.find("shooter")).toEqual(aimAfterFirst);
  expect(db.weaponEnergy.itemId.find("item-shooter")).toEqual(energyAfterFirst);
  expect(health("mate")).toBe(mateHealthAfterFirst);

  // Reusing a fireWithAim operationId on legacy fire also fails cleanly
  expect(() =>
    fire(ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "idem-op-1",
    }),
  ).toThrow("Operation ID already used");
});

test("#312: ballistic magazines and battery weapons are strictly finite, never auto-recover, and require compatible refills", () => {
  // 1. Ballistic pistol: 12 whole shots (100 / 8 -> remainder 4 < 8), never passively recovers
  const pistol = fixture("compact-pistol", [5, 0]);
  for (let i = 0; i < 12; i++) {
    pistol.at(10_000_000n + BigInt(i) * 300_000n);
    pistol.shoot();
  }
  expect(pistol.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(4);
  // Advance 60 seconds and tick stepCombat: magazine stays empty (4), NO passive regeneration!
  pistol.at(70_000_000n);
  stepCombat(pistol.ctx);
  expect(pistol.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(4);
  expect(() => pistol.shoot()).toThrow("Magazine empty");
  // Carrying only a power-cell or wrong calibre mag still refuses reload!
  pistol.db.inventoryItem.insert({
    id: "wrong-cell",
    characterId: "shooter",
    definitionId: "power-cell",
    containerId: "pockets",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  pistol.db.inventoryItem.insert({
    id: "wrong-mag",
    characterId: "shooter",
    definitionId: "ammo-mag-carbine",
    containerId: "pockets",
    equipmentSlot: "",
    x: 1,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  expect(() =>
    reload(pistol.ctx, {
      itemId: "item-shooter",
      expectedRevision:
        pistol.db.weaponEnergy.itemId.find("item-shooter").revision,
      operationId: "reload-wrong-only",
    }),
  ).toThrow(/No compatible .* magazine/);
  expect(pistol.db.inventoryItem.id.find("wrong-cell")).toBeDefined();
  expect(pistol.db.inventoryItem.id.find("wrong-mag")).toBeDefined();

  // 2. Battery beam-rifle: finite energy, never auto-recovers, requires power-cell (rejects magazines)
  const beam = fixture("beam-rifle", [5, 0]);
  beam.db.weaponEnergy.insert({
    itemId: "item-shooter",
    energy: 6,
    checkpointMicros: 10_000_000n,
    lastShotMicros: 10_000_000n,
    revision: 1n,
    shotSequence: 1n,
    lastShotAngle: 0,
  });
  beam.at(70_000_000n);
  stepCombat(beam.ctx);
  expect(beam.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(6);
  expect(() => beam.shoot()).toThrow("Battery depleted");
  beam.db.inventoryItem.insert({
    id: "wrong-ballistic-mag",
    characterId: "shooter",
    definitionId: "ammo-mag-carbine",
    containerId: "pockets",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  expect(() =>
    reload(beam.ctx, {
      itemId: "item-shooter",
      expectedRevision: 1n,
      operationId: "beam-reload-no-cell",
    }),
  ).toThrow("No power cell in carried inventory");
  // Add carried power-cells -> R reload consumes 1 cell and adds the exact same +60 energyAmount
  // as useInventoryItem (clamped to capacity), never jumping straight to full on a 150-cap weapon.
  beam.db.inventoryItem.insert({
    id: "cell-1",
    characterId: "shooter",
    definitionId: "power-cell",
    containerId: "pockets",
    equipmentSlot: "",
    x: 2,
    y: 0,
    rotated: false,
    quantity: 3,
  });
  reload(beam.ctx, {
    itemId: "item-shooter",
    expectedRevision: 1n,
    operationId: "beam-reload-ok-1",
  });
  expect(beam.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(66);
  expect(beam.db.inventoryItem.id.find("cell-1").quantity).toBe(2);
  expect(beam.db.inventoryItem.id.find("wrong-ballistic-mag")).toBeDefined();
  // Second cell after reloadMs finishes -> +60 again (66 -> 126)
  beam.at(72_000_000n);
  reload(beam.ctx, {
    itemId: "item-shooter",
    expectedRevision: 2n,
    operationId: "beam-reload-ok-2",
  });
  expect(beam.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(126);
  expect(beam.db.inventoryItem.id.find("cell-1").quantity).toBe(1);
  // Third cell clamps cleanly at capacity (126 + 60 -> 150) and consumes the last cell
  beam.at(74_000_000n);
  reload(beam.ctx, {
    itemId: "item-shooter",
    expectedRevision: 3n,
    operationId: "beam-reload-ok-3",
  });
  expect(beam.db.weaponEnergy.itemId.find("item-shooter").energy).toBe(
    LAB_WEAPONS["beam-rifle"].capacity,
  );
  expect(beam.db.inventoryItem.id.find("cell-1")).toBeUndefined();
});

test("#312: distinct fictional calibres apply distinct armour penetration against armoured targets", () => {
  const equipHeavyChest = (db: any) => {
    db.inventoryItem.insert({
      id: "mate-chest",
      characterId: "mate",
      definitionId: "wardrobe-t2-chest",
      containerId: "",
      equipmentSlot: "chest",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryItem.insert({
      id: "mate-legs",
      characterId: "mate",
      definitionId: "wardrobe-t2-legs",
      containerId: "",
      equipmentSlot: "legs",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
  };
  // Compare two weapons pinned to identical raw damage (40) but different fictional calibres:
  // shotgun-calibre-equivalent vs pistol (0.10 pen) vs rail-rifle (0.65 pen).
  const dart = fixture("pistol");
  equipHeavyChest(dart.db);
  publishRevision(dart.db, "weapon", "pistol", 2n, {
    ...LAB_WEAPONS.pistol,
    damage: 40,
  });
  pin(dart.db, "pistol", 2n);
  dart.shoot();
  const dartDamage = 100 - dart.health("mate");

  const rail = fixture("rail-rifle");
  equipHeavyChest(rail.db);
  publishRevision(rail.db, "weapon", "rail-rifle", 2n, {
    ...LAB_WEAPONS["rail-rifle"],
    damage: 40,
  });
  pin(rail.db, "rail-rifle", 2n);
  rail.shoot();
  const railDamage = 100 - rail.health("mate");

  expect(dartDamage).toBeLessThan(40);
  expect(railDamage).toBeLessThan(40);
  expect(railDamage).toBeGreaterThan(dartDamage);
});

test("deck intent stops at the cursor, clips earlier bodies and binds the operation to the requested elevation and reach", () => {
  const { ctx, db, health, at } = fixture("pistol");
  const args = {
    itemId: "item-shooter",
    expectedRevision: 0n,
    operationId: "point",
    aimAngle: 0,
    aimHeight: 0,
    aimDistance: 0.65,
  };
  for (const invalid of [
    { aimDistance: -1 },
    { aimDistance: Infinity },
    { aimHeight: NaN },
    { aimHeight: 5 },
  ])
    expect(() => fireAt(ctx, { ...args, ...invalid })).toThrow(
      "Invalid deck aim",
    );
  fireAt(ctx, args);
  fireAt(ctx, args);
  expect(() => fireAt(ctx, { ...args, aimDistance: 3 })).toThrow(
    "Operation ID already used",
  );
  expect(health("mate")).toBe(100);
  expect(
    JSON.parse(db.combatAction.characterId.find("shooter").pointsJson),
  ).toEqual([[0, 0.65, 1, 0]]);
  at(12_000_000n);
  fireAt(ctx, {
    ...args,
    operationId: "far",
    expectedRevision: 1n,
    aimDistance: 7,
  });
  expect(health("mate")).toBe(100 - LAB_WEAPONS.pistol.damage);
  const [x, y, hit, h] = JSON.parse(
    db.combatAction.characterId.find("shooter").pointsJson,
  )[0];
  expect(x).toBe(0);
  expect(y).toBeLessThan(3);
  expect(hit).toBe(1);
  expect(h).toBeCloseTo(1.3 * (1 - y / 7));
});

describe("first shot rule and hit direction (#887)", () => {
  const with887 = (weapon: string, mateAt: [number, number]) => {
    const f = fixture(weapon, mateAt);
    f.db.characterStruck = table("characterId");
    // What a death lets go of.
    for (const name of [
      "constructionPilotSeat",
      "constructionPassengerVisit",
      "input",
    ])
      f.db[name] = table("characterId");
    return f;
  };
  const health = (db: any, id = "mate") =>
    db.characterVitals.characterId.find(id)?.health ?? 100;

  test("a rail rifle from out of view leaves half, and its second shot kills as ever", () => {
    const { db, shoot, at } = with887("rail-rifle", [0, 20]);
    shoot();
    expect(health(db)).toBe(50);
    expect(db.characterStruck.characterId.find("mate")).toMatchObject({
      // From behind: the shooter stands at -Y of them.
      sides: 1 << 8,
      space: false,
    });
    at(10_000_000n + 2_000_000n);
    shoot();
    expect(health(db)).toBe(0);
  });
  test("in plain sight the same shot counts in full, and shows its side too", () => {
    const { db, shoot } = with887("rail-rifle", [0, 14]);
    shoot();
    expect(health(db)).toBe(20);
    expect(db.characterStruck.characterId.find("mate").sides).toBe(1 << 8);
  });
  test("a blast points to where it went off, and never spares who threw it", () => {
    const { db, shoot, at, ctx } = with887("grenade", [0, 3]);
    shoot();
    at(12_000_000n);
    stepCombat(ctx);
    const { landY } = db.combatAction.characterId.find("shooter");
    expect(landY).toBeGreaterThan(0);
    // The thrower looks along +Y at it.
    expect(db.characterStruck.characterId.find("shooter")).toMatchObject({
      sides: 1,
      openedMicros: 0n,
    });
    expect(db.characterStruck.characterId.find("mate").openedMicros).toBe(0n);
  });
  test("whoever throws from out of view and walks off is still out of view", () => {
    const { db, shoot, at, ctx } = with887("grenade", [0, 3]);
    shoot();
    db.character.id.update({
      ...db.character.id.find("shooter"),
      localY: -20,
    });
    at(12_000_000n);
    stepCombat(ctx);
    expect(
      db.characterStruck.characterId.find("mate").openedMicros,
    ).toBeGreaterThan(0n);
  });
});

describe("aim freshness under late world steps (#508)", () => {
  test("aim survives late server steps (<6 steps within 1 s), expires at normal speed, and always expires past 1 s", () => {
    const { db, ctx, at } = fixture("pistol");
    db.worldStep = table("id");
    const setStep = (completedSteps: number, last: bigint) => {
      const row = {
        id: 0,
        last,
        elapsed: 0,
        count: 0,
        peak: 0,
        missed: 0,
        overloads: 0,
        steps: 0,
        impacts: 0,
        physicsSteps: 0,
        completedSteps,
      };
      if (db.worldStep.id.find(0)) db.worldStep.id.update(row);
      else db.worldStep.insert(row);
    };

    // 1. Aim at t = 10 s, step = 100.
    setStep(100, 10_000_000n);
    at(10_000_000n);
    setAim(ctx, { active: true, angle: 0 });
    expect(db.combatAim.characterId.find("shooter").updatedStep).toBe(100);

    // 2. Late server: 500 ms passed (>300 ms) but only 2 world steps completed (102 - 100 < 6).
    // stepCombat keeps aim active and fire() succeeds.
    setStep(102, 10_500_000n);
    at(10_500_000n);
    stepCombat(ctx);
    expect(db.combatAim.characterId.find("shooter").active).toBe(true);
    fire(ctx, {
      itemId: "item-shooter",
      expectedRevision: 0n,
      operationId: "late-step-ok",
    });
    expect(db.weaponEnergy.itemId.find("item-shooter").shotSequence).toBe(1n);

    // 3. Normal speed: 6 steps completed (106) and >300 ms -> aim expires.
    setStep(106, 10_600_000n);
    at(10_600_000n);
    expect(() =>
      fire(ctx, {
        itemId: "item-shooter",
        expectedRevision: 1n,
        operationId: "normal-expired",
      }),
    ).toThrow(/Aim intent expired/);
    stepCombat(ctx);
    expect(db.combatAim.characterId.find("shooter").active).toBe(false);

    // 4. Hard cap: refresh aim at step 200, advance > 1 s with 0 completed steps -> still expires!
    setStep(200, 20_000_000n);
    at(20_000_000n);
    setAim(ctx, { active: true, angle: 0 });
    at(21_000_001n);
    expect(() =>
      fire(ctx, {
        itemId: "item-shooter",
        expectedRevision: 1n,
        operationId: "hard-cap-expired",
      }),
    ).toThrow(/Aim intent expired/);
    stepCombat(ctx);
    expect(db.combatAim.characterId.find("shooter").active).toBe(false);
  });
});

describe("a heavy gun spins up (#466)", () => {
  test("the first pull starts the barrels, a second later it fires, and a pause under a second costs nothing", () => {
    const f = fixture("heavy-gun"),
      energy = () => f.db.weaponEnergy.itemId.find("item-shooter")?.energy,
      action = () => f.db.combatAction.characterId.find("shooter");
    f.shoot();
    expect(energy()).toBeUndefined();
    expect(f.health("mate")).toBe(100);
    expect(action().spinStartMicros).toBe(10_000_000n);

    // Too early: nothing happens, whatever the client says.
    f.at(10_900_000n);
    f.shoot();
    expect(energy()).toBeUndefined();

    f.at(11_000_000n);
    f.shoot();
    expect(f.health("mate")).toBe(95);
    expect(energy()).toBe(297);
    f.at(11_900_000n);
    f.shoot();
    expect(energy()).toBe(294);

    // At rest again after a second without a shot.
    f.at(13_000_000n);
    f.shoot();
    expect(energy()).toBe(294);
    expect(action().spinStartMicros).toBe(13_000_000n);
  });

  test("changing the gun or being stunned stops the barrels, and nobody learns the item id", () => {
    const f = fixture("heavy-gun");
    f.shoot();
    const [row] = visibleCombatActions(f.ctx, {
      bodies: [
        {
          location: { deckId: "deck" },
          body: { id: "shooter", shipId: "ship" },
        },
      ],
    });
    expect(row.spinStartMicros).toBe(10_000_000n);
    expect(
      JSON.stringify(row, (_, v) => (typeof v === "bigint" ? `${v}` : v)),
    ).not.toContain("item-shooter");

    const other = f.db.inventoryItem.id.find("item-shooter");
    f.db.inventoryItem.id.delete(other.id);
    f.db.inventoryItem.insert({ ...other, id: "second" });
    f.at(11_100_000n);
    f.shoot(shooterId, "second");
    expect(f.db.weaponEnergy.itemId.find("second")).toBeUndefined();
  });
});

test("Breakwater arms one charge, hits friends and needs another round", () => {
  const { db, ctx, shoot, at, health } = fixture("legend-pl4-breakwater");
  shoot();
  expect(health("mate")).toBe(100);
  expect(() => shoot()).toThrow("Charge still armed");
  at(11_200_000n);
  stepCombat(ctx);
  expect(health("mate")).toBeLessThan(100);
  expect(health("shooter")).toBeLessThan(100);
  at(30_000_000n);
  expect(() => shoot()).toThrow();
  const itemId = "item-shooter",
    expectedRevision = db.weaponEnergy.itemId.find(itemId).revision;
  expect(() =>
    reload(ctx, { itemId, expectedRevision, operationId: "missing" }),
  ).toThrow();
  db.inventoryItem.insert({
    id: "round",
    characterId: "shooter",
    definitionId: "ammo-grenade-charge",
    containerId: "pockets",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 2,
  });
  reload(ctx, { itemId, expectedRevision, operationId: "paid" });
  expect(db.inventoryItem.id.find("round").quantity).toBe(1);
  expect(db.weaponEnergy.itemId.find(itemId).energy).toBe(1);
});
