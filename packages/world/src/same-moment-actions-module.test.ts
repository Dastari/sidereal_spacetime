import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { LAB_INTERACTIONS } from "@sidereal/content/interactions";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { seedInteractions } from "./interactions";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { leaveWake } from "./ship-wake";
import { outside, skilledWorld } from "./skilled-world-test-support";

function stuckUuidCtx<T extends object>(ctx: T, fixedId: string): T {
  return new Proxy(ctx, {
    get: (target, key) => {
      if (key === "newUuidV4") return () => ({ toString: () => fixedId });
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function callExpectError(run: () => void): string {
  try {
    run();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

test("same-microsecond chat deliveries get independent IDs and stuck streams roll back cooldown (#3228)", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const a = w.connectDevPlayer("chat-a"),
    b = w.connectDevPlayer("chat-b"),
    c = w.connectDevPlayer("chat-c");
  const pa = w.enterPlayer(a, "Alpha"),
    pb = w.enterPlayer(b, "Beta"),
    pc = w.enterPlayer(c, "Gamma");
  const { db, rng } = w.harness;

  // Three players send chat with identical RNG seeds in the same microsecond (including multi-row whisper).
  rng.setSeed(32281);
  w.harness.withReducerTx(a.auth, (ctx) =>
    worldModule.sendChat(ctx, {
      channel: "whisper",
      body: "hello beta",
      target: "Beta",
      replyTo: "",
    }),
  );
  rng.setSeed(32281);
  w.harness.withReducerTx(b.auth, (ctx) =>
    worldModule.sendChat(ctx, {
      channel: "ship",
      body: "beta status",
      target: "",
      replyTo: "",
    }),
  );
  rng.setSeed(32281);
  w.harness.withReducerTx(c.auth, (ctx) =>
    worldModule.sendChat(ctx, {
      channel: "whisper",
      body: "hello alpha",
      target: "Alpha",
      replyTo: "",
    }),
  );

  expect(
    [...db.chatLine.by_reader.filter(pa.characterId)].map((r) => r.body),
  ).toEqual(["hello beta", "hello alpha"]);
  expect(
    [...db.chatLine.by_reader.filter(pb.characterId)].map((r) => r.body),
  ).toEqual(["hello beta", "beta status"]);
  expect(
    [...db.chatLine.by_reader.filter(pc.characterId)].map((r) => r.body),
  ).toEqual(["hello alpha"]);
  expect(db.chatLine.count()).toBe(5n);

  // Stuck UUID stream fails cleanly and rolls back cooldown and prior rows.
  w.advanceMicros(600_000n);
  const existingLine = [...db.chatLine.iter()][0]!;
  const writerBefore = db.chatWriter.characterId.find(pa.characterId);
  const countBefore = db.chatLine.count();
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(a.auth, (ctx) =>
        worldModule.sendChat(stuckUuidCtx(ctx, existingLine.id), {
          channel: "ship",
          body: "blocked",
          target: "",
          replyTo: "",
        }),
      ),
    ),
  ).toMatch(/Could not send message/);
  expect(db.chatWriter.characterId.find(pa.characterId)).toEqual(writerBefore);
  expect(db.chatLine.count()).toBe(countBefore);

  // Retry succeeds immediately once the stream advances.
  w.harness.withReducerTx(a.auth, (ctx) =>
    worldModule.sendChat(ctx, {
      channel: "ship",
      body: "retry ok",
      target: "",
      replyTo: "",
    }),
  );
  expect(
    [...db.chatLine.by_reader.filter(pa.characterId)].some(
      (r) => r.body === "retry ok",
    ),
  ).toBe(true);
});

test("same-microsecond player trade requests and partial-stack settlements keep independent IDs and roll back on stuck streams (#3228)", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const sA1 = w.connectDevPlayer("trade-a1"),
    sB1 = w.connectDevPlayer("trade-b1"),
    sA2 = w.connectDevPlayer("trade-a2"),
    sB2 = w.connectDevPlayer("trade-b2");
  const a1 = w.enterPlayer(sA1, "TraderA1"),
    b1 = w.enterPlayer(sB1, "TraderB1"),
    a2 = w.enterPlayer(sA2, "TraderA2"),
    b2 = w.enterPlayer(sB2, "TraderB2");
  const { db, rng } = w.harness;

  // Board each guest onto their partner's ship through the real passenger grant flow, then stand beside them.
  const placeBeside = (
    hostSession: TestSession,
    host: { characterId: string; shipId: string },
    guestSession: TestSession,
    guest: { characterId: string; shipId: string },
    tag: string,
  ) => {
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const hostMotion = shipMotionOf<ShipMotionRow>(ctx.db, host.shipId)!;
      const guestMotion = shipMotionOf<ShipMotionRow>(ctx.db, guest.shipId)!;
      const cell = spatialCell({ x: hostMotion.x + 25, y: hostMotion.y });
      saveShipMotion(ctx.db, {
        ...guestMotion,
        systemId: hostMotion.systemId,
        x: hostMotion.x + 25,
        y: hostMotion.y,
        vx: 0,
        vy: 0,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
    });
    w.harness.withReducerTx(hostSession.auth, (ctx) =>
      worldModule.grantShipPassenger(ctx, {
        shipId: host.shipId,
        granteeId: guest.characterId,
        expectedInstanceRevision: ctx.db.constructionInstance.id.find(
          host.shipId,
        )!.revision,
        expectedFlightRevision: ctx.db.constructionFlightBinding.shipId.find(
          host.shipId,
        )!.revision,
        durationSeconds: 3600,
        operationId: `trade-invite-${tag}`,
      }),
    );
    const invite = [
      ...db.constructionPassengerGrant.by_grantee.filter(guestSession.identity),
    ][0]!;
    const place = db.constructionLocation.characterId.find(guest.characterId)!;
    w.harness.withReducerTx(guestSession.auth, (ctx) =>
      worldModule.boardShipPassenger(ctx, {
        grantId: invite.id,
        expectedGrantRevision: invite.revision,
        expectedVisitId: place.visitId,
        expectedLocationRevision: place.revision,
        expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
          guest.characterId,
        )!.revision,
        operationId: `trade-board-${tag}`,
      }),
    );
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const hostChar = ctx.db.character.id.find(host.characterId)!;
      const guestChar = ctx.db.character.id.find(guest.characterId)!;
      saveCharacter(ctx, {
        ...guestChar,
        localX: hostChar.localX + 0.8,
        localY: hostChar.localY,
      });
    });
  };
  placeBeside(sA1, a1, sB1, b1, "1");
  placeBeside(sA2, a2, sB2, b2, "2");

  // Give both A1 and A2 a clean stackable item (quantity 2, maxStack 4) from their starter kit.
  const giveStack = (session: TestSession, characterId: string) => {
    w.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimStarterKit(ctx, {}),
    );
    const stack = [...db.inventoryItem.by_character.filter(characterId)].find(
      (i) => i.definitionId === "ammo-mag-sidearm" && i.quantity >= 2,
    )!;
    return stack.id;
  };
  const stack1Id = giveStack(sA1, a1.characterId);
  const stack2Id = giveStack(sA2, a2.characterId);

  // Both pairs start trades at the exact same RNG seed.
  rng.setSeed(32282);
  w.harness.withReducerTx(sA1.auth, (ctx) =>
    worldModule.requestPlayerTrade(ctx, { characterId: b1.characterId }),
  );
  rng.setSeed(32282);
  w.harness.withReducerTx(sA2.auth, (ctx) =>
    worldModule.requestPlayerTrade(ctx, { characterId: b2.characterId }),
  );
  const t1 = db.playerTrade.requester.find(a1.characterId)!;
  const t2 = db.playerTrade.requester.find(a2.characterId)!;
  expect(t1).toBeTruthy();
  expect(t2).toBeTruthy();
  expect(t1.id).not.toBe(t2.id);

  // Join, offer partial quantity 1 from each stack of 2, unlock, and have recipients accept first.
  const preparePartial = (
    requester: TestSession,
    recipient: TestSession,
    tradeId: string,
    itemId: string,
  ) => {
    w.harness.withReducerTx(recipient.auth, (ctx) =>
      worldModule.updatePlayerTrade(ctx, {
        id: tradeId,
        revision: 1n,
        action: "join",
        itemId: "",
        amount: 0n,
      }),
    );
    w.harness.withReducerTx(requester.auth, (ctx) =>
      worldModule.updatePlayerTrade(ctx, {
        id: tradeId,
        revision: 2n,
        action: "item",
        itemId,
        amount: 1n,
      }),
    );
  };
  preparePartial(sA1, sB1, t1.id, stack1Id);
  preparePartial(sA2, sB2, t2.id, stack2Id);
  w.advanceMicros(3_000_000n);
  for (const [recipient, tradeId] of [
    [sB1, t1.id],
    [sB2, t2.id],
  ] as const) {
    w.harness.withReducerTx(recipient.auth, (ctx) =>
      worldModule.updatePlayerTrade(ctx, {
        id: tradeId,
        revision: 3n,
        action: "accept",
        itemId: "",
        amount: 0n,
      }),
    );
  }

  // Stuck UUID stream on partial-stack split rolls back cleanly and keeps trade retryable.
  const beforeInvA1 = db.inventoryState.characterId.find(a1.characterId);
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(sA1.auth, (ctx) =>
        worldModule.updatePlayerTrade(stuckUuidCtx(ctx, stack1Id), {
          id: t1.id,
          revision: 3n,
          action: "accept",
          itemId: "",
          amount: 0n,
        }),
      ),
    ),
  ).toMatch(/Could not split offered stack/);
  expect(db.playerTrade.id.find(t1.id)).toBeTruthy();
  expect(db.inventoryItem.id.find(stack1Id)?.quantity).toBe(2);
  expect(db.inventoryState.characterId.find(a1.characterId)).toEqual(
    beforeInvA1,
  );

  // Now settle BOTH partial-stack trades at the exact same RNG seed.
  rng.setSeed(32283);
  w.harness.withReducerTx(sA1.auth, (ctx) =>
    worldModule.updatePlayerTrade(ctx, {
      id: t1.id,
      revision: 3n,
      action: "accept",
      itemId: "",
      amount: 0n,
    }),
  );
  rng.setSeed(32283);
  w.harness.withReducerTx(sA2.auth, (ctx) =>
    worldModule.updatePlayerTrade(ctx, {
      id: t2.id,
      revision: 3n,
      action: "accept",
      itemId: "",
      amount: 0n,
    }),
  );

  const rec1 = db.tradeRecord.id.find(t1.id)!;
  const rec2 = db.tradeRecord.id.find(t2.id)!;
  expect(rec1).toBeTruthy();
  expect(rec2).toBeTruthy();
  expect(rec1.receivedIds).toHaveLength(1);
  expect(rec2.receivedIds).toHaveLength(1);
  expect(rec1.receivedIds[0]).not.toBe(rec2.receivedIds[0]);
  expect(db.inventoryItem.id.find(stack1Id)?.quantity).toBe(1);
  expect(db.inventoryItem.id.find(stack2Id)?.quantity).toBe(1);
  expect(db.inventoryItem.id.find(rec1.receivedIds[0]!)?.quantity).toBe(1);
  expect(db.inventoryItem.id.find(rec2.receivedIds[0]!)?.quantity).toBe(1);
  expect(db.inventoryItemPin.itemId.find(rec1.receivedIds[0]!)).toBeTruthy();
  expect(db.inventoryItemPin.itemId.find(rec2.receivedIds[0]!)).toBeTruthy();

  // Stuck UUID stream colliding with a permanent tradeRecord ID on new request rolls back tradeNotice.
  const noticeBefore = db.tradeNotice.characterId.find(a1.characterId);
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(sA1.auth, (ctx) =>
        worldModule.requestPlayerTrade(stuckUuidCtx(ctx, rec1.id), {
          characterId: b1.characterId,
        }),
      ),
    ),
  ).toMatch(/Could not start trade/);
  expect(db.tradeNotice.characterId.find(a1.characterId)).toEqual(noticeBefore);
});

