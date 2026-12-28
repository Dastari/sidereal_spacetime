import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { FED_BASTION_PIN } from "./prefab-ship-pins";

function insertMissile(
  db: any,
  overrides: Partial<{
    id: string;
    shipId: string;
    targetShipId: string;
    systemId: string;
    x: number;
    y: number;
  }>,
) {
  db.shipMissileFlight.insert({
    id: overrides.id ?? "missile-1",
    shipId: overrides.shipId ?? "attacker-ship",
    mountId: "mount-missile-1",
    sequence: 1n,
    systemId: overrides.systemId ?? "sol",
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    payload: "he",
    component: "missile-pod.sm",
    variant: "standard",
    vx: 10,
    vy: 0,
    launchedMicros: 1_000_000n,
    updatedMicros: 1_000_000n,
    targetShipId: overrides.targetShipId ?? "",
    damage: 40,
    radiusM: 4,
    travelM: 0,
    rangeM: 2000,
    area: "",
  });
}

test("own_incoming_missiles warns only crew aboard the targeted ship within detection range and never leaks to others", () => {
  const world = createWorldTestContext({ rngSeed: 70_101 });
  world.configureStarterPrefab(FED_BASTION_PIN);
  const targetSession = world.connectDevPlayer("incoming-target");
  const target = world.enterPlayer(targetSession, "Target Pilot");
  const guestSession = world.connectDevPlayer("incoming-guest");
  const guest = world.enterPlayer(guestSession, "Target Crew");
  const attackerSession = world.connectDevPlayer("incoming-attacker");
  const attacker = world.enterPlayer(attackerSession, "Attacker");
  const strangerSession = world.connectDevPlayer("incoming-stranger");
  const stranger = world.enterPlayer(strangerSession, "Bystander");

  // Grant passenger access and board guest onto target's ship.
  const db = world.harness.db as any;
  const instance = db.constructionInstance.id.find(target.shipId)!;
  world.harness.withReducerTx(targetSession.auth, (ctx) => {
    worldModule.grantShipPassenger(ctx, {
      shipId: target.shipId,
      granteeId: guest.characterId,
      expectedInstanceRevision: instance.revision,
      expectedFlightRevision: ctx.db.constructionFlightBinding.shipId.find(
        target.shipId,
      )!.revision,
      durationSeconds: 3600,
      operationId: "grant-guest-incoming",
    });
  });
  const grant = [
    ...db.constructionPassengerGrant.by_grantee.filter(guestSession.identity),
  ][0]!;
  const guestLoc = db.constructionLocation.characterId.find(guest.characterId)!;
  const targetMotion = shipMotionOf<ShipMotionRow>(db, target.shipId)!;
  world.harness.withReducerTx(guestSession.auth, (ctx) => {
    worldModule.boardShipPassenger(ctx, {
      grantId: grant.id,
      expectedGrantRevision: grant.revision,
      expectedVisitId: guestLoc.visitId,
      expectedLocationRevision: guestLoc.revision,
      expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
        guest.characterId,
      )!.revision,
      operationId: "board-guest-incoming",
    });
  });

  const viewFor = (auth: typeof targetSession.auth) =>
    worldModule.ownIncomingMissiles(world.harness.viewContext(auth));

  // Baseline: no missiles in flight -> everyone sees [].
  expect(viewFor(targetSession.auth)).toEqual([]);
  expect(viewFor(guestSession.auth)).toEqual([]);
  expect(viewFor(attackerSession.auth)).toEqual([]);
  expect(viewFor(strangerSession.auth)).toEqual([]);

  // Insert 2 guided missiles within discovery range, 1 out of range, 1 unguided, 1 in another system.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    insertMissile(ctx.db, {
      id: "m-near-1",
      shipId: attacker.shipId,
      targetShipId: target.shipId,
      systemId: targetMotion.systemId,
      x: targetMotion.x + 120,
      y: targetMotion.y,
    });
    insertMissile(ctx.db, {
      id: "m-near-2",
      shipId: attacker.shipId,
      targetShipId: target.shipId,
      systemId: targetMotion.systemId,
      x: targetMotion.x,
      y: targetMotion.y - 300,
    });
    insertMissile(ctx.db, {
      id: "m-far",
      shipId: attacker.shipId,
      targetShipId: target.shipId,
      systemId: targetMotion.systemId,
      x: targetMotion.x + SPACE_DISCOVERY_RADIUS_METERS + 50,
      y: targetMotion.y,
    });
    insertMissile(ctx.db, {
      id: "m-unguided",
      shipId: attacker.shipId,
      targetShipId: "",
      systemId: targetMotion.systemId,
      x: targetMotion.x + 20,
      y: targetMotion.y,
    });
    insertMissile(ctx.db, {
      id: "m-other-sys",
      shipId: attacker.shipId,
      targetShipId: target.shipId,
      systemId: "other-system",
      x: targetMotion.x + 10,
      y: targetMotion.y,
    });
  });

  // Both pilot and aboard passenger see exactly the 2 in-range guided missiles targeting their ship.
  expect(viewFor(targetSession.auth)).toEqual([
    { shipId: target.shipId, count: 2 },
  ]);
  expect(viewFor(guestSession.auth)).toEqual([
    { shipId: target.shipId, count: 2 },
  ]);
  // Attacker and bystander never see who is being targeted.
  expect(viewFor(attackerSession.auth)).toEqual([]);
  expect(viewFor(strangerSession.auth)).toEqual([]);

  // Crew in EVA or visiting a station do not receive ship-board missile alarms.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.evaBody.insert({
      characterId: target.characterId,
      owner: targetSession.identity,
      systemId: targetMotion.systemId,
      cellX: targetMotion.cellX,
      cellY: targetMotion.cellY,
      phase: "free",
      x: targetMotion.x + 5,
      y: targetMotion.y,
      vx: 0,
      vy: 0,
      heading: 0,
      anchorShipId: "",
      localX: 0,
      localY: 0,
      localHeading: 0,
      refShipId: target.shipId,
      refVx: 0,
      refVy: 0,
      forward: 0,
      strafe: 0,
      turn: 0,
      walking: false,
      exitShipId: target.shipId,
      visitId: "eva-visit",
      deckId: "deck-1",
      returnEndsMicros: 0n,
      serverTick: 1n,
      revision: 1n,
    });
  });
  expect(viewFor(targetSession.auth)).toEqual([]);
  expect(viewFor(guestSession.auth)).toEqual([
    { shipId: target.shipId, count: 2 },
  ]);

  // Once the missiles detonate/disappear, the warning clears immediately.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.evaBody.characterId.delete(target.characterId);
    ctx.db.shipMissileFlight.id.delete("m-near-1");
    ctx.db.shipMissileFlight.id.delete("m-near-2");
  });
  expect(viewFor(targetSession.auth)).toEqual([]);
  expect(viewFor(guestSession.auth)).toEqual([]);
});

