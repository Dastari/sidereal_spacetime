import { stepLockMaintenance } from "./station-lock-maintenance";
import { tradedShelves } from "@sidereal/sim/station-economy";
import { setUpShelves, moveStock, shelfRow } from "./station-economy";
import { stepStationWatch } from "./station-watch";
import { lockRules } from "@sidereal/content/station-panels";
import { lockKey } from "./station-lock-rights";
import { returnTaking } from "./station-lockers";
import { stepLockWork } from "./station-lock-work";
/** Racks and suit stands of the station against the real module (#654). */
import { beforeEach, describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { FIXTURE_REACH_M, fixtureSide } from "@sidereal/sim/station-armoury";
import {
  rackContainerId,
  rackSlotOf,
  stationRacks,
} from "@sidereal/sim/station-racks";
import { stationStructure } from "@sidereal/sim/station-structure";
import { compartmentAtmosphereId } from "./airlock-field";
import { insertShipStock } from "./ship-cargo-operator";
import { itemDefinitions } from "./item-definitions";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { placeOnStation } from "./station-plan-host";
import { onStationLeave } from "./station-hooks";
import { stationPlaceOf } from "./station-visit";
import { rackInReach } from "./station-racks";

const STATION = "keystone-test";
const station = stationStructure("keystone", 3)!;
const racks = stationRacks(station);
const GUNS = "armoury/rack.gun-1";
let world: WorldTestContext;
let operations = 0;
const op = () => "rack-test-" + String(++operations).padStart(4, "0");
type Module = typeof worldModule;
interface Player {
  session: TestSession;
  characterId: string;
}
const db = () => world.harness.db;
const as = (p: Player, name: keyof Module, args: object = {}) =>
  world.harness.withReducerTx(p.session.auth, (ctx) => {
    (worldModule[name] as any)(ctx, args);
  });
const view = (p: Player, name: keyof Module): any[] =>
  world.harness.withReducerTx(p.session.auth, (ctx) =>
    (worldModule[name] as any)(ctx),
  ) as any;

/** To the free side of a piece of furniture. */
function standAt(p: Player, rackId: string) {
  const { crate } = racks.get(rackId)!,
    containerId = rackContainerId(STATION, rackId),
    [ax, ay] = crate.at;
  for (let turn = 0; turn < 16; turn++) {
    const a = (turn * Math.PI) / 8;
    for (const away of [1.2, 1.6, 2]) {
      const x = ax + Math.cos(a) * away,
        y = ay + Math.sin(a) * away;
      let there = false;
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        if (
          station.roomAt(crate.deck, x, y)?.id !== crate.room ||
          !placeOnStation(ctx, p.characterId, STATION, {
            deck: crate.deck,
            x,
            y,
          })
        )
          return;
        const place = stationPlaceOf(ctx, p.characterId)!;
        there = rackInReach(ctx, place, containerId);
      });
      if (there) return containerId;
    }
  }
  throw Error("no room to stand at " + rackId);
}
function player(name: string): Player {
  const session = world.connectDevPlayer(name);
  const { characterId } = world.enterPlayer(session, name);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    worldModule.operatorSetStationTester(ctx, {
      operationId: op(),
      characterId,
      allowed: true,
    });
  });
  return { session, characterId };
}
const open = (p: Player, rackId: string) => {
  const containerId = standAt(p, rackId);
  as(p, "openStationRack", { rackId });
  return containerId;
};
const hanging = (containerId: string) => [
  ...db().inventoryItem.by_container.filter(containerId),
];
const items = (p: Player) => [
  ...db().inventoryItem.by_character.filter(p.characterId),
];
const inSlot = (p: Player, slot: string) =>
  items(p).find((i) => i.equipmentSlot === slot);
const pockets = (p: Player) =>
  [...db().inventoryContainer.by_character.filter(p.characterId)].find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  )!;
const bag = (itemId: string) =>
  [...db().inventoryContainer.by_parent_item.filter(itemId)][0]!;
