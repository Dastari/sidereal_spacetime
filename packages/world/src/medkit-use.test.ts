import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {} }));
vi.mock("./construction-doors", () => ({
  constructionCollision: () => ({ segments: [] }),
}));
// Where a dropped item lies is its own contract (inventory-ground-access.test.ts).
vi.mock("./inventory-ground-access", () => ({
  createGroundAccess: () => ({
    drop: (id: string) => "ground:" + id,
    position: () => undefined,
  }),
}));
import { fireWithAim, reload } from "./combat";
import { activateHotbar, equipItem, moveItem } from "./inventory";
import { useInventoryItem } from "./inventory-consumables";
import { dropItem } from "./inventory-operations";
import {
  cancelMedkit,
  ownMedkitView,
  stepMedkits,
  visibleMedkitView,
} from "./medkit-use";
import {
  lifecycleEvents,
  lifecycleTestTables,
  itemDefinitionTestTables,
} from "./lifecycle-test-tables";
import {
  STUDY_EQUIPMENT_KITS,
  STUDY_EVA_FAMILIES,
} from "@sidereal/content/crew-study-equipment";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { every } from "@sidereal/content/test-every";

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
        if (!rows.has(r[primary])) throw Error("missing " + r[primary]);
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

const owner = Identity.fromString("1".repeat(64));
const S = 1_000_000n;

function fixture(health = 40) {
  const mine = { by_character: "characterId" };
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    ship: table("id", { by_owner: "owner" }),
    characterVitals: table("characterId"),
    constructionLocation: table("characterId"),
    constructionInstance: table("id"),
    constructionPilotSeat: table("characterId"),
    constructionFlightBinding: table("shipId"),
    constructionFlightDirty: table("shipId"),
    couchSeat: table("characterId"),
    station: table("shipId"),
    inventoryItem: table("id", mine),
    inventoryContainer: table("id", mine),
    inventoryItemMembership: table("itemId"),
    inventoryContainerScope: table("containerId"),
    inventoryState: table("characterId"),
    inventoryReceipt: table("id", mine),
    inventoryHotbar: table("id", mine),
    storageBinding: table("id", mine),
    characterUniformIssue: table("characterId"),
    combatAim: table("characterId"),
    weaponEnergy: table("itemId"),
    combatImpact: table("characterId"),
    combatReceipt: table("id", mine),
    combatAction: table("characterId"),
    evaBody: table("characterId"),
    evaAirlockCycle: table("characterId"),
    evaSuit: table("characterId"),
    medkitUse: table("characterId"),
    medkitWait: table("characterId"),
  };
  db.ship.insert({ id: "ship", owner, x: 0, y: 0, heading: 0 });
  db.constructionInstance.insert({
    id: "ship",
    revision: 1n,
    documentJson: "{}",
  });
  db.character.insert({
    id: "me",
    owner,
    shipId: "ship",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.constructionLocation.insert({
    characterId: "me",
    instanceId: "ship",
    deckId: "deck",
  });
  const grid = (id: string, carried: boolean, parentItemId = "") =>
    db.inventoryContainer.insert({
      id,
      characterId: "me",
      parentItemId,
      kind: "grid",
      name: id,
      width: 8,
      height: 6,
      maxMassKg: 24,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: "ship",
      localX: 0,
      localY: 0,
      carried,
    });
  const item = (
    id: string,
    definitionId: string,
    containerId: string,
    x: number,
    equipmentSlot = "",
  ) =>
    db.inventoryItem.insert({
      id,
      characterId: "me",
      definitionId,
      containerId,
      equipmentSlot,
      x,
      y: 0,
      rotated: false,
      quantity: 1,
    });
  grid("pockets", true);
  item("pack", "field-pack", "", 0, "back");
  grid("bag", false, "pack");
  item("gun", "carbine", "", 0, "hand");
  item("kit", "medkit", "bag", 0);
  item("kit2", "medkit", "bag", 2);
  item("sidearm", "compact-pistol", "bag", 4);
  item("mag", "ammo-mag-carbine", "pockets", 0);
  db.inventoryState.insert({
    characterId: "me",
    revision: 1n,
    kitGranted: true,
  });
  db.inventoryHotbar.insert({
    id: "me:0",
    characterId: "me",
    slot: 0,
    itemId: "kit",
  });
  db.characterVitals.insert({
    characterId: "me",
    health,
    maxHealth: 100,
    state: "active",
    lastDamageMicros: 100n * S,
    downedUntilMicros: 0n,
    checkpointMicros: 100n * S,
    hitSequence: 3n,
    lastHitDamage: 9,
  });
  let n = 0;
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: 100n * S },
    newUuidV4: () => `uuid-${++n}`,
  };
  const at = (micros: bigint) => {
    ctx.timestamp = { microsSinceUnixEpoch: micros };
  };
  const mutation = () => ({
    expectedRevision: db.inventoryState.characterId.find("me").revision,
    operationId: `op-${++n}`,
  });
  const use = (itemId = "kit") =>
    useInventoryItem(ctx, { ...mutation(), itemId, targetItemId: "" });
  const tick = (micros: bigint) => {
    at(micros);
    stepMedkits(ctx);
  };
  const patch = (name: string, row: object) => {
    const key = name === "character" ? "id" : "characterId";
    db[name][key].update({ ...db[name][key].find("me"), ...row });
  };
  const now = () => db.characterVitals.characterId.find("me").health;
  const outcome = () => db.medkitWait.characterId.find("me")?.outcome;
  return { db, ctx, at, mutation, use, tick, patch, health: now, outcome };
}

