import { beforeEach, expect, test, vi } from "vitest";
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
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  eraseTestItems,
  isTestCopy,
  noteReload,
  testItemsView,
} from "./armoury";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { useItemInternal } from "./inventory-consumables";
import { mergeStacks, splitStack } from "./inventory-operations";
import { onStationLeave } from "./station-hooks";

type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  itemRoll: "itemId",
  itemEffect: "itemId",
  weaponEnergy: "itemId",
  armouryCopy: "itemId",
  armouryRounds: "weaponId",
  stationPlanHost: "stationId",
  stationVisit: "characterId",
  arenaFighter: "characterId",
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_character: "characterId",
  by_station: "stationId",
  by_kind: "kind",
  by_key: "definitionKey",
  by_ship: "shipId",
};
const key = (v: any) => (v?.toHexString ? v.toHexString() : String(v));
/** Every table the code asks for, empty until something is put in. */
function database() {
  return new Proxy({} as Record<string, any>, {
    get(tables, name: string) {
      const primary = PRIMARY[name] ?? "id",
        rows: Row[] = [];
      return (tables[name] ??= new Proxy(
        {
          rows,
          iter: () => rows.values(),
          insert(row: Row) {
            if (rows.some((r) => key(r[primary]) === key(row[primary])))
              throw Error("duplicate in " + name);
            rows.push({ ...row });
            return row;
          },
        } as Record<string, any>,
        {
          get(own, index: string) {
            if (index in own) return own[index];
            const column = FIELD[index] ?? index,
              is = (v: unknown) => (r: Row) => key(r[column]) === key(v);
            return {
              find: (v: unknown) => rows.find(is(v)),
              filter: (v: unknown) => rows.filter(is(v)),
              update(row: Row) {
                const at = rows.findIndex(
                  (r) => key(r[primary]) === key(row[primary]),
                );
                if (at < 0) throw Error("missing in " + name);
                rows[at] = { ...row };
              },
              delete(v: unknown) {
                const at = rows.findIndex(is(v));
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      ));
    },
  });
}

const STATION = "keystone-test";
let ctx: any, db: Record<string, any>, uuid: number;
const uid = (n: number) =>
  `99999999-9999-4999-8999-${n.toString(16).padStart(12, "0")}`;
const owner = (n: number) => Identity.fromString(String(n).repeat(64));
function person(n: number) {
  const id = `c${n}`;
  db.character.insert({
    id,
    name: id,
    owner: owner(n),
    connected: true,
    shipId: STATION,
    localX: 0,
    localY: 0,
  });
  db.stationVisit.insert({
    characterId: id,
    owner: owner(n),
    stationId: STATION,
    visitId: `v${n}`,
    deck: 2,
    z: 0,
  });
  db.inventoryState.insert({ characterId: id, revision: 1n, kitGranted: true });
  db.inventoryContainer.insert(box(`pockets-${id}`, id, 8, 8, "", true));
  return id;
}
const box = (
  id: string,
  characterId: string,
  width: number,
  height: number,
  parentItemId = "",
  carried = false,
) => ({
  id,
  characterId,
  parentItemId,
  kind: "grid",
  name: id,
  width,
  height,
  maxMassKg: 60,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  shipId: STATION,
  localX: 0,
  localY: 0,
  carried,
});
let operation = 0;
const receipt = (id: string) => ({
  expectedRevision: db.inventoryState.characterId.find(id).revision,
  operationId: `op-${++operation}`,
});
/** A test copy in the pockets or, with storage, on the back. */
function take(characterId: string, definitionId: string) {
  const { maxStack = 1, storage } = inventoryDefinition(definitionId),
    id = uid(++uuid);
  db.inventoryItem.insert({
    id,
    characterId,
    definitionId,
    containerId: storage ? "" : `pockets-${characterId}`,
    equipmentSlot: storage ? "back" : "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: maxStack,
  });
  if (storage)
    db.inventoryContainer.insert(
      box(`box-${id}`, characterId, storage.width, storage.height, id),
    );
  db.armouryCopy.insert({
    itemId: id,
    characterId,
    owner: db.character.id.find(characterId).owner,
    stationId: STATION,
  });
  ctx.sender = db.character.id.find(characterId).owner;
}
const items = (id: string): Row[] => db.inventoryItem.by_character.filter(id);
const real = (id: string, definitionId: string, change: Row = {}) => {
  const row = {
    id: uid(++uuid),
    characterId: id,
    definitionId,
    containerId: `pockets-${id}`,
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
    ...change,
  };
  db.inventoryItem.insert(row);
  return row;
};
beforeEach(() => {
  db = database();
  uuid = 1000;
  ctx = {
    db,
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
    newUuidV4: () => ({ toString: () => uid(++uuid) }),
  };
  db.stationPlanHost.insert({
    stationId: STATION,
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
    stage: "testers",
  });
  person(1);
});

test("the player is told which items are test copies", () => {
  real("c1", "medkit");
  take("c1", "carbine");
  expect(testItemsView(ctx)).toEqual([
    { itemId: items("c1").find((i) => i.definitionId === "carbine")!.id },
  ]);
});

test("leaving takes the copies and nothing else", () => {
  const mine = real("c1", "medkit");
  take("c1", "carbine");
  take("c1", "ammo-mag-carbine");
  onStationLeave(ctx, "c1", STATION);
  expect(items("c1").map((i) => i.id)).toEqual([mine.id]);
  expect(db.armouryCopy.rows).toHaveLength(0);
});

test("a copy somebody else holds goes when either of them leaves", () => {
  person(2);
  take("c1", "carbine");
  const [gun] = items("c1");
  const give = () =>
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find(gun!.id),
      characterId: "c2",
      containerId: "pockets-c2",
      equipmentSlot: "",
    });
  give();
  const before = db.inventoryState.characterId.find("c2").revision;
  onStationLeave(ctx, "c1", STATION);
  expect(items("c2")).toHaveLength(0);
  expect(db.inventoryState.characterId.find("c2").revision).toBe(before + 1n);
  take("c1", "carbine");
  const again = items("c1")[0]!;
  db.inventoryItem.id.update({
    ...again,
    characterId: "c2",
    containerId: "pockets-c2",
    equipmentSlot: "",
  });
  onStationLeave(ctx, "c2", STATION);
  expect(items("c2")).toHaveLength(0);
  expect(db.armouryCopy.rows).toHaveLength(0);
});

test("a split test stack stays a test stack and never joins a real one", () => {
  const stack = inventoryDefinition("ammo-mag-carbine").maxStack ?? 1;
  expect(stack).toBeGreaterThan(1);
  const mine = real("c1", "ammo-mag-carbine", { x: 7, y: 6 });
  take("c1", "ammo-mag-carbine");
  const copy = items("c1").find((i) => i.id !== mine.id)!;
  splitStack(ctx, {
    itemId: copy.id,
    splitQuantity: 1,
    destinationContainerId: "pockets-c1",
    x: 6,
    y: 0,
    rotated: false,
    ...receipt("c1"),
  });
  const part = items("c1").find((i) => i.id !== mine.id && i.id !== copy.id)!;
  expect(isTestCopy(ctx, part.id)).toBe(true);
  for (const [sourceItemId, targetItemId] of [
    [part.id, mine.id],
    [mine.id, copy.id],
  ])
    expect(() =>
      mergeStacks(ctx, { sourceItemId, targetItemId, ...receipt("c1") }),
    ).toThrow(/Test items/);
  eraseTestItems(ctx, "c1");
  expect(items("c1").map((i) => i.id)).toEqual([mine.id]);
});

test("a real item inside a test pack is saved, or the pack waits for it", () => {
  take("c1", "field-pack");
  const pack = items("c1")[0]!,
    inside = db.inventoryContainer.rows.find(
      (c: Row) => c.parentItemId === pack.id,
    );
  const kit = real("c1", "medkit", { containerId: inside.id });
  // Pockets of one cell: no place for the medkit.
  const pockets = db.inventoryContainer.id.find("pockets-c1");
  db.inventoryContainer.id.update({ ...pockets, width: 1, height: 1 });
  onStationLeave(ctx, "c1", STATION);
  expect(
    items("c1")
      .map((i) => i.id)
      .sort(),
  ).toEqual([pack.id, kit.id].sort());
  expect(isTestCopy(ctx, pack.id)).toBe(true);
  db.inventoryContainer.id.update(pockets);
  onStationLeave(ctx, "c1", STATION);
  expect(items("c1")).toMatchObject([
    { id: kit.id, containerId: "pockets-c1" },
  ]);
  expect(db.inventoryContainer.rows).toHaveLength(1);
});

test("rounds that cost nothing leave a player's own gun with the player", () => {
  const gun = real("c1", "carbine"),
    load = (energy: number) => {
      const old = db.weaponEnergy.itemId.find(gun.id);
      if (old) db.weaponEnergy.itemId.update({ ...old, energy });
      else db.weaponEnergy.insert({ itemId: gun.id, energy, revision: 1n });
    },
    note = (before: number, after: number, paid: number) => {
      noteReload(ctx, "c1", gun.id, { before, after, paid });
      load(after);
    },
    left = () => {
      onStationLeave(ctx, "c1", STATION);
      expect(db.armouryRounds.rows).toHaveLength(0);
      return db.weaponEnergy.itemId.find(gun.id).energy;
    };
  // Seven of its own, filled for nothing twice.
  note(7, 30, 0);
  note(12, 30, 0);
  expect(left()).toBe(7);
  // Fewer left than it came with: nothing is added.
  note(7, 30, 0);
  load(3);
  expect(left()).toBe(3);
  // A magazine of the player's own pays for all of it.
  note(3, 30, 0);
  note(10, 30, 30);
  expect(left()).toBe(30);
  // A test gun goes as a whole, so it needs no count.
  take("c1", "carbine");
  const copy = items("c1").find((i) => i.id !== gun.id)!;
  noteReload(ctx, "c1", copy.id, { before: 1, after: 30, paid: 0 });
  expect(db.armouryRounds.rows).toHaveLength(0);
});

test("a magazine used in the arena is kept, so its rounds do not count as paid", () => {
  const gun = real("c1", "carbine", { equipmentSlot: "hand", containerId: "" }),
    own = real("c1", "ammo-mag-carbine", { quantity: 2 });
  const use = (x: number, y: number, energy: number) => {
    // Ten seconds on: the last reload is over.
    ctx.timestamp = {
      microsSinceUnixEpoch: ctx.timestamp.microsSinceUnixEpoch + 10_000_000n,
    };
    db.character.id.update({
      ...db.character.id.find("c1"),
      localX: x,
      localY: y,
    });
    const old = db.weaponEnergy.itemId.find(gun.id),
      row = {
        itemId: gun.id,
        energy,
        checkpointMicros: 0n,
        lastShotMicros: 0n,
        revision: 1n,
      };
    if (old) db.weaponEnergy.itemId.update(row);
    else db.weaponEnergy.insert(row);
    useItemInternal(
      ctx,
      {
        actor: db.character.id.find("c1"),
        data: {
          items: items("c1"),
          containers: db.inventoryContainer.rows,
        },
        carriedContainer: () => true,
        defs: {
          weapon: (i: Row) => LAB_WEAPONS[i.definitionId],
        },
      } as any,
      own.id,
    );
    return db.armouryRounds.weaponId.find(gun.id)?.own;
  };
  // In the arena the magazine stays, and the gun keeps count of its own rounds.
  expect(use(122, 48, 20)).toBe(20);
  expect(db.inventoryItem.id.find(own.id).quantity).toBe(2);
  // In the ready room it is spent, and pays for the load.
  expect(use(110, 47, 20)).toBeUndefined();
  expect(db.inventoryItem.id.find(own.id).quantity).toBe(1);
});