const placeOf = (rackId: string, containerId: string, slotId: string) =>
  hanging(containerId).find(
    (i) => rackSlotOf(racks.get(rackId)!, i)?.spec.slotId === slotId,
  );
const revisions = (p: Player) => ({
  operationId: op(),
  expectedCharacterRevision: db().inventoryState.characterId.find(
    p.characterId,
  )!.revision,
});
const scope = (id: string) =>
  db().inventoryContainerScope.containerId.find(id)!.revision;
const member = (id: string) =>
  db().inventoryItemMembership.itemId.find(id)!.revision;
const equip = (p: Player, itemId: string, from: string) =>
  as(p, "equipScopedCargoItem", {
    ...revisions(p),
    itemId,
    expectedItemRevision: member(itemId),
    sourceContainerId: from,
    expectedSourceRevision: scope(from),
  });
const move = (
  p: Player,
  itemId: string,
  from: string,
  to: string,
  at: { x: number; y: number; rotated: boolean },
) =>
  as(p, "transferScopedCargoItem", {
    ...revisions(p),
    itemId,
    expectedItemRevision: member(itemId),
    sourceContainerId: from,
    expectedSourceRevision: scope(from),
    destinationContainerId: to,
    expectedDestinationRevision: scope(to),
    ...at,
  });
const swap = (p: Player, stand: string) =>
  as(p, "exchangeSuitLocker", {
    ...revisions(p),
    sourceContainerId: stand,
    expectedSourceRevision: scope(stand),
  });
/** Something of the player's own, in the pockets or worn. */
function own(p: Player, definitionId: string, at: object = {}) {
  let id = "";
  // Read before: the harness cannot be asked while a transaction is open.
  const box = pockets(p);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const root = ctx.db.inventoryContainerScope.containerId.find(box.id)!,
      stock = [
        { id: "", definitionId, x: 0, y: 0, rotated: false, quantity: 1 },
      ];
    insertShipStock(ctx, itemDefinitions(ctx), box, root, stock);
    id = stock[0]!.id;
    const row = ctx.db.inventoryItem.id.find(id)!;
    ctx.db.inventoryItem.id.update({
      ...row,
      characterId: p.characterId,
      ...at,
    });
    ctx.db.inventoryItemMembership.itemId.update({
      ...ctx.db.inventoryItemMembership.itemId.find(id)!,
      rootCharacterId: p.characterId,
      containerId: (at as any).containerId ?? box.id,
    });
  });
  return id;
}
const worn = (p: Player, definitionId: string) =>
  own(p, definitionId, {
    containerId: "",
    equipmentSlot: inventoryDefinition(definitionId)!.equipSlot,
  });
/** Only what this test gives them. */
function strip(p: Player) {
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (const item of [
      ...ctx.db.inventoryItem.by_character.filter(p.characterId),
    ]) {
      for (const box of [
        ...ctx.db.inventoryContainer.by_parent_item.filter(item.id),
      ]) {
        ctx.db.inventoryContainer.id.delete(box.id);
        ctx.db.inventoryContainerScope.containerId.delete(box.id);
      }
      ctx.db.inventoryItem.id.delete(item.id);
      ctx.db.inventoryItemMembership.itemId.delete(item.id);
    }
  });
}
const leave = (p: Player) => {
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    onStationLeave(ctx, p.characterId, STATION);
  });
  walkAway(p);
};
/** Run the racks' timers that are due. */
function pass(seconds: number) {
  world.advanceMicros(BigInt(seconds) * 1_000_000n);
  const now = world.harness.clock.now().microsSinceUnixEpoch;
  for (const timer of [...db().stationRackTimer.iter()])
    if (
      timer.scheduledAt.tag === "Time" &&
      timer.scheduledAt.value.microsSinceUnixEpoch <= now
    )
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        ctx.db.stationRackTimer.scheduledId.delete(timer.scheduledId);
        worldModule.restStationRack(ctx, { timer });
      });
}
const walkAway = (p: Player) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    expect(
      placeOnStation(ctx, p.characterId, STATION, { deck: 2, x: 110, y: 48 }),
    ).toBe(true);
  });