test("same-microsecond legacy interaction receipts keep distinct IDs, preserve replay, and roll back on stuck streams (#3228)", () => {
  // Legacy cabin ship without constructionLocation exercises interactions.ts directly.
  const w = createWorldTestContext();
  const s1 = w.connectDevPlayer("int-1"),
    s2 = w.connectDevPlayer("int-2");
  const p1 = w.enterPlayer(s1, "InteractorOne"),
    p2 = w.enterPlayer(s2, "InteractorTwo");
  const { db, rng } = w.harness;

  const lightDef = LAB_INTERACTIONS.find((d) => d.kind === "light")!;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (const [player, shipId] of [
      [p1, "legacy-ship-1"],
      [p2, "legacy-ship-2"],
    ] as const) {
      ctx.db.constructionLocation.characterId.delete(player.characterId);
      ctx.db.stationVisit.characterId.delete(player.characterId);
      const ch = ctx.db.character.id.find(player.characterId)!;
      saveCharacter(ctx, {
        ...ch,
        shipId,
        localX: lightDef.approachX,
        localY: lightDef.approachY,
      });
    }
  });
  // Seeding legacy interactions on two ships with identical RNG seeds produces distinct object/pin IDs.
  rng.setSeed(32280);
  w.harness.withReducerTx(w.operatorAuth, (ctx) =>
    seedInteractions(ctx, "legacy-ship-1"),
  );
  rng.setSeed(32280);
  w.harness.withReducerTx(w.operatorAuth, (ctx) =>
    seedInteractions(ctx, "legacy-ship-2"),
  );

  const obj1 = [...db.interactionObject.by_ship.filter("legacy-ship-1")].find(
    (o) => o.placementId === lightDef.placementId,
  )!;
  const obj2 = [...db.interactionObject.by_ship.filter("legacy-ship-2")].find(
    (o) => o.placementId === lightDef.placementId,
  )!;
  expect(obj1.id).not.toBe(obj2.id);

  // Both players toggle their own ship light with identical RNG seed.
  rng.setSeed(32284);
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.interactObject(ctx, {
      objectId: obj1.id,
      action: "set-light-off",
      expectedRevision: obj1.revision,
      operationId: "op-light-1",
    }),
  );
  rng.setSeed(32284);
  w.harness.withReducerTx(s2.auth, (ctx) =>
    worldModule.interactObject(ctx, {
      objectId: obj2.id,
      action: "set-light-off",
      expectedRevision: obj2.revision,
      operationId: "op-light-2",
    }),
  );

  const [r1] = [...db.interactionReceipt.by_character.filter(p1.characterId)];
  const [r2] = [...db.interactionReceipt.by_character.filter(p2.characterId)];
  expect(r1).toBeTruthy();
  expect(r2).toBeTruthy();
  expect(r1!.id).not.toBe(r2!.id);
  expect(db.interactionObject.id.find(obj1.id)).toMatchObject({
    revision: 2n,
    enabled: false,
  });
  expect(db.interactionObject.id.find(obj2.id)).toMatchObject({
    revision: 2n,
    enabled: false,
  });

  // Exact replay is a no-op with no extra receipt or revision bump.
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.interactObject(ctx, {
      objectId: obj1.id,
      action: "set-light-off",
      expectedRevision: 1n,
      operationId: "op-light-1",
    }),
  );
  expect([
    ...db.interactionReceipt.by_character.filter(p1.characterId),
  ]).toHaveLength(1);
  expect(db.interactionObject.id.find(obj1.id)?.revision).toBe(2n);

  // Stuck UUID stream rolls back object revision & enabled state cleanly.
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(s1.auth, (ctx) =>
        worldModule.interactObject(stuckUuidCtx(ctx, r1!.id), {
          objectId: obj1.id,
          action: "set-light-on",
          expectedRevision: 2n,
          operationId: "op-light-1-retry",
        }),
      ),
    ),
  ).toMatch(/Could not record interaction/);
  expect(db.interactionObject.id.find(obj1.id)).toMatchObject({
    revision: 2n,
    enabled: false,
  });
  expect([
    ...db.interactionReceipt.by_character.filter(p1.characterId),
  ]).toHaveLength(1);
});

