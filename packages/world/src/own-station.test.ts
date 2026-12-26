import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { CREDITS } from "@sidereal/content/currencies";
import { OWN_STATION } from "@sidereal/content/own-station";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { YARD } from "@sidereal/content/yard-ships";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { wingToStation } from "@sidereal/sim/station-structure";
import { saveCharacter } from "./character-place";
import { damageComponent, isShipDestroyed } from "./combat-damage";
import { ownInstances } from "./construction-instances";
import { tryStepOut } from "./eva";
import { createWorldTestContext } from "./module-test-harness";
import {
  ownStationGuests,
  ownStationKnownTo,
  visibleOwnStations,
} from "./own-station";
import { lockAhead, lockOf, lockSteering } from "./own-station-docking";
import { ownStationOffers, storagesOn } from "./own-station-trade";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { openExteriorDoors, shipPrefabBinding } from "./ship-logic";
import { reachableCargoContainers } from "./scoped-inventory-authority";
import { shipMotionOf } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { shipRestOf } from "./ship-rest";
import { applyShipStrike } from "./ship-strike";
import { openToStationAir } from "./station-berths";
import { ownStationAttacks } from "./own-station-alerts";
import { markStationAttack, noteStationHit } from "./station-defence";
import { setUpShelves } from "./station-economy";
import { placeOnStation } from "./station-plan-host";
import { requirePlaceForShip } from "./station-yard";
import { changeMoney } from "./wallet";

const YARD_STATION = "yard-keystone",
  AT = { x: 5_000, y: 9_000 };
let world: ReturnType<typeof createWorldTestContext>;
type Session = ReturnType<typeof world.connectDevPlayer>;
let owner: Session, guest: Session;
let me: string, wren: string, them: string, theirs: string;
const db = () => world.harness.db as any;
const run = <T>(f: (ctx: any) => T, as = owner) =>
  world.harness.withReducerTx(as.auth, f);
const operator = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(world.operatorAuth, f);
const price = BigInt(OWN_STATION.credits);
const buy = (operationId: string, more: object = {}, as = owner) =>
  run(
    (ctx) =>
      worldModule.buyOwnStation(ctx, {
        ...{ ...AT, name: "Quiet Place", theme: "industrial", operationId },
        ...{ expectedCredits: price, ...more },
      }),
    as,
  );
const credits = () => db().characterWallet.characterId.find(me)?.credits ?? 0n;
const own = () => db().ownStation.characterId.find(me)?.shipId as string;
/** Set once it is bought: nobody may read the database from outside in the middle of a transaction. */
let home = "";
const mine = () => home;
/** Straight to the desk of the yard, wherever they are. */
const toCounter = (characterId: string) => {
  const layout = shopLayout(
      { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
      stationShop(SHIP_BUILD_SHOP_ID)!,
    )!,
    wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!,
    [x, y] = wingToStation(wing, layout.desks[0]!.at);
  operator((ctx) =>
    expect(
      placeOnStation(ctx, characterId, YARD_STATION, {
        ...{ deck: layout.deck, x, y },
      }),
    ).toBe(true),
  );
};
/** Puts a ship before the visitors' lock of the station, collar to collar. */
const beside = (shipId: string) => {
  const station = shipPrefabBinding(db(), mine())!,
    ship = shipPrefabBinding(db(), shipId)!,
    lock = station.eva.entries.find((e) => e.id === "visitors-outer")!,
    collar = ship.eva.entries.find((e) => e.airlock)!,
    pose = computeDockedPoseB(shipMotionOf(db(), mine()) as any, lock, collar);
  operator((ctx) =>
    saveShipMotion(ctx.db, {
      ...(shipMotionOf(ctx.db, shipId) as any),
      ...pose,
    }),
  );
  return { lock, collar };
};
const dock = (shipId: string, as: Session, operationId: string) => {
  const { lock, collar } = beside(shipId);
  run(
    (ctx) =>
      worldModule.requestShipDock(ctx, {
        ...{ shipId, entryId: collar.id, operationId },
        ...{ targetShipId: mine(), targetEntryId: lock.id },
      }),
    as,
  );
};
const link = () => [...db().shipDockingLink.iter()][0];

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  owner = world.connectDevPlayer("own-station-owner");
  ({ characterId: me, shipId: wren } = world.enterPlayer(owner, "Owner"));
  guest = world.connectDevPlayer("own-station-guest");
  ({ characterId: them, shipId: theirs } = world.enterPlayer(guest, "Guest"));
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: YARD_STATION, planId: KEYSTONE_PLAN.id },
      ...{ name: "Keystone", planRevision: KEYSTONE_PLAN.revision },
      systemId: (shipMotionOf(ctx.db, wren) as any).systemId,
      ...{ factionId: "", x: 5_000, y: 5_000, heading: 0.5, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    setUpShelves(ctx, YARD_STATION, KEYSTONE_PLAN.id);
  });
  toCounter(me);
}, 120_000);

