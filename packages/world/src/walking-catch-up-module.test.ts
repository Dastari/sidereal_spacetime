import { describe, expect, test, vi } from "vitest";
import * as characterPlace from "./character-place";
import * as inputControl from "./input-control";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  FED_BASTION_PIN,
  FED_SHUTTLE_PIN,
  FED_WREN_PLAN_PIN,
} from "./prefab-ship-pins";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import {
  logicDeviceState,
  openExteriorDoors,
  shipPrefabBinding,
} from "./ship-logic";

const WALK_STEP_M = 4.8 * 0.05;
type Move = { dx?: number; dy?: number; sprint?: boolean };

function aboardBastion(
  pin?:
    | typeof FED_BASTION_PIN
    | typeof FED_SHUTTLE_PIN
    | typeof FED_WREN_PLAN_PIN
    | null,
) {
  const world = createWorldTestContext();
  if (pin === null) world.configureStarterPrefab();
  else world.configureStarterPrefab(pin ?? FED_BASTION_PIN);
  let session = world.connectDevPlayer("walker");
  const { characterId, shipId } = world.enterPlayer(session, "Walker");
  const { harness } = world,
    { db } = harness;
  let sequence = 0n;
  const claim = () =>
    harness.withReducerTx(session.auth, (ctx) =>
      worldModule.claimInputControl(ctx, {}),
    );
  const actor = () => db.character.id.find(characterId)!;
  const at = () => [actor().localX, actor().localY] as const;
  const send = (move: Move, seq = ++sequence) =>
    harness.withReducerTx(session.auth, (ctx) =>
      worldModule.setIntent(ctx, {
        sequence: seq,
        throttle: 0,
        turn: 0,
        dx: 0,
        dy: 0,
        sprint: false,
        ...move,
      }),
    );
  const place = (localX: number, localY: number) =>
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.character.id.update({
        ...ctx.db.character.id.find(characterId)!,
        localX,
        localY,
      });
    });
  claim();
  world.stepWorldTicks(2);
  return {
    world,
    db,
    characterId,
    shipId,
    auth: () => session.auth,
    actor,
    at,
    send,
    place,
    /** Any action of the player besides walking. */
    act: () =>
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.setCrouch(ctx, { crouched: false }),
      ),
    /** Advance `ms` without a world step. */
    wait: (ms: number) => world.advanceMicros(BigInt(ms) * 1000n),
    /** Advance `ms`, then run one production world step. */
    step: (ms: number) => world.stepWorldTicks(1, BigInt(ms) * 1000n),
    /** Hold a direction with the client's 100 ms heartbeat for `ms`. */
    hold(move: Move, ms: number, stepMs: number) {
      let nextStep = stepMs;
      for (let t = 0; t < ms; t += 50) {
        if (t % 100 === 0) send(move);
        world.advanceMicros(50_000n);
        if (t + 50 === nextStep) {
          world.stepWorldTicks(1, 0n);
          nextStep += stepMs;
        }
      }
    },
    reconnect() {
      world.disconnectPlayer(session);
      session = world.reconnectDevPlayer(session);
      world.enterPlayer(session, "Walker");
      claim();
      sequence = 0n;
    },
  };
}

