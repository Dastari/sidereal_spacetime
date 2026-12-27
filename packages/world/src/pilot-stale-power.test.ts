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
import { STALE_SHIP_POWER_ERROR } from "./pilot-intent-guard";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";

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

  // A ship can miss several physics turns while the fleet still solves its
  // power. Only an identical, live command may use the heartbeat path.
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
  w.advanceMicros(120_000n);
  expect(steer(0.5)).toBe("");
  expect(steer(0.6)).toBe(STALE_SHIP_POWER_ERROR);
  w.advanceMicros(100_000n);
  expect(steer(0.5)).toBe("");
  expect(db.input.characterId.find(me.characterId).sequence).toBe(sequence);
  // The fleet solved power 120 ms ago, but this ship last flew 220 ms ago.
  // Reproduce a skipped physics turn without creating another 60 ships.
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const clock = ctx.db.worldStep.id.find(0)!;
    ctx.db.worldStep.id.update({ ...clock, last: clock.last + 100_000n });
  });
  read = 0;
  expect(steer(0.5)).toBe("");
  expect(read).toBe(0);
  expect(steer(0.6)).toBe(STALE_SHIP_POWER_ERROR);
  expect(db.input.characterId.find(me.characterId).throttle).toBe(0.5);
  // The previous packet expired. A new sequence for the same held axes
  // may queue for the next solve, but a replay cannot extend that packet.
  w.advanceMicros(350_000n);
  expect(steer(0.5)).toBe("");
  const held = db.input.characterId.find(me.characterId);
  expect(held.sequence).toBe(sequence);
  w.advanceMicros(30_000n);
  sequence--;
  expect(steer(0.5)).toBe("");
  expect(db.input.characterId.find(me.characterId)).toEqual(held);
  expect(steer(0.6)).toBe(STALE_SHIP_POWER_ERROR);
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