it("is bought once for money and with the plan for its size, on a place that is free", () => {
  const [offer] = run(ownStationOffers);
  expect(offer).toMatchObject({ ownId: "", x: 5_000 });
  expect(offer!.refusal).toMatch(/hull plan L/);
  expect(JSON.parse(offer!.blocksJson)[0].name).toBe("Keystone");
  expect(() => buy("no-plan")).toThrow(/hull plan/);
  operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    for (const characterId of [me, them]) {
      const old = ctx.db.characterHullPlan.characterId.find(characterId);
      if (old) ctx.db.characterHullPlan.characterId.delete(characterId);
      ctx.db.characterHullPlan.insert({
        ...{ characterId, highestPlan: "L", planXpSinceUnlock: 0n },
        ...{ trialDeliveredKg: 0n, researchDelivered: 0n, revision: 1n },
        ...{ updatedMicros: now, waysJson: "{}", madeKg: 0n, ...(old ?? {}) },
        highestPlan: "L",
      });
    }
  });
  expect(() => buy("poor")).toThrow(/credits/);
  expect(own()).toBeUndefined();
  operator((ctx) =>
    changeMoney(ctx, ctx.db.character.id.find(me), {
      ...{ currency: CREDITS, delta: price * 2n, reason: "test" },
      operationId: "pay",
    } as never),
  );
  expect(() => buy("near", { x: 5_600, y: 5_000 })).toThrow(
    /Too close to Keys/,
  );
  expect(() => buy("far", { x: 90_000 })).toThrow(/Too far/);
  expect(() => buy("name", { name: "?" })).toThrow(/name/);
  expect(() => buy("paint", { theme: "aurelian" })).toThrow(/colours/);
  expect(() => buy("cheap", { expectedCredits: 1n })).toThrow(/price/);
  const before = credits();
  buy("one");
  buy("one");
  home = own();
  expect(before - credits()).toBe(price);
  expect(() => buy("two", { x: 0, y: 9_000 })).toThrow(/already/);

  expect(shipMotionOf(db(), mine())).toMatchObject({ ...AT, vx: 0, vy: 0 });
  expect(shipPrefabBinding(db(), mine())!.doc).toMatchObject({
    ...{ theme: "industrial", station: true },
    markings: { name: "QUIET PLACE" },
  });
  // Its owner has it on the map from anywhere, nobody else has.
  expect(run(visibleOwnStations)).toMatchObject([{ mine: true, ...AT }]);
  expect(run(visibleOwnStations, guest)).toEqual([]);
  // Counted beside the ships: they may still have as many of those as before.
  const ships = [...db().gameShipAccess.iter()].filter(
    (a: any) => a.characterId === me,
  );
  expect(ships).toHaveLength(2);
  operator((ctx) => {
    for (let i = ships.length; i < YARD.shipsOfOne; i++)
      ctx.db.gameShipAccess.insert({
        ...{ ...ships[0], shipId: `more-${i}`, instanceId: `more-${i}` },
      });
    requirePlaceForShip(ctx, ctx.db.character.id.find(me));
    for (let i = ships.length; i < YARD.shipsOfOne; i++)
      ctx.db.gameShipAccess.shipId.delete(`more-${i}`);
  });
}, 120_000);