test.each([
  ["me", 85],
  ["someone-else", 70],
])("Patch Up learned by %s: my medkit takes me from 20 to %i", (who, to) => {
  const f = fixture(20);
  const mine = { by_character: "characterId" };
  f.db.characterTalent = table("key", mine);
  f.db.characterSkill = table("key", mine);
  f.db.characterTalent.insert({
    key: "k",
    characterId: who,
    node: "patch-up",
  });
  f.use();
  f.tick(102n * S);
  expect(f.health()).toBe(to);
});

test("a medkit heals after 2 s, is used up only then, and the next waits 20 s", () => {
  const f = fixture();
  f.use();
  expect(f.health()).toBe(40);
  expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
  expect(ownMedkitView(f.ctx)[0]).toMatchObject({
    itemId: "kit",
    startedMicros: 100n * S,
    finishMicros: 102n * S,
  });
  f.tick(102n * S - 1n);
  expect(f.health()).toBe(40);
  f.tick(102n * S);
  expect(f.health()).toBe(90);
  expect(f.db.inventoryItem.id.find("kit")).toBeUndefined();
  expect(f.db.inventoryItem.id.find("kit2")).toBeDefined();
  // the emptied hotbar slot, the revision and one event come with the same transaction
  expect(f.db.inventoryHotbar.id.find("me:0").itemId).toBe("");
  expect(f.db.inventoryState.characterId.find("me").revision).toBe(3n);
  expect(
    lifecycleEvents(f.db).map((e) => [e.objectId, e.kind, e.actorId]),
  ).toEqual([["kit", "object.destroyed", "me"]]);
  expect(ownMedkitView(f.ctx)[0]).toMatchObject({
    itemId: "",
    readyMicros: 122n * S,
    outcome: "healed",
    healed: 50,
    sequence: 1n,
  });
  // a tick later nothing more happens
  f.tick(103n * S);
  expect(f.health()).toBe(90);
  expect(() => f.use("kit2")).toThrow("Next medkit in 19 s");
  f.at(122n * S - 1n);
  expect(() => f.use("kit2")).toThrow("Next medkit in 1 s");
  f.at(122n * S);
  f.patch("characterVitals", {
    health: 10,
    lastDamageMicros: 122n * S,
    checkpointMicros: 122n * S,
  });
  f.use("kit2");
  expect(f.db.medkitUse.characterId.find("me").itemId).toBe("kit2");
});

test.each([
  ["medkit-ampoule", 25, 1n, 10n],
  ["medkit", 50, 2n, 20n],
  ["medkit-cuff", 75, 3n, 30n],
] as const)(
  "%s restores %i health after its own use time and wait",
  (kind, heal, use, wait) => {
    const f = fixture(10);
    const kit = f.db.inventoryItem.id.find("kit");
    f.db.inventoryItem.id.update({ ...kit, definitionId: kind });
    f.use();
    f.tick((100n + use) * S - 1n);
    expect(f.health()).toBe(10);
    f.tick((100n + use) * S);
    expect(f.health()).toBe(10 + heal);
    expect(f.db.inventoryItem.id.find("kit")).toBeUndefined();
    expect(ownMedkitView(f.ctx)[0]).toMatchObject({
      readyMicros: (100n + use + wait) * S,
      outcome: "healed",
      healed: heal,
    });
  },
);

