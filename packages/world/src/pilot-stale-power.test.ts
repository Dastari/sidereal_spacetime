/**
 * #783: When a world step is late (>100 ms past the last power solve), a seated
 * pilot with a valid input lease must receive `STALE_SHIP_POWER_ERROR` from
 * every `pilot()`-gated helm command rather than `"Current pilot control required"`.
 */
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { expect, test } from "vitest";
import { canRecordConstructionPilot } from "./construction-pilot-authority";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import {
  LATE_COMMAND_ERROR,
  STALE_SHIP_POWER_ERROR,
} from "./pilot-intent-guard";
import { FED_WREN_PIN, FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { wakeShipPower } from "./ship-rest";
import { moorShip } from "./station-docking";
import { Timestamp } from "spacetimedb";

test("all pilot() helm commands report stale power instead of lost pilot control when a world step is late (#783)", () => {
  const w = createWorldTestContext({ rngSeed: 78_301 });
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("late-step-pilot");
  const me = w.enterPlayer(session, "Helm");
  const shipId = me.shipId;
  const db = w.harness.db as any;

  const call = (auth: TestSession["auth"], act: (ctx: any) => void) => {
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

  expect(
    call(session.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
  ).toBe("");
  w.stepWorldTicks(2);

  // Move character to the helm approach pose and sit down.
  const { doc, catalog } = shipPrefabBinding(db, shipId)!;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.character.id.update({
        ...ctx.db.character.id.find(me.characterId)!,
        localX,
        localY,
      }),
    ),
  ).toBe("");
  w.stepWorldTicks(2);

  const [seat] = (
    worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
  )(w.harness.viewContext(session.auth));
  expect(
    call(session.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: "seat-enter-783",
      }),
    ),
  ).toBe("");
  w.stepWorldTicks(4);

  // Confirm power is fresh and firing works before the late step.
  expect(
    call(session.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId,
        mountId: "turret",
        localHeading: 0,
        operationId: "fresh-shot-1",
      }),
    ),
  ).toBe("");

  // Every change of the controls asks this check. The step already read the ship plan.
  let read = 0;
  const counting = (act: (ctx: any) => void) => (ctx: any) => {
    const { constructionInstance } = ctx.db,
      find = (id: string) => (read++, constructionInstance.id.find(id)),
      db = Object.create(ctx.db, {
        constructionInstance: { value: { id: { find } } },
      });
    act(
      new Proxy(ctx, {
        get: (target, key) => (key === "db" ? db : target[key]),
      }),
    );
  };
  expect(
    call(
      session.auth,
      counting((ctx) =>
        expect(canRecordConstructionPilot(ctx, me.characterId)).toBe(true),
      ),
    ),
  ).toBe("");
  expect(read).toBe(0);

  // Even unchanged controls require a live solve.
  let sequence = 0n;
  const steer = (throttle: number) =>
    call(
      session.auth,
      counting((ctx) =>
        worldModule.setIntent(ctx, {
          ...{ sequence: ++sequence, throttle },
          ...{ turn: 0, dx: 0, dy: 0, sprint: false },
        }),
      ),
    );
  expect(steer(0.5)).toBe("");
  w.stepWorldTicks(1);
  read = 0;
  expect(steer(0.5)).toBe("");
  expect(read).toBe(0);
  const held = db.input.characterId.find(me.characterId);
  w.advanceMicros(120_000n);
  expect(steer(0.5)).toBe(STALE_SHIP_POWER_ERROR);
  expect(steer(0.6)).toBe(STALE_SHIP_POWER_ERROR);
  w.advanceMicros(350_000n);
  expect(steer(0.5)).toBe(STALE_SHIP_POWER_ERROR);
  expect(db.input.characterId.find(me.characterId)).toEqual(held);
  expect(steer(0)).toBe("");
  expect(steer(0.5)).toBe(STALE_SHIP_POWER_ERROR);
  expect(db.input.characterId.find(me.characterId).throttle).toBe(0);
  w.stepWorldTicks(2);
  expect(steer(0)).toBe("");
  w.stepWorldTicks(1);

  // Simulate a late world step: advance wall clock 120 ms without running stepWorld.
  w.advanceMicros(120_000n);

  // Every pilot()-gated helm command must report STALE_SHIP_POWER_ERROR,
  // never "Current pilot control required".
  expect(
    call(session.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId,
        mountId: "turret",
        localHeading: 0,
        operationId: "late-shot-1",
      }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.launchShipMissile(ctx, {
        shipId,
        mountId: "turret",
        variant: "standard",
        payload: "he",
        targetShipId: "",
        localHeading: 0,
        operationId: "late-missile-1",
      }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.setShipDefense(ctx, { shipId, enabled: true }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.setMissileLock(ctx, {
        shipId,
        variant: "seeker",
        targetShipId: "",
        operationId: "late-lock-1",
      }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.setShipFireMode(ctx, {
        shipId,
        mountId: "turret",
        mode: "salvo",
        operationId: "late-mode-1",
      }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.rearmShip(ctx, {
        shipId,
        stationId: "station-0",
        source: "station",
        bank: "all",
        expectedPrice: 0,
        operationId: "late-rearm-1",
      }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  expect(
    call(session.auth, (ctx) =>
      worldModule.setRunningDark(ctx, { shipId, enabled: true }),
    ),
  ).toBe(STALE_SHIP_POWER_ERROR);

  // Once the next world steps arrive, power is fresh and the gun cooldown clears.
  w.stepWorldTicks(8);
  expect(
    call(session.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId,
        mountId: "turret",
        localHeading: 0,
        operationId: "recovered-shot-1",
      }),
    ),
  ).toBe("");

  // If the pilot actually loses their input lease while power is also stale,
  // authority loss outranks stale power (never classified as transient stale power).
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.inputControl.characterId.delete(me.characterId),
    ),
  ).toBe("");
  w.advanceMicros(120_000n);
  expect(
    call(session.auth, (ctx) =>
      worldModule.fireShipMountAt(ctx, {
        shipId,
        mountId: "turret",
        localHeading: 0,
        operationId: "lost-lease-shot-1",
      }),
    ),
  ).toBe("Current pilot control required");
}, 120_000);