test("own_incoming_missiles reads neither shipMotion nor shipWorldMotion when no missile targets the ship", () => {
  const world = createWorldTestContext({ rngSeed: 70_102 });
  world.configureStarterPrefab(FED_BASTION_PIN);
  const pilotSession = world.connectDevPlayer("incoming-idle-pilot");
  const pilot = world.enterPlayer(pilotSession, "Idle Pilot");
  const otherSession = world.connectDevPlayer("incoming-other-pilot");
  const other = world.enterPlayer(otherSession, "Targeted Pilot");

  // Even when another ship has a missile flying at it, the untargeted ship's view must not touch motion tables.
  const otherMotion = shipMotionOf<ShipMotionRow>(
    world.harness.db as any,
    other.shipId,
  )!;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    insertMissile(ctx.db, {
      id: "m-other-target",
      shipId: pilot.shipId,
      targetShipId: other.shipId,
      systemId: otherMotion.systemId,
      x: otherMotion.x + 100,
      y: otherMotion.y,
    });
  });

  const ctx = world.harness.viewContext(pilotSession.auth);
  let motionReads = 0;
  const watchTable = (table: any) =>
    new Proxy(table, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (prop === "iter" || prop === "count")
          return (...args: unknown[]) => {
            motionReads++;
            return value.apply(target, args);
          };
        if (value && typeof value === "object")
          return new Proxy(value, {
            get(indexTarget, indexProp, indexReceiver) {
              const fn = Reflect.get(indexTarget, indexProp, indexReceiver);
              if (indexProp === "find" || indexProp === "filter")
                return (...args: unknown[]) => {
                  motionReads++;
                  return fn.apply(indexTarget, args);
                };
              return fn;
            },
          });
        return value;
      },
    });
  const guardedDb = new Proxy(ctx.db as Record<string, unknown>, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if ((prop === "shipMotion" || prop === "shipWorldMotion") && value)
        return watchTable(value);
      return value;
    },
  });
  expect(
    worldModule.ownIncomingMissiles({ ...ctx, db: guardedDb as typeof ctx.db }),
  ).toEqual([]);
  expect(motionReads).toBe(0);

  // Confirm the actually targeted ship still receives its warning.
  expect(
    worldModule.ownIncomingMissiles(
      world.harness.viewContext(otherSession.auth),
    ),
  ).toEqual([{ shipId: other.shipId, count: 1 }]);
});