const rackRows = () => ({
  containers: [...db().inventoryContainer.iter()].filter((c) =>
    c.id.startsWith("rack:"),
  ).length,
  copies: [...db().armouryCopy.iter()].length,
  policies: [...db().inventoryContainerSlotPolicy.iter()].filter((c) =>
    c.containerId.startsWith("rack:"),
  ).length,
});

let rhea: Player;
beforeEach(() => {
  world = createWorldTestContext();
  const [system] = [...db().worldSystem.iter()];
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    worldModule.operatorPlaceStation(ctx, {
      operationId: op(),
      stationId: STATION,
      planId: "keystone",
      planRevision: 3,
      systemId: system!.id,
      name: "Keystone",
      factionId: "",
      x: 0,
      y: 0,
      heading: 0,
      stage: "testers",
    });
  });
  rhea = player("rhea");
  strip(rhea);
});

describe("a gun rack", () => {
  test("has rows only while it is in use", () => {
    expect(rackRows()).toEqual({ containers: 0, copies: 0, policies: 0 });
    const rack = open(rhea, GUNS);
    expect(hanging(rack).map((i) => i.definitionId)).toEqual([
      "carbine",
      "long-rifle",
      "compact-carbine",
    ]);
    expect(rackRows()).toEqual({ containers: 1, copies: 3, policies: 1 });
    // Opening it again changes nothing.
    as(rhea, "openStationRack", { rackId: GUNS });
    expect(rackRows().copies).toBe(3);
    pass(61);
    expect(rackRows().containers).toBe(1);
    walkAway(rhea);
    pass(21);
    expect(rackRows()).toEqual({ containers: 0, copies: 0, policies: 0 });
    expect([...db().stationRackTimer.iter()]).toEqual([]);
    expect([...db().itemRoll.iter()]).toEqual([]);
  });

  test("opens only from beside it", () => {
    standAt(rhea, GUNS);
    walkAway(rhea);
    expect(() => as(rhea, "openStationRack", { rackId: GUNS })).toThrow(
      /Step up/,
    );
    expect(() => as(rhea, "openStationRack", { rackId: "nothing" })).toThrow();
  });

  test("a gun goes into the hands and is a test copy that leaves with nobody", () => {
    const rack = open(rhea, GUNS),
      gun = placeOf(GUNS, rack, "place-1")!;
    expect(view(rhea, "ownReachableCargoContainers")).toMatchObject([
      { id: rack, name: "Gun rack" },
    ]);
    expect(view(rhea, "ownReachableCargoItems")).toHaveLength(3);
    expect(view(rhea, "visibleRackSlots")).toEqual([]);
    equip(rhea, gun.id, rack);
    expect(inSlot(rhea, "hand")!.id).toBe(gun.id);
    expect(view(rhea, "ownTestItems")).toEqual([{ itemId: gun.id }]);
    // The hook is seen empty, without a word about the item.
    expect(view(rhea, "visibleRackSlots")).toEqual([
      {
        id: `${rack}|place-1`,
        rackId: GUNS,
        slotId: "place-1",
        definitionId: "",
      },
    ]);
    expect(db().itemRoll.itemId.find(gun.id)!.source).toBe("test");
    leave(rhea);
    expect(items(rhea)).toEqual([]);
    expect(db().armouryCopy.itemId.find(gun.id)).toBeFalsy();
  });

  test("a player's own gun hangs there for all to see and stays theirs", () => {
    const rack = open(rhea, GUNS),
      gun = placeOf(GUNS, rack, "place-1")!,
      mine = own(rhea, "shotgun");
    equip(rhea, gun.id, rack);
    move(rhea, mine, pockets(rhea).id, rack, { x: 0, y: 0, rotated: true });
    expect(view(rhea, "visibleRackSlots")).toMatchObject([
      { slotId: "place-1", definitionId: "shotgun" },
    ]);
    expect(db().armouryCopy.itemId.find(mine)).toBeFalsy();
    const kade = player("kade");
    standAt(kade, GUNS);
    strip(kade);
    expect(view(kade, "visibleRackSlots")).toMatchObject([
      { slotId: "place-1", definitionId: "shotgun" },
    ]);
    expect(() => equip(kade, mine, rack)).toThrow(/belongs to rhea/i);
    // It stays when the player leaves, and the other hooks fill up again.
    const other = placeOf(GUNS, rack, "place-2")!;
    equip(kade, other.id, rack);
    leave(rhea);
    leave(kade);
    pass(61);
    expect(placeOf(GUNS, rack, "place-1")!.id).toBe(mine);
    expect(hanging(rack).map((i) => i.definitionId)).toEqual(
      expect.arrayContaining(["shotgun", "long-rifle", "compact-carbine"]),
    );
    expect(hanging(rack)).toHaveLength(3);
    // Back for it.
    standAt(rhea, GUNS);
    equip(rhea, mine, rack);
    expect(inSlot(rhea, "hand")!.id).toBe(mine);
    expect([...db().stationRackGuest.iter()]).toEqual([]);
    walkAway(rhea);
    pass(61);
    expect(rackRows().containers).toBe(0);
    expect(inSlot(rhea, "hand")!.id).toBe(mine);
  });

  test("a hook takes only its kind of thing, and only one", () => {
    const rack = open(rhea, GUNS),
      kit = own(rhea, "medkit"),
      at = { x: 0, y: 0, rotated: false };
    expect(() => move(rhea, kit, pockets(rhea).id, rack, at)).toThrow();
    equip(rhea, placeOf(GUNS, rack, "place-1")!.id, rack);
    expect(() => move(rhea, kit, pockets(rhea).id, rack, at)).toThrow(
      /Long guns and heavy weapons only/,
    );
    expect(db().inventoryItem.id.find(kit)!.containerId).toBe(pockets(rhea).id);
  });

  test("a bound gun hangs there bound, and never goes to somebody else", () => {
    const rack = open(rhea, GUNS),
      mine = own(rhea, "shotgun");
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.itemBinding.insert({
        itemId: mine,
        characterId: rhea.characterId,
        cause: "equip",
        boundMicros: 1n,
      });
    });
    equip(rhea, placeOf(GUNS, rack, "place-3")!.id, rack);
    move(rhea, mine, pockets(rhea).id, rack, { x: 4, y: 0, rotated: true });
    expect(db().itemBinding.itemId.find(mine)).toBeTruthy();
    const kade = player("kade");
    standAt(kade, GUNS);
    strip(kade);
    expect(() => equip(kade, mine, rack)).toThrow();
    equip(rhea, mine, rack);
    expect(inSlot(rhea, "hand")!.id).toBe(mine);
  });
});

