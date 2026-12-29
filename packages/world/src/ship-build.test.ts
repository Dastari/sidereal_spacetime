import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { outlineArea } from "@sidereal/content/construction-grammar";
import { prefabById, WREN_PLAN } from "@sidereal/content/prefabs";
import { deriveInterior } from "@sidereal/content/ship-prefab";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import { SHIP_MATERIALS_REVISION } from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  prefabToShipMetres,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import { walkFrom } from "@sidereal/sim/ship-build-check";
import { shipOrder } from "@sidereal/sim/ship-order";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import {
  applyExteriorSwaps,
  exteriorSwapsOf,
} from "@sidereal/sim/ship-exterior";
import { fitBerth, shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import { ammoStoreMount } from "@sidereal/sim/ship-ammo-store";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import {
  editVessel,
  engineSockets,
  hullAddCandidates,
  hullTileOrientations,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { buildStructure } from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { layerErrors } from "@sidereal/sim/structure/layers";
import { shipDockingProfile } from "./station-berths";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import { publishedShipExterior } from "./shared-world-views";
import { flyDraft } from "./draft-flight";
import { shipsAtCounter, upgradeChangedShip } from "./ship-build";
import { isCompartmentSealed, ownShipAtmosphere } from "./compartment-pressure";
import { shipFeatureQualified } from "./ship-feature-qualification";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { devicesOf, tanksOf } from "./ship-running";
import { keepFreight } from "./station-freight";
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
    [...db().instanceInventoryBinding.by_instance.filter(S)]
      .filter((b: any) => !ammoStoreMount(b.placedObjectId))
      .map((b: any) => [b.placedObjectId.split(":").at(-1), b.containerId]),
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
    ctx.db.stationTester.insert({
      owner: ctx.db.character.id.find(me)!.owner,
      addedBy: ctx.sender,
      addedMicros: 1n,
    });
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

it("keeps the draft at a private helm and leaves no goods, progress or rows", () => {
  const other = world.connectDevPlayer("other-builder");
  const pilot = <T>(fn: (ctx: any) => T) =>
    world.harness.withReducerTx(session.auth, fn);
  const trialId = "try-a-change",
    args = { ...request(LOCKERS), startId: "", trialId };
  const begin = () => pilot((ctx) => worldModule.startDraftFlight(ctx, args));
  const input = {
    trialId,
    throttle: 0,
    turn: 0,
    fire: true,
    target: 0,
    aimX: 0,
    aimY: 0,
    boost: false,
    cruise: false,
  };
  const before = () =>
    JSON.stringify(
      [
        state(),
        ...[
          "character",
          "stationVisit",
          "characterVitals",
          "inventoryItem",
          "shipAmmoSpent",
          "characterProgress",
          "characterSkill",
          "characterQuest",
          "shipWorldMotion",
          "stationBerthClaim",
        ].map((t) => [...db()[t].iter()]),
      ],
      (_, v) => (typeof v === "bigint" ? String(v) : v),
    );
  const initial = before();
  const clean = () => {
    expect(db().draftFlight.count()).toBe(0n);
    expect(db().draftFlightState.count()).toBe(0n);
    expect(before()).toEqual(initial);
  };
  begin();
  expect(() => begin()).toThrow(/other flight/);
  expect(
    JSON.parse(
      world.harness.withReducerTx(other.auth, (ctx) => flyDraft(ctx, input)),
    ),
  ).toEqual({ end: "Flight ended" });
  const fire = () => JSON.parse(pilot((ctx) => flyDraft(ctx, input)));
  const start = fire();
  for (let i = 0; i < 10; i++) {
    world.advanceMicros(100_000n);
    fire();
  }
  expect(fire().rounds).toBeLessThan(start.rounds);
  expect(before()).toEqual(initial);
  pilot((ctx) => worldModule.leaveDraftFlight(ctx, { trialId }));
  clean();
  begin();
  let end;
  for (let i = 0; i < 160 && !end; i++) {
    world.advanceMicros(250_000n);
    end = JSON.parse(
      pilot((ctx) => flyDraft(ctx, { ...input, throttle: 1, fire: false })),
    ).end;
  }
  expect(end).toContain("destroyed");
  clean();
  begin();
  const [wake] = db().draftFlight.iter();
  world.advanceMicros(11_000_000n);
  operator((ctx) => worldModule.expireDraftFlight(ctx, { wake }));
  clean();
  begin();
  world.disconnectPlayer(session);
  expect(db().draftFlight.count()).toBe(0n);
  expect(db().draftFlightState.count()).toBe(0n);
  session = world.reconnectDevPlayer(session);
  world.enterPlayer(session, "Builder");
  expect(answer().ships[0]?.shipId).toBe(S);
});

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
  when(/Empty the GEAR LOCKER first/, (ctx) =>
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
    cold = "cabin/cabin.cold-store",
    locker = "cabin/shipyard.equipment.wall-locker",
    tank = "fuel/fuel-tank.canister";
  expect(stored[cold]).toBeDefined();
  expect(boxes()).toEqual({
    [suits]: stored[suits],
    [cold]: stored[cold],
    [locker]: stored[`${locker}#1`],
    [tank]: stored[tank],
    "engine/extinguisher-holder": stored["engine/extinguisher-holder"],
    "helm/extinguisher-holder": stored["helm/extinguisher-holder"],
  });
  expect(stored[tank]).toBeDefined();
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

it("never makes fuel, charge or ammunition", () => {
  const sum = (rows: any[], key: string) =>
    rows.reduce((n, row) => n + row[key], 0);
  const shell = "ship-ammo-ac-30mm",
    guns = ["guns-a", "guns-b"],
    rounds = (ids: string[]) =>
      ids
        .flatMap((id) =>
          Object.values(answer().ships[0]!.contents[id]?.rounds ?? {}),
        )
        .reduce((a, b) => a + b, 0),
    full = rounds(guns);
  expect(full).toBeGreaterThan(2);
  operator((ctx) => {
    // Two rounds have been fired.
    const slot = mountSlotKey(S, "guns-a");
    ctx.db.shipAmmoSpent.insert({
      key: JSON.stringify([slot, "ac-30mm"]),
      slot,
      ammoType: "ac-30mm",
      grams: 800n,
    });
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
    { do: "remove", id: "sensor" },
  ] as VesselCommand[]);
  // What was in the old guns waits at the station, and new guns are empty.
  expect(waiting(shell)).toBe(full - 2);
  const flak = shipPrefabBinding(db(), S)!.doc.mounts.filter(
    (m) => m.component === "flak-cannon.sm",
  );
  expect(rounds(flak.map((m) => m.id))).toBe(0);
  expect(sum(tanksOf(db(), S), "remainingL")).toBeCloseTo(fuel, 3);
  expect(sum(devicesOf(db(), S), "energyJ")).toBeLessThanOrEqual(charge + 1);
  // Swapped exterior guns and a removed roof sensor update the published exterior (#1064).
  expect(publishedShipExterior(db(), S)).toEqual({
    publishedExteriorAssetId:
      "prefab:fed.s.wren-plan;#3:0:fore=-,guns-a=flak-cannon.sm,guns-b=flak-cannon.sm",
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
    publishedExteriorAssetId: "prefab:fed.s.wren-plan;#3:0:fore=-",
    appearanceRevision: BigInt(WREN_PLAN.revision),
  });
}, 120_000);

it("a drone bay that comes out gives back all that was in it", () => {
  // On the first free place of the roof.
  const { doc, catalog } = shipPrefabBinding(db(), S)!;
  const place = Array.from({ length: 1200 }, (_, i): VesselCommand => ({
    ...{ do: "place", id: "bay", what: "drone-bay.md", turn: "fore" },
    at: [(i % 40) / 2, Math.floor(i / 40) / 2],
  })).find(
    (command) =>
      editVessel(doc, [command], { catalog, profile: PLAYER_PROFILE }).ok,
  )!;
  operator((ctx) =>
    keepFreight(
      ...([ctx, ctx.db.character.id.find(me), STATION] as const),
      ...(["part.drone-bay.md", "common", 1] as const),
    ),
  );
  change([place]);
  const device = devicesOf(db(), S).find((d) =>
    d.definition.includes("/drone-bay."),
  )!;
  const parts = REPAIR_RECIPES["repair-drone"].inputs;
  operator((ctx) => {
    ctx.db.shipRepairBay.deviceId.delete(device.id);
    ctx.db.shipRepairBay.insert({
      ...{ deviceId: device.id, shipId: S, mountId: device.mountId },
      ...{ enabled: false, revision: 1n },
      stateJson: JSON.stringify({
        stock: { "patch-kit": 11 },
        bench: { facility: "fabricator_sm" },
        bay: { drones: [{ slot: 0, phase: "docked", carryingPatch: false }] },
      }),
    });
  });
  const had = waiting("patch-kit"),
    frames = waiting("drone-frame");
  change([{ do: "remove", id: device.mountId.slice("mount:".length) }]);
  expect(waiting("patch-kit") - had).toBe(11);
  expect(waiting("drone-frame") - frames).toBe(parts["drone-frame"]);
  expect([...db().shipRepairBay.by_ship.filter(S)]).toEqual([]);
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
    mounts: WREN_PLAN.mounts.map((m) =>
      m.id === "coolant" ? { ...m, id: "old-coolant" } : m,
    ),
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

  // 3. The ship is now of a plan that this server no longer has at hand. What the next one does
  // away with goes, and is not taken for a wish of the owner (#1603).
  expect(afterDoc.mounts.map((m) => m.id)).toContain("old-coolant");
  const next = { ...WREN_PLAN, revision: WREN_PLAN.revision + 2 };
  const nextArgs = {
    shipId: S,
    expectedInstanceRevision: instance().revision,
    operationId: `upgrade-next-${++operations}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    upgradeChangedShip(ctx, nextArgs, next),
  );
  const nextDoc = shipPrefabBinding(db(), S)!.doc;
  expect(nextDoc.revision).toBe(next.revision);
  expect(nextDoc.mounts.map((m) => m.id)).not.toContain("old-coolant");
  expect(
    nextDoc.mounts.filter((m) => m.component === "crew-bunk.sm"),
  ).toHaveLength(2);
}, 120_000);

it("keeps added hull tiles sealed, updates collision, mass, thrust, visibility, and berth fit after a paid change (#940)", () => {
  // The lamps on the walls where this test and the next ones build.
  change([
    { do: "remove", id: "front-light-p" },
    { do: "remove", id: "front-light-s" },
  ]);
  world.stepWorldTicks(2);
  const beforeBind = shipPrefabBinding(db(), S)!;
  const beforeFlight = compilePrefabFlight(beforeBind.doc, beforeBind.catalog);
  const beforeArea = beforeBind.eva.hull.reduce(
    (s, part) => s + outlineArea(part.outline),
    0,
  );
  const beforeAtmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(beforeAtmos.length).toBeGreaterThan(0);

  // Pick 2 adjacent exterior hull tiles along the port flank (outside existing rooms)
  // plus move the aft boost thruster to a new valid socket.
  const addCells: [number, number][] = [
    [5, 4],
    [6, 4],
  ];
  const validAdds = hullAddCandidates(
    beforeBind.doc,
    beforeBind.catalog,
    PLAYER_PROFILE,
  );
  for (const c of addCells)
    expect(validAdds.some(([x, y]) => x === c[0] && y === c[1])).toBe(true);

  const boost = beforeBind.doc.mounts.find((m) => m.id === "boost")!;
  const afterBoostSockets = engineSockets(beforeBind.doc, boost.component, {
    catalog: beforeBind.catalog,
    profile: PLAYER_PROFILE,
    ignoreId: boost.id,
  });
  const newSocket = afterBoostSockets.find(
    (s) => s.at[0] !== boost.at[0] || s.at[1] !== boost.at[1],
  )!;
  expect(newSocket).toBeTruthy();

  change([
    { do: "hull-add", cell: addCells[0]! },
    { do: "hull-add", cell: addCells[1]! },
    { do: "move", id: boost.id, at: newSocket.at, turn: newSocket.turn },
  ]);
  world.stepWorldTicks(4);

  const afterBind = shipPrefabBinding(db(), S)!;
  const afterFlight = compilePrefabFlight(afterBind.doc, afterBind.catalog);
  const afterArea = afterBind.eva.hull.reduce(
    (s, part) => s + outlineArea(part.outline),
    0,
  );

  // 1. Walking & closed space: added tiles have no room -> NOT walkable, sealed from interior, spawn stays valid.
  const frame = prefabWalkFrame(afterBind.doc, afterBind.catalog);
  const toShip = prefabToShipMetres(afterBind.doc);
  for (const [cx, cy] of addCells) {
    const pos = toShip([cx + 0.5, cy + 0.5]);
    expect(
      canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: pos },
        0.3,
      ),
    ).toBe(false);
  }
  const inst = instance();
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: [inst.spawnX, inst.spawnY],
      },
      0.3,
    ),
  ).toBe(true);

  // 2. Air / atmosphere: all pressurized rooms stay intact with zero leaked/vented compartments.
  const afterAtmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(afterAtmos.length).toBe(beforeAtmos.length);
  expect(afterAtmos.every((a: any) => a.pressureKpa > 90 && !a.vented)).toBe(
    true,
  );
  expect(db().constructionFlightCompiled.shipId.find(S)).toMatchObject({
    status: "ready",
  });

  // 3. Collision outline & mass follow the added hull tiles.
  expect(afterArea).toBeCloseTo(beforeArea + 2, 3);
  expect(afterFlight.mass.massKg).toBeGreaterThan(beforeFlight.mass.massKg);

  // 4. Thrust actuator follows the moved engine socket.
  const beforeAct = beforeFlight.actuators.find((a) =>
    a.id.includes(`mount-${boost.id}`),
  )!;
  const afterAct = afterFlight.actuators.find((a) =>
    a.id.includes(`mount-${boost.id}`),
  )!;
  expect(afterAct).toBeTruthy();
  expect(
    Math.hypot(afterAct.x - beforeAct.x, afterAct.y - beforeAct.y),
  ).toBeGreaterThan(0.5);

  // 5. Remote visibility: publishedExteriorAssetId encodes the added hull tiles and moved engine.
  const ext = db().shipExterior.shipId.find(S);
  expect(ext).toBeTruthy();
  expect(ext.publishedExteriorAssetId).toContain("+5_4.+6_4");
  const basePrefab = prefabById(
    afterBind.doc.id,
    BigInt(afterBind.doc.revision),
  )!;
  const remoteDoc = applyExteriorSwaps(
    basePrefab,
    exteriorSwapsOf(ext.publishedExteriorAssetId)!,
  );
  const remoteHull = remoteDoc.volumes.find(
    (v) => v.kind === "hull" && v.deck === 0,
  )!;
  expect(remoteHull.tiles.some((t) => t.x === 5 && t.y === 4)).toBe(true);
  expect(remoteHull.tiles.some((t) => t.x === 6 && t.y === 4)).toBe(true);

  // 6. Berth fit: the changed ship still fits its berth and claim geometry updated cleanly.
  const claim = db().stationBerthClaim.shipId.find(S)!;
  const fit = fitBerth(
    KEYSTONE_PLAN,
    claim.berthId,
    shipDockingProfile(afterBind),
  );
  expect(fit.ok).toBe(true);
  if (fit.ok) {
    expect(claim.collarM).toBeCloseTo(fit.fit.collarM, 4);
    expect(claim.shiftM).toBeCloseTo(fit.fit.shiftM, 4);
  }
  // Removing one of the added hull tiles returns structure mass cleanly.
  change([{ do: "hull-remove", cell: addCells[1]! }]);
  const afterRemoveBind = shipPrefabBinding(db(), S)!;
  const afterRemoveFlight = compilePrefabFlight(
    afterRemoveBind.doc,
    afterRemoveBind.catalog,
  );
  expect(afterRemoveFlight.mass.massKg).toBeLessThan(afterFlight.mass.massKg);
}, 120_000);

it("stamps a room with auto-door, pressurized air, walkability from spawn, move, and 100% material back (#940)", () => {
  // Expand a 4 × 2 hull bay on the port side of Wren's cabin ([5..9, 4..6], clear of wings and airlock)
  // and clear one wall locker in `cabin` so the auto-door opens straight from `cabin` into the new room.
  const startBind = shipPrefabBinding(db(), S)!;
  const hasCell = (x: number, y: number) =>
    startBind.doc.volumes[0]!.tiles.some((t) => t.x === x && t.y === y);
  const bayCells: [number, number][] = [
    [5, 4],
    [6, 4],
    [7, 4],
    [8, 4],
    [5, 5],
    [6, 5],
    [7, 5],
    [8, 5],
  ].filter(([x, y]) => !hasCell(x, y)) as [number, number][];
  // Clear any fixture or extra interior mount occupying the doorway strip [6..8, 3..4] in `cabin`.
  const clearDoor: VesselCommand[] = [
    ...(startBind.doc.fixtures ?? [])
      .filter(
        (f) => f.at[0] >= 5.5 && f.at[0] < 8 && f.at[1] >= 2.5 && f.at[1] < 4,
      )
      .map((f): VesselCommand => ({ do: "remove", id: f.id })),
    ...startBind.doc.mounts
      .filter(
        (m) =>
          m.attach === "interior" &&
          m.id !== startBind.doc.wakeBeside &&
          m.at[0] >= 5.5 &&
          m.at[0] < 8 &&
          m.at[1] >= 2.5 &&
          m.at[1] < 4,
      )
      .map((m): VesselCommand => ({ do: "remove", id: m.id })),
  ];

  const beforeAtmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  const beforeRooms = startBind.doc.rooms.length;

  change([
    ...clearDoor,
    ...bayCells.map((cell) => ({ do: "hull-add" as const, cell })),
    {
      do: "room-stamp" as const,
      id: "new-washroom",
      stamp: "room.washroom.2x3",
      at: [5, 4] as [number, number],
      turn: "port" as const,
    },
  ]);

  const afterBind = shipPrefabBinding(db(), S)!;
  expect(afterBind.doc.rooms.length).toBe(beforeRooms + 1);
  const newRoom = afterBind.doc.rooms.find(
    (r) => !startBind.doc.rooms.some((o) => o.id === r.id),
  )!;
  expect(newRoom).toBeTruthy();
  expect(newRoom.label).toBe("WASHROOM");
  expect(newRoom.rect).toEqual([5, 4, 8, 6]);

  const autoDoor = afterBind.doc.edges.find(
    (e) => e.id.startsWith(`${newRoom.id}-d-`) && e.type === "door.standard",
  );
  expect(autoDoor).toBeTruthy();

  // Walkability: player stands in the new room AND walks from spawn all the way into it.
  const frame = prefabWalkFrame(afterBind.doc, afterBind.catalog);
  const toShip = prefabToShipMetres(afterBind.doc);
  const inst = instance();
  const reached = walkFrom(frame, [inst.spawnX, inst.spawnY]);
  const washFloorShip = toShip([7.5, 4.5]);
  expect(
    canOccupyDeck(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: washFloorShip },
      0.3,
    ),
  ).toBe(true);
  expect(
    reached.some(
      ([rx, ry]) =>
        Math.hypot(rx - washFloorShip[0], ry - washFloorShip[1]) < 0.35,
    ),
  ).toBe(true);

  // Air: pressurized breathable compartment derived and reported for the new room (pressureKpa > 90, not vented).
  const beforeComps = deriveInterior(
    startBind.doc,
    0,
    startBind.catalog,
  ).compartments;
  const afterComps = deriveInterior(
    afterBind.doc,
    0,
    afterBind.catalog,
  ).compartments;
  expect(afterComps.length).toBe(beforeComps.length + 1);
  const newRoomComp = afterComps.find((c) => c.rooms.includes(newRoom.id));
  expect(newRoomComp).toBeTruthy();
  let atmRows: ReturnType<typeof ownShipAtmosphere> = [];
  let sealed = false;
  world.harness.withReducerTx(session.auth, (ctx) => {
    atmRows = ownShipAtmosphere(ctx);
    sealed = isCompartmentSealed(ctx, S, newRoom.id);
  });
  expect(sealed).toBe(true);
  const liveComp = atmRows.find(
    (a) => a.shipId === S && a.compartmentId === newRoom.id,
  );
  expect(liveComp).toBeTruthy();
  expect(liveComp!.pressureKpa).toBeGreaterThan(90);
  expect(liveComp!.vented).toBe(false);
  expect(liveComp!.breathable).toBe(true);
  const afterAtmos = [...db().prefabCompartmentAtmosphere.by_ship.filter(S)];
  expect(afterAtmos.every((a: any) => a.pressureKpa > 90 && !a.vented)).toBe(
    true,
  );

  // Move the room 1 m fore ([6..9, 4..6]) and verify walkability stays intact.
  change([{ do: "room-move", id: newRoom.id, at: [6, 4], turn: "port" }]);
  const movedBind = shipPrefabBinding(db(), S)!;
  expect(movedBind.doc.rooms.find((r) => r.id === newRoom.id)?.rect).toEqual([
    6, 4, 9, 6,
  ]);
  const movedFrame = prefabWalkFrame(movedBind.doc, movedBind.catalog);
  const movedReached = walkFrom(movedFrame, [
    instance().spawnX,
    instance().spawnY,
  ]);
  const movedFloorShip = prefabToShipMetres(movedBind.doc)([8.5, 4.5]);
  expect(
    movedReached.some(
      ([rx, ry]) =>
        Math.hypot(rx - movedFloorShip[0], ry - movedFloorShip[1]) < 0.35,
    ),
  ).toBe(true);

  // Remove the room and verify 100% of wall, floor, door, and furniture material returns to Freight exchange.
  const beforeRemoveBind = shipPrefabBinding(db(), S)!;
  const freightBefore = new Map<string, number>();
  for (const row of db().stationFreight.by_character.filter(me)) {
    if (row.stationId === STATION)
      freightBefore.set(row.definitionId, row.quantity);
  }
  change([{ do: "room-remove", id: newRoom.id }]);
  const afterRemoveBind = shipPrefabBinding(db(), S)!;
  expect(
    afterRemoveBind.doc.rooms.find((r) => r.id === newRoom.id),
  ).toBeUndefined();
  const expectedBack = shipOrder(
    beforeRemoveBind.doc,
    afterRemoveBind.doc,
    beforeRemoveBind.catalog,
  ).left;
  expect(expectedBack["alloy-sheet"]).toBeGreaterThan(0);
  expect(expectedBack["metal-frame"]).toBeGreaterThan(0);
  expect(expectedBack.wire).toBeGreaterThanOrEqual(1);
  for (const [defId, qty] of Object.entries(expectedBack)) {
    const afterQty =
      [...db().stationFreight.by_character.filter(me)].find(
        (r) => r.stationId === STATION && r.definitionId === defId,
      )?.quantity ?? 0;
    expect(afterQty - (freightBefore.get(defId) ?? 0)).toBe(qty);
  }
}, 120_000);

it("adds and removes slope and arc hull tiles with walkability, airtightness, berth fit, visibility, zero structure errors, and 100% return (#940)", () => {
  const startBind = shipPrefabBinding(db(), S)!;
  const startRev = instance().revision;
  const startDocJson = instance().documentJson;

  // Find valid slope2 and arc2 spots on the ship's current hull.
  const pickSpot = (
    doc: typeof startBind.doc,
    shape: "slope2" | "arc2",
  ): VesselCommand => {
    for (const orient of hullTileOrientations(shape)) {
      const spots = hullAddCandidates(doc, startBind.catalog, PLAYER_PROFILE, {
        shape,
        ...orient,
      });
      if (spots.length) {
        return {
          do: "hull-add",
          cell: spots[0]!,
          shape,
          rot: orient.rot,
          reflected: orient.reflected,
        };
      }
    }
    throw new Error(`No valid ${shape} spot found on ship`);
  };

  const arcCmd = pickSpot(startBind.doc, "arc2");
  change([arcCmd]);

  const afterArcBind = shipPrefabBinding(db(), S)!;
  const slopeCmd = pickSpot(afterArcBind.doc, "slope2");
  change([slopeCmd]);

  const afterBind = shipPrefabBinding(db(), S)!;
  const hullTiles =
    afterBind.doc.volumes.find((v) => v.kind === "hull" && v.deck === 0)
      ?.tiles ?? [];
  expect(hullTiles.some((t) => t.shape === "slope2")).toBe(true);
  expect(hullTiles.some((t) => t.shape === "arc2")).toBe(true);

  // Other players see the updated ship revision & documentJson.
  expect(instance().revision).toBeGreaterThan(startRev);
  expect(instance().documentJson).not.toBe(startDocJson);

  // Zero structure layer errors inside and outside.
  expect(
    layerErrors(
      buildStructure(
        structureOfShip(afterBind.doc, afterBind.catalog, 0, undefined),
      ).layers,
    ),
  ).toEqual([]);
  expect(
    layerErrors(
      buildStructure(structureOfShip(afterBind.doc, afterBind.catalog, 0, 32))
        .layers,
    ),
  ).toEqual([]);

  // Walkability from spawn stays intact.
  const frame = prefabWalkFrame(afterBind.doc, afterBind.catalog);
  const reached = walkFrom(frame, [instance().spawnX, instance().spawnY]);
  expect(reached.length).toBeGreaterThan(10);
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: [instance().spawnX, instance().spawnY],
      },
      0.3,
    ),
  ).toBe(true);

  // Airtightness: every compartment stays sealed, breathable, > 90 kPa.
  let atmRows: ReturnType<typeof ownShipAtmosphere> = [];
  let allSealed = true;
  world.harness.withReducerTx(session.auth, (ctx) => {
    atmRows = ownShipAtmosphere(ctx);
    for (const r of afterBind.doc.rooms) {
      if ((r.deck ?? 0) === 0 && !isCompartmentSealed(ctx, S, r.id))
        allSealed = false;
    }
  });
  expect(allSealed).toBe(true);
  expect(
    atmRows
      .filter((a) => a.shipId === S)
      .every((a) => a.pressureKpa > 90 && a.breathable && !a.vented),
  ).toBe(true);

  // Berth fit check passes with the new slope & arc hull tiles.
  const claim = db().stationBerthClaim.shipId.find(S)!;
  expect(claim).toBeTruthy();
  const fit = fitBerth(
    KEYSTONE_PLAN,
    claim.berthId,
    shipDockingProfile(afterBind),
  );
  expect(fit.ok).toBe(true);
  if (fit.ok) {
    expect(claim.collarM).toBeCloseTo(fit.fit.collarM, 4);
    expect(claim.shiftM).toBeCloseTo(fit.fit.shiftM, 4);
  }

  // Removing both shaped tiles returns 100% of their material to station Freight exchange.
  const beforeRemoveBind = shipPrefabBinding(db(), S)!;
  const freightBefore = new Map<string, number>();
  for (const row of db().stationFreight.by_character.filter(me)) {
    if (row.stationId === STATION)
      freightBefore.set(row.definitionId, row.quantity);
  }
  const arcCell = (arcCmd as { cell: [number, number] }).cell;
  const slopeCell = (slopeCmd as { cell: [number, number] }).cell;
  change([
    { do: "hull-remove", cell: arcCell },
    { do: "hull-remove", cell: slopeCell },
  ]);
  const afterRemoveBind = shipPrefabBinding(db(), S)!;
  const expectedBack = shipOrder(
    beforeRemoveBind.doc,
    afterRemoveBind.doc,
    beforeRemoveBind.catalog,
  ).left;
  expect(expectedBack["alloy-sheet"]).toBeGreaterThan(0);
  expect(expectedBack["metal-frame"]).toBeGreaterThan(0);
  for (const [defId, qty] of Object.entries(expectedBack)) {
    const afterQty =
      [...db().stationFreight.by_character.filter(me)].find(
        (r) => r.stationId === STATION && r.definitionId === defId,
      )?.quantity ?? 0;
    expect(afterQty - (freightBefore.get(defId) ?? 0)).toBe(qty);
  }
}, 120_000);

it("preserves custom ship paint theme, red accent roof panels, and ship name across hull rebuild, and refuses airlock-blocking hull tiles (#940, #986)", () => {
  // Set custom name and non-default paint theme on the live ship before adding a hull tile.
  const startShip = db().ship.id.find(S)!;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.renameShip(ctx, {
      shipId: S,
      expectedRevision: startShip.revision,
      operationId: "rename-paint-nova-1",
      name: "NOVA",
    }),
  );
  operator((ctx) => {
    const inst = ctx.db.constructionInstance.id.find(S)!;
    const doc = JSON.parse(inst.documentJson);
    doc.prefab.document.theme = "aurelian";
    ctx.db.constructionInstance.id.update({
      ...inst,
      documentJson: JSON.stringify(doc),
    });
  });

  // Airlock-blocking hull tile [8, -5] must be refused cleanly.
  expect(() => change([{ do: "hull-add", cell: [8, -5] }])).toThrow(/airlock/i);

  // Pick a valid free hull cell and verify name, custom theme, and exterior asset theme token survive rebuild.
  const curBind = shipPrefabBinding(db(), S)!;
  const freeCell = hullAddCandidates(
    curBind.doc,
    curBind.catalog,
    PLAYER_PROFILE,
  )[0]!;
  expect(freeCell).toBeTruthy();
  change([{ do: "hull-add", cell: freeCell }]);
  expect(db().ship.id.find(S)!.name).toBe("NOVA");
  const afterBind = shipPrefabBinding(db(), S)!;
  expect(afterBind.doc.theme).toBe("aurelian");
  const ext = db().shipExterior.shipId.find(S);
  expect(ext?.publishedExteriorAssetId).toContain("theme=aurelian");

  // Clean up: remove the added hull tile.
  change([{ do: "hull-remove", cell: freeCell }]);
}, 120_000);
