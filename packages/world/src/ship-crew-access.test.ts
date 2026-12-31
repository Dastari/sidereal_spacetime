import { relocateShip } from "./transit-gate";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import {
  SHIP_RIGHT,
  SHIP_ROLES,
  type ShipRight,
} from "@sidereal/sim/passenger-admission";
import { mayAboard } from "./ship-crew-access";
import { pilot } from "./ship-mount-activation";
import { igniteAt, fireCrew } from "./ship-fire";
/** Crew of somebody else's ship on the real module (#337): a passenger who may also use the cargo. */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { cabinPiece, type CabinPiece } from "@sidereal/content/cabin-furniture";
import { shipCameras, shipScreens } from "@sidereal/sim/ship-cameras";
import { crewCameraRooms } from "./ship-screens";
import { deckHits } from "./surface-damage";
import { shipPrefabBinding } from "./ship-logic";
import { abilityKey } from "./ability-state";
import { saveCharacter } from "./character-place";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import {
  FED_WAYFARER_PLAN_PIN,
  FED_BASTION_PIN,
  REGISTERED_PREFAB_PINS,
} from "./prefab-ship-pins";
import { saveFuel, tanksOf } from "./ship-running";
import { saveShipMotion } from "./ship-place";
import { show, watched } from "./view-scenario-test-support";

// No ship is sold with a wall screen yet: one piece at a wall gets the glass of one. Before any
// plan is read, as plans are kept.
(
  cabinPiece("cabin.finds") as {
    -readonly [K in keyof CabinPiece]: CabinPiece[K];
  }
).glass = cabinPiece("cabin.screen.wall")!.glass;

/** A guest the owner has let aboard, without the use of the cargo until `share`. */
function guestAboard(
  pin?: Parameters<WorldTestContext["configureStarterPrefab"]>[0],
) {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab(pin);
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
  return { w, db, owner, guest, mine, theirs, shipId, run, view, share };
}