describe("a suit stand", () => {
  const STAND = [...racks.values()].find(
    (r) =>
      r.policy.swapSlots?.includes("back") &&
      r.policy.swapSlots.includes("chest") &&
      !r.policy.swapSlots.includes("uniform"),
  )!.id;

  test("the outfits change places and the bag is emptied into the new one", () => {
    const jumpsuit = worn(rhea, "wardrobe-basic-jumpsuit"),
      pack = worn(rhea, "field-pack"),
      kit = own(rhea, "medkit", { containerId: bag(pack).id }),
      stand = open(rhea, STAND),
      set = racks.get(STAND)!.policy.swapSlots!;
    swap(rhea, stand);
    for (const slot of set) {
      const piece = inSlot(rhea, slot)!;
      expect(db().armouryCopy.itemId.find(piece.id)?.characterId).toBe(
        rhea.characterId,
      );
    }
    // The stand has no overall, so theirs stays on.
    expect(inSlot(rhea, "uniform")!.id).toBe(jumpsuit);
    expect(hanging(stand).map((i) => i.id)).toEqual([pack]);
    const newBag = bag(inSlot(rhea, "back")!.id);
    expect(db().inventoryItem.id.find(kit)!.containerId).toBe(newBag.id);
    // A figure in a player's things is left as it is.
    leave(rhea);
    expect(inSlot(rhea, "back")!.id).toBe(pack);
    expect(db().inventoryItem.id.find(kit)!.containerId).toBe(bag(pack).id);
    expect(
      items(rhea)
        .map((i) => i.id)
        .sort(),
    ).toEqual([jumpsuit, pack, kit].sort());
    for (const { id } of items(rhea))
      expect(
        db().inventoryItemMembership.itemId.find(id)!.rootCharacterId,
      ).toBe(rhea.characterId);
    pass(61);
    expect(rackRows()).toEqual({ containers: 0, copies: 0, policies: 0 });
  });

  test("and back again with a second press", () => {
    const pack = worn(rhea, "field-pack"),
      kit = own(rhea, "medkit", { containerId: bag(pack).id }),
      stand = open(rhea, STAND),
      before = hanging(stand)
        .map((i) => i.id)
        .sort();
    swap(rhea, stand);
    swap(rhea, stand);
    expect(
      hanging(stand)
        .map((i) => i.id)
        .sort(),
    ).toEqual(before);
    expect(
      items(rhea)
        .map((i) => i.id)
        .sort(),
    ).toEqual([pack, kit].sort());
    expect(db().inventoryItem.id.find(kit)!.containerId).toBe(bag(pack).id);
    expect(view(rhea, "ownTestItems")).toEqual([]);
  });

  test("a bag that does not fit into the new one: refused, nothing changes", () => {
    const pack = worn(rhea, "field-pack"),
      stand = open(rhea, STAND),
      small = bag(hanging(stand).find((i) => bag(i.id))!.id);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.inventoryContainer.id.update({ ...small, width: 1, height: 1 });
    });
    own(rhea, "medkit", { containerId: bag(pack).id });
    const state = () => [items(rhea), hanging(stand)],
      before = state();
    expect(() => swap(rhea, stand)).toThrow(
      /What is in your backpack does not fit.*Nothing was changed/,
    );
    expect(state()).toEqual(before);
  });

  test("nobody changes clothes where there is no air", () => {
    worn(rhea, "field-pack");
    const stand = open(rhea, STAND),
      compartmentId = "main",
      id = compartmentAtmosphereId(STATION, compartmentId),
      air = (pressureKpa: number) =>
        world.harness.withReducerTx(world.operatorAuth, (ctx) => {
          ctx.db.prefabCompartmentAtmosphere.id.delete(id);
          ctx.db.prefabCompartmentAtmosphere.insert({
            id,
            shipId: STATION,
            compartmentId,
            pressureKpa,
            vented: false,
            powered: true,
            revision: 1n,
            updatedMicros: 0n,
          });
        }),
      before = items(rhea);
    air(0);
    expect(() => swap(rhea, stand)).toThrow(/no air here/);
    expect(items(rhea)).toEqual(before);
    air(101);
    swap(rhea, stand);
    expect(items(rhea)).not.toEqual(before);
  });
});