describe("production world module: walking while the world step is late (#435)", () => {
  test("20 Hz still moves exactly one 50 ms step per tick", () => {
    const f = aboardBastion();
    const [x, y] = f.at();
    for (let i = 1; i <= 8; i++) {
      if (i % 2) f.send({ dx: 1 });
      const before = f.at()[0];
      f.world.stepWorldTicks(1);
      expect(f.at()[0] - before).toBeCloseTo(WALK_STEP_M, 9);
      expect(f.at()[1]).toBe(y);
    }
    expect(f.at()[0]).toBeCloseTo(x + 8 * WALK_STEP_M, 9);
    f.send({});
    f.world.stepWorldTicks(4);
    expect(f.at()[0]).toBeCloseTo(x + 8 * WALK_STEP_M, 9);
  });

  test("a walk leaves the ship's flight compiled, within a centimetre of its true centre", () => {
    const f = aboardBastion();
    const row = () => f.db.constructionFlightCompiled.shipId.find(f.shipId)!;
    f.world.stepWorldTicks(2);
    const start = row(),
      from = f.at();
    for (const move of [{ dy: -1 }, { dy: 1 }, { dx: 1 }, { dx: -1 }]) {
      f.hold(move, 1_000, 50);
      expect(row().revision).toBe(start.revision);
      expect(f.db.constructionFlightDirty.count()).toBe(0n);
    }
    f.hold({ dy: -1 }, 600, 50);
    expect(
      Math.hypot(f.at()[0] - from[0], f.at()[1] - from[1]),
    ).toBeGreaterThan(1);
    // Any other change to the ship compiles it with the crew where they really are.
    f.world.harness.withReducerTx(f.world.operatorAuth, (ctx) =>
      markShipFlightDirty(ctx, f.shipId),
    );
    f.step(50);
    expect(row().revision).toBe(start.revision + 1n);
    const shift = Math.hypot(
      row().centerX - start.centerX,
      row().centerY - start.centerY,
    );
    expect(shift).toBeGreaterThan(0);
    expect(shift).toBeLessThan(0.01);
  });

  test("a small ship that lies still is not weighed again for every few steps of its crew (#616)", () => {
    // Light enough: 1 m of one person moves its centre by more than a centimetre.
    const f = aboardBastion(FED_SHUTTLE_PIN),
      compiled = () =>
        f.db.constructionFlightCompiled.shipId.find(f.shipId)!.revision;
    f.world.stepWorldTicks(30);
    expect(f.db.shipRest.shipId.find(f.shipId)!.flight).toBe(true);
    const before = compiled(),
      from = f.at();
    const walked = () => Math.hypot(f.at()[0] - from[0], f.at()[1] - from[1]);
    for (const move of [{ dy: 1 }, { dy: -1 }, { dx: 1 }, { dx: -1 }])
      if (walked() < 1.5) f.hold(move, 1_000, 50);
    expect(walked()).toBeGreaterThan(1.5);
    f.send({});
    f.step(50);
    expect(compiled()).toBe(before);
    // Anything that matters for flying weighs the crew where they are.
    f.world.harness.withReducerTx(f.world.operatorAuth, (ctx) =>
      markShipFlightDirty(ctx, f.shipId),
    );
    f.step(50);
    expect(compiled()).toBeGreaterThan(before);
  });

  test("5 Hz keeps the 20 Hz speed with a held key and 100 ms heartbeats", () => {
    const f = aboardBastion();
    const start = f.at();
    for (const move of [{ dx: 1 }, { dx: -1, sprint: true }]) {
      f.place(...start);
      f.hold(move, 400, 50);
      const normal = f.at();
      f.send({});
      f.place(...start);
      f.step(50);
      f.hold(move, 400, 200);
      expect(Math.abs(normal[0] - start[0])).toBeGreaterThan(1.9);
      expect(f.at()[0]).toBeCloseTo(normal[0], 6);
      expect(f.at()[1]).toBeCloseTo(normal[1], 6);
      f.send({});
      f.step(50);
    }
    // Ship power is only fresh for 100 ms; later heartbeats must keep deck gravity.
    f.place(...start);
    f.send({ dx: 1 });
    f.wait(140);
    f.send({ dx: 1 });
    f.step(60);
    expect(f.at()[0]).toBeCloseTo(start[0] + 4 * WALK_STEP_M, 6);
    f.send({});
    f.step(50);
    // A single command with no heartbeat, on consecutive 200 ms production ticks.
    f.place(...start);
    f.send({ dx: 1 });
    f.world.stepWorldTicks(1, 200_000n);
    expect(f.at()[0]).toBeCloseTo(start[0] + 4 * WALK_STEP_M, 6);
    // 400 ms after receipt the command is stale; nothing more is replayed.
    f.world.stepWorldTicks(3, 200_000n);
    expect(f.at()[0]).toBeCloseTo(start[0] + 4 * WALK_STEP_M, 6);
    expect(f.actor().sprinting).toBe(false);
  });

  test("late presses, turns and releases walk only while they were held", () => {
    const f = aboardBastion();
    const [x, y] = f.at();
    // Idle for 150 ms, then a press: 50 ms of movement, not 200.
    f.wait(150);
    f.send({ dx: 1 });
    expect(f.at()).toEqual([x, y]);
    f.step(50);
    expect(f.at()[0]).toBeCloseTo(x + WALK_STEP_M, 9);
    // Turn after 100 ms of a 200 ms step: 100 ms each way.
    f.wait(100);
    f.send({ dy: 1 });
    f.step(100);
    expect(f.at()[0]).toBeCloseTo(x + 3 * WALK_STEP_M, 6);
    expect(f.at()[1]).toBeCloseTo(y + 2 * WALK_STEP_M, 6);
    // Release after 100 ms: that time is walked, the rest is not.
    f.wait(100);
    f.send({});
    const released = f.at();
    expect(released[1]).toBeCloseTo(y + 4 * WALK_STEP_M, 6);
    f.step(100);
    f.step(200);
    expect(f.at()).toEqual(released);
  });

  test("a silent client cannot save up walking time to spend in one burst (#477)", () => {
    const f = aboardBastion();
    const x = -0.5,
      y = -10;
    f.place(x, y);
    f.send({ dy: 1 });
    // Healthy 20 Hz server ticks while the client sends nothing for 900 ms.
    for (let i = 0; i < 18; i++) f.step(50);
    const afterSilence = f.at()[1];
    expect(f.db.input.characterId.find(f.characterId)!.walkOwedMicros).toBe(0n);
    // A sudden burst of identical commands must not replay the silent interval.
    for (let i = 0; i < 10; i++) f.send({ dy: 1 });
    expect(f.at()[1]).toBeCloseTo(afterSilence, 6);
    expect(f.db.input.characterId.find(f.characterId)!.walkOwedMicros).toBe(0n);
  });

  test("a fast sprint across a station scanner gate during a late world step still triggers the scan (#639)", () => {
    const f = aboardBastion();
    // Place Keystone in the starter system and put our character just before scanner-gate-2.
    f.world.harness.withReducerTx(f.world.operatorAuth, (ctx) => {
      const admission = ctx.db.worldAdmission.characterId.find(f.characterId)!;
      worldModule.operatorPlaceStation(ctx, {
        operationId: "op-station-639",
        stationId: "keystone",
        planId: "keystone",
        planRevision: 3,
        systemId: admission.systemId,
        name: "Keystone",
        factionId: "federation",
        x: 1000, // Clear the starter ship. The scanner and player use station coordinates.
        y: 0,
        heading: 0,
        stage: "public",
      });
      worldModule.operatorPlaceCharacter(ctx, {
        operationId: "op-place-639",
        characterId: f.characterId,
        stationId: "keystone",
        roomId: "atrium",
      });
      worldModule.operatorSetCrewPasses(ctx, {
        operationId: "crew-639",
        on: true,
      });
      // Stand just outside scanner-gate-2's 1.2 m scan zone (centre y = 103.5, halfDeep = 0.6).
      ctx.db.character.id.update({
        ...ctx.db.character.id.find(f.characterId)!,
        localX: 131.3,
        localY: 104.2,
      });
    });
    f.step(50);
    expect(
      f.db.stationGateState.id.find("keystone/scanner-gate-2"),
    ).toBeFalsy();
    // Sprint straight through the 1.2 m gate in a single 200 ms late step (1.344 m: 104.2 -> 102.856).
    f.send({ dy: -1, sprint: true });
    const saves = vi.spyOn(characterPlace, "saveWalkStep");
    f.step(200);
    expect(
      saves.mock.calls.filter(([, row]) => row.id === f.characterId),
    ).toHaveLength(1);
    saves.mockRestore();
    expect(f.at()[1]).toBeLessThan(102.9);
    expect(
      f.db.stationGateState.id.find("keystone/scanner-gate-2"),
    ).toMatchObject({ shows: "scan" });
  });

  test("repeats of a held key leave the walk to the late step, and an action of the player does not wait for it (#616)", () => {
    const f = aboardBastion(),
      start = f.at();
    const late = (then: () => void) => {
      f.place(...start);
      f.send({ dx: 1 });
      f.step(50);
      const sight = f.db.characterSight.id.find(f.characterId);
      for (let i = 0; i < 2; i++) {
        f.wait(100);
        f.send({ dx: 1 });
      }
      expect(f.at()[0]).toBeCloseTo(start[0] + WALK_STEP_M, 6);
      expect(f.db.characterSight.id.find(f.characterId)).toEqual(sight);
      then();
      f.step(50);
      expect(f.at()[0]).toBeCloseTo(start[0] + 6 * WALK_STEP_M, 6);
      expect(f.db.input.characterId.find(f.characterId)!.walkDueMicros).toBe(
        0n,
      );
      f.send({});
      f.step(50);
    };
    late(() => {});
    late(() => {
      f.act();
      expect(f.at()[0]).toBeCloseTo(start[0] + 5 * WALK_STEP_M, 6);
    });
    // Whoever may no longer walk is owed nothing either.
    f.place(...start);
    f.send({ dx: 1 });
    f.wait(200);
    f.send({ dx: 1 });
    f.reconnect();
    f.step(50);
    const there = f.at();
    f.step(50);
    expect(f.at()).toEqual(there);
  });

  test("stale commands and old sequences do not walk on their own", () => {
    const f = aboardBastion();
    f.send({ dx: 1 });
    f.step(50);
    const [walked] = f.at();
    // An old sequence is ignored and cannot trigger the catch-up walk.
    f.wait(100);
    f.send({ dx: 1 }, 1n);
    expect(f.at()[0]).toBe(walked);
    // The command goes stale during the stall, and a second of silence forfeits its time.
    f.step(400);
    expect(f.at()[0]).toBe(walked);
    for (let i = 0; i < 20; i++) f.step(50);
    f.send({ dx: 1 });
    expect(f.at()[0]).toBe(walked);
    f.send({});
    f.step(50);
    expect(f.at()[0]).toBe(walked);
  });

  test(
    "a key held through a standstill keeps its walking time, up to one second",
    { timeout: 30_000 },
    () => {
      for (const [gap, queued, steps] of [
        [500, 5, 10],
        [800, 8, 16],
        // Only a second is ever owed, however long the server stood still.
        [3000, 30, 20],
      ] as const) {
        const f = aboardBastion();
        // The long corridor, with nothing in the way for eight metres.
        const x = -0.5,
          y = -10;
        f.place(x, y);
        f.send({ dy: 1 });
        f.step(gap);
        // The server cannot know yet that the key was still down.
        expect(f.at()[1]).toBeCloseTo(y, 6);
        for (let i = 0; i < queued; i++) f.send({ dy: 1 });
        // Repeats move nobody: the step does.
        expect(f.at()).toEqual([x, y]);
        f.step(50);
        expect(f.at()[1]).toBeCloseTo(y + (steps + 1) * WALK_STEP_M, 6);
        f.send({});
        f.step(50);
        expect(f.at()[1]).toBeCloseTo(y + (steps + 1) * WALK_STEP_M, 6);
        expect(f.db.input.characterId.find(f.characterId)!.walkOwedMicros).toBe(
          0n,
        );
      }
    },
  );

  test(
    "owed time is lost on release, seat, death, disconnect and a lost control lease",
    { timeout: 30_000 },
    () => {
      const edit = (
        f: ReturnType<typeof aboardBastion>,
        change: (ctx: any) => void,
      ) => f.world.harness.withReducerTx(f.world.operatorAuth, change);
      const cases: [string, (f: ReturnType<typeof aboardBastion>) => void][] = [
        ["release", (f) => f.send({})],
        [
          "seat",
          (f) =>
            edit(f, (ctx) =>
              ctx.db.couchSeat.insert({
                characterId: f.characterId,
                objectId: "test-couch",
              }),
            ),
        ],
        [
          "death",
          (f) =>
            edit(f, (ctx) => {
              ctx.db.characterVitals.insert({
                characterId: f.characterId,
                health: 0,
                maxHealth: 100,
                state: "dead",
                lastDamageMicros: 0n,
                downedUntilMicros:
                  ctx.timestamp.microsSinceUnixEpoch + 60_000_000n,
                checkpointMicros: 0n,
                hitSequence: 0n,
                lastHitDamage: 0,
              });
            }),
        ],
        ["disconnect", (f) => f.reconnect()],
        [
          "lease",
          (f) =>
            edit(f, (ctx) =>
              ctx.db.inputControl.characterId.delete(f.characterId),
            ),
        ],
      ];
      for (const [name, lose] of cases) {
        const f = aboardBastion();
        f.send({ dx: 1 });
        f.step(600);
        const owed = () =>
          f.db.input.characterId.find(f.characterId)!.walkOwedMicros;
        expect(owed(), name).toBe(600_000n);
        lose(f);
        const lost = f.at();
        if (name !== "release") f.step(50);
        expect(owed(), name).toBe(0n);
        f.send({ dx: 1 });
        f.send({ dx: 1 });
        expect(f.at(), name).toEqual(lost);
      }
    },
  );

  test("a new login and a seated body get no walking time", () => {
    const f = aboardBastion();
    f.send({ dx: 1 });
    f.step(50);
    const left = f.at();
    f.wait(20);
    f.reconnect();
    expect(f.at()).toEqual(left);
    f.step(200);
    expect(f.at()).toEqual(left);
    // Sit down with a walking command still stored, as if the seat had not cleared it.
    f.send({ dx: 1 });
    f.world.harness.withReducerTx(f.world.operatorAuth, (ctx) => {
      ctx.db.couchSeat.insert({
        characterId: f.characterId,
        objectId: "test-couch",
      });
    });
    f.wait(100);
    f.send({ dx: 1 });
    expect(f.at()).toEqual(left);
  });

  test(
    "walls stop a late sprint where they stop a normal one",
    { timeout: 20_000 },
    () => {
      const f = aboardBastion();
      const start = f.at();
      for (const move of [
        { dx: 1, sprint: true },
        { dx: -1, sprint: true },
        { dy: 1, sprint: true },
        { dy: -1, sprint: true },
        { dx: 1, dy: 1, sprint: true },
      ]) {
        const reach = (stepMs: number) => {
          f.send({});
          f.step(50);
          f.place(...start);
          f.hold(move, 1200, stepMs);
          return f.at();
        };
        const normal = reach(50),
          late = reach(200);
        expect(late[0]).toBeCloseTo(normal[0], 3);
        expect(late[1]).toBeCloseTo(normal[1], 3);
      }
    },
  );

  test(
    "a late sprint at an open exterior door steps outside instead of crossing it",
    { timeout: 20_000 },
    () => {
      const f = aboardBastion();
      const binding = shipPrefabBinding(f.db, f.shipId)!;
      const entry = binding.eva.entries[0]!;
      const door = binding.logic!.doors.find((d) => d.exterior)!;
      f.place(entry.inside[0] - 0.6, entry.inside[1]);
      f.hold({ dx: entry.normal[0], sprint: true }, 400, 200);
      // Closed: still aboard, inside the hull line.
      expect(f.db.evaBody.characterId.find(f.characterId)).toBeFalsy();
      expect(f.at()[0]).toBeLessThan(entry.hatch[0]);

      f.send({});
      f.step(50);
      f.place(entry.inside[0] - 0.6, entry.inside[1]);
      const instance = f.db.constructionInstance.id.find(f.shipId)!;
      f.world.harness.withReducerTx(f.world.operatorAuth, (ctx) => {
        const state = {
          ...logicDeviceState(ctx.db, binding, door.deviceId)!,
          open: true,
        };
        const key = `${f.shipId}/${door.deviceId}`;
        const row = {
          key,
          shipId: f.shipId,
          deviceId: door.deviceId,
          kind: "door",
          instanceRevision: instance.revision,
          stateJson: JSON.stringify(state),
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        };
        if (ctx.db.shipLogicState.key.find(key))
          ctx.db.shipLogicState.key.update(row);
        else ctx.db.shipLogicState.insert(row);
      });
      expect(openExteriorDoors(f.db, binding).has(door.doorId)).toBe(true);
      f.hold({ dx: entry.normal[0], sprint: true }, 400, 200);
      expect(f.db.evaBody.characterId.find(f.characterId)).toBeTruthy();
    },
  );
});

