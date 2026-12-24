import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import { publishedShipExterior } from "./shared-world-views";
import { shipsAtCounter, upgradeChangedShip } from "./ship-build";
import { shipFeatureQualified } from "./ship-feature-qualification";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { devicesOf, tanksOf } from "./ship-running";
import { placeOnStation } from "./station-plan-host";
import { changeMoney } from "./wallet";

/** The whole module on the real datastore: a player at the counter, their ship in a berth. */
const STATION = "build-keystone";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, S: string;
let operations = 0;
const db = () => world.harness.db as any;
const operator = (run: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const instance = () => db().constructionInstance.id.find(S);
const credits = () => db().characterWallet.characterId.find(me)?.credits ?? 0n;
const waiting = (id: string) =>
  [...db().stationFreight.by_character.filter(me)].find(
    (row: any) => row.definitionId === id,
  )?.quantity ?? 0;
const crates = () => [...db().shipCargoContainer.by_ship.filter(S)];
const boxes = () =>
  Object.fromEntries(
    [...db().instanceInventoryBinding.by_instance.filter(S)].map((b: any) => [
      b.placedObjectId.split(":").at(-1),
      b.containerId,
    ]),
  );
/** Everything that an order may touch. */
const state = () =>
  JSON.stringify(
    [
      "constructionInstance",
      "ship",
      "shipPowerDevice",
      "shipPropellant",
      "inventoryContainerScope",
      "instanceInventoryBinding",
      "stationFreight",
      "stationShopStock",
      "characterWallet",
      "stationCommerceReceipt",
      "shipBuild",
    ].map((name) => [...db()[name].iter()]),
    (_, v) => (typeof v === "bigint" ? `${v}` : v),
  );
// Made before the transaction opens: nobody can read from outside while it runs.
const request = (commands: VesselCommand[], over: object = {}) => ({
  shipId: S,
  expectedInstanceRevision: instance().revision,
  commandsJson: JSON.stringify(commands),
  expectedCredits: 100_000n,
  operationId: `build-${++operations}`,
  ...over,
});
const change = (commands: VesselCommand[], over: object = {}) => {
  const args = request(commands, over);
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.changeShip(ctx, args),
  );
};

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("builder");
  ({ characterId: me, shipId: S } = world.enterPlayer(session, "Builder"));
  // A crate in the hold, on the first free place.
  const { deckId } = db().gameShipAccess.shipId.find(S);
  const why = new Set<string>();
  for (let i = 0; !crates().length && i < 1600; i++) {
    const { revision } = db().ship.id.find(S);
    const args = {
      ...{
        shipId: S,
        deckId,
        sizeClass: "cargo-crate-quarter",
        quarterTurns: 0,
      },
      ...{ x: (i % 40) - 20, y: 0.5 - Math.floor(i / 40), label: "Stores" },
      ...{ expectedRevision: revision, operationId: `crate-${i}` },
    };
    try {
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.placeCargoContainer(ctx, args),
      );
    } catch (e) {
      why.add(String(e));
      continue;
    }
  }
  expect(crates(), [...why].join()).toHaveLength(1);
  const layout = shopLayout(
    { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
    stationShop(SHIP_BUILD_SHOP_ID)!,
  )!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  const berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
  const entryId = shipPrefabBinding(db(), S)!.eva!.entries[0]!.id;
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: STATION, planId: KEYSTONE_PLAN.id, name: "Keystone" },
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, S) as any).systemId,
      ...{ factionId: "", x: 5_000, y: 5_000, heading: 0, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    ctx.db.stationBerthClaim.insert({
      ...{ shipId: S, stationId: STATION, berthKey: `${STATION}/${berth.id}` },
      ...{ berthId: berth.id, wantedBerthId: "", entryId, kind: "collar" },
      ...{ characterId: me, phase: "docked", collarM: 0, shiftM: 0 },
      ...{ fromX: 0, fromY: 0, fromVx: 0, fromVy: 0 },
      ...{ fromHeading: 0, fromOmega: 0, toX: 0, toY: 0, toHeading: 0 },
      ...{ moveSeconds: 0, collarOut: true, doorOpened: false },
      ...{ queuedMicros: 0n, expiresMicros: 0n, phaseMicros: 0n, revision: 1n },
    });
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
    changeMoney(ctx, ctx.db.character.id.find(me), {
      ...{ currency: "credits", delta: 60_000n },
      ...{ reason: "test", operationId: "test-money" },
    });
  });
}, 120_000);