test("nothing in any rack is ever reachable from nowhere near", () => {
  open(rhea, GUNS);
  walkAway(rhea);
  expect(view(rhea, "ownReachableCargoItems")).toEqual([]);
  expect(FIXTURE_REACH_M).toBeLessThan(3);
  const [at] = [racks.get(GUNS)!.crate].map((c) => fixtureSide(c, 0, 0));
  expect(at!.deck).toBe(racks.get(GUNS)!.crate.deck);
});

function inspectLock(target: string) {
  as(rhea, "operateLock", {
    target,
    action: "Inspect",
    expectedRevision: 0n,
    operationId: op(),
  });
  return view(rhea, "ownLockPanel");
}
test("a locked storage has one stock movement and only the opener sees the goods", () => {
  const other = player("kade");
  const place = (p: Player) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      placeOnStation(ctx, p.characterId, STATION, {
        deck: 2,
        x: 123.6,
        y: 104.35,
      }),
    );
  place(rhea);
  place(other);
  const [lock] = inspectLock("security/locker.row.2-1");
  expect(lock.label).toBe("Locker");
  const contents = (p: Player) =>
    view(p, "ownReachableCargoItems").filter(
      (i) => i.containerId === lock.target,
    );
  const ask = () =>
    as(rhea, "operateLock", {
      target: lock.target,
      action: "Open storage",
      operationId: op(),
      expectedRevision: 0n,
    });
  expect(contents(rhea)).toEqual([]);
  ask();
  expect(hanging(lock.target)).toHaveLength(1);
  const id = hanging(lock.target)[0]!.id;
  expect(contents(rhea)).toHaveLength(1);
  expect(contents(other)).toEqual([]);
  expect(() =>
    move(other, id, lock.target, pockets(other).id, {
      x: 0,
      y: 0,
      rotated: false,
    }),
  ).toThrow();
  ask();
  expect(hanging(lock.target).map((i) => i.id)).toEqual([id]);
  const pack = bag(worn(rhea, "field-pack"));
  move(rhea, id, lock.target, pack.id, {
    x: 0,
    y: 0,
    rotated: false,
  });
  ask();
  expect(hanging(lock.target)).toEqual([]);
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    returnTaking(ctx, rhea.characterId, STATION),
  );
  expect(hanging(lock.target)).toEqual([]);
  expect(db().lockTaking.itemId.find(id)).toBeFalsy();
  const count = () => db().stationEconomy.stationId.find(STATION)!.movements;
  const before = count();
  const sweep = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepLockMaintenance(ctx, undefined),
    );
  world.advanceMicros(3599000000n);
  sweep();
  expect(hanging(lock.target)).toEqual([]);
  world.advanceMicros(1000000n);
  sweep();
  sweep();
  expect(hanging(lock.target)).toHaveLength(1);
  expect(count()).toBe(before + 1n);
  expect(contents(other)).toEqual([]);
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    ctx.db.lockSession.characterId.delete(rhea.characterId),
  );
  expect(contents(rhea)).toEqual([]);
});
test("a vault checks the actual card and a completed tool challenge", () => {
  const place = (x: number, y: number) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      placeOnStation(ctx, rhea.characterId, STATION, { deck: 3, x, y }),
    );
  const card = worn(rhea, "key-card");
  const ask = (action: string) =>
    as(rhea, "operateLock", {
      target: view(rhea, "ownLockPanel")[0].target,
      action,
      operationId: op(),
      expectedRevision: 0n,
    });
  place(97.6, 49.4);
  inspectLock("hq/top.monitor-1");
  ask("Sign in");
  ask("Write card");
  ask("Sign out");
  place(92, 37.7);
  const [lock] = inspectLock("hq/locker.row.2-1");
  expect(lock.grade).toBe(5);
  ask("Use card");
  expect(() => ask("Open storage")).toThrow();
  expect(hanging(lock.target)).toEqual([]);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const item = ctx.db.inventoryItem.id.find(card)!;
    ctx.db.inventoryItem.id.update({
      ...item,
      equipmentSlot: "",
      containerId:
        ctx.db.inventoryItemMembership.itemId.find(card)!.rootContainerId,
    });
  });
  worn(rhea, "precision-bypass");
  ask("Automatic");
  world.advanceMicros(45000000n);
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    stepLockWork(ctx, STATION),
  );
  ask("Open storage");
  expect(hanging(lock.target)).toHaveLength(1);
});