test("same-microsecond Air Cache placements and Ship Wakes keep distinct IDs and preserve rollback/tick safety (#3228)", () => {
  const p = skilledWorld("air-cache");
  const wing = p.wingman("Diver", 60);
  p.operator((ctx) => {
    ctx.db.characterTalent.insert({
      key: JSON.stringify([wing.id, "air-cache"]),
      characterId: wing.id,
      node: "air-cache",
      learnedMicros: 0n,
    });
  });
  outside(p, p.me, 1_000);
  outside(p, wing.id, 1_100);
  p.operator((ctx) => {
    for (const id of [p.me, wing.id]) {
      const row = ctx.db.evaSuit.characterId.find(id);
      if (row)
        ctx.db.evaSuit.characterId.update({
          ...row,
          oxygenLitres: 90,
          powerJ: 180_000,
          propellantKg: 10,
        });
      else
        ctx.db.evaSuit.insert({
          characterId: id,
          owner: ctx.db.character.id.find(id)!.owner,
          mode: "hold",
          facing: 0,
          facingActive: false,
          omega: 0,
          massKg: 100,
          revision: 0n,
          oxygenLitres: 90,
          powerJ: 180_000,
          propellantKg: 10,
          helmetSealed: true,
          sealIntegrity: 1,
          maglockRequested: false,
          lastExposureMicros: 0n,
        });
    }
  });

  const { db, rng } = p.w.harness;
  rng.setSeed(32285);
  expect(p.use("air-cache")).toBe("");
  rng.setSeed(32285);
  expect(
    p.callAs(wing.id, (ctx) =>
      worldModule.useAbility(ctx, { ability: "air-cache", aim: 0 }),
    ),
  ).toBe("");

  const [cacheA] = [...db.airCache.by_character.filter(p.me)];
  const [cacheB] = [...db.airCache.by_character.filter(wing.id)];
  expect(cacheA).toBeTruthy();
  expect(cacheB).toBeTruthy();
  expect(cacheA!.id).not.toBe(cacheB!.id);
  expect(db.airCache.count()).toBe(2n);

  // Stuck UUID stream on Air Cache rolls back suit deduction & cooldown, leaving it retryable.
  p.w.advanceMicros(601_000_000n);
  p.operator((ctx) => {
    const suit = ctx.db.evaSuit.characterId.find(p.me)!;
    ctx.db.evaSuit.characterId.update({
      ...suit,
      oxygenLitres: 90,
      powerJ: 180_000,
      propellantKg: 10,
    });
  });
  const suitBefore = db.evaSuit.characterId.find(p.me);
  expect(
    p.call((ctx) =>
      worldModule.useAbility(stuckUuidCtx(ctx, cacheA!.id), {
        ability: "air-cache",
        aim: 0,
      }),
    ),
  ).toMatch(/Could not place air cache/);
  expect(db.evaSuit.characterId.find(p.me)).toEqual(suitBefore);
  expect(db.airCache.count()).toBe(2n);
  expect(p.use("air-cache")).toBe("");
  expect(db.airCache.count()).toBe(3n);

  // Ship wakes in separate transactions with identical RNG seeds keep distinct rows.
  const m1 = shipMotionOf<ShipMotionRow>(db, p.shipId)!;
  const m2 = shipMotionOf<ShipMotionRow>(db, wing.shipId)!;
  rng.setSeed(32286);
  p.operator((ctx) =>
    leaveWake(ctx, { shipId: p.shipId, pilotId: p.me, from: m1 }),
  );
  rng.setSeed(32286);
  p.operator((ctx) =>
    leaveWake(ctx, { shipId: wing.shipId, pilotId: wing.id, from: m2 }),
  );
  expect(db.shipWake.count()).toBe(2n);
  const [wake1] = [...db.shipWake.iter()];

  // Stuck UUID stream in leaveWake never throws inside a world step and keeps prior wakes intact.
  p.operator((ctx) =>
    leaveWake(stuckUuidCtx(ctx, wake1!.id), {
      shipId: p.shipId,
      pilotId: p.me,
      from: m1,
    }),
  );
  expect(db.shipWake.count()).toBe(2n);
});