it("stays where it is, costs the step nothing, and is a wall to ships", () => {
  // Its shields fill first.
  let n = 0;
  for (; n < 60 && !shipRestOf(db(), mine())?.power; n++)
    world.stepWorldTicks(50);
  const before = shipMotionOf(db(), mine()) as any;
  // Straight at it, faster than any door would like.
  operator((ctx) =>
    saveShipMotion(ctx.db, {
      ...(shipMotionOf(ctx.db, theirs) as any),
      ...{ x: AT.x - 60, y: AT.y, vx: 40, vy: 0, omega: 0 },
    }),
  );
  world.stepWorldTicks(60);
  expect((shipMotionOf(db(), theirs) as any).x).toBeLessThan(AT.x);
  // The very same row: nobody has written it.
  expect(shipMotionOf(db(), mine())).toEqual(before);
  expect([...db().actuatorOutput.by_ship.filter(mine())]).toEqual([]);
  expect(shipRestOf(db(), mine())?.power).toBe(true);
  const seat = db().station.shipId.find(mine());
  expect(seat.operational).toBe(true);
}, 120_000);

it("is on the map of others only after they have seen it", () => {
  const stand = (away: number) => {
    operator((ctx) =>
      saveShipMotion(ctx.db, {
        ...(shipMotionOf(ctx.db, theirs) as any),
        ...{ x: AT.x - away, y: AT.y, vx: 0, vy: 0, omega: 0 },
      }),
    );
    world.stepWorldTicks(40);
  };
  const forget = () =>
    operator((ctx) => {
      for (const { key } of [...ctx.db.stationFound.iter()])
        ctx.db.stationFound.key.delete(key);
    });
  const shown = () => run(visibleOwnStations, guest);
  stand(3_000);
  forget();
  expect(shown()).toEqual([]);
  operator((ctx) => {
    const { owner: them } = ctx.db.ship.id.find(theirs);
    expect(ownStationKnownTo(ctx.db, mine(), them)).toBe(false);
  });
  stand(300);
  expect(shown()).toEqual([
    {
      ...{ shipId: mine(), name: "Quiet Place", ownerName: "Owner" },
      systemId: (shipMotionOf(db(), mine()) as any).systemId,
      ...{ ...AT, heading: (shipMotionOf(db(), mine()) as any).heading },
      ...{ mine: false, welcome: false },
    },
  ]);
  stand(3_000);
  expect(shown()).toHaveLength(1);
  // A pass tells them where to go, and ends with the pass.
  forget();
  const pass = (allow: boolean) =>
    run((ctx) =>
      worldModule.setStationGuest(ctx, { name: "Guest", uses: false, allow }),
    );
  const told = () =>
    run(ownInstances, guest).find(({ id }) => id === mine())?.documentJson;
  expect(told()).toBeUndefined();
  pass(true);
  expect(shown()).toMatchObject([{ welcome: true }]);
  // Its shell comes with the pass, so that it can be drawn in time, and nothing of what is in its rooms.
  const shell = told()!,
    whole = run(ownInstances).find(({ id }) => id === mine())!.documentJson;
  expect(JSON.parse(shell).prefab.document.id).toBe(OWN_STATION.prefabId);
  expect(shell.length).toBeLessThan(whole.length);
  pass(false);
  expect(shown()).toEqual([]);
  expect(told()).toBeUndefined();
}, 120_000);