test("placement and blind cameras give no warning, then there are two chances, and no escort without a patrol", () => {
  const id = rhea.characterId;
  const look = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepStationWatch(ctx, STATION),
    );
  const notice = () => db().areaWarning.characterId.find(id)?.stage;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    placeOnStation(ctx, id, STATION, { deck: 3, x: 156, y: 123 });
    ctx.db.stationTester.owner.delete(ctx.db.character.id.find(id)!.owner);
  });
  look();
  expect(notice()).toBe("placed");
  const off = lockKey(STATION, "cameras", "director");
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.areaWarning.characterId.delete(id);
    ctx.db.lockCircuit.insert({
      stationId: STATION,
      id: off,
      kind: "cameras",
      localId: "director",
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
      until: ctx.timestamp.microsSinceUnixEpoch + 60000000n,
    });
  });
  look();
  expect(notice()).toBeUndefined();
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    ctx.db.lockCircuit.id.delete(off),
  );
  const until = (stage: string) => {
    for (let i = 0; i < 50 && notice() !== stage; i++) {
      world.advanceMicros(500000n);
      look();
    }
    expect(notice()).toBe(stage);
  };
  until("first");
  world.advanceMicros(8000000n);
  look();
  expect(notice()).toBe("first");
  until("last");
  world.advanceMicros(20000000n);
  look();
  expect(notice()).toBe("last");
  expect(
    db().stationStanding.id.find(lockKey(STATION, "standing", id)),
  ).toBeFalsy();
  expect([...db().areaWarning.iter()]).toHaveLength(1);
});