test("a passenger with the use of the cargo reads and switches the machines, a guest does not", () => {
  const { w, db, guest, theirs, shipId, run, view, share } = guestAboard();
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

  // What is built in, and the lines between (#1786): a guest reads of the parts in sight only.
  const fitted = run(w.operatorAuth, (ctx) => {
    const { deckId } = ctx.db.constructionLocation.characterId.find(
      theirs.characterId,
    );
    for (const mountId of ["reactor", "bunk", "not-in-the-plan"])
      ctx.db.shipMountSlot.insert({
        ...{ key: `${shipId}/${mountId}`, shipId, mountId, deckId },
        ...{ frameKind: "interior", socketedItemId: `item-${mountId}` },
        ...{ componentDefinitionId: "", installedMicros: 0n, revision: 1n },
      });
    const { localX: x, localY: y } = ctx.db.character.id.find(
      theirs.characterId,
    );
    const line = (routeId: string, cut?: [number, number]) =>
      ctx.db.shipServiceRoute.insert({
        ...{ key: `${shipId}/${routeId}`, shipId, routeId },
        ...{ deckId, networkKind: "power", revision: 1n },
        ...{ fromNodeId: "mount:reactor", toNodeId: "mount:bunk" },
        waypointsJson: "[[0,0],[1,0]]",
        severed: !!cut,
        severedByCellJson: cut
          ? JSON.stringify({ deckId, x: cut[0], y: cut[1] })
          : "",
      });
    line("whole");
    line("cut-here", [x, y]);
    line("cut-elsewhere", [999, 999]);
    ctx.db.shipServiceGraphState.insert({
      ...{ shipId, revision: 1n, updatedMicros: 0n, paidJson: '{"iron":9}' },
      craftedJson: "[]",
    });
  });
  expect(fitted).toBe("");
  const slots = () => view("ownShipMountSlots").map((r) => r.mountId);
  const lines = () => view("ownShipServiceRoutes");
  expect(slots()).not.toContain("not-in-the-plan");
  expect(slots().length).toBeLessThan(3);
  // The cut under their feet, to mend it, without what the line joins or where it runs.
  expect(lines()).toMatchObject([
    {
      ...{
        routeId: expect.stringMatching(/^cut-[a-f0-9]{32}$/),
        severed: true,
        waypointsJson: "[]",
      },
      ...{ fromNodeId: "", toNodeId: "" },
    },
  ]);
  expect(JSON.stringify(lines())).not.toContain("cut-here");
  const mend = (routeId: string) =>
    run(guest.auth, (ctx) =>
      worldModule.repairShipServiceRoute(ctx, {
        shipId,
        routeId,
        expectedRevision: 0n,
        operationId: "try-cut",
      }),
    );
  expect(mend("cut-here")).toBe("Service route not found");
  expect(mend(lines()[0].routeId)).toBe("Service route revision conflict");
  expect(view("ownShipServiceGraphState")).toEqual([]);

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
  // Crew work on the whole ship.
  expect(slots()).toHaveLength(3);
  expect(lines()).toHaveLength(3);
  expect(view("ownShipServiceGraphState")).toHaveLength(1);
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
  expect(slots().length).toBeLessThan(3);
  expect(view("ownShipServiceGraphState")).toEqual([]);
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

test("a guest reads of beds, set-down things and holes only in the rooms in sight, and nothing once unwelcome", () => {
  const { w, db, owner, guest, mine, theirs, shipId, run, view, share } =
    guestAboard();
  // Aft of a closed door lies the machine room; the bunk is in the port room.
  const { deckId } = db.constructionLocation.characterId.find(
    theirs.characterId,
  );
  const spots = { port: [-2, 1], aft: [0, -5], outside: [4, -1] } as const;
  const put = run(w.operatorAuth, (ctx) => {
    for (const [id, [x, y]] of Object.entries(spots)) {
      ctx.db.shipVoxelDamage.insert({
        ...{ id, shipId, deckIndex: 0, vx: x * 16, vy: y * 16, vz: 20 },
        ...{ integrity: 0.5, revision: 1n, updatedMicros: 0n },
      });
      if (id !== "outside")
        ctx.db.placedGear.insert({
          ...{ id, characterId: mine.characterId, kind: "triage-field" },
          ...{ shipId, deckId, localX: x, localY: y, health: 100 },
          ...{ startedMicros: 0n, untilMicros: 1n << 60n },
          ...{ chosenBy: "", foes: "" },
        });
    }
    ctx.db.shipComponentDamage.insert({
      ...{ id: "part", shipId, objectId: "mount:bunk", componentId: "" },
      ...{ catalog: "", hp: 1, maxHp: 2, state: "damaged", performance: 0.5 },
      ...{ revision: 1n, updatedMicros: 0n, vitalMicros: 0n },
    });
  });
  expect(put).toBe("");
  const stand = (localX: number, localY: number) =>
    run(w.operatorAuth, (ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(theirs.characterId),
        ...{ localX, localY },
      }),
    );
  const reads = (auth = guest.auth) => {
    const rows = (name: string) =>
      w.harness.withReducerTx(auth, (ctx) =>
        JSON.parse(show(name, ctx)),
      ) as any[];
    return {
      beds: rows("ownInteractions").some(
        (r) =>
          r.id.startsWith(shipId + ":seat:") ||
          db.constructionInteractionBinding.objectId.find(r.id)?.instanceId ===
            shipId,
      ),
      gear: rows("visiblePlacedGear").map((r) => r.id),
      holes: rows("ownShipVoxelDamage").map((r) => r.id),
    };
  };
  const all = {
    ...{ beds: true, gear: ["port", "aft"] },
    holes: ["port", "aft", "outside"],
  };
  expect(stand(3, -5.5)).toBe("");
  const aft = { beds: false, gear: ["aft"], holes: ["aft", "outside"] };
  expect(reads()).toEqual(aft);
  expect(reads(owner.auth)).toEqual(all);
  // Walking on within the room runs none of these views again.
  // The rooms of a body are remembered from its first step on; until then it stands still.
  run(w.operatorAuth, (ctx) =>
    saveCharacter(ctx, ctx.db.character.id.find(mine.characterId)),
  );
  let positions = 0;
  const looking = watched(w.harness.viewContext(guest.auth), () => positions++);
  for (const name of [
    ...["ownInteractions", "visiblePlacedGear", "ownShipVoxelDamage"],
    "ownShipComponentDamage",
  ])
    expect(show(name, looking)).toMatch(/^\[/);
  expect(positions).toBe(0);
  // From the bridge the port room is in sight through its window.
  stand(0.75, 3.125);
  expect(reads()).toEqual({
    ...{ beds: true, gear: ["port"], holes: ["port", "outside"] },
  });
  // Crew keep the whole deck, wherever they stand.
  stand(3, -5.5);
  expect(share(true, 0n)).toBe("");
  expect(reads()).toEqual(all);
  expect(view("ownShipComponentDamage")).toHaveLength(1);
  expect(share(false, 1n)).toBe("");
  expect(reads()).toEqual(aft);

  // Fault Finder shows a guest the damaged parts, by design, and only while they are welcome.
  expect(view("ownShipComponentDamage")).toEqual([]);
  run(w.operatorAuth, (ctx) =>
    ctx.db.characterTalent.insert({
      key: abilityKey(theirs.characterId, "fault-finder"),
      ...{ characterId: theirs.characterId, node: "fault-finder" },
      learnedMicros: 0n,
    }),
  );
  expect(view("ownShipComponentDamage")).toEqual([]);
  stand(0.75, 3.125);
  expect(view("ownShipComponentDamage")).toHaveLength(1);
  // A stale return point must fall back to safe floor on the guest's ship.
  run(w.operatorAuth, (ctx) => {
    const visits = ctx.db.constructionPassengerVisit.characterId;
    visits.update({ ...visits.find(theirs.characterId), sourceX: 999 });
  });
  const [leave] = db.constructionPassengerGrant.by_grantee.filter(
    guest.identity,
  );
  expect(
    run(owner.auth, (ctx) =>
      worldModule.revokeShipPassenger(ctx, {
        grantId: leave.id,
        expectedRevision: leave.revision,
        operationId: "crew-leave",
      }),
    ),
  ).toBe("");
  expect(db.character.id.find(theirs.characterId).shipId).toBe(theirs.shipId);
  expect(reads()).toEqual({ beds: false, gear: [], holes: [] });
  expect(view("ownShipComponentDamage")).toEqual([]);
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
  expect(rows(owner)).toEqual([
    { shipId, out: "", panels: [], insideScreens: [] },
  ]);
  stand(mine.characterId, 9);
  expect(choose(owner, inside)).toMatch(/Go to the screen/);
  stand(mine.characterId, -1);
  expect(choose(owner, inside)).toMatch(/Go to the screen/);
  stand(mine.characterId, 1);
  expect(choose(owner, "nothing")).toMatch(/does not show/);
  expect(choose(owner, inside)).toBe("");
  const chosen = (cameraId: string) => [
    {
      ...{ shipId, out: "", insideScreens: [] },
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
  const before = cameras[cameras.findIndex((c) => c.id === inside) - 1]!;
  expect(choose(guest, "previous")).toBe("");
  expect(rows(owner)).toEqual(chosen(before.id));
  expect(choose(guest, "next")).toBe("");
  expect(rows(owner)).toEqual(chosen(inside));
  expect(rows(guest)[0].insideScreens).toContain(screen.id);
  const watchedRooms = () => [
    ...crewCameraRooms(w.harness.viewContext(guest.auth), shipId),
  ];
  expect(watchedRooms()).toEqual([cameras.find((c) => c.id === inside)!.room]);
  const power = (corePowered: boolean) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      for (const table of [ctx.db.shipPowerState, ctx.db.shipPowerLevel]) {
        const row = table.shipId.find(shipId);
        table.shipId.update({ ...row, corePowered });
      }
    });
  power(false);
  expect(watchedRooms()).toEqual([]);
  expect(choose(guest, inside)).toMatch(/does not show/);
  power(true);
  expect(rows(guest)[0].insideScreens).toContain(screen.id);
  // Two shots of the owner into the glass: its picture ends for the crew, until it is mended.
  w.harness.withReducerTx(owner.auth, (ctx: any) => {
    const body = ctx.db.character.id.find(mine.characterId),
      { deckId } = ctx.db.constructionLocation.characterId.find(body.id),
      [x, y] = screen.at,
      hit = { kind: "glass" as const, targetId: `screen:${screen.id}` };
    for (let shot = 0; shot < 2; shot++)
      deckHits(
        ...([ctx, body, deckId, "compact-pistol"] as const),
        [{ ...hit, point: [x, y], normal: [0, 1, 0], distanceM: 0 }],
        ...([0, false] as const),
      );
  });
  expect(rows(guest)[0].insideScreens).not.toContain(screen.id);
  expect(choose(guest, inside)).toMatch(/This screen is broken/);
  w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
    for (const { id } of [...ctx.db.surfaceDamage.by_ship.filter(shipId)])
      ctx.db.surfaceDamage.id.delete(id);
  });
  expect(rows(guest)[0].insideScreens).toContain(screen.id);
  stand(characterId, 9);
  expect(rows(guest)[0].insideScreens).toEqual([]);
  expect(watchedRooms()).toEqual([]);
  stand(characterId, 1);
  expect(choose(guest, outside[1]!)).toBe("");
  expect(rows(owner)).toEqual(chosen(outside[1]!));
  expect(
    act(guest, "wireShipScreen", {
      ...{ shipId, screenId: screen.id, cameraId: inside, wired: true },
    }),
  ).toMatch(/Only the owner/);

  // Desk camera glass (`post-s/watch`) can be claimed in reach by owner and crew;
  // power glass (`page:post-s/side`) only by owner; guests get neither.
  const sideScreen = shipScreens(doc).find(({ id }) => id.endsWith("/side"))!;
  const useScreen = (session: TestSession, screenId: string) =>
    act(session, "setScreenUse", { screenId });
  const busyIds = (session: TestSession) =>
    [
      ...worldModule.visibleBusyScreens(w.harness.viewContext(session.auth)),
    ].map((r: any) => r.screenId);
  const standBefore = (id: string, target: typeof screen) =>
    w.harness.withReducerTx(w.operatorAuth, (ctx: any) => {
      const way = (target.facingDeg * Math.PI) / 180;
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        localX: target.at[0] + Math.sin(way) * 0.9,
        localY: target.at[1] + Math.cos(way) * 0.9,
      });
    });
  // Crew stands at watch & side: can use camera screen, refused on owner-only power screen.
  standBefore(characterId, screen);
  expect(useScreen(guest, screen.id)).toBe("");
  expect(busyIds(owner)).toContain(screen.id);
  expect(useScreen(guest, "")).toBe("");
  standBefore(characterId, sideScreen);
  expect(useScreen(guest, `page:${sideScreen.id}`)).toMatch(/Go to the screen/);
  expect(busyIds(owner)).not.toContain(`page:${sideScreen.id}`);
  // Owner can use both watch and side.
  standBefore(mine.characterId, sideScreen);
  expect(useScreen(owner, `page:${sideScreen.id}`)).toBe("");
  expect(busyIds(guest)).toContain(`page:${sideScreen.id}`);
  expect(useScreen(owner, "")).toBe("");
  standBefore(mine.characterId, screen);
  expect(useScreen(owner, screen.id)).toBe("");
  expect(busyIds(guest)).toContain(screen.id);
  expect(useScreen(owner, "")).toBe("");
  // Revoke crew grant -> guest is refused on watch glass.
  expect(
    act(owner, "setShipInventoryGrant", {
      ...{ shipId, granteeId: characterId, allow: false },
      ...{
        durationSeconds: 600,
        expectedRevision: 1n,
        operationId: "desk-off",
      },
    }),
  ).toBe("");
  standBefore(characterId, screen);
  expect(useScreen(guest, screen.id)).toMatch(/Go to the screen/);
  expect(busyIds(owner)).not.toContain(screen.id);
  // Restore crew grant for the wall screen checks below.
  expect(
    act(owner, "setShipInventoryGrant", {
      ...{ shipId, granteeId: characterId, allow: true },
      ...{ durationSeconds: 600, expectedRevision: 2n, operationId: "desk-on" },
    }),
  ).toBe("");
  stand(characterId, 1);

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
  expect(choose(guest, inside)).toBe("");
  expect(rows(guest)[0].insideScreens).toContain(screen.id);
  expect(choose(owner, inside)).toBe("");
  // What is taken off is not shown any more.
  expect(wire(owner, inside, false)).toBe("");
  expect(wall()).toMatchObject({ wired: [outside[0]], chosen: "" });
});