const BUNK: VesselCommand = {
  ...{ do: "place", id: "mine", what: "crew-bunk.sm" },
  ...{ at: [6, 3], turn: "starboard" },
};
const LOCKERS: VesselCommand[] = [
  { do: "remove", id: "locker-a" },
  { do: "remove", id: "locker-b" },
];

/** The table makes room, so that one can get into the new bunk. */
const ROOM: VesselCommand[] = [
  ...LOCKERS,
  { do: "move", id: "table", at: [5.9, 1] },
];

const answer = (): ShipsAtCounter =>
  JSON.parse(world.harness.withReducerTx(session.auth, shipsAtCounter));
it("tells the window which ship it can change", () => {
  const got = answer();
  expect(got).toMatchObject({ stationId: STATION, planId: "keystone" });
  expect(got.ships).toMatchObject([
    { shipId: S, revision: `${instance().revision}`, problem: "" },
  ]);
  // Opening shelves are initialised on the first counter call so the first quote matches the server.
  expect(got.shelves.length).toBeGreaterThan(0);
  expect(got.shelves).toContainEqual(
    expect.objectContaining({
      shopId: SHIP_BUILD_SHOP_ID,
      definitionId: "part.crew-bunk.sm",
    }),
  );
}, 120_000);

it("refuses, and then nothing has changed at all", () => {
  const before = state();
  const refused = (
    why: RegExp,
    commands: VesselCommand[] = [BUNK],
    over = {},
  ) => {
    expect(() => change(commands, over)).toThrow(why);
    expect(state()).toBe(before);
  };
  refused(/stands in/);
  refused(/price/, [...ROOM, BUNK], { expectedCredits: 10n });
  refused(/changed since/, LOCKERS, { expectedInstanceRevision: 7n });
  refused(/cannot be read/, LOCKERS, { commandsJson: "{" });
  // Without its reactor the ship has no power.
  refused(/power/i, [{ do: "remove", id: "reactor" }]);
  refused(/computer core/, [{ do: "remove", id: "core" }]);
  refused(/not your ship/, LOCKERS, { shipId: "another" });
  const box = boxes()["cabin/shipyard.equipment.wall-locker"];
  const claim = db().stationBerthClaim.shipId.find(S);
  const rollback = new Error("rollback");
  /** With something else different in the world, for this one order. */
  const when = (why: RegExp, prepare: (ctx: any) => void) => {
    const args = request(LOCKERS);
    expect(() =>
      world.harness.withReducerTx(session.auth, (ctx) => {
        prepare(ctx);
        expect(() => worldModule.changeShip(ctx, args)).toThrow(why);
        throw rollback;
      }),
    ).toThrow(rollback);
  };
  when(/berth/, (ctx) =>
    ctx.db.stationBerthClaim.shipId.update({ ...claim, phase: "releasing" }),
  );
  when(/aboard/, (ctx) =>
    ctx.db.character.insert({
      ...ctx.db.character.id.find(me),
      ...{ id: "guest", name: "Guest", shipId: S },
    }),
  );
  when(/Empty the WALL LOCKER first/, (ctx) =>
    ctx.db.inventoryItemMembership.insert({
      ...{ itemId: "thing", revision: 1n, containerId: box },
      ...{ rootContainerId: box, rootCharacterId: "" },
    }),
  );
  when(/Repair/, (ctx) =>
    ctx.db.shipVoxelDamage.insert({
      ...{ id: "hole", shipId: S, deckIndex: 0, vx: 0, vy: 0, vz: 0 },
      ...{ integrity: 0, revision: 1n, updatedMicros: 0n },
    }),
  );
  // Not enough credits or empty shelf refuses cleanly with nothing half done.
  const bunkArgs = request([...ROOM, BUNK]);
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) => {
      const wallet = ctx.db.characterWallet.characterId.find(me)!;
      ctx.db.characterWallet.characterId.update({ ...wallet, credits: 5n });
      expect(() => worldModule.changeShip(ctx, bunkArgs)).toThrow(/credits/i);
      throw rollback;
    }),
  ).toThrow(rollback);
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) => {
      for (const row of [...ctx.db.stationShopStock.iter()])
        if (row.definitionId === "part.crew-bunk.sm")
          ctx.db.stationShopStock.id.update({ ...row, quantity: 0 });
      expect(() => worldModule.changeShip(ctx, bunkArgs)).toThrow(
        /shops do not have enough/i,
      );
      throw rollback;
    }),
  ).toThrow(rollback);
  expect(state()).toBe(before);
}, 120_000);

