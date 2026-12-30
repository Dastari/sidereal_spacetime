import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { SHIP_GOODS } from "@sidereal/content/factory-goods";
import { shipBerths, berthFrame } from "@sidereal/sim/station-docking";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import {
  stationDeckElevation,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { placeInStationRoom, placeOnStation } from "./station-plan-host";
import { saveCharacter } from "./character-place";
import { changeSight } from "./station-sight-changes";
import { stationPlaceOf } from "./station-visit";
import { stationRoomInView } from "./station-ways";
import { shipMotionOf } from "./ship-motion";
import { shipPrefabBinding } from "./ship-logic";
import { show } from "./view-scenario-test-support";

const ROOM_SCOPED_SHOP_VIEWS = [
  "ownResaleOffers",
  "ownHullPlans",
  "visibleStationShops",
  "visibleShopShelves",
  "ownCargoResaleOffers",
  "ownBulkOffers",
  "ownYardOffers",
  "visibleYardShips",
  "visibleStationDeliveries",
  "visibleStationPurse",
  "visibleSecondHand",
  "visibleStationOrders",
  "visibleStationHauls",
  "visibleTradeNews",
] as const;

function countReads(
  ctx: any,
  fn: (c: any) => unknown,
  watchedNames = [
    "stationSight",
    "stationSeen",
    "storageBinding",
    "characterTalent",
    "characterSkill",
    "characterHullPlan",
    "stationBerthClaim",
    "inventoryContainer",
    "inventoryItem",
    "ship",
    "itemRoll",
    "armouryCopy",
    "itemBinding",
  ],
): { counts: Record<string, number>; result: unknown } {
  const counts: Record<string, number> = {};
  const bump = (k: string) => {
    counts[k] = (counts[k] ?? 0) + 1;
  };
  const wrapIndex = (name: string, idxName: string, idx: any) => {
    const desc: PropertyDescriptorMap = {};
    if (typeof idx.find === "function") {
      desc.find = {
        enumerable: true,
        value: (...a: any[]) => {
          bump(`${name}.${idxName}.find`);
          return idx.find(...a);
        },
      };
    }
    if (typeof idx.filter === "function") {
      desc.filter = {
        enumerable: true,
        value: (...a: any[]) => {
          bump(`${name}.${idxName}.filter`);
          return idx.filter(...a);
        },
      };
    }
    return Object.create(idx, desc);
  };
  const wrapTable = (name: string, tbl: any) => {
    if (!tbl) return tbl;
    const desc: PropertyDescriptorMap = {};
    for (const k of Object.keys(tbl)) {
      const v = tbl[k];
      if (v && typeof v === "object") {
        desc[k] = { value: wrapIndex(name, k, v), enumerable: true };
      }
    }
    if (typeof tbl.iter === "function") {
      desc.iter = {
        enumerable: true,
        value: (...a: any[]) => {
          bump(`${name}.iter`);
          return tbl.iter(...a);
        },
      };
    }
    if (typeof tbl.count === "function") {
      desc.count = {
        enumerable: true,
        value: (...a: any[]) => {
          bump(`${name}.count`);
          return tbl.count(...a);
        },
      };
    }
    return Object.create(tbl, desc);
  };
  const overrides: PropertyDescriptorMap = {};
  for (const name of watchedNames) {
    if (ctx.db[name]) {
      overrides[name] = {
        value: wrapTable(name, ctx.db[name]),
        enumerable: true,
      };
    }
  }
  const wrapped = { ...ctx, db: Object.create(ctx.db, overrides) };
  const result = fn(wrapped);
  return { counts, result };
}

function setupKeystoneWorld() {
  const stationId = "perf-keystone";
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const meSession = w.connectDevPlayer("shop-perf-me");
  const { characterId: me, shipId: myShip } = w.enterPlayer(
    meSession,
    "ShopPerfMe",
  );
  const otherSession = w.connectDevPlayer("shop-perf-other");
  const { characterId: other, shipId: otherShip } = w.enterPlayer(
    otherSession,
    "ShopPerfOther",
  );
  const db = w.harness.db as any;
  const operator = (run: (ctx: any) => void) =>
    w.harness.withReducerTx(w.operatorAuth, run);
  const berths = shipBerths(KEYSTONE_PLAN);
  const entryId = shipPrefabBinding(db, myShip)!.eva!.entries[0]!.id;

  const dockShip = (
    ctx: any,
    shipId: string,
    charId: string,
    berthIdx: number,
  ) => {
    const berth = berths[berthIdx % berths.length]!;
    ctx.db.stationBerthClaim.insert({
      shipId,
      stationId,
      berthKey: `${stationId}/${berth.id}-${berthIdx}`,
      berthId: berth.id,
      wantedBerthId: "",
      entryId,
      kind: berth.kind,
      characterId: charId,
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
  };

  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      stationId,
      planId: KEYSTONE_PLAN.id,
      name: "Keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, myShip) as any).systemId,
      factionId: "",
      x: 5_000,
      y: 5_000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    });
    dockShip(ctx, myShip, me, 0);
    dockShip(ctx, otherShip, other, 1);
    placeInStationRoom(ctx, me, stationId, "atrium");
  });

  const viewCtx = (auth = meSession.auth) => w.harness.viewContext(auth) as any;
  return {
    stationId,
    w,
    meSession,
    otherSession,
    me,
    other,
    myShip,
    otherShip,
    operator,
    dockShip,
    viewCtx,
  };
}