it("lets in whom its owner names, and tells the others whose it is", () => {
  expect(() => dock(theirs, guest, "dock-stranger")).toThrow(
    /Quiet Place belongs to Owner/,
  );
  const allow = (name: string, uses: boolean, yes = true) =>
    run((ctx) => worldModule.setStationGuest(ctx, { name, uses, allow: yes }));
  expect(() => allow("Nobody Here", true)).toThrow(/Nobody is called/);
  expect(() => allow("Owner", true)).toThrow(/your own/);
  expect(() =>
    run(
      (ctx) =>
        worldModule.setStationGuest(ctx, {
          ...{ name: "Owner", uses: true, allow: true },
        }),
      guest,
    ),
  ).toThrow(/no station/);
  allow(" guest ", true);
  expect(run(ownStationGuests)).toEqual([
    { characterId: them, name: "Guest", uses: true },
  ]);
  allow("guest", false);
  expect(run(ownStationGuests)).toMatchObject([{ uses: false }]);

  const place = shipMotionOf(db(), mine());
  dock(theirs, guest, "dock-guest");
  // The ship is moved to the station, and never the other way round.
  expect(link()).toMatchObject({ state: "docked", shipAId: mine() });
  world.stepWorldTicks(20);
  expect(shipMotionOf(db(), mine())).toEqual(place);
  // Nobody is in the station to open its hatch: both open by themselves, with air on both sides.
  const hatches = () =>
    [
      [mine(), "visitors-outer"],
      [theirs, link()?.entryBId ?? hatch],
    ].map(([shipId, entryId]) =>
      openExteriorDoors(db(), shipPrefabBinding(db(), shipId!)!).has(entryId!),
    );
  const hatch = link().entryBId as string;
  expect(hatches()).toEqual([true, true]);
  expect(openToStationAir(db(), mine(), "visitors-outer")).toBe(true);
  expect(openToStationAir(db(), theirs, hatch)).toBe(true);
  /** Through the collar on foot, from the hatch of the vessel they are in. */
  const cross = (shipId: string, entryId: string) =>
    operator((ctx) => {
      const { hatch: way, normal } = shipPrefabBinding(
          ctx.db,
          shipId,
        )!.eva.entries.find((e) => e.id === entryId)!,
        actor = {
          ...ctx.db.character.id.find(them),
          localX: way[0] - normal[0] * 0.1,
          localY: way[1] - normal[1] * 0.1,
        };
      saveCharacter(ctx, actor);
      return tryStepOut(ctx, actor, { dx: normal[0], dy: normal[1] });
    });
  const at = () => db().character.id.find(them).shipId;
  expect(cross(theirs, hatch)).toBe(true);
  expect(at()).toBe(mine());
  // They come in on the deck that was made ready for them.
  expect(run(ownInstances, guest)).toMatchObject([
    {
      id: mine(),
      spawnDeckId: db().constructionLocation.characterId.find(them).deckId,
    },
  ]);
  world.stepWorldTicks(4);
  expect(at()).toBe(mine());
  expect(cross(mine(), "visitors-outer")).toBe(true);
  expect(at()).toBe(theirs);
  world.stepWorldTicks(4);
  const docked = link(),
    undock = () =>
      run(
        (ctx) =>
          worldModule.undockShip(ctx, {
            ...{ linkId: docked.id, operationId: "undock-guest" },
            expectedRevision: docked.revision,
          }),
        guest,
      );
  // They still stand in the hatch.
  expect(undock).toThrow(/stands in the hatch/);
  expect(hatches()).toEqual([true, true]);
  operator((ctx) => {
    const { hatch: way, normal } = shipPrefabBinding(
      ctx.db,
      theirs,
    )!.eva.entries.find((e) => e.id === hatch)!;
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(them),
      localX: way[0] - normal[0] * 1.5,
      localY: way[1] - normal[1] * 1.5,
    });
  });
  undock();
  // Open space is behind them now.
  expect(hatches()).toEqual([false, false]);
  expect(shipMotionOf(db(), mine())).toEqual(place);
  const away = shipMotionOf(db(), theirs) as any;
  expect(Math.hypot(away.vx, away.vy)).toBeGreaterThan(0);
  allow("Guest", false, false);
  expect(run(ownStationGuests)).toEqual([]);
  expect(() => dock(theirs, guest, "dock-again")).toThrow(/belongs to/);
}, 120_000);

it("brings a ship to a free lock by itself, and closes the collars there", () => {
  const { lock } = beside(wren),
    ship = shipMotionOf(db(), wren) as any,
    order = operator((ctx) => {
      const pilot = ctx.db.character.id.find(me),
        { dock } = lockAhead(ctx, pilot, ship, mine());
      return { dock, orderedBy: me };
    }) as any;
  expect(lockOf(order)).toMatchObject({ stationId: mine() });
  expect(() =>
    operator((ctx) =>
      lockAhead(ctx, ctx.db.character.id.find(them), ship, mine()),
    ),
  ).toThrow(/belongs to Owner/);
  const door = lockOf(order)!.doorId;
  operator((ctx) =>
    lockSteering(
      ctx,
      { ...order, dock: `own-station/${mine()}/${lock.id}/${door}` },
      ship,
      undefined as never,
      [],
    ),
  );
  const docked = link();
  expect(docked).toMatchObject({ state: "docked", shipBId: wren });
  operator((ctx) => ctx.db.shipDockingLink.id.delete(docked.id));
}, 120_000);