test("a closed door stops speech, moving does not replay old speech and ship chat reaches across rooms", () => {
  const { w, db, owner, guest, mine, theirs, run } = guestAboard();
  const send = (channel: string, body: string) =>
    run(owner.auth, (ctx) =>
      worldModule.sendChat(ctx, { channel, body, target: "", replyTo: "" }),
    );
  const heard = () =>
    [...db.chatLine.by_reader.filter(theirs.characterId)].map((r) => r.body);
  const stand = (id: string, localX: number, localY: number) =>
    expect(
      run(w.operatorAuth, (ctx) =>
        saveCharacter(ctx, { ...ctx.db.character.id.find(id), localX, localY }),
      ),
    ).toBe("");
  stand(mine.characterId, 0, 1);
  stand(theirs.characterId, 3, -5.5);
  expect(send("say", "closed")).toBe("");
  expect(send("ship", "too soon")).toMatch(/Wait/);
  w.advanceMicros(600000n);
  expect(send("ship", "shipwide")).toBe("");
  stand(theirs.characterId, 0.1, 1);
  expect(heard()).toEqual(["shipwide"]);
  w.advanceMicros(600000n);
  expect(send("say", "near\u0000\nnow")).toBe("");
  expect(heard().sort()).toEqual(["near now", "shipwide"]);
  w.advanceMicros(600_000_000n);
  w.stepWorldTicks();
  expect(heard()).toEqual([]);
});