describe("station shop and hull-plan personal view performance and parity (#3315)", () => {
  test("adjacent-room door sight changes update station_sight without updating station_seen or waking shop/hull-plan views", () => {
    const { stationId, me, operator, viewCtx } = setupKeystoneWorld();
    let sightUpdates = 0;
    let seenUpdates = 0;
    operator((ctx) => {
      const actor = ctx.db.character.id.find(me)!;
      saveCharacter(ctx, { ...actor, localX: 134, localY: 70 });
      const rawSight = ctx.db.stationSight;
      const rawSeen = ctx.db.stationSeen;
      const dbW = Object.create(ctx.db, {
        stationSight: {
          enumerable: true,
          value: Object.create(rawSight, {
            characterId: {
              enumerable: true,
              value: Object.create(rawSight.characterId, {
                update: {
                  enumerable: true,
                  value: (r: any) => {
                    sightUpdates++;
                    return rawSight.characterId.update(r);
                  },
                },
              }),
            },
          }),
        },
        stationSeen: {
          enumerable: true,
          value: Object.create(rawSeen, {
            characterId: {
              enumerable: true,
              value: Object.create(rawSeen.characterId, {
                update: {
                  enumerable: true,
                  value: (r: any) => {
                    seenUpdates++;
                    return rawSeen.characterId.update(r);
                  },
                },
              }),
            },
          }),
        },
      });
      changeSight(dbW, stationId, () => {
        dbW.stationDoorState.insert({
          id: `${stationId}/atrium--lobby`,
          stationId,
          wayId: "atrium--lobby",
          open: true,
          fromOpen: 0,
          sinceMicros: 1n,
          locked: false,
          refused: false,
          clearedMicros: 0n,
        });
      });
    });

    expect(sightUpdates).toBe(1);
    expect(seenUpdates).toBe(0);

    const raw = viewCtx();
    const exact = {
      ...raw,
      db: Object.create(raw.db, {
        stationSight: { value: undefined },
        stationSeen: { value: undefined },
      }),
    };
    for (const name of ROOM_SCOPED_SHOP_VIEWS) {
      let charReads = 0;
      const withCharWatch = {
        ...raw,
        db: Object.create(raw.db, {
          character: {
            value: {
              ...raw.db.character,
              id: {
                find: (id: string) => {
                  charReads++;
                  return raw.db.character.id.find(id);
                },
              },
            },
          },
        }),
      };
      const { counts } = countReads(withCharWatch, (c) =>
        (worldModule[name] as any)(c),
      );
      expect(counts["stationSight.characterId.find"] ?? 0, name).toBe(0);
      expect(counts["stationSeen.characterId.find"] ?? 0, name).toBe(1);
      expect(charReads, name).toBe(0);
      expect(show(name, raw), name).toBe(show(name, exact));
    }
  }, 60_000);

  test("stationRoomInView matches exact position across rooms, doorway, hangar, airlock chamber, lift, and stale/missing station_seen", () => {
    const { stationId, me, myShip, operator, viewCtx } = setupKeystoneWorld();

    // 1. Stepping through doorway between lobby and atrium updates station_seen immediately
    operator((ctx) => {
      for (const y of [54, 60, 66]) {
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(me)!,
          localX: 134,
          localY: y,
        });
        const place = stationPlaceOf(ctx, me)!;
        const { counts, result } = countReads(ctx, (c) =>
          stationRoomInView(c, place),
        );
        expect(result).toBe(place.room);
        expect(counts["stationSight.characterId.find"] ?? 0).toBe(0);
        expect(counts["stationSeen.characterId.find"] ?? 0).toBe(1);
      }
    });

    // 2. Own hangar (sharedRoom === "", seenRoomsJson === '["<room>"]')
    operator((ctx) => {
      placeInStationRoom(ctx, me, stationId, "general");
      const visit = ctx.db.stationVisit.characterId.find(me)!;
      ctx.db.stationVisit.characterId.update({ ...visit, hangarId: myShip });
      saveCharacter(ctx, ctx.db.character.id.find(me)!);
      const seen = ctx.db.stationSeen.characterId.find(me)!;
      expect(seen.sharedRoom).toBe("");
      const place = stationPlaceOf(ctx, me)!;
      const { counts, result } = countReads(ctx, (c) =>
        stationRoomInView(c, place),
      );
      expect(result).toBe("general");
      expect(result).toBe(place.room);
      expect(counts["stationSight.characterId.find"] ?? 0).toBe(0);
      // Clear hangarId for remaining checks
      ctx.db.stationVisit.characterId.update({ ...visit, hangarId: "" });
      saveCharacter(ctx, ctx.db.character.id.find(me)!);
    });

    // 3. Airlock/hatch chamber behind an EVA hatch (place.room === undefined, seenRoomsJson has hatch:...)
    const evaHatch = stationAirlocks(KEYSTONE_PLAN)[0];
    if (evaHatch) {
      const frame = berthFrame(KEYSTONE_PLAN, evaHatch);
      const cx = frame.at[0] + frame.out[0] * 1.5;
      const cy = frame.at[1] + frame.out[1] * 1.5;
      operator((ctx) => {
        const visit = ctx.db.stationVisit.characterId.find(me)!;
        ctx.db.stationVisit.characterId.update({
          ...visit,
          deck: 0,
          z: stationDeckElevation(KEYSTONE_PLAN, 0),
          linkId: "",
          hangarId: "",
        });
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(me)!,
          localX: cx,
          localY: cy,
        });
        const place = stationPlaceOf(ctx, me)!;
        const { counts, result } = countReads(ctx, (c) =>
          stationRoomInView(c, place),
        );
        expect(place.room).toBeUndefined();
        expect(result).toBeUndefined();
        expect(counts["stationSight.characterId.find"] ?? 0).toBe(0);
      });
    }

    // 4. On a lift (joinsDecks === true): falls back to station_sight / exact position
    operator((ctx) => {
      placeInStationRoom(ctx, me, stationId, "atrium");
      const visit = ctx.db.stationVisit.characterId.find(me)!;
      ctx.db.stationVisit.characterId.update({ ...visit, linkId: "l1-lift-2" });
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(me)!,
        localX: 118,
        localY: 92,
      });
      const place = stationPlaceOf(ctx, me)!;
      expect(stationRoomInView(ctx, place)).toBe(place.room);
      ctx.db.stationVisit.characterId.update({ ...visit, linkId: "" });
      placeInStationRoom(ctx, me, stationId, "atrium");
    });

    // 5. Missing or stale station_seen falls back cleanly to station_sight / exact position
    const raw = viewCtx();
    const place = stationPlaceOf(raw, me)!;
    const withoutSeen = {
      ...raw,
      db: Object.create(raw.db, { stationSeen: { value: undefined } }),
    };
    expect(stationRoomInView(withoutSeen, place)).toBe("atrium");
    const withoutBoth = {
      ...raw,
      db: Object.create(raw.db, {
        stationSeen: { value: undefined },
        stationSight: { value: undefined },
      }),
    };
    expect(stationRoomInView(withoutBoth, place)).toBe("atrium");
  }, 60_000);

  test("ownResaleOffers avoids storage_binding/skill/talent reads and non-sellable item lookups while preserving exact rules", () => {
    const { stationId, me, operator, viewCtx, otherSession } =
      setupKeystoneWorld();

    // Baseline: only starter kit in atrium -> 0 sellable items, 0 armouryCopy/itemBinding/itemRoll reads
    const starterCheck = countReads(viewCtx(), (c) =>
      (worldModule.ownResaleOffers as any)(c),
    );
    expect(starterCheck.result).toEqual([]);
    expect(starterCheck.counts["stationSight.characterId.find"] ?? 0).toBe(0);
    expect(starterCheck.counts["storageBinding.by_character.filter"] ?? 0).toBe(
      0,
    );
    expect(starterCheck.counts["characterTalent.count"] ?? 0).toBe(0);
    expect(starterCheck.counts["characterSkill.count"] ?? 0).toBe(0);
    expect(starterCheck.counts["armouryCopy.itemId.find"] ?? 0).toBe(0);
    expect(starterCheck.counts["itemBinding.itemId.find"] ?? 0).toBe(0);
    expect(starterCheck.counts["itemRoll.itemId.find"] ?? 0).toBe(0);

    // Add mix of sellable rifle, stackable items, issued carbine (non-shop vs shop-bought), grade>1 rifle, bound rifle, test copy rifle
    operator((ctx) => {
      const pockets = [
        ...ctx.db.inventoryContainer.by_character.filter(me),
      ].find((c: any) => c.carried && !c.parentItemId)!;
      const add = (
        id: string,
        definitionId: string,
        source: string,
        extra: Record<string, unknown> = {},
      ) => {
        ctx.db.inventoryItem.insert({
          id,
          characterId: me,
          definitionId,
          containerId: pockets.id,
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 1,
          ...extra,
        });
        ctx.db.inventoryItemPin.insert({
          itemId: id,
          definitionId,
          itemRevision: 1n,
          weaponRevision: 0n,
          source,
          pinnedMicros: 0n,
        });
      };
      add("sell-rifle", "rifle", "shop");
      add("bought-carbine", "carbine", "shop");
      add("free-carbine", "carbine", "created");
      add("stack-rations", "ration-pack", "shop", { quantity: 5 });
      add("stack-alloy", "alloy-sheet", "crafted", { quantity: 10 });
      add("grade2-rifle", "rifle", "shop", { grade: 2 });
      add("bound-rifle", "rifle", "shop");
      ctx.db.itemBinding.insert({
        itemId: "bound-rifle",
        characterId: me,
        cause: "purchase",
        boundMicros: 1n,
      });
      add("test-rifle", "rifle", "shop");
      ctx.db.armouryCopy.insert({
        itemId: "test-rifle",
        characterId: me,
        owner: ctx.db.character.id.find(me)!.owner,
        stationId,
        takenMicros: 1n,
      });
    });

    const mixedCheck = countReads(viewCtx(), (c) =>
      (worldModule.ownResaleOffers as any)(c),
    );
    const ids = (mixedCheck.result as { itemId: string }[])
      .map((r) => r.itemId)
      .sort();
    expect(ids).toEqual(["bought-carbine", "sell-rifle"]);
    // Only the 4 candidate non-grade>1 sellable items (sell-rifle, bought-carbine, bound-rifle, test-rifle) hit armouryCopy;
    // starter items, free-carbine, stack-rations, stack-alloy, and grade2-rifle are skipped before table lookups.
    expect(mixedCheck.counts["armouryCopy.itemId.find"]).toBe(4);
    expect(mixedCheck.counts["storageBinding.by_character.filter"] ?? 0).toBe(
      0,
    );
    expect(mixedCheck.counts["characterTalent.count"] ?? 0).toBe(0);
    expect(mixedCheck.counts["characterSkill.count"] ?? 0).toBe(0);

    // Other player does not see our resale offers
    expect(
      (worldModule.ownResaleOffers as any)(viewCtx(otherSession.auth)),
    ).toEqual([]);

    // Moving to factory (no shops) skips inventory reads completely
    operator((ctx) => {
      placeInStationRoom(ctx, me, stationId, "factory");
    });
    const factoryCheck = countReads(viewCtx(), (c) =>
      (worldModule.ownResaleOffers as any)(c),
    );
    expect(factoryCheck.result).toEqual([]);
    expect(factoryCheck.counts["inventoryItem.by_character.filter"] ?? 0).toBe(
      0,
    );
  }, 60_000);

  test("ownHullPlans reads plan once, avoids cross-player berth scans and non-container parent scans, and matches fallback parity", () => {
    const {
      stationId,
      w,
      me,
      myShip,
      operator,
      dockShip,
      viewCtx,
      otherSession,
    } = setupKeystoneWorld();

    // Outside Ship Hall (atrium)
    const atriumCheck = countReads(viewCtx(), (c) =>
      (worldModule.ownHullPlans as any)(c),
    );
    expect(atriumCheck.counts["characterHullPlan.characterId.find"]).toBe(1);
    expect(atriumCheck.counts["stationSight.characterId.find"] ?? 0).toBe(0);
    expect(atriumCheck.counts["stationSeen.characterId.find"]).toBe(1);
    expect(atriumCheck.counts["stationBerthClaim.by_station.filter"] ?? 0).toBe(
      0,
    );
    const atriumSummary = JSON.parse(
      (atriumCheck.result as any[])[0]!.summaryJson,
    );
    expect(atriumSummary.trialStock).toBeUndefined();
    expect(atriumSummary.berthedShips).toBeUndefined();

    // Add 8 more unrelated docked ships + ship goods in own hold, then move to Ship Hall
    const extraShips: string[] = [];
    for (let i = 0; i < 8; i++) {
      const s = w.connectDevPlayer(`hull-bystander-${i}`);
      const { shipId } = w.enterPlayer(s, `Bystander${i}`);
      extraShips.push(shipId);
    }
    const layout = shopLayout(
      { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
      stationShop(SHIP_BUILD_SHOP_ID)!,
    )!;
    const wing = KEYSTONE_PLAN.wings.find((wg) => wg.id === layout.wing)!;
    const [sx, sy] = wingToStation(wing, layout.desks[0]!.at);
    operator((ctx) => {
      extraShips.forEach((sid, idx) =>
        dockShip(ctx, sid, `bystander-${idx}`, idx + 2),
      );
      const hold = [...ctx.db.shipCargoContainer.by_ship.filter(myShip)][0]!;
      SHIP_GOODS.slice(0, 3).forEach((defId, idx) => {
        const id = `hull-goods-${idx}`;
        ctx.db.inventoryItem.insert({
          id,
          characterId: "",
          definitionId: defId,
          containerId: hold.id,
          equipmentSlot: "",
          x: idx,
          y: 0,
          rotated: false,
          quantity: 10,
        });
        ctx.db.inventoryItemPin.insert({
          itemId: id,
          definitionId: defId,
          itemRevision: 1n,
          weaponRevision: 0n,
          source: idx === 0 ? "crafted" : "shop",
          pinnedMicros: 0n,
        });
      });
      placeOnStation(ctx, me, stationId, { deck: layout.deck, x: sx, y: sy });
    });

    const raw = viewCtx();
    const shipHallCheck = countReads(raw, (c) =>
      (worldModule.ownHullPlans as any)(c),
    );
    expect(shipHallCheck.counts["characterHullPlan.characterId.find"]).toBe(1);
    expect(shipHallCheck.counts["stationSight.characterId.find"] ?? 0).toBe(0);
    expect(shipHallCheck.counts["stationSeen.characterId.find"]).toBe(1);
    expect(
      shipHallCheck.counts["stationBerthClaim.by_station.filter"] ?? 0,
    ).toBe(0);
    expect(shipHallCheck.counts["ship.by_owner.filter"]).toBe(1);
    expect(shipHallCheck.counts["stationBerthClaim.shipId.find"]).toBe(1);
    expect(shipHallCheck.counts["ship.id.find"] ?? 0).toBe(0);
    expect(
      shipHallCheck.counts["inventoryContainer.by_parent_item.filter"] ?? 0,
    ).toBe(0);

    // Byte-for-byte parity with the `by_station` fallback path
    const fallbackCtx = {
      ...raw,
      db: Object.create(raw.db, {
        ship: {
          enumerable: true,
          value: Object.create(raw.db.ship, {
            by_owner: { value: undefined, enumerable: true },
          }),
        },
      }),
    };
    expect(show("ownHullPlans", raw)).toBe(show("ownHullPlans", fallbackCtx));

    const summary = JSON.parse((shipHallCheck.result as any[])[0]!.summaryJson);
    expect(summary.berthedShips.map((s: any) => s.shipId)).toEqual([myShip]);
    expect(summary.trialStock.totalCraftedKg).toBe(10);
    expect(summary.trialStock.totalBoughtOnlyKg).toBe(20);

    // Actor isolation: another player never sees our berthed ships or trial stock
    const otherRows = (worldModule.ownHullPlans as any)(
      viewCtx(otherSession.auth),
    );
    expect(otherRows[0]!.characterId).not.toBe(me);
    expect(JSON.parse(otherRows[0]!.summaryJson).berthedShips).toBeUndefined();
  }, 60_000);
});