test("one lease check per walking repeat, then a fresh check on consumption", () => {
  const f = aboardBastion();
  f.send({ dx: 1 });
  f.wait(100);
  const record = vi.spyOn(inputControl, "canRecordInput");
  const consume = vi.spyOn(inputControl, "consumeInputControl");
  try {
    const start = f.at();
    f.send({ dx: 1 });
    expect(record).toHaveBeenCalledTimes(1);
    expect(consume).not.toHaveBeenCalled();
    expect(f.at()).toEqual(start);
    f.step(50);
    expect(consume).toHaveBeenCalled();
    expect(f.at()[0]).toBeCloseTo(start[0] + 3 * WALK_STEP_M, 6);
    f.wait(100);
    record.mockClear();
    f.send({ dy: 1 });
    expect(record).toHaveBeenCalledTimes(2);
  } finally {
    record.mockRestore();
    consume.mockRestore();
  }
});

test("Wren bridge sprint after leaving pilot seat hits the 1.75 m wall on a 400 ms catch-up at dx=1, while dx=0.1 stays sprinting (#3216)", () => {
  const f = aboardBastion(FED_WREN_PLAN_PIN);
  const { doc, catalog } = shipPrefabBinding(f.db, f.shipId)!;
  const pose = prefabPilotPose(prefabFlightModel(doc, catalog).station!);
  let enterSeq = 0;
  const seatAndStand = () => {
    f.place(pose.approach[0], pose.approach[1]);
    f.step(50);
    const station = f.db.station.shipId.find(f.shipId)!;
    const binding = f.db.constructionFlightBinding.shipId.find(f.shipId)!;
    f.world.harness.withReducerTx(f.auth(), (ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: station.id,
        expectedStationRevision: binding.revision,
        operationId: `enter-${++enterSeq}`,
      }),
    );
    f.step(50);
    f.world.harness.withReducerTx(f.auth(), (ctx) =>
      worldModule.leaveAuthoredPilot(ctx, {}),
    );
    f.step(50);
  };

  // Repro #3216: full dx=1 (6.72 m/s) across a 400 ms delayed world step (8 sweeps of
  // 50 ms) reaches the starboard bridge wall at x=1.75 and clears sprinting to false
  // in the same server transaction before a client ever sees sprinting=true.
  seatAndStand();
  const startX = f.actor().localX;
  f.send({ dx: 1, sprint: true });
  f.wait(100);
  f.send({ dx: 1, sprint: true });
  f.wait(100);
  f.send({ dx: 1, sprint: true });
  f.step(200);
  expect(f.actor().localX).toBeGreaterThan(startX + 1.7);
  expect(f.actor().sprinting).toBe(false);

  // Fix #3216: dx=0.1 keeps the sprint speed path while preserving open-deck runway
  // across even a 1000 ms catch-up burst, then clears sprinting on zero movement.
  seatAndStand();
  const safeStartX = f.actor().localX;
  for (let i = 0; i < 6; i++) {
    f.send({ dx: 0.1, sprint: true });
    f.wait(100);
  }
  f.step(100);
  expect(f.actor().localX).toBeGreaterThan(safeStartX);
  expect(f.actor().localX).toBeLessThan(1.7);
  expect(f.actor().sprinting).toBe(true);
  f.send({ dx: 0, dy: 0, sprint: true });
  f.step(50);
  expect(f.actor().sprinting).toBe(false);
});