test("ignored, absent and offline whispers have one answer and an exact reply goes back", () => {
  const { w, db, owner, guest, mine, theirs, run } = guestAboard();
  const chat = (
    s: TestSession,
    channel: string,
    target: string,
    body = "hello",
    replyTo = "",
  ) => {
    w.advanceMicros(550000n);
    expect(
      run(s.auth, (ctx) =>
        worldModule.sendChat(ctx, { channel, target, body, replyTo }),
      ),
    ).toBe("");
  };
  const lines = (id: string) => [...db.chatLine.by_reader.filter(id)];
  chat(guest, "ignore", "OWNER");
  chat(owner, "whisper", "guest");
  chat(owner, "whisper", "absent");
  expect(lines(mine.characterId).map((r) => r.body)).toEqual(
    Array(2).fill("That player is unavailable."),
  );
  chat(guest, "unignore", "Owner");
  chat(owner, "whisper", "Guest", "x".repeat(241));
  expect(lines(theirs.characterId).every((r) => r.channel === "system")).toBe(
    true,
  );
  chat(owner, "whisper", "gUest");
  const line = lines(theirs.characterId).find((r) => r.channel === "whisper");
  expect(line?.body).toBe("hello");
  chat(guest, "whisper", "", "answer", line.id);
  expect(lines(mine.characterId).some((r) => r.body === "answer")).toBe(true);
  expect(
    run(w.operatorAuth, (ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(theirs.characterId),
        connected: false,
      }),
    ),
  ).toBe("");
  chat(owner, "whisper", "Guest");
  expect(
    lines(mine.characterId).filter(
      (r) => r.body === "That player is unavailable.",
    ),
  ).toHaveLength(3);
});

