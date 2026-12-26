/** Crew of somebody else's ship on the real module (#337): a passenger who may also use the cargo. */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { cabinPiece, type CabinPiece } from "@sidereal/content/cabin-furniture";
import { shipCameras, shipScreens } from "@sidereal/sim/ship-cameras";
import { shipPrefabBinding } from "./ship-logic";
import { saveCharacter } from "./character-place";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";
import { saveFuel, tanksOf } from "./ship-running";
import { saveShipMotion } from "./ship-place";
import { show } from "./view-scenario-test-support";

// No ship is sold with a wall screen yet: one piece at a wall gets the glass of one. Before any
// plan is read, as plans are kept.
(
  cabinPiece("cabin.finds") as {
    -readonly [K in keyof CabinPiece]: CabinPiece[K];
  }
).glass = cabinPiece("cabin.screen.wall")!.glass;

test("a passenger with the use of the cargo reads and switches the machines, a guest does not", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const owner = w.connectDevPlayer("crew-owner"),
    guest = w.connectDevPlayer("crew-guest"),
    mine = w.enterPlayer(owner, "Owner"),
    theirs = w.enterPlayer(guest, "Guest"),
    shipId = mine.shipId;
  w.stepWorldTicks(2);
  const run = (auth: any, act: (ctx: any) => void) => {
    let refusal = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        try {
          act(ctx);
        } catch (error) {
          refusal = (error as Error).message;
          throw error;
        }
      });
    } catch (error) {
      return refusal || String(error);
    }
    return "";
  };
  const view = (name: string) =>
    w.harness.withReducerTx(guest.auth, (ctx) =>
      (JSON.parse(show(name, ctx)) as any[]).filter((r) => r.shipId === shipId),
    ) as any[];

  aboard(w, owner, guest, shipId, theirs.characterId);

  const share = (allow: boolean, expectedRevision: bigint) =>
    run(owner.auth, (ctx) =>
      worldModule.setShipInventoryGrant(ctx, {
        shipId,
        granteeId: theirs.characterId,
        allow,
        durationSeconds: 600,
        expectedRevision,
        operationId: `crew-share-${allow}`,
      }),
    );
  const flip = (row: any) =>
    run(guest.auth, (ctx) =>
      worldModule.setShipDeviceEnabled(ctx, {
        shipId,
        mountId: row.mountId,
        deviceId: row.deviceId,
        enabled: !row.enabled,
        expectedRevision: row.revision,
      }),
    );

  // A solve that left one part short of power: crew are told, a guest is not.
  run(w.operatorAuth, (ctx) => {
    for (const table of [ctx.db.shipPowerState, ctx.db.shipPowerLevel]) {
      const row = table.shipId.find(shipId);
      const supply = { ...JSON.parse(row.supplyJson), "mount:bunk": 0.4 };
      table.shipId.update({ ...row, supplyJson: JSON.stringify(supply) });
    }
  });
  const short = () => view("ownShipPower").map((r) => r.shortJson);
  expect(short()).toEqual([""]);
  expect(view("ownShipSwitches")).toEqual([]);
  expect(share(true, 0n)).toBe("");
  expect(JSON.parse(short()[0])).toMatchObject({ "mount:bunk": 0.4 });
  const far = view("ownShipSwitches");
  expect(far.length).toBeGreaterThan(5);
  const known = far.find((r) => !r.reachable && !r.atConsole) ?? far[0];

  // The same reach as for the owner: away from it and from every console, the server refuses.
  const spots = [...Array(400)].map((_, i) => [(i % 20) - 10, i / 20 - 10]);
  let away: any, near: any;
  for (const [localX, localY] of spots) {
    run(w.operatorAuth, (ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(theirs.characterId),
        localX,
        localY,
      }),
    );
    const rows = view("ownShipSwitches").filter(
      (r) => r.mountId === known.mountId,
    );
    away ??= rows.find((r) => !r.reachable && !r.atConsole);
    if (away && !near && rows[0] === away)
      expect(flip(big(away))).toMatch(/Stand within reach/);
    near = rows.find((r) => r.reachable || r.atConsole);
    if (near && away) break;
  }
  expect([!!away, !!near]).toEqual([true, true]);
  expect(flip(big(near))).toBe("");
  expect(
    [...db.shipDeviceSwitch.by_ship.filter(shipId)].map((s) => s.enabled),
  ).toEqual([!near.enabled]);

  // The owner takes it back: a guest again, at once.
  expect(share(false, 1n)).toBe("");
  expect(view("ownShipSwitches")).toEqual([]);
  expect(flip({ ...big(near), enabled: !near.enabled })).toMatch(
    /Stand within reach/,
  );
});
/** Alongside, invited and aboard. */
function aboard(
  w: WorldTestContext,
  owner: TestSession,
  guest: TestSession,
  shipId: string,
  granteeId: string,
) {
  const db = w.harness.db as any,
    at = db.shipWorldMotion.shipId.find(shipId),
    own = db.character.id.find(granteeId).shipId;
  w.harness.withReducerTx(w.operatorAuth, (ctx: any) =>
    saveShipMotion(ctx.db, {
      ...ctx.db.shipWorldMotion.shipId.find(own),
      x: at.x + 30,
      y: at.y + 30,
    }),
  );
  w.harness.withReducerTx(owner.auth, (ctx: any) =>
    worldModule.grantShipPassenger(ctx, {
      shipId,
      granteeId,
      expectedInstanceRevision:
        ctx.db.constructionInstance.id.find(shipId).revision,
      expectedFlightRevision:
        ctx.db.constructionFlightBinding.shipId.find(shipId).revision,
      durationSeconds: 3600,
      operationId: "crew-invite",
    }),
  );
  const invite = [
      ...db.constructionPassengerGrant.by_grantee.filter(guest.identity),
    ][0],
    place = db.constructionLocation.characterId.find(granteeId);
  w.harness.withReducerTx(guest.auth, (ctx: any) =>
    worldModule.boardShipPassenger(ctx, {
      grantId: invite.id,
      expectedGrantRevision: invite.revision,
      expectedVisitId: place.visitId,
      expectedLocationRevision: place.revision,
      expectedAdmissionRevision:
        ctx.db.worldAdmission.characterId.find(granteeId).revision,
      operationId: "crew-board",
    }),
  );
}
/** `show` writes large numbers as text. */
const big = (row: any) => ({
  ...row,
  revision: BigInt(String(row.revision).replace("n", "")),
});