test("one wait covers every kind, and a smaller kit cannot shorten it", () => {
  const f = fixture(10);
  const become = (id: string, definitionId: string) =>
    f.db.inventoryItem.id.update({
      ...f.db.inventoryItem.id.find(id),
      definitionId,
    });
  become("kit", "medkit-cuff");
  become("kit2", "medkit-ampoule");
  f.use();
  f.tick(103n * S);
  expect(f.health()).toBe(85);
  f.at(114n * S); // the ampoule's own 10 s would be over
  expect(() => f.use("kit2")).toThrow("Next medkit in 19 s");
  f.at(133n * S);
  f.patch("characterVitals", {
    health: 10,
    lastDamageMicros: 133n * S,
    checkpointMicros: 133n * S,
  });
  f.use("kit2");
  f.tick(134n * S);
  expect(f.health()).toBe(35);
  // now the ampoule was used last, so its wait counts
  expect(ownMedkitView(f.ctx)[0]!.readyMicros).toBe(144n * S);
});

test("no kind starts at full health, and none is spent by dying during its use", () => {
  for (const kind of ["medkit-ampoule", "medkit-cuff"]) {
    const full = fixture(100);
    const set = (f: typeof full) =>
      f.db.inventoryItem.id.update({
        ...f.db.inventoryItem.id.find("kit"),
        definitionId: kind,
      });
    set(full);
    expect(() => full.use()).toThrow("Health is already full");
    const f = fixture(40);
    set(f);
    f.use();
    f.patch("characterVitals", { state: "dead", health: 0 });
    f.tick(103n * S);
    expect(f.outcome()).toBe("died");
    expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
    expect(ownMedkitView(f.ctx)[0]!.readyMicros).toBe(0n);
  }
});

test("a hit during use neither stops nor delays the heal", () => {
  const f = fixture();
  f.use();
  f.patch("characterVitals", {
    health: 12,
    lastDamageMicros: 101n * S,
    checkpointMicros: 101n * S,
    hitSequence: 4n,
  });
  f.tick(101n * S);
  expect(f.db.medkitUse.characterId.find("me")).toBeDefined();
  f.tick(102n * S);
  expect(f.health()).toBe(62);
});

test("a second click neither restarts, cancels nor queues a use", () => {
  const f = fixture();
  f.use();
  f.at(101n * S);
  expect(() => f.use()).toThrow("Already using a medkit");
  expect(() => f.use("kit2")).toThrow("Already using a medkit");
  expect(f.db.medkitUse.characterId.find("me").finishMicros).toBe(102n * S);
});

test("a retry of the same accepted request starts nothing new", () => {
  const f = fixture();
  const request = { ...f.mutation(), itemId: "kit", targetItemId: "" };
  useInventoryItem(f.ctx, request);
  f.tick(102n * S);
  useInventoryItem(f.ctx, request);
  expect(f.db.medkitUse.characterId.find("me")).toBeUndefined();
  expect(f.db.inventoryItem.id.find("kit2")).toBeDefined();
});

test("every interruption stops the use, keeps the medkit and starts no wait", () =>
  every(
    [
      [
        "firing",
        "fired",
        (f: ReturnType<typeof fixture>) =>
          fireWithAim(f.ctx, {
            itemId: "gun",
            expectedRevision: 0n,
            operationId: "shot",
            aimAngle: 0,
          }),
      ],
      [
        "reloading",
        "reloaded",
        (f: ReturnType<typeof fixture>) => {
          f.db.weaponEnergy.insert({
            itemId: "gun",
            energy: 1,
            checkpointMicros: 100n * S,
            lastShotMicros: 99n * S,
            revision: 0n,
            shotSequence: 1n,
            lastShotAngle: 0,
          });
          reload(f.ctx, {
            itemId: "gun",
            expectedRevision: 0n,
            operationId: "reload",
          });
        },
      ],
      [
        "cancelling",
        "cancelled",
        (f: ReturnType<typeof fixture>) => cancelMedkit(f.ctx),
      ],
      [
        "sprinting",
        "sprinted",
        (f: ReturnType<typeof fixture>) =>
          f.patch("character", { sprinting: true }),
      ],
      [
        "dying",
        "died",
        (f: ReturnType<typeof fixture>) =>
          f.patch("characterVitals", { state: "dead" }),
      ],
      [
        "disconnecting",
        "left",
        (f: ReturnType<typeof fixture>) =>
          f.patch("character", { connected: false }),
      ],
      [
        "being stunned",
        "stunned",
        (f: ReturnType<typeof fixture>) =>
          f.db.combatAction.insert({
            characterId: "me",
            stunnedUntilMicros: 103n * S,
            reloadUntilMicros: 0n,
            reloadItemId: "",
          }),
      ],
      [
        "sitting down",
        "seat",
        (f: ReturnType<typeof fixture>) =>
          f.db.couchSeat.insert({ characterId: "me", objectId: "sofa" }),
      ],
      [
        "taking the helm",
        "seat",
        (f: ReturnType<typeof fixture>) =>
          f.db.station.insert({ shipId: "ship", occupantId: "me" }),
      ],
      [
        "changing ship",
        "seat",
        (f: ReturnType<typeof fixture>) =>
          f.patch("character", { shipId: "other" }),
      ],
      [
        "cycling an airlock",
        "airlock",
        (f: ReturnType<typeof fixture>) =>
          f.db.evaAirlockCycle.insert({ characterId: "me" }),
      ],
      [
        "dropping the medkit",
        "kit",
        (f: ReturnType<typeof fixture>) =>
          dropItem(f.ctx, { ...f.mutation(), itemId: "kit" }),
      ],
      [
        "dropping the backpack it is in",
        "kit",
        (f: ReturnType<typeof fixture>) =>
          dropItem(f.ctx, { ...f.mutation(), itemId: "pack" }),
      ],
      [
        "moving the medkit",
        "kit",
        (f: ReturnType<typeof fixture>) =>
          moveItem(f.ctx, {
            ...f.mutation(),
            itemId: "kit",
            containerId: "pockets",
            x: 4,
            y: 0,
            rotated: false,
          }),
      ],
      [
        "swapping weapons",
        "hands",
        (f: ReturnType<typeof fixture>) =>
          equipItem(f.ctx, { ...f.mutation(), itemId: "sidearm" }),
      ],
    ],
    (_, why, act) => {
      const f = fixture();
      f.use();
      f.at(101n * S);
      act(f);
      f.tick(101n * S + 50_000n);
      expect(f.outcome()).toBe(why);
      expect(f.db.medkitUse.characterId.find("me")).toBeUndefined();
      // Not even a finish in the same tick heals or spends anything.
      f.tick(102n * S);
      expect(f.health()).toBe(40);
      expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
      expect(ownMedkitView(f.ctx)[0]!.readyMicros).toBe(0n);
    },
  ));