test("only the owner delegates, each right stands alone, and a revoked pilot stops at once", () => {
  const { db, w, owner, guest, shipId, theirs, run } = guestAboard();
  const id = theirs.characterId;
  const edit = (rights: number, auth = owner.auth) => {
    const [pass] = db.constructionPassengerGrant.by_grantee.filter(
      guest.identity,
    );
    return run(auth, (ctx) =>
      worldModule.setShipRights(ctx, {
        shipId,
        granteeId: id,
        grantId: pass.id,
        expectedRevision: pass.revision,
        rights,
        oneVisit: true,
        endWithOwner: false,
        operationId: "rights-" + pass.revision,
      }),
    );
  };
  const check = (right: ShipRight) =>
    mayAboard(w.harness.viewContext(guest.auth), id, shipId, right);
  expect(edit(127, guest.auth)).not.toBe("");
  expect(edit(128)).not.toBe("");
  for (const right of Object.keys(SHIP_RIGHT) as ShipRight[]) {
    expect(edit(1 | SHIP_RIGHT[right])).toBe("");
    for (const key of Object.keys(SHIP_RIGHT) as ShipRight[])
      expect(check(key), right + " allows " + key).toBe(
        key === "board" || key === right,
      );
    // A guest let aboard is no crew at a fire; anybody with a duty is (#3000).
    expect(
      w.harness.withReducerTx(guest.auth, (ctx) =>
        fireCrew(ctx, shipId, ctx.db.character.id.find(id)!),
      ),
      right,
    ).toBe(right !== "board");
  }
  expect(edit(SHIP_ROLES.Pilot)).toBe("");
  const seat = db.station.shipId.find(shipId);
  expect(
    run(guest.auth, (ctx) => {
      worldModule.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        localX: seat.localX,
        localY: seat.localY,
      });
    }),
  ).toBe("");
  w.stepWorldTicks(2);
  const enter = () =>
    run(guest.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.id,
        expectedStationRevision:
          ctx.db.constructionFlightBinding.shipId.find(shipId).revision,
        operationId: "pilot-guest",
      }),
    );
  expect(enter()).toBe("");
  expect(run(guest.auth, (ctx) => pilot(ctx, shipId, "guns"))).toMatch(
    /may not use the guns/,
  );
  expect(run(guest.auth, (ctx) => pilot(ctx, shipId, "mine"))).toMatch(
    /permission/,
  );
  expect(run(guest.auth, (ctx) => pilot(ctx, shipId, "cargo"))).toMatch(
    /permission/,
  );
  expect(run(guest.auth, (ctx) => pilot(ctx, shipId))).toBe("");
  // Actual reducers, with a live input connection and the right ship. A pilot
  // can steer but cannot spend a round, empty a hold or operate a machine.
  const denied = (name: string, invoke: (ctx: any) => unknown, why: RegExp) => {
    const result = run(guest.auth, invoke);
    expect(result, name).toMatch(why);
    expect(result, name).not.toMatch(/undefined|null|is not a function/i);
  };
  denied(
    "fire",
    (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId,
        mountId: "gun",
        operationId: "guest-fire",
        localHeading: 0,
      }),
    /may not use the guns/,
  );
  denied(
    "mine",
    (ctx) =>
      worldModule.startMiningRock(ctx, {
        shipId,
        rockId: "rock",
        veinIndex: undefined,
      }),
    /permission/,
  );
  denied(
    "drone",
    (ctx) =>
      worldModule.collectSalvageByDrone(ctx, { shipId, salvageId: "pile" }),
    /permission/,
  );
  denied(
    "cargo",
    (ctx) =>
      worldModule.placeCargoContainer(ctx, {
        shipId,
        deckId: ctx.db.constructionLocation.characterId.find(id).deckId,
        sizeClass: "cargo-crate-small",
        x: 0,
        y: 0,
        quarterTurns: 0,
        label: "Hold",
        expectedRevision: ctx.db.ship.id.find(shipId).revision,
        operationId: "guest-cargo",
      }),
    /cargo access denied/,
  );
  denied(
    "repair",
    (ctx) =>
      worldModule.repairShipVoxel(ctx, {
        shipId,
        deckIndex: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        amount: 0.5,
        expectedRevision: 1n,
        operationId: "guest-repair",
      }),
    /access required/,
  );
  denied(
    "repair drones",
    (ctx) => worldModule.sendRepairDrones(ctx, { shipId: "" }),
    /access required/,
  );
  const device = [...db.shipPowerDevice.by_ship.filter(shipId)][0];
  denied(
    "switch",
    (ctx) =>
      worldModule.setShipDeviceEnabled(ctx, {
        shipId,
        mountId: device.mountId,
        deviceId: device.id,
        enabled: !device.enabled,
        expectedRevision: device.revision,
      }),
    /crew|owner|access|aboard|within reach/i,
  );
  expect(db.shipPowerDevice.id.find(device.id).enabled).toBe(device.enabled);
  expect(edit(SHIP_ROLES.Guest)).toBe("");
  expect(db.station.shipId.find(shipId).occupantId).toBeUndefined();
  expect(enter()).not.toBe("");
  denied(
    "autopilot",
    (ctx) =>
      worldModule.startShipAutopilot(ctx, {
        sequence: 80n,
        goalX: 500,
        goalY: 500,
      }),
    /helm|pilot|station/i,
  );
  denied(
    "dock",
    (ctx) => worldModule.dockShipAutopilot(ctx, { sequence: 81n }),
    /helm|pilot|station/i,
  );
  denied(
    "jump",
    (ctx) =>
      worldModule.requestShipJumpDrive(ctx, {
        shipId,
        operationId: "guest-jump",
        targetSystemId: "away",
        targetX: 1,
        targetY: 1,
        targetName: "Away",
      }),
    /helm|pilot|station/i,
  );
  denied(
    "helm",
    (ctx) =>
      worldModule.setIntent(ctx, {
        sequence: 82n,
        throttle: 1,
        turn: 1,
        sprint: false,
        dx: 0,
        dy: 0,
      }),
    /helm|pilot|station/i,
  );
  expect(db.input.characterId.find(id)).toMatchObject({ turn: 0, throttle: 0 });
  const v = db.constructionPassengerVisit.characterId.find(id);
  expect(
    run(guest.auth, (ctx) =>
      worldModule.returnShipPassenger(ctx, {
        expectedVisitId: v.visitId,
        expectedRevision: v.revision,
        operationId: "return-guest",
      }),
    ),
  ).toBe("");
  expect([
    ...db.constructionPassengerGrant.by_ship.filter(shipId),
  ]).toHaveLength(0);
});