test("a private escort needs both warnings and a patrol beside the visitor", () => {
  const id = rhea.characterId;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    placeOnStation(ctx, id, STATION, { deck: 2, x: 73, y: 64 });
    ctx.db.areaWarning.characterId.delete(id);
    ctx.db.stationTester.owner.delete(ctx.db.character.id.find(id)!.owner);
  });
  const stages = new Set<string>();
  for (let i = 0; i < 200; i++) {
    world.advanceMicros(200000n);
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepStationWatch(ctx, STATION),
    );
    const stage = db().areaWarning.characterId.find(id)?.stage;
    if (stage) stages.add(stage);
    if (stage === "escorted") break;
  }
  expect([...stages]).toEqual(["first", "last", "escorted"]);
  expect(
    db().stationStanding.id.find(lockKey(STATION, "standing", id)),
  ).toBeFalsy();
});
test("repairs wait for a module and stale item records disappear", () => {
  const id = lockKey(STATION, "door", "council--traffic"),
    { shop, offer } = tradedShelves("keystone").find(
      (s) => s.offer.definitionId === "lock-module",
    )!;
  const itemId = worn(rhea, "precision-bypass");
  const stock = (change: number) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      moveStock(ctx, STATION, {
        kind: "test",
        ref: id,
        moves: [{ shop, offer, ware: offer, change }],
      }),
    );
  const quantity = () =>
    shelfRow(world.harness, STATION, shop.id, offer)!.quantity;
  const sweep = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepLockMaintenance(ctx, undefined),
    );
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    setUpShelves(ctx, STATION, "keystone");
    ctx.db.brokenLock.insert({
      id,
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    ctx.db.accessCard.insert({ itemId: "gone", target: id, until: 1n });
    ctx.db.lockWear.insert({ itemId, uses: 1 });
    ctx.db.lockWear.insert({ itemId: "gone", uses: 1 });
  });
  sweep();
  expect(db().brokenLock.id.find(id)).toBeTruthy();
  expect(db().lockWear.itemId.find(itemId)).toBeTruthy();
  expect(db().lockWear.itemId.find("gone")).toBeFalsy();
  expect(db().accessCard.itemId.find("gone")).toBeFalsy();
  stock(-quantity());
  world.advanceMicros(900000000n);
  sweep();
  expect(db().brokenLock.id.find(id)).toBeTruthy();
  stock(1);
  const before = quantity();
  sweep();
  expect(db().brokenLock.id.find(id)).toBeFalsy();
  expect(quantity()).toBe(before - 1);
});