it("opens every one of its storages to the owner who stands before it", () => {
  const before = db().character.id.find(me),
    visit = db().constructionLocation.characterId.find(them),
    admission = db().worldAdmission.characterId.find(me),
    deck = [...db().constructionDeck.iter()].find(
      (d: any) => d.instanceId === mine(),
    ) as any;
  // The magazines of its guns are filled from outside, in a suit.
  const boxes = [...db().inventoryContainerScope.iter()].filter(
    (s: any) => s.instanceId === mine() && s.deckId === deck.id,
  ) as any[];
  expect(boxes.length).toBeGreaterThanOrEqual(18);
  operator((ctx) => {
    ctx.db.stationVisit.characterId.delete(me);
    ctx.db.constructionLocation.insert({
      ...{ ...visit, characterId: me, instanceId: mine(), deckId: deck.id },
    });
    ctx.db.worldAdmission.characterId.update({ ...admission, shipId: mine() });
  });
  const shut = boxes.filter((box) => {
    operator((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(me),
        ...{ shipId: mine(), localX: box.accessX, localY: box.accessY },
      }),
    );
    return !run(reachableCargoContainers).some((c) => c.id === box.containerId);
  });
  expect(shut.map((box) => box.placedObjectId)).toEqual([]);
  operator((ctx) => {
    ctx.db.constructionLocation.characterId.delete(me);
    ctx.db.worldAdmission.characterId.update(admission);
    saveCharacter(ctx, before);
  });
  toCounter(me);
}, 120_000);

it("cannot be destroyed, but its guns and shields can", () => {
  const { doc } = shipPrefabBinding(db(), mine())!,
    part = (kind: string) =>
      `mount:${doc.mounts.find(({ component }) => component.startsWith(kind))!.id}`,
    health = (id: string) =>
      db().shipComponentDamage.id.find(`${mine()}|${id}`);
  operator((ctx) => {
    for (const { id } of doc.mounts)
      damageComponent(ctx, mine(), `mount:${id}`, 1e9, false);
    for (let i = 0; i < 5; i++)
      applyShipStrike(ctx, theirs, mine(), [0, 11], 1e6, "kinetic", `hit-${i}`);
  });
  expect(health(part("life-support.")).hp).toBeCloseTo(
    health(part("life-support.")).maxHp * OWN_STATION.holdsShare,
  );
  expect(health(part("autocannon."))).toMatchObject({ hp: 0 });
  expect(health(part("shield-generator."))).toMatchObject({ hp: 0 });
  expect(run((ctx) => isShipDestroyed(ctx, mine()))).toBe(false);
  expect([...db().shipVoxelDamage.by_ship.filter(mine())]).toEqual([]);
  expect(
    [...db().salvageContainer.iter()].map((s: any) => s.kind),
  ).not.toContain("ship_wreck");
  operator((ctx) => {
    for (const row of [...ctx.db.shipComponentDamage.by_ship.filter(mine())])
      ctx.db.shipComponentDamage.id.delete(row.id);
  });
}, 120_000);