test("same first UUID and operation ID from different owners produce independent replayable invitations", () => {
  const w = createWorldTestContext(),
    db = w.harness.db as any;
  w.configureStarterPrefab();
  const first = w.connectDevPlayer("first"),
    second = w.connectDevPlayer("second"),
    visitor = w.connectDevPlayer("visitor");
  const one = w.enterPlayer(first, "First"),
    two = w.enterPlayer(second, "Second"),
    guest = w.enterPlayer(visitor, "Visitor");
  w.stepWorldTicks(2);
  for (const [user, shipId] of [
    [first, one.shipId],
    [second, two.shipId],
  ] as const) {
    for (let replay = 0; replay < 2; replay++) {
      w.harness.withReducerTx(user.auth, (ctx: any) => {
        let draw = 0;
        const simultaneous = new Proxy(ctx, {
          get: (context, key) =>
            key === "newUuidV4" ? () => `same-seed-${++draw}` : context[key],
        });
        worldModule.grantShipPassenger(simultaneous, {
          shipId,
          granteeId: guest.characterId,
          expectedInstanceRevision:
            ctx.db.constructionInstance.id.find(shipId).revision,
          expectedFlightRevision:
            ctx.db.constructionFlightBinding.shipId.find(shipId).revision,
          durationSeconds: 600,
          operationId: "same-op",
        });
      });
    }
    const receipt = db.constructionPassengerReceipt.id.find(
      JSON.stringify([user.identity.toHexString(), "same-op"]),
    );
    expect(db.constructionPassengerGrant.id.find(receipt.resultId).shipId).toBe(
      shipId,
    );
  }
  expect(
    [...db.constructionPassengerGrant.iter()].map((g) => g.id).sort(),
  ).toEqual(["same-seed-1", "same-seed-2"]);
});

function tripAboard(
  rights: number,
  endWithOwner: boolean,
  pin?: Parameters<typeof guestAboard>[0],
) {
  const party = guestAboard(pin);
  const { db, guest, owner, theirs, shipId, run } = party;
  const id = theirs.characterId,
    [original] = db.constructionPassengerGrant.by_grantee.filter(
      guest.identity,
    );
  expect(
    run(owner.auth, (ctx) =>
      worldModule.setShipRights(ctx, {
        shipId,
        granteeId: id,
        grantId: original.id,
        expectedRevision: original.revision,
        rights,
        oneVisit: true,
        endWithOwner,
        operationId: "trip",
      }),
    ),
  ).toBe("");
  return {
    ...party,
    id,
    pass: db.constructionPassengerGrant.id.find(original.id),
  };
}

test.each(["in flight", "after a jump", "when the old spot is occupied"])(
  "a guest can reload %s, with no stale helm",
  (scenario) => {
    const { db, w, owner, guest, shipId, run, mine, id, pass } = tripAboard(
      SHIP_ROLES.Pilot,
      true,
    );
    const seat = db.station.shipId.find(shipId);
    if (scenario === "in flight") {
      expect(
        run(guest.auth, (ctx) => {
          worldModule.claimInputControl(ctx, {});
          saveCharacter(ctx, {
            ...ctx.db.character.id.find(id),
            localX: seat.localX,
            localY: seat.localY,
          });
        }),
      ).toBe("");
      w.stepWorldTicks(2);
      expect(
        run(guest.auth, (ctx) =>
          worldModule.enterAuthoredPilot(ctx, {
            stationId: seat.id,
            expectedStationRevision:
              ctx.db.constructionFlightBinding.shipId.find(shipId).revision,
            operationId: "fly",
          }),
        ),
      ).toBe("");
      expect(db.station.shipId.find(shipId).occupantId).toBe(id);
      w.harness.withReducerTx(w.operatorAuth, (ctx) =>
        saveShipMotion(ctx.db, {
          ...ctx.db.shipWorldMotion.shipId.find(shipId)!,
          vx: 15,
        }),
      );
    }
    const deckId = db.constructionLocation.characterId.find(id).deckId;
    w.disconnectPlayer(guest);
    const { localX, localY } = db.character.id.find(id);
    expect(db.station.shipId.find(shipId).occupantId).not.toBe(id);
    expect(db.constructionPilotSeat.characterId.find(id)).toBeFalsy();
    expect(
      mayAboard(w.harness.viewContext(guest.auth), id, shipId, "fly"),
    ).toBe(false);
    w.disconnectPlayer(owner);
    w.advanceMicros(30_000_000n);
    w.stepWorldTicks(7);
    const back = w.reconnectDevPlayer(owner);
    w.enterPlayer(back, "Owner");
    w.advanceMicros(181_000_000n);
    w.stepWorldTicks(7);
    if (scenario === "after a jump")
      w.harness.withReducerTx(w.operatorAuth, (ctx) =>
        relocateShip(
          ctx as any,
          shipId,
          "away",
          { x: 100, y: 100, heading: 0 },
          0,
        ),
      );
    if (scenario === "when the old spot is occupied")
      expect(
        run(back.auth, (ctx) =>
          saveCharacter(ctx, {
            ...ctx.db.character.id.find(mine.characterId),
            localX,
            localY,
          }),
        ),
      ).toBe("");
    const again = w.reconnectDevPlayer(guest);
    w.enterPlayer(again, "Guest");
    expect(db.character.id.find(id)).toMatchObject({ shipId, connected: true });
    expect(db.constructionLocation.characterId.find(id).deckId).toBe(deckId);
    expect(db.constructionPassengerVisit.characterId.find(id).grantId).toBe(
      pass.id,
    );
    expect(db.constructionPilotSeat.characterId.find(id)).toBeFalsy();
    expect(
      mayAboard(w.harness.viewContext(again.auth), id, shipId, "fly"),
    ).toBe(true);
    if (scenario === "after a jump")
      expect(db.worldAdmission.characterId.find(id).systemId).toBe("away");
    if (scenario === "when the old spot is occupied")
      expect(db.character.id.find(id)).not.toMatchObject({ localX, localY });
    else expect(db.character.id.find(id)).toMatchObject({ localX, localY });
  },
);