test("a friend with the use of the cargo fills the tank, takes ammunition, and leaves the clothes to the owner", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab(FED_WAYFARER_PLAN_PIN);
  const owner = w.connectDevPlayer("crew-owner"),
    guest = w.connectDevPlayer("crew-guest"),
    { shipId } = w.enterPlayer(owner, "Owner"),
    { characterId } = w.enterPlayer(guest, "Guest");
  const as = (session: any, name: string, args: object) =>
      w.harness.withReducerTx(session.auth, (ctx) =>
        (worldModule as any)[name](ctx, args),
      ),
    operate = (act: (ctx: any) => void) =>
      w.harness.withReducerTx(w.operatorAuth, act),
    view = (name: string) =>
      (worldModule as any)[name](w.harness.viewContext(guest.auth)) as any[];
  as(guest, "claimStarterKit", {});
  w.stepWorldTicks(2);
  aboard(w, owner, guest, shipId, characterId);
  const share = (allow: boolean, expectedRevision: bigint) =>
    as(owner, "setShipInventoryGrant", {
      ...{ shipId, granteeId: characterId, allow, expectedRevision },
      durationSeconds: 600,
      operationId: `friend-share-${allow}`,
    });
  const revision = () =>
      db.inventoryState.characterId.find(characterId).revision,
    canister = () => {
      const item = [...db.inventoryItem.by_character.filter(characterId)].find(
        (i: any) => i.definitionId === "resource-canister",
      );
      return [...db.inventoryContainer.iter()].find(
        (c: any) => c.parentItemId === item.id,
      );
    };
  let n = 0;
  const pour = () =>
    as(guest, "refuelShipFromCanister", {
      ...{ containerId: canister().id, tankId: "", litres: 2 },
      ...{ expectedRevision: revision(), operationId: `friend-pour-${n++}` },
    });
  const canId = canister().id;
  operate((ctx) => {
    saveFuel(
      ctx.db,
      shipId,
      tanksOf(ctx.db, shipId).map((t) => ({ ...t, remainingL: 1 })),
    );
    const can = ctx.db.inventoryContainer.id.find(canId);
    ctx.db.inventoryContainer.id.update({
      ...can,
      amountLitres: can.capacityLitres,
      liquidType: "fuel",
    });
  });
  const litres = () =>
    tanksOf(db, shipId).reduce((sum, t) => sum + t.remainingL, 0);
  const before = litres();
  expect(pour).toThrow("You cannot refuel this ship");

  share(true, 0n);
  pour();
  expect(litres()).toBeCloseTo(before + 2);
  expect(() =>
    as(guest, "fillCanisterFromShip", {
      ...{ containerId: canister().id, expectedRevision: revision() },
      operationId: "friend-draw",
    }),
  ).toThrow("Only the owner can take fuel out of this ship");

  // Beside every storage of the ship: all of them open but the suit lockers.
  const kinds = new Map<string, boolean>();
  for (const root of [
    ...db.inventoryContainerScope.by_instance_deck.filter([
      shipId,
      db.constructionLocation.characterId.find(characterId).deckId,
    ]),
  ].filter((r: any) => r.rootContainerId === r.containerId)) {
    operate((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId),
        ...{ localX: root.accessX, localY: root.accessY },
      }),
    );
    const kind =
      db.inventoryContainerSlotPolicy.containerId.find(root.containerId)
        ?.fixtureKind ?? "box";
    kinds.set(
      kind,
      view("ownReachableCargoContainers").some(
        (c) => c.id === root.containerId,
      ),
    );
    if (kind !== "suit-locker-open") continue;
    expect(() =>
      as(guest, "exchangeSuitLocker", {
        operationId: `friend-suit-${n++}`,
        sourceContainerId: root.containerId,
        expectedSourceRevision: root.revision,
        expectedCharacterRevision: revision(),
      }),
    ).toThrow("Only the owner of the ship can use this");
  }
  expect(kinds.get("suit-locker-open")).toBe(false);
  kinds.delete("suit-locker-open");
  expect([...kinds].filter(([, open]) => !open)).toEqual([]);
  expect(kinds.size).toBeGreaterThan(2);

  share(false, 1n);
  expect(pour).toThrow("You cannot refuel this ship");
});

