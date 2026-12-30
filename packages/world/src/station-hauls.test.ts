import { beforeAll, beforeEach, expect, it } from "vitest";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
} from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { FREIGHT_SHOP_ID, stationShop } from "@sidereal/content/station-shops";
import { wingToStation } from "@sidereal/sim/station-structure";
import { crateSealed } from "./cargo-in-beam";
import {
  ownShipCargoContainers,
  resolveContainerAccess,
} from "./cargo-containers";
import { gridStorageOf } from "./grid-storage";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { ownStationWork, refreshStationWork } from "./rules/work";
import { abandonQuest, ownQuests } from "./rules/quests";
import { shipMotionOf } from "./ship-motion";
import { setUpShelves, shopPurse, stockedShelves } from "./station-economy";
import {
  deliverStationHaul,
  handOverStationHaul,
  haulPeople,
  stepStationHauls,
  takeStationHaul,
  visibleStationHauls,
} from "./station-hauls";
import { spawnShipWreckSalvage } from "./salvage";
import { liftLoad } from "./crew-carry";
import { placeOnStation, returnToShip } from "./station-plan-host";

const STATIONS = {
  keystone: { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
  tumbe: { plan: TUMBE_PLAN, furnish: TUMBE_FURNISH },
};
type Station = keyof typeof STATIONS;
const MINUTE = 60_000_000n;
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, shipId: string;
const db = () => world.harness.db as any;
const run = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(session.auth, f);
const operator = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(world.operatorAuth, f);

/** Stand at the freight counter of this station, with the ship docked there. */
const arrive = (stationId: Station) =>
  operator((ctx) => {
    const { plan } = STATIONS[stationId],
      layout = shopLayout(
        STATIONS[stationId],
        stationShop(FREIGHT_SHOP_ID, plan.id)!,
      )!,
      wing = plan.wings.find((w) => w.id === layout.wing)!,
      [x, y] = wingToStation(wing, layout.desks[0]!.at);
    ctx.db.stationBerthClaim.shipId.delete(shipId);
    ctx.db.stationBerthClaim.insert({
      ...{ shipId, stationId, berthId: "b", berthKey: `${stationId}/b` },
      ...{ wantedBerthId: "", entryId: "", kind: "collar", phase: "docked" },
      ...{ characterId: me, collarM: 0, shiftM: 0, fromX: 0, fromY: 0 },
      ...{ fromVx: 0, fromVy: 0, fromHeading: 0, fromOmega: 0, toX: 0 },
      ...{ toY: 0, toHeading: 0, moveSeconds: 0, collarOut: true },
      ...{ doorOpened: true, queuedMicros: 0n, phaseMicros: 0n },
      ...{ expiresMicros: 0n, revision: 1n },
    });
    ctx.db.stationVisit.characterId.delete(me);
    expect(
      placeOnStation(ctx, me, stationId, { deck: layout.deck, x, y }),
    ).toBe(true);
  });
const later = (micros: bigint) =>
  operator((ctx) => {
    const at = ctx.timestamp.microsSinceUnixEpoch;
    stepStationHauls(ctx, at - micros);
  });
let ops = 0;
const request = (haulId: string) => ({ haulId, operationId: `h-${++ops}` });
const board = () => run((ctx) => visibleStationHauls(ctx));
const offer = (definitionId: string, quantity: number) =>
  board().find(
    (h) =>
      h.state === "open" &&
      h.definitionId === definitionId &&
      h.quantity === quantity,
  )!;
const take = (definitionId: string, quantity: number) => {
  const { id } = offer(definitionId, quantity);
  run((ctx) => takeStationHaul(ctx, request(id)));
  return board().find((h) => h.state !== "open")!;
};
const credits = (): bigint => db().characterWallet.characterId.find(me).credits;
const shelf = (stationId: Station, definitionId: string) =>
  operator((ctx) =>
    Math.max(
      ...stockedShelves(ctx, stationId, stationId)
        .filter(({ offer }) => offer.definitionId === definitionId)
        .map(({ quantity }) => quantity),
    ),
  );
const purse = (stationId: Station) =>
  operator((ctx) =>
    shopPurse(ctx, stationId, ctx.timestamp.microsSinceUnixEpoch),
  );
const taken = () => [...db().stationHaul.by_state.filter("taken")] as any[];
const goodsIn = (containerId: string): any[] => [
  ...db().inventoryItem.by_container.filter(containerId),
];

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("hauler");
  ({ characterId: me, shipId } = world.enterPlayer(session, "Hauler"));
  operator((ctx) => {
    for (const stationId of Object.keys(STATIONS) as Station[]) {
      const { plan } = STATIONS[stationId];
      ctx.db.stationPlanHost.insert({
        ...{ stationId, planId: plan.id, name: plan.name },
        planRevision: plan.revision,
        systemId: (shipMotionOf(ctx.db, shipId) as any).systemId,
        ...{ factionId: "", x: 5_000, y: 5_000, heading: 0.5, stage: "public" },
        ...{ revision: 1n, updatedMicros: 0n },
      });
      setUpShelves(ctx, stationId, plan.id);
    }
  });
}, 120_000);
beforeEach(() => {
  for (const { id } of [...db().stationHaul.iter()])
    if (taken().some((h) => h.id === id))
      run((ctx) => abandonQuest(ctx, { questId: `haul:${id}` }));
  operator((ctx) => {
    ctx.db.characterWallet.characterId.update({
      ...ctx.db.characterWallet.characterId.find(me),
      credits: 5_000n,
    });
    // Keystone has plenty, and Tumbe is as short as on every day.
    for (const row of [...ctx.db.stationShopStock.iter()]) {
      const [stationId] = JSON.parse(row.id);
      ctx.db.stationShopStock.id.update({
        ...row,
        quantity: stationId === "keystone" ? 2_000 : 30,
      });
    }
  });
  arrive("keystone");
  later(MINUTE);
});