it("warns whoever hits it, and shoots back only when they go on", () => {
  operator((ctx) =>
    saveShipMotion(ctx.db, {
      ...(shipMotionOf(ctx.db, theirs) as any),
      ...{ x: AT.x + 90, y: AT.y + 40, vx: 0, vy: 0, omega: 0 },
    }),
  );
  const shots = () =>
    [...db().shipMountActivation.iter()].filter((a: any) => a.shipId === mine())
      .length;
  const hit = () => operator((ctx) => noteStationHit(ctx, mine(), theirs));
  // The owner can shoot at their own walls.
  operator((ctx) => noteStationHit(ctx, mine(), wren));
  expect([...db().stationCaution.iter()]).toEqual([]);
  hit();
  world.stepWorldTicks(40);
  expect(shots()).toBe(0);
  expect(run(ownStationAttacks)).toEqual([]);
  for (let i = 0; i < 3; i++) {
    world.advanceMicros(5_000_000n);
    hit();
  }
  const [report] = run(ownStationAttacks);
  expect(report).toMatchObject({ shipId: mine() });
  expect(run(ownStationAttacks, guest)).toEqual([]);
  const read = (as: Session) =>
    run((ctx) => worldModule.readStationAttack(ctx, { id: report!.id }), as);
  read(guest);
  hit();
  expect(run(ownStationAttacks)).toEqual([report]);
  expect([...db().stationAttacker.iter()]).toMatchObject([
    { stationId: mine(), shipId: theirs },
  ]);
  world.advanceMicros(20_000_000n);
  world.stepWorldTicks(100);
  expect(shots()).toBeGreaterThan(0);
  // It forgets, and is quiet again.
  world.advanceMicros(400_000_000n);
  world.stepWorldTicks(4);
  expect([...db().stationAttacker.iter()]).toEqual([]);
  // The first report outlives the mark. A later fight earns a new report,
  // even if the first is still unread. A retry cannot clear the second one.
  operator((ctx) => markStationAttack(ctx, mine(), theirs));
  expect(run(ownStationAttacks)).toHaveLength(2);
  read(owner);
  read(owner);
  expect(run(ownStationAttacks)).toHaveLength(1);
  world.advanceMicros(400_000_000n);
  world.stepWorldTicks(4);
}, 120_000);

it("is sold with nobody in it, and what lay in it waits at the Freight exchange", () => {
  const sell = (operationId: string, expectedCredits = 1n) =>
    run((ctx) =>
      worldModule.sellOwnStation(ctx, { operationId, expectedCredits }),
    );
  const [box] = operator((ctx) => storagesOn(ctx, mine()).map(({ id }) => id));
  const put = (id: string, definitionId: string, quantity: number) =>
    operator((ctx) => {
      const [item] = [...ctx.db.inventoryItem.iter()];
      ctx.db.inventoryItem.insert({
        ...{ ...item, id, definitionId, quantity, containerId: box },
        ...{ equipmentSlot: "", characterId: "", x: 0, y: 0 },
      });
    });
  put("plates", "iron-ingot", 40);
  operator((ctx) => {
    ctx.db.itemBinding.insert({
      ...{ itemId: "plates", characterId: me, cause: "equip", boundMicros: 0n },
    });
    const purse = ctx.db.stationEconomy.stationId.find(YARD_STATION);
    ctx.db.stationEconomy.stationId.update({ ...purse, purse: 500_000n });
  });
  expect(run(ownStationOffers)[0]!.saleRefusal).toMatch(/Take along/);
  expect(() => sell("bound")).toThrow(/Take along/);
  operator((ctx) => ctx.db.itemBinding.itemId.delete("plates"));
  operator((ctx) => {
    const seat = ctx.db.station.shipId.find(mine());
    ctx.db.station.id.update({ ...seat, occupantId: "other" });
  });
  expect(() => sell("aboard")).toThrow(/still in your station/);
  operator((ctx) => {
    const seat = ctx.db.station.shipId.find(mine());
    ctx.db.station.id.update({ ...seat, occupantId: undefined });
  });
  const [offer] = run(ownStationOffers),
    before = credits(),
    id = mine();
  expect(offer).toMatchObject({ ownId: id, saleRefusal: "" });
  // Less than it cost, so that nobody earns by it.
  expect(offer!.pays).toBeGreaterThan(20_000n);
  expect(offer!.pays).toBeLessThan(price);
  expect(() => sell("dear", offer!.pays + 1_000_000n)).toThrow(/price/);
  sell("sold", offer!.pays);
  sell("sold", offer!.pays);
  expect(credits() - before).toBeGreaterThanOrEqual(offer!.pays);
  expect(own()).toBeUndefined();
  expect(db().ship.id.find(id)).toBeFalsy();
  expect(shipMotionOf(db(), id)).toBeFalsy();
  const waiting = new Map(
    [...db().stationFreight.by_character.filter(me)].map((r: any) => [
      ...([r.definitionId, r.quantity] as const),
    ]),
  );
  expect(waiting.get("iron-ingot")).toBe(40);
  // The rounds of its guns too.
  expect([...waiting.keys()].length).toBeGreaterThan(1);
  world.stepWorldTicks(20);
  expect(run(visibleOwnStations)).toEqual([]);
}, 120_000);