it("changes the ship in one step and keeps all that stays", () => {
  const ship = db().ship.id.find(S),
    motion = shipMotionOf(db(), S) as any,
    old = instance(),
    stored = boxes(),
    money = credits(),
    [crate] = crates(),
    devices = new Map(
      devicesOf(db(), S).map((d: any) => [d.mountId, d] as const),
    );
  const order = [
    ...LOCKERS.slice(0, 1),
    { do: "move", id: "shower", at: [8.2, 2.9] },
  ];
  change(order as VesselCommand[], { operationId: "first" });
  const now = instance();
  expect(now.revision).toBeGreaterThan(old.revision);
  expect(db().ship.id.find(S)).toMatchObject({ id: S, name: ship.name });
  expect(shipMotionOf(db(), S)).toMatchObject({
    ...{ x: motion.x, y: motion.y, heading: motion.heading },
  });
  expect(db().character.id.find(me).shipId).toBe(STATION);
  // The second locker is now the first of its kind in the room: same box, new name.
  const suits = "lock/cabin.locker.suit",
    locker = "cabin/shipyard.equipment.wall-locker";
  expect(boxes()).toEqual({
    [suits]: stored[suits],
    [locker]: stored[`${locker}#1`],
  });
  for (const scope of db().inventoryContainerScope.by_root.filter(
    stored[suits],
  ))
    expect(scope.instanceRevision).toBe(now.revision);
  for (const device of devicesOf(db(), S))
    expect(device).toEqual(devices.get(device.mountId));
  // The crate stands where it stood and can be opened there.
  expect(crates()).toEqual([crate]);
  expect(db().inventoryContainerScope.containerId.find(crate.id)).toMatchObject(
    { placedObjectId: `cargo:${crate.id}`, instanceRevision: now.revision },
  );
  // Taking something out costs nothing and gives the material back.
  expect(credits()).toBe(money);
  expect(shipFeatureQualified("docking", now, db())).toBe(true);
  const [built] = [...db().shipBuild.by_ship.filter(S)];
  expect(built).toMatchObject({ characterId: me, credits: 0n });
  // Interior-only changes keep the plain prefab exterior id so other players share the base hull (#1064).
  expect(publishedShipExterior(db(), S)).toEqual({
    publishedExteriorAssetId: "prefab:fed.s.wren-plan",
    appearanceRevision: BigInt(WREN_PLAN.revision),
  });
  expect(db().shipExterior.shipId.find(S)).toBeNull();
  const back = [...db().stationFreight.by_character.filter(me)];
  expect(back).not.toEqual([]);
  // The record names finished parts only, never what a piece is made of.
  expect(built.materialsRevision).toBe(SHIP_MATERIALS_REVISION);
  for (const { definitionId } of back)
    if (!shipPart(definitionId))
      expect(JSON.stringify([built.parts, built.commands])).not.toContain(
        definitionId,
      );
  // The same order once more does nothing.
  const after = state();
  change(order as VesselCommand[], {
    operationId: "first",
    expectedInstanceRevision: old.revision,
  });
  expect(state()).toBe(after);
  // And the world takes the ship as it now is.
  world.stepWorldTicks(4);
  expect(db().stationBerthClaim.shipId.find(S)).toMatchObject({
    ...{ phase: "docked", doorOpened: true },
  });
  expect(db().constructionFlightDirty.shipId.find(S)).toBeNull();
  expect(db().constructionFlightCompiled.shipId.find(S)).toMatchObject({
    status: "ready",
  });
}, 120_000);