test("a lost gunner connection frees the gun seat and leaves the gunner aboard", () => {
  const { db, w, guest, run, shipId, id } = tripAboard(
    SHIP_ROLES.Gunner,
    false,
    REGISTERED_PREFAB_PINS.find((p) => p.prefabId === "fed.l.bastion-plan")!,
  );
  expect(
    run(guest.auth, (ctx) => {
      worldModule.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        localX: -8.6,
        localY: -2.58,
      });
    }),
  ).toBe("");
  w.stepWorldTicks(2);
  const objectId = shipId + ":seat:prefab:mount:bunk-4:edge-1";
  expect(
    run(guest.auth, (ctx) =>
      worldModule.interactObject(ctx, {
        objectId,
        action: "sit",
        expectedRevision: 1n,
        operationId: "guns-seat",
      }),
    ),
  ).toBe("");
  expect(db.couchSeat.characterId.find(id).objectId).toBe(objectId);
  w.disconnectPlayer(guest);
  expect(db.couchSeat.characterId.find(id)).toBeFalsy();
  const again = w.reconnectDevPlayer(guest);
  w.enterPlayer(again, "Guest");
  expect(db.character.id.find(id).shipId).toBe(shipId);
  expect(db.couchSeat.characterId.find(id)).toBeFalsy();
  expect(mayAboard(w.harness.viewContext(again.auth), id, shipId, "guns")).toBe(
    true,
  );
});

test.each([false, true])(
  "last owner sign-out respects the visit setting endWithOwner=%s",
  (endWithOwner) => {
    const { db, w, owner, guest, shipId, theirs, run, id, pass } = tripAboard(
      SHIP_ROLES.Pilot,
      endWithOwner,
    );
    const canFly = () =>
      mayAboard(w.harness.viewContext(guest.auth), id, shipId, "fly");
    expect(canFly()).toBe(true);
    expect(run(owner.auth, (ctx) => worldModule.signOutGame(ctx, {}))).toBe("");
    expect(canFly()).toBe(!endWithOwner);
    expect(!!db.constructionPassengerGrant.id.find(pass.id)).toBe(
      !endWithOwner,
    );
    expect(db.character.id.find(id).shipId).toBe(
      endWithOwner ? theirs.shipId : shipId,
    );
  },
);
test("cargo sales are a separate decision for every preset", () => {
  for (const role of Object.values(SHIP_ROLES))
    expect(role & SHIP_RIGHT.sell).toBe(0);
});
test.each(["revoke", "owner signs out", "the pass expires while away"])(
  "after a jump the guest has a visible, walkable return immediately when %s",
  (action) => {
    const { db, w, guest, owner, shipId, theirs, run, id, pass } = tripAboard(
      SHIP_ROLES.Crew,
      action !== "revoke",
    );
    const home = theirs.shipId;
    const jump = (id: string, system: string) =>
      w.harness.withReducerTx(w.operatorAuth, (ctx) =>
        relocateShip(ctx as any, id, system, { x: 100, y: 100, heading: 0 }, 0),
      );
    jump(shipId, "away");
    expect(db.worldAdmission.characterId.find(id).systemId).toBe("away");
    expect(
      mayAboard(w.harness.viewContext(guest.auth), id, shipId, "machines"),
    ).toBe(true);
    // The return ticket identifies the guest's ship, never a stale system.
    if (action === "revoke") jump(home, "new-home");
    let user = guest;
    if (action === "revoke")
      expect(
        run(owner.auth, (ctx) =>
          worldModule.revokeShipPassenger(ctx, {
            grantId: pass.id,
            expectedRevision: pass.revision,
            operationId: "end-trip",
          }),
        ),
      ).toBe("");
    else if (action === "owner signs out")
      expect(run(owner.auth, (ctx) => worldModule.signOutGame(ctx, {}))).toBe(
        "",
      );
    else {
      w.disconnectPlayer(guest);
      w.disconnectPlayer(owner);
      w.advanceMicros(181_000_000n);
      // Neither the next expiry sweep nor a late owner login may decide this.
      w.reconnectDevPlayer(owner);
      user = w.reconnectDevPlayer(guest);
      w.enterPlayer(user, "Guest");
    }
    expect(db.constructionPassengerVisit.characterId.find(id)).toBeFalsy();
    expect(db.constructionPassengerGrant.id.find(pass.id)).toBeFalsy();
    expect(db.character.id.find(id)).toMatchObject({
      connected: true,
      shipId: home,
    });
    expect(db.worldAdmission.characterId.find(id)).toMatchObject({
      shipId: home,
      systemId: db.shipWorldMotion.shipId.find(home).systemId,
    });
    const deck = db.constructionLocation.characterId.find(id).deckId;
    expect(
      ownedGameShipAccess(w.harness.viewContext(user.auth), home, deck),
    ).toMatchObject({ walkDeck: true, readInterior: true });
  },
);