test("the screens round the pilot's chair: owner and crew choose, a guest learns nothing of them", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab(FED_WAYFARER_PLAN_PIN);
  const owner = w.connectDevPlayer("crew-owner"),
    guest = w.connectDevPlayer("crew-guest"),
    mine = w.enterPlayer(owner, "Owner"),
    { shipId } = mine,
    { characterId } = w.enterPlayer(guest, "Guest");
  const act = (session: TestSession, name: string, args: object) => {
      let refusal = "";
      try {
        w.harness.withReducerTx(session.auth, (ctx) => {
          try {
            (worldModule as any)[name](ctx, args);
          } catch (error) {
            refusal = (error as Error).message;
            throw error;
          }
        });
      } catch (error) {
        return refusal || String(error);
      }
      return "";
    },
    rows = (session: TestSession) =>
      (worldModule as any)
        .ownShipScreens(w.harness.viewContext(session.auth))
        .filter((row: any) => row.shipId === shipId);
  w.stepWorldTicks(2);
  const { doc } = shipPrefabBinding(db, shipId)!;
  let screen = shipScreens(doc).find(({ id }) => id.endsWith("/main"))!;
  const cameras = shipCameras(doc),
    outside = cameras.filter(({ room }) => !room).map(({ id }) => id),
    inside = cameras.find(({ room }) => room)!.id;
  // Everybody in turn stands a metre before the glass, or behind it.
  const stand = (id: string, metres: number) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      const way = (screen.facingDeg * Math.PI) / 180;
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        localX: screen.at[0] + Math.sin(way) * metres,
        localY: screen.at[1] + Math.cos(way) * metres,
      });
    });
  const choose = (session: TestSession, cameraId: string) =>
    act(session, "chooseShipScreen", { shipId, screenId: screen.id, cameraId });
  aboard(w, owner, guest, shipId, characterId);
  expect(rows(owner)).toEqual([{ shipId, out: "", panels: [] }]);
  stand(mine.characterId, 9);
  expect(choose(owner, inside)).toMatch(/Go to the screen/);
  stand(mine.characterId, -1);
  expect(choose(owner, inside)).toMatch(/Go to the screen/);
  stand(mine.characterId, 1);
  expect(choose(owner, "nothing")).toMatch(/does not show/);
  expect(choose(owner, inside)).toBe("");
  const chosen = (cameraId: string) => [
    {
      ...{ shipId, out: "" },
      panels: [{ screenId: screen.id, wired: [], chosen: cameraId }],
    },
  ];
  expect(rows(owner)).toEqual(chosen(inside));
  // The desk has every camera; only screens on a wall are connected.
  expect(
    act(owner, "wireShipScreen", {
      ...{ shipId, screenId: screen.id, cameraId: inside, wired: true },
    }),
  ).toMatch(/all cameras/);

  // A guest stands at the same desk.
  stand(characterId, 1);
  expect(rows(guest)).toEqual([]);
  expect(choose(guest, outside[1]!)).toMatch(/Not possible/);
  expect(
    act(owner, "setShipInventoryGrant", {
      ...{ shipId, granteeId: characterId, allow: true },
      ...{ durationSeconds: 600, expectedRevision: 0n, operationId: "desk" },
    }),
  ).toBe("");
  expect(rows(guest)).toHaveLength(1);
  expect(choose(guest, inside)).toMatch(/does not show/);
  expect(choose(guest, outside[1]!)).toBe("");
  expect(rows(owner)).toEqual(chosen(outside[1]!));
  expect(
    act(guest, "wireShipScreen", {
      ...{ shipId, screenId: screen.id, cameraId: inside, wired: true },
    }),
  ).toMatch(/Only the owner/);

  // A screen on a wall is empty until its owner connects cameras to it.
  screen = shipScreens(doc).find(({ page }) => page === "cameras")!;
  const wire = (session: TestSession, cameraId: string, wired = true) =>
      act(session, "wireShipScreen", {
        ...{ shipId, screenId: screen.id, cameraId, wired },
      }),
    wall = () =>
      rows(owner)[0].panels.find((p: any) => p.screenId === screen.id);
  stand(mine.characterId, 9);
  expect(wire(owner, inside)).toMatch(/Go to the screen/);
  stand(mine.characterId, 0.8);
  stand(characterId, 0.8);
  expect(choose(owner, inside)).toMatch(/does not show/);
  expect(wire(owner, "nothing")).toMatch(/no such camera/);
  expect(wire(guest, inside)).toMatch(/Only the owner/);
  expect(wire(owner, inside)).toBe("");
  expect(wire(owner, outside[0]!)).toBe("");
  expect(wall()).toMatchObject({
    ...{ wired: [inside, outside[0]], chosen: outside[0] },
  });
  expect(choose(guest, inside)).toMatch(/does not show/);
  expect(choose(owner, inside)).toBe("");
  // What is taken off is not shown any more.
  expect(wire(owner, inside, false)).toBe("");
  expect(wall()).toMatchObject({ wired: [outside[0]], chosen: "" });
});