test("only standing below the threshold skips the first private warning, and time heals it", () => {
  const characterId = rhea.characterId,
    id = lockKey(STATION, "standing", characterId);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    placeOnStation(ctx, characterId, STATION, { deck: 3, x: 156, y: 123 });
    ctx.db.stationTester.owner.delete(
      ctx.db.character.id.find(characterId)!.owner,
    );
    ctx.db.stationStanding.insert({
      id,
      value: -6,
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  });
  const warning = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      stepLockMaintenance(ctx, undefined);
      ctx.db.areaWarning.characterId.delete(characterId);
      stepStationWatch(ctx, STATION);
      return ctx.db.areaWarning.characterId.find(characterId)?.stage;
    });
  const reported = () => {
    warning();
    world.advanceMicros(3200000n);
    return warning();
  };
  expect(reported()).toBe("last");
  world.advanceMicros(3600000000n);
  expect(reported()).toBe("first");
  world.advanceMicros(18000000000n);
  warning();
  expect(db().stationStanding.id.find(id)).toBeFalsy();
});

test("terminal bypass debits one carried tool once without teaching the code", () => {
  const who = rhea.characterId;
  const tool = own(rhea, "bypass-tool", { x: 0, y: 0 });
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    expect(
      placeOnStation(ctx, who, STATION, { deck: 3, x: 128.5, y: 109.6 }),
    ).toBe(true);
  });
  const target = lockKey(STATION, "computer", "counter/top.monitor-1");
  const args = {
    operationId: op(),
    expectedRevision: db().inventoryState.characterId.find(who)!.revision,
    target,
    action: "Bypass Security",
  };
  as(rhea, "operateLock", {
    ...args,
    target: "counter/top.monitor-1",
    action: "Inspect",
  });
  as(rhea, "operateLock", args);
  expect(db().inventoryItem.id.find(tool)).toBeFalsy();
  expect(db().inventoryItemMembership.itemId.find(tool)).toBeFalsy();
  expect(db().inventoryState.characterId.find(who)!.revision).toBe(
    args.expectedRevision + 1n,
  );
  expect(
    db()
      .lockFocus.characterId.find(who)
      ?.advice.find((a) => a.action === "Use code")?.enabled,
  ).toBe(false);
  expect(() => as(rhea, "operateLock", args)).toThrow();
  as(rhea, "operateLock", { ...args, action: "Sign in" });
  expect(db().lockSession.characterId.find(who)?.target).toBe(target);
  expect(db().accessPass.id.find(JSON.stringify([who, target]))).toBeFalsy();
});

test("a hack pays once and the second counter terminal accepts the learned digits without paying again", () => {
  const characterId = rhea.characterId;
  const key = JSON.stringify([characterId, "hacking"]);
  const xp = () => db().characterSkill.key.find(key)!.experience;
  const inspectAt = (x: number, i: number) => {
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      expect(
        placeOnStation(ctx, characterId, STATION, { deck: 3, x, y: 109.6 }),
      ).toBe(true);
    });
    const args = {
      operationId: op(),
      expectedRevision:
        db().inventoryState.characterId.find(characterId)!.revision,
    };
    const local = "counter/top.monitor-" + i;
    as(rhea, "operateLock", { ...args, action: "Inspect", target: local });
    return { ...args, target: lockKey(STATION, "computer", local) };
  };
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.lastingSecretRow.insert({
      id: 0,
      value: "42".repeat(32),
      sinceMicros: 1n,
    });
    ctx.db.characterSkill.insert({
      key,
      characterId,
      skill: "hacking",
      experience: 10000n,
    });
  });
  const first = inspectAt(128.5, 1);
  as(rhea, "operateLock", { ...first, action: "Hack Terminal" });
  const paid = 10000n + BigInt(lockRules.terminalXp);
  expect(xp()).toBe(paid);
  const second = inspectAt(131.5, 2);
  const input = db()
    .lockFocus.characterId.find(characterId)!
    .advice.find((a) => a.action === "Use code")!.detail;
  expect(input).toMatch(/^\d{6}$/);
  expect(() =>
    as(rhea, "operateLock", { ...second, action: "Hack Terminal" }),
  ).toThrow("already saved");
  as(rhea, "useLockReader", {
    target: second.target,
    action: "Use code",
    input,
  });
  as(rhea, "operateLock", { ...second, action: "Sign in" });
  expect(db().lockSession.characterId.find(characterId)?.target).toBe(
    second.target,
  );
  expect(xp()).toBe(paid);
});
