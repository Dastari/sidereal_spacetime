import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { HULL_PLAN_REQUIREMENTS } from "@sidereal/sim/hull-plans";
import { rankStart } from "@sidereal/sim/progression";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import {
  assertShipSizeAllowed,
  noteShipGoodsMade,
  ownHullPlans,
} from "./hull-plans";
<<<<<<< HEAD
import { addGridCrate } from "./grid-storage-test-fixture";
=======
>>>>>>> origin/t3/grid-storage-boundary
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { payExperience } from "./progression";
import { shipsAtCounter } from "./ship-build";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { keepFreight } from "./station-freight";
import { placeOnStation } from "./station-plan-host";

const STATION = "hull-keystone";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let otherSession: ReturnType<typeof world.connectDevPlayer>;
let me: string, S: string;
let ops = 0;

const db = () => world.harness.db as any;
const operator = (run: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const instance = () => db().constructionInstance.id.find(S);
const counter = (): ShipsAtCounter =>
  JSON.parse(world.harness.withReducerTx(session.auth, shipsAtCounter));

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("hull-planner");
  ({ characterId: me, shipId: S } = world.enterPlayer(session, "HullPlanner"));
  otherSession = world.connectDevPlayer("hull-other");
  world.enterPlayer(otherSession, "HullOther");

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
      stationId: STATION,
      planId: KEYSTONE_PLAN.id,
      name: "Keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, S) as any).systemId,
      factionId: "",
      x: 5_000,
      y: 5_000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    });
    ctx.db.stationBerthClaim.insert({
      shipId: S,
      stationId: STATION,
      berthKey: `${STATION}/${berth.id}`,
      berthId: berth.id,
      wantedBerthId: "",
      entryId,
      kind: "collar",
      characterId: me,
      phase: "docked",
      collarM: 0,
      shiftM: 0,
      fromX: 0,
      fromY: 0,
      fromVx: 0,
      fromVy: 0,
      fromHeading: 0,
      fromOmega: 0,
      toX: 0,
      toY: 0,
      toHeading: 0,
      moveSeconds: 0,
      collarOut: true,
      doorOpened: false,
      queuedMicros: 0n,
      expiresMicros: 0n,
      phaseMicros: 0n,
      revision: 1n,
    });
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
  });
}, 120_000);

it("gives every character XS and S, gates plans above S to testers, and never blocks editing an existing larger ship within its size", () => {
  const [row] = world.harness.withReducerTx(session.auth, (ctx) =>
    ownHullPlans(ctx),
  );
  expect(row).toMatchObject({
    characterId: me,
    highestPlan: "S",
    canUseAboveS: false,
  });
  const parsed = JSON.parse(row!.summaryJson);
  expect(parsed.owned.map((p: any) => p.id)).toEqual(["XS", "S"]);
  expect(parsed.gatedAboveS).toBe(true);
  expect(parsed.next).toBeUndefined();
  expect(counter().hullPlans?.owned.map((p) => p.id)).toEqual(["XS", "S"]);

  // Non-tester cannot deliver trials, claim M, or move a ship up to M.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.deliverHullPlanTrial(ctx, {
        definitionId: "alloy-sheet",
        quantity: 10,
        operationId: `non-tester-trial-${++ops}`,
      }),
    ),
  ).toThrow(/testers/i);
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimHullPlan(ctx, {
        operationId: `non-tester-claim-${++ops}`,
      }),
    ),
  ).toThrow(/testers/i);
  const resizeRev = instance().revision;
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.resizeShipPlan(ctx, {
        shipId: S,
        expectedInstanceRevision: resizeRev,
        targetSizeClass: "M",
        operationId: `non-tester-resize-${++ops}`,
      }),
    ),
  ).toThrow(/testers/i);

  // Even as a non-tester with only S, an owner who already owns a size-L ship can edit it within L.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      assertShipSizeAllowed(ctx, me, "L", "L"),
    ),
  ).not.toThrow();
}, 120_000);