test("station docking and departure distinguish server-behind power from offline computers (#3246)", () => {
  const w = createWorldTestContext({ rngSeed: 32_461 });
  w.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const session = w.connectDevPlayer("dock-stale-pilot");
  const me = w.enterPlayer(session, "DockPilot");
  const { shipId, characterId } = me;
  const db = w.harness.db as any;

  const call = (
    auth: TestSession["auth"],
    act: (ctx: any) => void,
    atMicros?: bigint,
  ) => {
    let refusal = "";
    try {
      w.harness.withReducerTx(auth, (ctx) => {
        const callCtx =
          atMicros === undefined
            ? ctx
            : new Proxy(ctx, {
                get(target, key) {
                  if (key === "timestamp") return new Timestamp(atMicros);
                  const value = Reflect.get(target, key, target);
                  return typeof value === "function"
                    ? value.bind(target)
                    : value;
                },
              });
        try {
          act(callCtx);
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

  expect(
    call(session.auth, (ctx) => worldModule.claimInputControl(ctx, {})),
  ).toBe("");
  w.stepWorldTicks(2);

  // Place Keystone beside the ship and seat the pilot on fresh power.
  const motion = db.shipWorldMotion.shipId.find(shipId)!;
  expect(
    call(w.operatorAuth, (ctx) =>
      worldModule.operatorPlaceStation(ctx, {
        operationId: "place-keystone-3246",
        stationId: "keystone-3246",
        planId: "keystone",
        planRevision: 3,
        systemId: motion.systemId,
        name: "Keystone",
        factionId: "federation",
        x: motion.x + 120,
        y: motion.y,
        heading: 0,
        stage: "public",
      }),
    ),
  ).toBe("");

  const { doc, catalog } = shipPrefabBinding(db, shipId)!;
  const [localX, localY] = prefabPilotPose(
    prefabFlightModel(doc, catalog).station!,
  ).approach;
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.character.id.update({
        ...ctx.db.character.id.find(characterId)!,
        localX,
        localY,
      }),
    ),
  ).toBe("");
  w.stepWorldTicks(2);

  const [seat] = (
    worldModule.ownAuthoredFlights as unknown as (ctx: object) => any[]
  )(w.harness.viewContext(session.auth));
  expect(
    call(session.auth, (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: seat.stationId,
        expectedStationRevision: seat.stationRevision,
        operationId: "seat-enter-3246",
      }),
    ),
  ).toBe("");
  w.stepWorldTicks(2);

  const requestBerth = (op: string, atMicros?: bigint) =>
    call(
      session.auth,
      (ctx) =>
        worldModule.requestStationBerth(ctx, {
          stationId: "keystone-3246",
          berthId: "P1",
          operationId: op,
        }),
      atMicros,
    );

  // 1. World step lags >100 ms: still refused, classified as transient stale power.
  w.advanceMicros(120_000n);
  expect(requestBerth("stale-berth-1")).toBe(STALE_SHIP_POWER_ERROR);
  expect(db.stationBerthClaim.shipId.find(shipId)).toBeFalsy();

  // 2. Command enqueued >300 ms before the last committed world step: classified as late-command.
  w.stepWorldTicks(1);
  const lastStep = db.shipPowerClock.id.find(0)!.solvedMicros;
  expect(requestBerth("late-berth-1", lastStep - 350_000n)).toBe(
    LATE_COMMAND_ERROR,
  );
  expect(db.stationBerthClaim.shipId.find(shipId)).toBeFalsy();

  // 3. Genuine offline/invalid states must STILL return "Docking requires a working ship computer".
  const coreMountId = doc.mounts.find((m) =>
    m.component.startsWith("computer-core."),
  )!.id;
  const disruptKey = `${shipId}|${coreMountId}`;
  expect(
    call(w.operatorAuth, (ctx) => {
      ctx.db.shipDisruption.insert({
        key: disruptKey,
        shipId,
        mountId: coreMountId,
        untilMicros: ctx.timestamp.microsSinceUnixEpoch + 10_000_000n,
      });
      wakeShipPower(ctx.db, shipId);
    }),
  ).toBe("");
  w.stepWorldTicks(1);
  w.advanceMicros(120_000n);
  expect(requestBerth("emp-berth-1")).toBe(
    "Docking requires a working ship computer",
  );
  expect(
    call(w.operatorAuth, (ctx) => {
      ctx.db.shipDisruption.key.delete(disruptKey);
      wakeShipPower(ctx.db, shipId);
    }),
  ).toBe("");
  w.stepWorldTicks(1);

  // Dirty systems (recalculating) must still return offline computer, never stale power.
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.shipSystemsDirty.insert({
        shipId,
        reason: "refit",
        revision: ctx.timestamp.microsSinceUnixEpoch,
      }),
    ),
  ).toBe("");
  w.advanceMicros(120_000n);
  expect(requestBerth("dirty-berth-1")).toBe(
    "Docking requires a working ship computer",
  );
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.shipSystemsDirty.shipId.delete(shipId),
    ),
  ).toBe("");
  w.stepWorldTicks(1);

  // Inactive flight binding must still return offline computer even when power is stale.
  const priorBinding = db.constructionFlightBinding.shipId.find(shipId)!;
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.constructionFlightBinding.shipId.update({
        ...priorBinding,
        lifecycle: "revoked",
      }),
    ),
  ).toBe("");
  w.advanceMicros(120_000n);
  expect(requestBerth("inactive-berth-1")).toBe(
    "Docking requires a working ship computer",
  );
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.constructionFlightBinding.shipId.update(priorBinding),
    ),
  ).toBe("");
  w.stepWorldTicks(1);

  // Fresh power succeeds.
  expect(requestBerth("fresh-berth-1")).toBe("");
  expect(db.stationBerthClaim.shipId.find(shipId)?.phase).toBe("assigned");

  // 4. Moor at the berth and test leaveStationBerth under stale, late-command, and offline computer.
  expect(
    call(w.operatorAuth, (ctx) => {
      const host = ctx.db.stationPlanHost.stationId.find("keystone-3246")!;
      expect(moorShip(ctx, host, shipId, characterId)).toBeTruthy();
    }),
  ).toBe("");
  w.stepWorldTicks(1);

  const leaveBerth = (op: string, atMicros?: bigint) =>
    call(
      session.auth,
      (ctx) => worldModule.leaveStationBerth(ctx, { operationId: op }),
      atMicros,
    );

  w.advanceMicros(120_000n);
  expect(leaveBerth("stale-leave-1")).toBe(STALE_SHIP_POWER_ERROR);
  expect(db.stationBerthClaim.shipId.find(shipId)?.phase).toBe("docked");

  w.stepWorldTicks(1);
  const leaveLastStep = db.shipPowerClock.id.find(0)!.solvedMicros;
  expect(leaveBerth("late-leave-1", leaveLastStep - 350_000n)).toBe(
    LATE_COMMAND_ERROR,
  );
  expect(db.stationBerthClaim.shipId.find(shipId)?.phase).toBe("docked");

  // EMP-disrupted core still refuses departure with the genuine offline computer message.
  expect(
    call(w.operatorAuth, (ctx) => {
      ctx.db.shipDisruption.insert({
        key: disruptKey,
        shipId,
        mountId: coreMountId,
        untilMicros: ctx.timestamp.microsSinceUnixEpoch + 10_000_000n,
      });
      wakeShipPower(ctx.db, shipId);
    }),
  ).toBe("");
  w.stepWorldTicks(1);
  w.advanceMicros(120_000n);
  expect(leaveBerth("emp-leave-1")).toBe(
    "Departure requires a working ship computer",
  );
  expect(
    call(w.operatorAuth, (ctx) => {
      ctx.db.shipDisruption.key.delete(disruptKey);
      wakeShipPower(ctx.db, shipId);
    }),
  ).toBe("");
  w.stepWorldTicks(1);

  // Lost input lease outranks stale power (never classified as transient stale power).
  const savedLease = db.inputControl.characterId.find(characterId)!;
  expect(
    call(w.operatorAuth, (ctx) =>
      ctx.db.inputControl.characterId.delete(characterId),
    ),
  ).toBe("");
  w.advanceMicros(120_000n);
  expect(leaveBerth("lost-lease-leave-1")).toBe("Take the pilot seat first");
  expect(
    call(w.operatorAuth, (ctx) => ctx.db.inputControl.insert(savedLease)),
  ).toBe("");
  w.stepWorldTicks(1);

  // Fresh power departs cleanly.
  expect(leaveBerth("fresh-leave-1")).toBe("");
  expect(db.stationBerthClaim.shipId.find(shipId)?.phase).toBe("releasing");
}, 120_000);