it("sells a part once, and builds it in again for nothing", () => {
  const money = credits();
  change([...ROOM.slice(1), BUNK]);
  const paid = money - credits();
  expect(paid).toBeGreaterThan(0n);
  expect(paid).toBeLessThan(2_000n);
  // The window hears what is left on the shelf.
  const { shelves } = answer();
  expect(shelves).toContainEqual(
    expect.objectContaining({
      ...{ shopId: SHIP_BUILD_SHOP_ID, definitionId: "part.crew-bunk.sm" },
    }),
  );
  // Metal is sold in another shop of the station.
  expect(new Set(shelves.map((r) => r.shopId)).size).toBeGreaterThan(1);
  const mine = shipPrefabBinding(db(), S)!.doc.mounts.find(
    (m) => m.component === "crew-bunk.sm" && m.id !== "bunk",
  )!;
  expect(mine.id).not.toBe("mine");
  change([{ do: "remove", id: mine.id }]);
  expect(waiting("part.crew-bunk.sm")).toBe(1);
  change([BUNK]);
  expect(waiting("part.crew-bunk.sm")).toBe(0);
  expect(credits()).toBe(money - paid);
  // Own material from Freight exchange is used first when adding furniture.
  const chair = WREN_PLAN.fixtures!.find((f) => f.id === "chair-a")!;
  change([{ do: "remove", id: chair.id }]);
  const freightBefore = [...db().stationFreight.by_character.filter(me)].reduce(
    (sum: number, row: any) => sum + row.quantity,
    0,
  );
  expect(freightBefore).toBeGreaterThan(0);
  const creditsBeforeChair = credits();
  change([
    {
      do: "place",
      id: "chair-back",
      what: chair.design,
      at: chair.at,
      turn: chair.facing,
    },
  ]);
  const freightAfter = [...db().stationFreight.by_character.filter(me)].reduce(
    (sum: number, row: any) => sum + row.quantity,
    0,
  );
  expect(freightAfter).toBeLessThan(freightBefore);
  expect(credits()).toBe(creditsBeforeChair);
}, 120_000);

it("gives every round back, and a magazine put in again is not full", () => {
  const shell = "ship-ammo-ac-30mm",
    was = WREN_PLAN.mounts.find((m) => m.id === "ammo")!,
    loaded = (id: string) => answer().ships[0]!.contents[id]?.rounds;
  expect(loaded("ammo")).toEqual({ definitionId: shell, quantity: 1500 });
  // Two rounds have been fired.
  operator((ctx) =>
    ctx.db.shipReserve.insert({
      key: mountSlotKey(S, "ammo"),
      spentGrams: 800n,
    }),
  );
  change([
    { do: "remove", id: "ammo" },
    {
      ...{ do: "place", id: "again", what: was.component },
      ...{ at: was.at, turn: was.normal },
    },
    { do: "remove", id: "sensor" },
  ] as VesselCommand[]);
  const { id } = shipPrefabBinding(db(), S)!.doc.mounts.find(
    (m) => m.component === was.component,
  )!;
  expect(id).not.toBe("ammo");
  expect(loaded(id)).toEqual({ definitionId: shell, quantity: 1498 });
  change([{ do: "remove", id }]);
  expect(waiting(shell)).toBe(1498);
  expect(waiting("part." + was.component)).toBe(1);
  expect([...db().shipReserve.iter()]).toEqual([]);
}, 120_000);