it("credits non-daily-bonus XP via the single progression hook, rejects bought shop goods for trial, and unlocks M + ship size-up for testers", () => {
  // Admit this player to the same tester gate used by jump gates.
  operator((ctx) => {
    const ch = ctx.db.character.id.find(me)!;
    ctx.db.stationTester.insert({
      owner: ch.owner,
      addedBy: ctx.sender,
      addedMicros: 0n,
    });
  });

  // Single XP hook: earned (non-daily-bonus) experience credits planXpSinceUnlock starting at 0.
  let earned = 0;
  operator((ctx) => {
    earned = payExperience(ctx, me, {
      name: "Test discovery",
      skill: "exploration",
      amount: 250,
      key: `hull-xp-${++ops}`,
    });
  });
  expect(earned).toBe(250);
  expect(db().characterHullPlan.characterId.find(me)!.planXpSinceUnlock).toBe(
    250n,
  );

  // Another player's view does NOT see our hull plan progress.
  const [otherRow] = world.harness.withReducerTx(otherSession.auth, (ctx) =>
    ownHullPlans(ctx),
  );
  expect(otherRow!.characterId).not.toBe(me);
  expect(otherRow!.planXpSinceUnlock).toBe(0n);

  // Bought shop goods (not crafted) MUST be rejected for trial delivery.
  // The crate a new ship comes with stands on its cargo grid.
  const holdId = [...db().shipCargoContainer.by_ship.filter(S)][0]!.id;
  operator((ctx) => {
    ctx.db.inventoryItem.insert({
      id: "bought-alloy",
      characterId: "",
      definitionId: "alloy-sheet",
      containerId: holdId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 20,
    });
    ctx.db.inventoryItemPin.insert({
      itemId: "bought-alloy",
      definitionId: "alloy-sheet",
      itemRevision: 1n,
      weaponRevision: 0n,
      source: "shop",
      pinnedMicros: 0n,
    });
  });
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.deliverHullPlanTrial(ctx, {
        definitionId: "alloy-sheet",
        quantity: 10,
        operationId: `shop-goods-refused-${++ops}`,
      }),
    ),
  ).toThrow(/production chains/i);
  // View reports the bought-only material in plain words and zero deliverable crafted stock.
  const [boughtOnlyRow] = world.harness.withReducerTx(session.auth, (ctx) =>
    ownHullPlans(ctx),
  );
  const boughtOnlySummary = JSON.parse(boughtOnlyRow!.summaryJson);
  expect(boughtOnlySummary.trialStock.items).toEqual([]);
  expect(boughtOnlySummary.trialStock.totalBoughtOnlyKg).toBe(20);
  expect(boughtOnlySummary.trialStock.emptyReason).toMatch(
    /Only crafted ship material counts/,
  );
  expect(boughtOnlySummary.berthedShips[0]).toMatchObject({
    shipId: S,
    currentSizeClass: "S",
  });
  // Non-ship material is refused too.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.deliverHullPlanTrial(ctx, {
        definitionId: "ration-pack",
        quantity: 1,
        operationId: `non-ship-goods-${++ops}`,
      }),
    ),
  ).toThrow(/production chains/i);

  // Crafted production-chain material (from freight & hold) IS accepted and deducted atomically.
  operator((ctx) => {
    const actor = ctx.db.character.id.find(me)!;
    keepFreight(
      ctx,
      actor,
      STATION,
      "metal-frame",
      "common",
      HULL_PLAN_REQUIREMENTS.M.trialKg,
      Infinity,
      CRAFTED_ITEM_SOURCE,
    );
  });
  const deliverFrames = () =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.deliverHullPlanTrial(ctx, {
        definitionId: "metal-frame",
        quantity: HULL_PLAN_REQUIREMENTS.M.trialKg,
        operationId: `crafted-trial-m-${++ops}`,
      }),
    );
  // A stack is marked as made with one made piece in it, and a friend can hand over a whole one.
  expect(deliverFrames).toThrow(/your own orders/);
  operator((ctx) =>
    noteShipGoodsMade(ctx, me, "wire", HULL_PLAN_REQUIREMENTS.M.trialKg),
  );
  deliverFrames();
  expect(db().characterHullPlan.characterId.find(me)!.trialDeliveredKg).toBe(
    BigInt(HULL_PLAN_REQUIREMENTS.M.trialKg),
  );

  // Claim still fails while XP and skills are missing.
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimHullPlan(ctx, { operationId: `too-early-${++ops}` }),
    ),
  ).toThrow(/experience/i);

  // Satisfy XP and required skills -> claim plan M!
  operator((ctx) => {
    const plan = ctx.db.characterHullPlan.characterId.find(me)!;
    ctx.db.characterHullPlan.characterId.update({
      ...plan,
      planXpSinceUnlock: BigInt(HULL_PLAN_REQUIREMENTS.M.xpSincePrevious),
    });
    for (const sk of ["exploration", "industry"]) {
      const key = JSON.stringify([me, sk]);
      const existing = ctx.db.characterSkill.key.find(key);
      const xp = BigInt(rankStart(HULL_PLAN_REQUIREMENTS.M.skillRankRequired));
      if (existing)
        ctx.db.characterSkill.key.update({ ...existing, experience: xp });
      else
        ctx.db.characterSkill.insert({
          key,
          characterId: me,
          skill: sk,
          experience: xp,
        });
    }
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.claimHullPlan(ctx, { operationId: `claim-m-${++ops}` }),
  );
  const afterClaim = db().characterHullPlan.characterId.find(me)!;
  expect(afterClaim.highestPlan).toBe("M");
  expect(afterClaim.planXpSinceUnlock).toBe(0n);
  expect(afterClaim.trialDeliveredKg).toBe(0n);

  // Now move Wren up from S -> M in place (keeps ship UUID and containers); L still refused; XS refused (too big).
  const revBeforeUp = instance().revision;
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.resizeShipPlan(ctx, {
        shipId: S,
        expectedInstanceRevision: revBeforeUp,
        targetSizeClass: "L",
        operationId: `resize-l-denied-${++ops}`,
      }),
    ),
  ).toThrow(/hull plan L/i);
  expect(() =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.resizeShipPlan(ctx, {
        shipId: S,
        expectedInstanceRevision: revBeforeUp,
        targetSizeClass: "XS",
        operationId: `resize-xs-too-big-${++ops}`,
      }),
    ),
  ).toThrow(/size XS allows 10 x 6 m/i);

  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resizeShipPlan(ctx, {
      shipId: S,
      expectedInstanceRevision: revBeforeUp,
      targetSizeClass: "M",
      operationId: `resize-s-to-m-${++ops}`,
    }),
  );
  expect(shipPrefabBinding(db(), S)!.doc.sizeClass).toBe("M");
  expect(db().ship.id.find(S)).toBeTruthy();

  // Moving back down M -> S works because Wren fits in S!
  const revAfterUp = instance().revision;
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.resizeShipPlan(ctx, {
      shipId: S,
      expectedInstanceRevision: revAfterUp,
      targetSizeClass: "S",
      operationId: `resize-m-to-s-${++ops}`,
    }),
  );
  expect(shipPrefabBinding(db(), S)!.doc.sizeClass).toBe("S");
}, 120_000);