test("same-microsecond collar docking links and boarding requests keep distinct IDs and roll back on stuck streams (#3228)", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const s1 = w.connectDevPlayer("dock-1"),
    s2 = w.connectDevPlayer("dock-2"),
    s3 = w.connectDevPlayer("dock-3"),
    s4 = w.connectDevPlayer("dock-4");
  const p1 = w.enterPlayer(s1, "DockOne"),
    p2 = w.enterPlayer(s2, "DockTwo"),
    p3 = w.enterPlayer(s3, "DockThree"),
    p4 = w.enterPlayer(s4, "DockFour");
  w.stepWorldTicks(2);
  const { db, rng } = w.harness;

  const binding = shipPrefabBinding(db, p1.shipId)!;
  const collar = binding.eva.entries.find((e) => e.airlock)!;

  const alignPair = (
    shipAId: string,
    shipBId: string,
    baseX: number,
    baseY: number,
  ) => {
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const mA = shipMotionOf<ShipMotionRow>(ctx.db, shipAId)!;
      const mB = shipMotionOf<ShipMotionRow>(ctx.db, shipBId)!;
      const cellA = spatialCell({ x: baseX, y: baseY });
      const nextA: ShipMotionRow = {
        ...mA,
        x: baseX,
        y: baseY,
        vx: 0,
        vy: 0,
        heading: 0,
        omega: 0,
        cellX: BigInt(cellA.cellX),
        cellY: BigInt(cellA.cellY),
      };
      saveShipMotion(ctx.db, nextA);
      const coupledB = computeDockedPoseB(
        { x: nextA.x, y: nextA.y, vx: 0, vy: 0, heading: 0, omega: 0 },
        collar,
        collar,
      );
      const cellB = spatialCell({ x: coupledB.x, y: coupledB.y });
      saveShipMotion(ctx.db, {
        ...mB,
        systemId: nextA.systemId,
        x: coupledB.x,
        y: coupledB.y,
        vx: 0,
        vy: 0,
        heading: coupledB.heading,
        omega: 0,
        cellX: BigInt(cellB.cellX),
        cellY: BigInt(cellB.cellY),
      });
    });
  };
  alignPair(p1.shipId, p2.shipId, 1000, 1000);
  alignPair(p3.shipId, p4.shipId, 2000, 1000);

  // Two independent pairs request collar docking with identical RNG seed.
  rng.setSeed(32287);
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.requestShipDock(ctx, {
      shipId: p1.shipId,
      entryId: collar.id,
      targetShipId: p2.shipId,
      targetEntryId: collar.id,
      operationId: "dock-req-1",
    }),
  );
  const link1 = [...db.shipDockingLink.by_ship_a.filter(p1.shipId)][0]!;
  // Stuck UUID stream on requestShipDock rolls back receipt and link cleanly.
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(s3.auth, (ctx) =>
        worldModule.requestShipDock(stuckUuidCtx(ctx, link1.id), {
          shipId: p3.shipId,
          entryId: collar.id,
          targetShipId: p4.shipId,
          targetEntryId: collar.id,
          operationId: "dock-req-stuck",
        }),
      ),
    ),
  ).toMatch(/Could not create docking link/);
  expect(
    db.shipDockingReceipt.key.find(`${p3.characterId}:dock-req-stuck`),
  ).toBeNull();
  expect(db.shipDockingLink.count()).toBe(1n);

  rng.setSeed(32287);
  w.harness.withReducerTx(s3.auth, (ctx) =>
    worldModule.requestShipDock(ctx, {
      shipId: p3.shipId,
      entryId: collar.id,
      targetShipId: p4.shipId,
      targetEntryId: collar.id,
      operationId: "dock-req-2",
    }),
  );
  expect(db.shipDockingLink.count()).toBe(2n);
  const link2 = [...db.shipDockingLink.by_ship_a.filter(p3.shipId)][0]!;
  expect(link1.id).not.toBe(link2.id);

  // Accept both docking links so boarding requests can be submitted.
  w.harness.withReducerTx(s2.auth, (ctx) =>
    worldModule.acceptShipDock(ctx, {
      linkId: link1.id,
      expectedRevision: link1.revision,
      operationId: "dock-acc-1",
    }),
  );
  w.harness.withReducerTx(s4.auth, (ctx) =>
    worldModule.acceptShipDock(ctx, {
      linkId: link2.id,
      expectedRevision: link2.revision,
      operationId: "dock-acc-2",
    }),
  );

  // Two players submit boarding requests with identical RNG seed.
  rng.setSeed(32288);
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.requestDockedBoarding(ctx, {
      linkId: link1.id,
      targetShipId: p2.shipId,
      operationId: "board-req-1",
    }),
  );
  rng.setSeed(32288);
  w.harness.withReducerTx(s3.auth, (ctx) =>
    worldModule.requestDockedBoarding(ctx, {
      linkId: link2.id,
      targetShipId: p4.shipId,
      operationId: "board-req-2",
    }),
  );
  expect(db.shipDockingBoardingRequest.count()).toBe(2n);
  const [br1] = [...db.shipDockingBoardingRequest.by_link.filter(link1.id)];
  const [br2] = [...db.shipDockingBoardingRequest.by_link.filter(link2.id)];
  expect(br1!.id).not.toBe(br2!.id);

  // Stuck UUID stream on a fresh boarding request rolls back receipt cleanly.
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(s2.auth, (ctx) =>
        worldModule.requestDockedBoarding(stuckUuidCtx(ctx, br1!.id), {
          linkId: link1.id,
          targetShipId: p1.shipId,
          operationId: "board-req-stuck",
        }),
      ),
    ),
  ).toMatch(/Could not create boarding request/);
  expect(
    db.shipDockingReceipt.key.find(`${p2.characterId}:board-req-stuck`),
  ).toBeNull();
  expect(db.shipDockingBoardingRequest.count()).toBe(2n);
});