test("dying on the finishing tick gives no heal", () => {
  const f = fixture();
  f.use();
  f.patch("characterVitals", { state: "dead", health: 0 });
  f.tick(102n * S);
  expect(f.outcome()).toBe("died");
  expect(f.health()).toBe(0);
  expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
});

test("stopping and restarting does not reset or shorten an earlier wait", () => {
  const f = fixture(10);
  f.use();
  f.tick(102n * S);
  f.at(122n * S);
  f.patch("characterVitals", {
    health: 10,
    lastDamageMicros: 122n * S,
    checkpointMicros: 122n * S,
  });
  f.use("kit2");
  cancelMedkit(f.ctx);
  cancelMedkit(f.ctx); // repeat is harmless
  expect(f.db.medkitWait.characterId.find("me")).toMatchObject({
    readyMicros: 122n * S,
    sequence: 2n,
  });
  // death, a respawn and a reconnect all leave the wait alone
  f.use("kit2");
  f.tick(124n * S);
  f.patch("character", { connected: false });
  f.patch("character", { connected: true });
  f.patch("characterVitals", { state: "dead" });
  f.patch("characterVitals", {
    state: "active",
    health: 50,
    lastDamageMicros: 125n * S,
    checkpointMicros: 125n * S,
  });
  f.at(130n * S);
  f.db.inventoryItem.insert({
    ...f.db.inventoryItem.id.find("gun"),
    id: "kit3",
    definitionId: "medkit",
    equipmentSlot: "",
    containerId: "bag",
    x: 0,
  });
  expect(() => f.use("kit3")).toThrow("Next medkit in 14 s");
});

test("health that fills by itself keeps the medkit", () => {
  const f = fixture(98);
  f.patch("characterVitals", { lastDamageMicros: 0n });
  f.use();
  f.tick(102n * S);
  expect(f.outcome()).toBe("full");
  expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
});

test("every unfit state refuses the start and changes nothing", () =>
  every(
    [
      [
        "full health",
        "Health is already full",
        (f: ReturnType<typeof fixture>) =>
          f.patch("characterVitals", { health: 100 }),
      ],
      [
        "sprinting",
        "Stop sprinting",
        (f: ReturnType<typeof fixture>) =>
          f.patch("character", { sprinting: true }),
      ],
      [
        "an airlock cycle",
        "Wait for the airlock",
        (f: ReturnType<typeof fixture>) =>
          f.db.evaAirlockCycle.insert({ characterId: "me" }),
      ],
      [
        "a reload in progress",
        "Finish reloading",
        (f: ReturnType<typeof fixture>) =>
          f.db.combatAction.insert({
            characterId: "me",
            stunnedUntilMicros: 0n,
            reloadItemId: "gun",
            reloadUntilMicros: 101n * S,
          }),
      ],
      [
        "death",
        "You are dead",
        (f: ReturnType<typeof fixture>) =>
          f.patch("characterVitals", { state: "dead" }),
      ],
    ],
    (_, message, act) => {
      const f = fixture();
      act(f);
      expect(() => f.use()).toThrow(message);
      expect(f.db.medkitUse.characterId.find("me")).toBeUndefined();
      expect(f.db.inventoryItem.id.find("kit")).toBeDefined();
    },
  ));