test("only a gunner sees live shields aboard a shielded ship, with no generator timing", () => {
  const { db, w, guest, owner, theirs, run, shipId } =
    guestAboard(FED_BASTION_PIN);
  w.stepShipPowerTicks(4);
  const id = theirs.characterId;
  const edit = (rights: number) => {
    const [g] = db.constructionPassengerGrant.by_grantee.filter(guest.identity);
    return run(owner.auth, (ctx) =>
      worldModule.setShipRights(ctx, {
        shipId,
        granteeId: id,
        grantId: g.id,
        expectedRevision: g.revision,
        rights,
        oneVisit: true,
        endWithOwner: false,
        operationId: "gunner-" + rights,
      }),
    );
  };
  const shields = () =>
    worldModule.ownShipShields(w.harness.viewContext(guest.auth));
  expect(edit(SHIP_ROLES.Gunner)).toBe("");
  expect(shields().length).toBeGreaterThan(0);
  expect(
    shields().every((r) => r.shipId === shipId && r.rechargeAtMicros === 0n),
  ).toBe(true);
  expect(edit(SHIP_ROLES.Pilot)).toBe("");
  expect(shields()).toEqual([]);
});

test("a guest can borrow only a holder bottle during a fire and the same cylinder goes home on departure", () => {
  const { w, guest, db, shipId, theirs, run } = guestAboard();
  const id = theirs.characterId;
  const box = [...db.instanceInventoryBinding.by_instance.filter(shipId)].find(
    (b) => b.placedObjectId.endsWith(":helm/extinguisher-holder"),
  );
  const home = box.containerId,
    bottle = [...db.inventoryItem.by_container.filter(home)][0].id;
  const { accessX: x, accessY: y } =
    db.inventoryContainerScope.containerId.find(home);
  const view = () => w.harness.viewContext(guest.auth);
  const available = () =>
    [...worldModule.ownReachableCargoContainers(view())].map((b) => b.id);
  const take = (operationId: string) =>
    run(guest.auth, (ctx) =>
      worldModule.equipScopedCargoItem(ctx, {
        operationId,
        itemId: bottle,
        sourceContainerId: home,
        expectedSourceRevision:
          ctx.db.inventoryContainerScope.containerId.find(home).revision,
        expectedCharacterRevision:
          ctx.db.inventoryState.characterId.find(id).revision,
        expectedItemRevision:
          ctx.db.inventoryItemMembership.itemId.find(bottle).revision,
      }),
    );
  expect(
    run(guest.auth, (ctx) => {
      worldModule.claimInputControl(ctx, {});
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id),
        localX: x,
        localY: y,
      });
    }),
  ).toBe("");
  expect(available()).toEqual([]);
  expect(take("no-fire")).toMatch(/grant|access/i);
  const light = () =>
    expect(
      run(w.operatorAuth, (ctx) => {
        if (!igniteAt(ctx, shipId, x, y)) throw Error("No fire");
      }),
    ).toBe("");
  light();
  expect(available()).toEqual([home]);
  expect(take("borrow")).toBe("");
  expect(
    run(guest.auth, (ctx) =>
      worldModule.sprayExtinguisher(ctx, {
        itemId: bottle,
        expectedRevision: 0n,
        aimAngle: 0,
      }),
    ),
  ).toBe("");
  const charge = db.weaponEnergy.itemId.find(bottle).energy;
  expect(charge).toBeLessThan(1);
  const fire = [...db.roomFire.by_ship.filter(shipId)][0];
  expect(run(w.operatorAuth, (ctx) => ctx.db.roomFire.id.delete(fire.id))).toBe(
    "",
  );
  expect(available()).toEqual([home]);
  const membership = db.inventoryItemMembership.itemId.find(bottle);
  expect(
    run(guest.auth, (ctx) =>
      worldModule.transferScopedCargoItem(ctx, {
        operationId: "put-back",
        itemId: bottle,
        sourceContainerId: membership.rootContainerId,
        expectedSourceRevision: ctx.db.inventoryContainerScope.containerId.find(
          membership.rootContainerId,
        ).revision,
        destinationContainerId: home,
        expectedDestinationRevision:
          ctx.db.inventoryContainerScope.containerId.find(home).revision,
        expectedItemRevision: membership.revision,
        expectedCharacterRevision:
          ctx.db.inventoryState.characterId.find(id).revision,
        x: 0,
        y: 0,
        rotated: false,
      }),
    ),
  ).toBe("");
  expect(available()).toEqual([]);
  light();
  expect(take("borrow-again")).toBe("");
  const visit = db.constructionPassengerVisit.characterId.find(id);
  expect(
    run(guest.auth, (ctx) =>
      worldModule.returnShipPassenger(ctx, {
        expectedVisitId: visit.visitId,
        expectedRevision: visit.revision,
        operationId: "leave",
      }),
    ),
  ).toBe("");
  expect(db.inventoryItem.id.find(bottle)).toMatchObject({
    containerId: home,
    characterId: "",
    equipmentSlot: "",
  });
  expect(db.weaponEnergy.itemId.find(bottle).energy).toBe(charge);
  expect(db.itemBinding.itemId.find(bottle)).toBeFalsy();
}, 120000);