it("links a known station to its system only if that system is on this character's chart", () => {
  const hosts = db().stationPlanHost.stationId;
  const host = hosts.find("tumbe");
  const glass = () => offer("glass", 40).toSystemId;
  expect(glass()).toBe(host.systemId);
  const systemId = "unexplored";
  const key = JSON.stringify([me, systemId]);
  try {
    hosts.update({ ...host, systemId });
    expect(glass()).toBe("");
    db().systemVisit.insert({
      key,
      characterId: me,
      systemId,
      firstMicros: 1n,
    });
    expect(glass()).toBe(systemId);
  } finally {
    db().systemVisit.key.delete(key);
    hosts.update(host);
  }
});

it("freight visibility follows both endpoints, including a cached board and a guessed offer id", () => {
  const second = world.connectDevPlayer("other-hauler");
  const granted = world.enterPlayer(second, "Mate").characterId;
  const owner = db().character.id.find(granted).owner;
  const { id } = offer("iron-ingot", 70);
  const host = db().stationPlanHost.stationId.find("tumbe");
  const change = (stage: string) =>
    db().stationPlanHost.stationId.update({ ...host, stage });
  const cache = new Map();
  const people = (visitor = me) =>
    run((ctx) => haulPeople(ctx, visitor, "keystone", cache));
  const work = () => run((ctx) => ownStationWork(ctx)).map((o) => o.name);
  const before = credits();
  try {
    expect(people()).toHaveLength(1);
    run((ctx) => refreshStationWork(ctx, me));
    expect(work().join(" ")).toContain(host.name);
    change("testers");
    db().stationTester.insert({ owner, addedMicros: 0n, visitor: false });
    cache.clear();
    expect(people(granted)).toHaveLength(1);
    expect(people()).toEqual([]);
    expect(work().join(" ")).not.toContain(host.name);
    expect(board()).toEqual([]);
    expect(() => run((ctx) => takeStationHaul(ctx, request(id)))).toThrow(
      "not waiting",
    );
    expect(credits()).toBe(before);
    expect(taken()).toEqual([]);
    cache.clear();
    expect(people()).toEqual([]);
    expect(people(granted)).toHaveLength(1);
    change("public");
    expect(people()).toHaveLength(1);
    take("iron-ingot", 70);
    const log = () =>
      run((ctx) => ownQuests(ctx)).filter((q) => q.questId.startsWith("haul:"));
    expect(log()).toHaveLength(1);
    change("off");
    expect(board()).toEqual([]);
    const held = log()[0]!;
    expect(held.name).toBe("Sealed freight crate");
    expect(held.leadsTo).toBe("");
    expect(held.steps[0]!.text).toContain("Give up");
    expect(
      JSON.stringify(held, (_, v) => (typeof v === "bigint" ? String(v) : v)),
    ).not.toMatch(/tumbe/i);
    expect(people()).toEqual([]);
    run((ctx) => abandonQuest(ctx, { questId: held.questId }));
    expect(credits()).toBe(before);
    expect(taken()).toEqual([]);
    expect(log()).toEqual([]);
    change("public");
    const carrying = take("iron-ingot", 70);
    arrive("tumbe");
    const from = db().stationPlanHost.stationId.find("keystone");
    db().stationPlanHost.stationId.update({ ...from, stage: "off" });
    try {
      expect(board()).toEqual([]);
      expect(log()[0]!.giver).toBe("");
      expect(() =>
        run((ctx) => deliverStationHaul(ctx, request(carrying.id))),
      ).toThrow("no such crate");
    } finally {
      db().stationPlanHost.stationId.update(from);
    }
    expect(board()).toContainEqual(
      expect.objectContaining({ id: carrying.id, state: "here" }),
    );
    run((ctx) => deliverStationHaul(ctx, request(carrying.id)));
    expect(credits()).toBe(before + carrying.credits);
    expect(taken()).toEqual([]);
  } finally {
    db().stationTester.owner.delete(owner);
    change("public");
  }
});