test("the hotbar takes the medkit in hand rather than healing; using it from there still waits", () => {
  const f = fixture();
  activateHotbar(f.ctx, { ...f.mutation(), slot: 0 });
  expect(f.health()).toBe(40);
  expect(f.db.inventoryItem.id.find("kit").equipmentSlot).toBe("hand");
  f.use();
  f.tick(101n * S);
  expect(f.health()).toBe(40);
  f.tick(102n * S);
  expect(f.health()).toBe(90);
});

test("others see only that a visible body is using a medkit, and for how long", () => {
  const f = fixture();
  f.use();
  expect(visibleMedkitView(f.ctx, ["someone", "me", "me"])).toEqual([
    {
      characterId: "me",
      definitionId: "medkit",
      startedMicros: 100n * S,
      finishMicros: 102n * S,
    },
  ]);
  expect(visibleMedkitView(f.ctx, ["someone"])).toEqual([]);
});

test("liquid oxygen fills the suit somebody wears, and only when there is room", () => {
  const f = fixture();
  const items = f.db.inventoryItem;
  items.insert({
    ...items.id.find("mag"),
    ...{ id: "air", definitionId: "liquid-oxygen", x: 4, quantity: 2 },
  });
  f.db.evaSuit.insert({
    ...{ characterId: "me", oxygenLitres: 10, powerJ: 5, revision: 1n },
  });
  expect(() => f.use("air")).toThrow("Wear a complete space suit first");
  for (const id of ["pack", "kit", "kit2", "sidearm"]) items.id.delete(id);
  f.db.inventoryContainer.id.delete("bag");
  for (const id of STUDY_EQUIPMENT_KITS[`study-eva-${STUDY_EVA_FAMILIES[0]}`])
    items.insert({
      ...{ ...items.id.find("mag"), id: "worn-" + id, definitionId: id },
      ...{ containerId: "", equipmentSlot: inventoryDefinition(id).equipSlot },
    });
  f.use("air");
  expect(f.db.evaSuit.characterId.find("me")).toMatchObject({
    ...{ oxygenLitres: 100, powerJ: 5, revision: 2n },
  });
  expect(() => f.use("air")).toThrow("full");
  expect(items.id.find("air").quantity).toBe(1);
});

test("a carried kit services one filter and distilled water tops up the recycler only aboard", () => {
  const f = fixture(),
    { db } = f,
    items = db.inventoryItem;
  db.shipInstruments = table("shipId");
  db.shipPowerDevice = table("id", { by_ship: "shipId" });
  db.shipPowerState = table("shipId");
  db.shipPowerDevice.insert({
    id: "unit",
    shipId: "ship",
    mountId: "mount:life",
    definition: "ship-components-v1@4/life-support.sm@1",
  });
  db.shipInstruments.insert({
    shipId: "ship",
    samplesJson: JSON.stringify({
      tanks: {},
      heat: {},
      air: {
        at: 100,
        holes: 0,
        flying: false,
        shore: false,
        recovery: 0.7,
        stores: { unit: { water: 3, wear: 0.8, rise: 0, oxygen: 25 } },
      },
    }),
  });
  const store = () =>
    JSON.parse(db.shipInstruments.shipId.find("ship").samplesJson).air.stores
      .unit;
  for (const [id, x] of [
    ["patch-kit", 3],
    ["distilled-water", 5],
  ] as const)
    items.insert({
      ...items.id.find("mag"),
      id,
      definitionId: id,
      x,
      quantity: 2,
    });
  db.evaBody.insert({ characterId: "me" });
  expect(() => f.use("patch-kit")).toThrow(/Board/);
  db.evaBody.characterId.delete("me");
  f.use("patch-kit");
  expect(store()).toMatchObject({ water: 3, wear: 0, oxygen: 25 });
  expect(() => f.use("patch-kit")).toThrow(/No worn/);
  expect(items.id.find("patch-kit").quantity).toBe(1);
  f.use("distilled-water");
  expect(store()).toMatchObject({ water: 4, wear: 0, oxygen: 25 });
  expect(items.id.find("distilled-water").quantity).toBe(1);
});