it("never makes fuel, charge or ammunition", () => {
  const sum = (rows: any[], key: string) =>
    rows.reduce((n, row) => n + row[key], 0);
  operator((ctx) => {
    for (const tank of ctx.db.shipPropellant.by_ship.filter(S))
      ctx.db.shipPropellant.id.update({ ...tank, remainingL: 100 });
    ctx.db.shipRunning.shipId.delete(S);
  });
  const fuel = sum(tanksOf(db(), S), "remainingL"),
    charge = sum(devicesOf(db(), S), "energyJ"),
    fuelTank = WREN_PLAN.mounts.find((m) => m.id === "fuel")!;
  change([
    { do: "remove", id: "fuel" },
    {
      ...{ do: "place", id: "tank", what: fuelTank.component },
      ...{ at: fuelTank.at, turn: fuelTank.normal },
    },
    // Two guns on one mount have to be alike.
    { do: "replace", id: "guns-a", newId: "left", what: "flak-cannon.sm" },
    { do: "replace", id: "guns-b", newId: "right", what: "flak-cannon.sm" },
  ] as VesselCommand[]);
  expect(sum(tanksOf(db(), S), "remainingL")).toBeCloseTo(fuel, 3);
  expect(sum(devicesOf(db(), S), "energyJ")).toBeLessThanOrEqual(charge + 1);
  // Swapped exterior guns (and the roof sensor removed above) update the published exterior (#1064).
  expect(publishedShipExterior(db(), S)).toEqual({
    publishedExteriorAssetId:
      "prefab:fed.s.wren-plan;guns-a=flak-cannon.sm,guns-b=flak-cannon.sm,sensor=-",
    appearanceRevision: BigInt(WREN_PLAN.revision),
  });
  // Swapping guns back to stock updates the canonical exterior id accordingly.
  const swapped = shipPrefabBinding(db(), S)!.doc.mounts.filter(
    (m) => m.component === "flak-cannon.sm",
  );
  expect(swapped).toHaveLength(2);
  change(
    swapped.map((m, i) => ({
      do: "replace" as const,
      id: m.id,
      newId: `stock-${i}`,
      what: "autocannon.sm",
    })),
  );
  expect(publishedShipExterior(db(), S)).toEqual({
    publishedExteriorAssetId: "prefab:fed.s.wren-plan;sensor=-",
    appearanceRevision: BigInt(WREN_PLAN.revision),
  });
}, 120_000);

it("reports and applies a newer design revision to a player-changed ship, or refuses on conflict (#1065)", () => {
  // 1. Conflicting newer revision: places a permanent mount on [6, 3] where the player's second bunk stands.
  const conflicting = {
    ...WREN_PLAN,
    revision: WREN_PLAN.revision + 1,
    mounts: [
      ...WREN_PLAN.mounts,
      {
        id: "new-battery",
        component: "battery.sm",
        attach: "interior" as const,
        at: [6, 3] as [number, number],
        normal: "starboard" as const,
      },
    ],
  };
  const conflictCounter: ShipsAtCounter = JSON.parse(
    world.harness.withReducerTx(session.auth, (ctx) =>
      shipsAtCounter(ctx, conflicting),
    ),
  );
  expect(conflictCounter.ships[0]!.designUpdate).toMatchObject({
    fromRevision: WREN_PLAN.revision,
    toRevision: WREN_PLAN.revision + 1,
    canApply: false,
  });
  expect(
    conflictCounter.ships[0]!.designUpdate!.conflicts.length,
  ).toBeGreaterThan(0);
  const beforeConflict = state();
  const conflictArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    operationId: `upgrade-conflict-${++operations}`,
  };
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      upgradeChangedShip(ctx, conflictArgs, conflicting),
    ),
  ).toThrow(/Cannot apply the newer design/);
  expect(state()).toBe(beforeConflict);

  // 2. Compatible newer revision: updates design revision cleanly and preserves player's edits at 0 credits.
  const compatible = {
    ...WREN_PLAN,
    revision: WREN_PLAN.revision + 1,
  };
  const okCounter: ShipsAtCounter = JSON.parse(
    world.harness.withReducerTx(session.auth, (ctx) =>
      shipsAtCounter(ctx, compatible),
    ),
  );
  expect(okCounter.ships[0]!.designUpdate).toMatchObject({
    fromRevision: WREN_PLAN.revision,
    toRevision: WREN_PLAN.revision + 1,
    canApply: true,
    conflicts: [],
  });
  const moneyBefore = credits();
  const revBefore = instance().revision;
  const okArgs = {
    shipId: S,
    expectedInstanceRevision: revBefore,
    operationId: `upgrade-ok-${++operations}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    upgradeChangedShip(ctx, okArgs, compatible),
  );
  expect(credits()).toBe(moneyBefore);
  expect(instance().revision).toBeGreaterThan(revBefore);
  const afterDoc = shipPrefabBinding(db(), S)!.doc;
  expect(afterDoc.revision).toBe(WREN_PLAN.revision + 1);
  // Player's second bunk survived the design upgrade.
  expect(
    afterDoc.mounts.filter((m) => m.component === "crew-bunk.sm"),
  ).toHaveLength(2);
  // Replay with the same operationId is a no-op.
  const afterUpgrade = state();
  world.harness.withReducerTx(session.auth, (ctx) =>
    upgradeChangedShip(ctx, okArgs, compatible),
  );
  expect(state()).toBe(afterUpgrade);
}, 120_000);