test("same-microsecond blueprint publications keep distinct IDs and roll back on stuck streams (#3228)", () => {
  const w = createWorldTestContext();
  const s1 = w.connectDevPlayer("pub-1"),
    s2 = w.connectDevPlayer("pub-2");
  const { db, rng } = w.harness;

  const wren = prefabById("fed.s.wren")!;
  const docJson = JSON.stringify(
    prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
  );
  const now = w.harness.clock.now().microsSinceUnixEpoch;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    for (const [session, ws, draftId] of [
      [s1, "ws-1", "draft-1"],
      [s2, "ws-2", "draft-2"],
    ] as const) {
      for (const capability of [
        "draft.read",
        "draft.write",
        "blueprint.publish",
      ]) {
        ctx.db.constructionGrant.insert({
          id: `${ws}:${capability}`,
          principal: session.identity,
          workspaceId: ws,
          capability,
          expiresMicros: now + 600_000_000n,
          nextCheckMicros: now + 600_000_000n,
          revoked: false,
          revision: 1n,
          issuedBy: ctx.sender,
        });
      }
      ctx.db.constructionDraft.insert({
        id: draftId,
        workspaceId: ws,
        revision: 1n,
        documentJson: docJson,
        sha256: "test-sha",
        updatedBy: session.identity,
      });
    }
  });

  // Both builders publish with identical RNG seed.
  rng.setSeed(32289);
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.publishConstructionBlueprint(ctx, {
      workspaceId: "ws-1",
      draftId: "draft-1",
      expectedRevision: 1n,
      operationId: "pub-op-1",
    }),
  );
  rng.setSeed(32289);
  w.harness.withReducerTx(s2.auth, (ctx) =>
    worldModule.publishConstructionBlueprint(ctx, {
      workspaceId: "ws-2",
      draftId: "draft-2",
      expectedRevision: 1n,
      operationId: "pub-op-2",
    }),
  );

  const [bp1] = [...db.constructionBlueprint.by_workspace.filter("ws-1")];
  const [bp2] = [...db.constructionBlueprint.by_workspace.filter("ws-2")];
  expect(bp1).toBeTruthy();
  expect(bp2).toBeTruthy();
  expect(bp1!.id).not.toBe(bp2!.id);
  expect(db.constructionBlueprint.count()).toBe(2n);

  // Replay is idempotent and allocates no extra blueprint.
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.publishConstructionBlueprint(ctx, {
      workspaceId: "ws-1",
      draftId: "draft-1",
      expectedRevision: 1n,
      operationId: "pub-op-1",
    }),
  );
  expect(db.constructionBlueprint.count()).toBe(2n);

  // Stuck UUID stream fails cleanly and leaves no receipt so retry works.
  expect(
    callExpectError(() =>
      w.harness.withReducerTx(s1.auth, (ctx) =>
        worldModule.publishConstructionBlueprint(stuckUuidCtx(ctx, bp1!.id), {
          workspaceId: "ws-1",
          draftId: "draft-1",
          expectedRevision: 1n,
          operationId: "pub-op-1-stuck",
        }),
      ),
    ),
  ).toMatch(/Could not publish blueprint/);
  expect(db.constructionBlueprint.count()).toBe(2n);
  w.harness.withReducerTx(s1.auth, (ctx) =>
    worldModule.publishConstructionBlueprint(ctx, {
      workspaceId: "ws-1",
      draftId: "draft-1",
      expectedRevision: 1n,
      operationId: "pub-op-1-stuck",
    }),
  );
  expect(db.constructionBlueprint.count()).toBe(3n);
});