it("a crate goes off one shelf, flies sealed, and lands on the other: deposit and pay come back", () => {
  const { id, credits: pay, deposit } = offer("iron-ingot", 70),
    [iron, purseThere] = [shelf("keystone", "iron-ingot"), purse("tumbe")],
    again = request(id);
  expect(run((ctx) => haulPeople(ctx, me, "keystone"))).toMatchObject([
    { npcId: "keystone.freight", ready: false },
  ]);
  run((ctx) => takeStationHaul(ctx, again));
  run((ctx) => takeStationHaul(ctx, again));
  expect(taken()).toHaveLength(1);
  const [haul] = taken(),
    crate = haul.containerId;
  expect(credits()).toBe(5_000n - deposit);
  expect(shelf("keystone", "iron-ingot")).toBe(iron - 70);
  expect(purse("tumbe")).toBe(purseThere - pay);
  expect(goodsIn(crate).reduce((sum, i) => sum + i.quantity, 0)).toBe(70);
  // It is there, and nobody can use it.
  expect(
    run((ctx) => ownShipCargoContainers(ctx)).find((c) => c.id === crate),
  ).toMatchObject({ sealed: true, label: "Sealed freight crate" });
  expect(db().shipCargoContainer.id.find(crate).shipId).toBe(shipId);
  run((ctx) => {
    expect(gridStorageOf(ctx.db, shipId).map((g) => g.crate.id)).not.toContain(
      crate,
    );
    const actor = ctx.db.character.id.find(me);
    expect(() => resolveContainerAccess(ctx, actor, crate, 0n)).toThrow(
      /sealed/,
    );
    expect(() => deliverStationHaul(ctx, request(haul.id))).toThrow(
      /right station|Go to/,
    );
  });
  const log = () =>
    run((ctx) => ownQuests(ctx)).find((q) => q.questId === `haul:${haul.id}`);
  expect(log()).toMatchObject({
    ...{ state: "active", leadsTo: "person:tumbe.freight" },
  });

  arrive("tumbe");
  expect(log()).toMatchObject({ state: "ready", giver: "tumbe.freight" });
  expect(board().find((h) => h.id === haul.id)).toMatchObject({
    ...{ state: "here", aboard: true },
  });
  const there = shelf("tumbe", "iron-ingot"),
    done = request(haul.id);
  run((ctx) => deliverStationHaul(ctx, done));
  run((ctx) => deliverStationHaul(ctx, done));
  expect(credits()).toBe(5_000n + pay);
  expect(shelf("tumbe", "iron-ingot")).toBe(there + 70);
  expect(goodsIn(crate)).toEqual([]);
  expect(db().shipCargoContainer.id.find(crate)).toBeFalsy();
  expect(db().inventoryContainer.id.find(crate)).toBeFalsy();
  expect(taken()).toEqual([]);
});
it("hands the assigned glass crate to Tumbe on foot once, even without a docked ship", () => {
  const glass = take("glass", 40);
  const [haul] = taken(),
    crate = haul.containerId;
  const deliver = (args = request(haul.id)) =>
    run((ctx) => handOverStationHaul(ctx, args));
  expect(() => deliver()).toThrow(/right station/);
  operator((ctx) => {
    const scope = ctx.db.inventoryContainerScope.containerId.find(crate);
    // arrive() can move directly between stations. Restore the actual return ship.
    const visit = ctx.db.stationVisit.characterId.find(me);
    ctx.db.stationVisit.characterId.update({
      ...visit,
      returnShipId: shipId,
      returnX: scope.accessX,
      returnY: scope.accessY,
    });
    expect(returnToShip(ctx, me)).toBe(true);
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(me),
      localX: scope.accessX,
      localY: scope.accessY,
    });
  });
  run((ctx) => liftLoad(ctx, { kind: "crate", id: crate }));
  arrive("tumbe");
  operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(shipId));
  const here = () => board().find((h) => h.id === haul.id);
  const before = credits(),
    stock = shelf("tumbe", "glass");
  expect(here()).toMatchObject({
    state: "carried",
    aboard: false,
    refusal: "",
  });
  expect(run((ctx) => haulPeople(ctx, me, "tumbe"))).toMatchObject([
    { npcId: "tumbe.freight", ready: true },
  ]);
  expect(
    run((ctx) => ownQuests(ctx)).find((q) => q.questId === "haul:" + haul.id),
  ).toMatchObject({ state: "ready", giver: "tumbe.freight" });
  expect(() => run((ctx) => deliverStationHaul(ctx, request(haul.id)))).toThrow(
    /cargo grid/,
  );
  const dbNow = db(),
    arms = dbNow.crewCarry.characterId.find(me),
    actor = dbNow.character.id.find(me);
  dbNow.crewCarry.characterId.update({ ...arms, subjectId: "another-crate" });
  expect(here()?.state).toBe("here");
  expect(() => deliver()).toThrow(/Carry this/);
  dbNow.crewCarry.characterId.update(arms);
  dbNow.stationHaul.id.update({ ...haul, characterId: "other" });
  expect(() => deliver()).toThrow(/no such crate/);
  dbNow.stationHaul.id.update(haul);
  const from = dbNow.stationPlanHost.stationId.find("keystone");
  dbNow.stationPlanHost.stationId.update({ ...from, stage: "off" });
  expect(here()).toBeUndefined();
  expect(() => deliver()).toThrow(/no such crate/);
  dbNow.stationPlanHost.stationId.update(from);
  const [item] = goodsIn(crate);
  dbNow.inventoryItem.id.update({ ...item, quantity: item.quantity + 1 });
  expect(() => deliver()).toThrow(/Carry this/);
  dbNow.inventoryItem.id.update({ ...item, definitionId: "iron-ingot" });
  expect(() => deliver()).toThrow(/Carry this/);
  dbNow.inventoryItem.id.update(item);
  dbNow.stationHaul.id.update({ ...haul, endsMicros: 1n });
  expect(() => deliver()).toThrow(/too late/);
  dbNow.stationHaul.id.update(haul);
  dbNow.character.id.update({ ...actor, localY: actor.localY - 1.7 });
  expect(here()?.refusal).toMatch(/closer/);
  expect(() => deliver()).toThrow(/clerk/);
  dbNow.character.id.update(actor);
  expect(credits()).toBe(before);
  expect(shelf("tumbe", "glass")).toBe(stock);
  const done = request(haul.id);
  deliver(done);
  deliver(done);
  expect(() => deliver()).toThrow(/no such crate/);
  expect(() => run((ctx) => deliverStationHaul(ctx, done))).toThrow(/reused/);
  expect(credits()).toBe(before + glass.deposit + glass.credits);
  expect(shelf("tumbe", "glass")).toBe(stock + 40);
  expect(goodsIn(crate)).toEqual([]);
  expect(db().crewCarry.characterId.find(me)).toBeFalsy();
  expect(db().crewCarryStep.characterId.find(me)).toBeFalsy();
  expect(db().inventoryItemMembership.itemId.find(item.id)).toBeFalsy();
  expect(db().inventoryContainerScope.containerId.find(crate)).toBeFalsy();
  expect(db().inventoryContainer.id.find(crate)).toBeFalsy();
  expect(db().shipCargoContainer.id.find(crate)).toBeFalsy();
  expect(taken()).toEqual([]);
});
it("two at a time and no third, and only with the money and a ship for it", () => {
  operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(shipId));
  expect(() => take("iron-ingot", 70)).toThrow(/Dock your ship/);
  arrive("keystone");
  operator((ctx) =>
    ctx.db.characterWallet.characterId.update({
      ...ctx.db.characterWallet.characterId.find(me),
      credits: 433n,
    }),
  );
  expect(() => take("iron-ingot", 70)).toThrow(/credits/);
  expect(taken()).toEqual([]);
  operator((ctx) =>
    ctx.db.characterWallet.characterId.update({
      ...ctx.db.characterWallet.characterId.find(me),
      credits: 5_000n,
    }),
  );
  // Its own big crate fills the grid of a Wren: only something low stands on top.
  expect(offer("iron-ingot", 200).refusal).toMatch(/No room/);
  expect(offer("iron-ingot", 70).refusal).toBe("");
  expect(() => take("iron-ingot", 200)).toThrow(/No free place/);
  take("iron-ingot", 70);
  take("glass", 40);
  expect(() => take("iron-ingot", 70)).toThrow(/2 crates/);
});
it("given back at the counter it costs nothing, given up on the way it is bought", () => {
  const { deposit } = offer("iron-ingot", 70),
    [iron, here, there] = [
      shelf("keystone", "iron-ingot"),
      purse("keystone"),
      purse("tumbe"),
    ],
    give = (id: string) =>
      run((ctx) => abandonQuest(ctx, { questId: `haul:${id}` }));
  give(take("iron-ingot", 70).id);
  expect(credits()).toBe(5_000n);
  expect(shelf("keystone", "iron-ingot")).toBe(iron);
  expect([purse("keystone"), purse("tumbe")]).toEqual([here, there]);

  const { id } = take("iron-ingot", 70),
    crate = taken()[0].containerId;
  operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(shipId));
  give(id);
  expect(credits()).toBe(5_000n - deposit);
  expect(purse("tumbe")).toBe(there);
  expect(crateSealed(db(), crate)).toBe(false);
  expect(db().shipCargoContainer.id.find(crate).label).not.toMatch(/Sealed/);
  // Out of a shop, not the work of the player.
  for (const item of goodsIn(crate))
    expect(db().inventoryItemPin.itemId.find(item.id).source).toBe("shop");
  const goods = goodsIn(crate);
  operator((ctx) => {
    for (const item of goods) ctx.db.inventoryItem.id.delete(item.id);
    ctx.db.shipCargoContainer.id.delete(crate);
    ctx.db.inventoryContainer.id.delete(crate);
    ctx.db.inventoryContainerScope.containerId.delete(crate);
  });
});
it("a robbed crate and one that is too late end the haul, and the money goes where it belongs", () => {
  const { deposit } = offer("glass", 40);
  const end = (spoil: (ctx: any, at: { haul: any; first: any }) => void) => {
    const { id } = take("glass", 40),
      [haul] = taken(),
      there = purse("tumbe"),
      [first] = goodsIn(haul.containerId);
    operator((ctx) => spoil(ctx, { haul, first }));
    later(MINUTE);
    expect(purse("tumbe")).toBe(there + haul.credits);
    return run((ctx) => ownQuests(ctx)).find((q) => q.questId === `haul:${id}`);
  };
  expect(
    // Shot down: what lay in the crates drifts in the wreck.
    end((ctx) => spawnShipWreckSalvage(ctx, shipId, "home", 0, 0)),
  ).toMatchObject({
    ...{ state: "failed", failed: "lost" },
    // Not the promise of the deposit that is gone.
    summary: expect.stringContaining("has paid for the goods"),
  });
  expect(credits()).toBe(5_000n - deposit);
  expect(
    end((ctx, { haul }) =>
      ctx.db.stationHaul.id.update({ ...haul, endsMicros: 1n }),
    ),
  ).toMatchObject({ state: "failed", failed: "time" });
  expect(credits()).toBe(5_000n - 2n * deposit);
});

it("pays the dangerous metal route premium from the destination purse", () => {
  const normal = offer("iron-ingot", 70).credits;
  const id = JSON.stringify(["tumbe", "metal"]);
  operator((ctx) =>
    ctx.db.stationDelivery.insert({
      id,
      stationId: "tumbe",
      route: "metal",
      arrivesMicros: 0n,
      loaded: false,
      goods: "[]",
      short: "",
      flown: false,
      safeTrips: 0,
      robbedLast: true,
      lastRaid: ctx.timestamp.microsSinceUnixEpoch,
      previousRaid: 0n,
      funded: false,
    }),
  );
  later(MINUTE);
  const before = purse("tumbe"),
    paid = take("iron-ingot", 70).credits;
  expect(paid).toBe(BigInt(Math.floor(Number(normal) * 1.25)));
  expect(purse("tumbe")).toBe(before - paid);
});
