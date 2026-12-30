import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import {
  applyOverdrive,
  clearSpaceBrakeFlip,
  recordEngineHeat,
  type AfterburnerHooks,
  type AfterburnerRow,
} from "./afterburner";
import { pilotedShip } from "./pilot-test-support";
import { releaseForDeath } from "./character-death";
import { clearEvaIntent } from "./eva";
import { clearPilotAndShipInputs as clearJumpInputs } from "./jump-drive";
import { clearPilotAndShipInputs as clearGateInputs } from "./transit-gate";
import { clearControls as clearPassengerControls } from "./construction-passenger-authority";
import {
  hasHeldControls,
  RELEASED_CONTROLS,
  releaseAllControls,
  releasePilotControls,
} from "./input-release";
import { burnerOf } from "./ship-running";
import * as worldModule from "./index";

describe("world space brake authority and zero-write idle behavior", () => {
  it("applies emergency stop with burner costs, falls back on overheat/brownout, and writes nothing at steady rest", () => {
    clearSpaceBrakeFlip();
    const catalog = defaultPrefabComponentCatalog();
    const wren = compilePrefabFlight(prefabById("fed.s.wren-plan")!, catalog);
    let row: AfterburnerRow | undefined = {
      shipId: "ship-1",
      characterId: "char-1",
      connectionId: "conn-1",
      requested: true,
      mode: "",
      brakeMode: "",
      heat: 0,
      locked: false,
    };
    let writes = 0;
    let supplied = true;
    const hooks: AfterburnerHooks = {
      read: () => row,
      write: (next) => {
        row = next;
        writes++;
      },
      supplied: () => supplied,
    };
    const baseControl = {
      bodyId: "ship-1",
      enabled: true,
      intent: { throttle: 1, turn: 0 },
      mass: wren.mass,
      actuators: wren.actuators,
      envelope: wren.envelope,
      profile: PREFAB_FLIGHT_PROFILE,
      maxForwardSpeed: 30,
      maxReverseSpeed: 12,
    };

    // Moving + Shift+Space -> emergency stop active, throttle overridden to 0
    const em = applyOverdrive(
      baseControl,
      { heading: 0, vx: 0, vy: 25, omega: 0 },
      30,
      { sprint: true, brake: true },
      { characterId: "char-1", connectionId: "conn-1" },
      hooks,
    );
    expect(em.overdriven.mode).toBe("burn");
    expect(em.overdriven.brakeMode).toBe("emergency");
    expect(em.overdriven.allBoosted).toBe(true);
    expect(em.control.intent.throttle).toBe(0);
    expect(em.control.desired?.brake).toBe(true);

    // Brownout -> falls back cleanly to plain brake
    supplied = false;
    const brown = applyOverdrive(
      baseControl,
      { heading: 0, vx: 0, vy: 25, omega: 0 },
      30,
      { sprint: false, brake: true },
      { characterId: "char-1", connectionId: "conn-1" },
      hooks,
    );
    expect(brown.overdriven.mode).toBe("");
    expect(brown.overdriven.brakeMode).toBe("brake");
    expect(brown.control.desired?.brake).toBe(true);

    // Overheat locked -> falls back cleanly to plain brake
    supplied = true;
    row = { ...row!, locked: true, heat: 1 };
    const hot = applyOverdrive(
      baseControl,
      { heading: 0, vx: 0, vy: 25, omega: 0 },
      30,
      { sprint: false, brake: true },
      { characterId: "char-1", connectionId: "conn-1" },
      hooks,
    );
    expect(hot.overdriven.mode).toBe("");
    expect(hot.overdriven.brakeMode).toBe("brake");

    // Wrong pilot / connection -> cannot trigger emergency stop, plain brake follows authorized brake flag
    row = { ...row!, locked: false, heat: 0 };
    const wrongPilot = applyOverdrive(
      baseControl,
      { heading: 0, vx: 0, vy: 25, omega: 0 },
      30,
      { sprint: false, brake: true },
      { characterId: "char-2", connectionId: "conn-2" },
      hooks,
    );
    expect(wrongPilot.overdriven.mode).toBe("");
    expect(wrongPilot.overdriven.brakeMode).toBe("brake");

    // Idle cold ship writes zero rows
    row = undefined;
    writes = 0;
    recordEngineHeat([{ shipId: "ship-1" }], new Map(), [], hooks);
    expect(writes).toBe(0);
  });

  it("enforces helm authority on setSpaceBrake, overrides throttle/cruise, ends autopilot/supercruise, clears on helm exit/disconnect, and is harmless while docked", () => {
    const s = pilotedShip("space-brake-authority-1", undefined, 17);
    const viewBurner = () =>
      (
        worldModule.ownAfterburner as unknown as (ctx: object) => {
          shipId: string;
          active: boolean;
          locked: boolean;
          heat: number;
          brakeMode: string;
        }[]
      )(s.harness.viewContext(s.pilot.auth))[0];

    // Seed ship flying at 30 m/s forward with active autopilot & supercruise
    s.move({ vx: 0, vy: 30, heading: 0, omega: 0 });
    const startPos = s.motion();
    s.run(s.pilot.auth, (ctx) =>
      worldModule.startShipAutopilot(ctx, {
        goalX: startPos.x,
        goalY: startPos.y + 50_000,
        sequence: s.next(),
      }),
    );
    expect(s.db.shipAutopilot.shipId.find(s.shipId)?.active).toBe(true);
    s.operator((ctx) => {
      ctx.db.shipTransit.insert({
        shipId: s.shipId,
        systemId: startPos.systemId,
        characterId: s.characterId,
        connectionId: s.pilot.auth.connectionId!.toHexString(),
        initialHeading: 0,
        goalX: undefined,
        goalY: undefined,
        speed: 50_000,
        reason: "",
        holdTicks: 0,
        ending: "",
      });
    });

    // Engaging Space brake ends autopilot and triggers safe supercruise run-down
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(true);
    expect(s.db.shipAutopilot.shipId.find(s.shipId)?.active).toBe(false);
    expect(s.db.shipTransit.shipId.find(s.shipId)?.ending).toBe("Let go");

    // Clear transit to test regular space braking & emergency stop on real physics ticks
    s.operator((ctx) => ctx.db.shipTransit.shipId.delete(s.shipId));
    s.move({ vx: 0, vy: 30, heading: 0, omega: 0 });

    // Even if client sends throttle=1 & sprint=true while brake=true, server brakes to rest!
    for (let i = 0; i < 40; i++) {
      s.intent(1, 0, true);
      s.stepWorldTicks(1);
    }
    const speedAfterSpace = Math.hypot(s.motion().vx, s.motion().vy);
    expect(speedAfterSpace).toBeLessThan(20);
    expect(viewBurner()?.brakeMode).toBe("brake");

    // Hold Shift+Space -> EMERGENCY STOP activates burner, builds heat, and stops cleanly
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setAfterburner(ctx, { enabled: true, sequence: s.next() }),
    );
    for (let i = 0; i < 80; i++) {
      s.intent(0, 0, false);
      s.stepWorldTicks(1);
      if (Math.hypot(s.motion().vx, s.motion().vy) === 0) break;
    }
    expect(Math.hypot(s.motion().vx, s.motion().vy)).toBe(0);
    expect(viewBurner()?.brakeMode).toBe("emergency");
    expect((viewBurner()?.heat ?? 0) > 0).toBe(true);

    // Docking hold: while clamped at a berth, Space brake does no harm (no motion, no burn)
    const dockedPos = s.motion();
    s.operator((ctx) => {
      ctx.db.stationBerthClaim.insert({
        shipId: s.shipId,
        stationId: "station-hold",
        berthKey: "station-hold/1",
        berthId: "1",
        wantedBerthId: "",
        entryId: "",
        kind: "collar",
        characterId: s.characterId,
        phase: "docked",
        collarM: 0,
        shiftM: 0,
        fromX: dockedPos.x,
        fromY: dockedPos.y,
        fromVx: 0,
        fromVy: 0,
        fromHeading: dockedPos.heading,
        fromOmega: 0,
        toX: dockedPos.x,
        toY: dockedPos.y,
        toHeading: dockedPos.heading,
        moveSeconds: 0,
        collarOut: true,
        doorOpened: false,
        queuedMicros: 0n,
        phaseMicros: 0n,
        expiresMicros: 0n,
        revision: 1n,
      });
    });
    const heatBeforeDockTicks = viewBurner()?.heat ?? 0;
    for (let i = 0; i < 5; i++) s.stepWorldTicks(1);
    expect(s.motion().x).toBe(dockedPos.x);
    expect(s.motion().y).toBe(dockedPos.y);
    expect(viewBurner()?.active).toBe(false);
    expect(viewBurner()?.heat ?? 0).toBeLessThanOrEqual(heatBeforeDockTicks);
    s.operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(s.shipId));

    // Leaving the helm clears stale brake input and rejects re-engaging brake while unseated
    s.helm(false);
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
    expect(() =>
      s.run(s.pilot.auth, (ctx) =>
        worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
      ),
    ).toThrow(/Occupy the helm first/);

    // Re-enter helm, engage brake, then disconnect -> stale brake input is cleared
    s.helm(true);
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(true);
    s.disconnectPlayer(s.pilot);
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
  }, 30_000);

  it("refuses or ignores setSpaceBrake without writing or cancelling autopilot/field when helm is offline, docked (berth or collar), or locked in transit", () => {
    const s = pilotedShip("space-brake-prechecks-1", undefined, 19);
    const startPos = s.motion();
    const seedActiveFlight = () => {
      s.run(s.pilot.auth, (ctx) =>
        worldModule.startShipAutopilot(ctx, {
          goalX: startPos.x,
          goalY: startPos.y + 40_000,
          sequence: s.next(),
        }),
      );
      s.operator((ctx) => {
        const tr = ctx.db.shipTransit.shipId.find(s.shipId);
        const trRow = {
          shipId: s.shipId,
          systemId: startPos.systemId,
          characterId: s.characterId,
          connectionId: s.pilot.auth.connectionId!.toHexString(),
          initialHeading: 0,
          goalX: undefined,
          goalY: undefined,
          speed: 50_000,
          reason: "",
          holdTicks: 0,
          ending: "",
        };
        if (tr) ctx.db.shipTransit.shipId.update(trRow);
        else ctx.db.shipTransit.insert(trRow);
        const inp = ctx.db.input.characterId.find(s.characterId)!;
        ctx.db.input.characterId.update({ ...inp, brake: false });
        // Mark ship flight resting so we prove setSpaceBrake does not wake it
        const restRow = {
          shipId: s.shipId,
          power: true,
          flight: true,
          flightKey: "rest-check",
          air: true,
          airRows: 0,
          checkedTick: 1n,
        };
        if (ctx.db.shipRest.shipId.find(s.shipId))
          ctx.db.shipRest.shipId.update(restRow);
        else ctx.db.shipRest.insert(restRow);
      });
    };
    const assertUntouched = (seqBefore: bigint) => {
      expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
      expect(s.db.inputControl.characterId.find(s.characterId)?.sequence).toBe(
        seqBefore,
      );
      expect(s.db.shipAutopilot.shipId.find(s.shipId)?.active).toBe(true);
      expect(s.db.shipTransit.shipId.find(s.shipId)?.ending).toBe("");
      expect(s.db.shipRest.shipId.find(s.shipId)?.flight).toBe(true);
    };

    // 1. Non-operational helm throws and leaves everything untouched
    seedActiveFlight();
    s.operator((ctx) => {
      const seat = ctx.db.station.shipId.find(s.shipId)!;
      ctx.db.station.id.update({ ...seat, operational: false });
    });
    const seqOffline = s.db.inputControl.characterId.find(
      s.characterId,
    )!.sequence;
    expect(() =>
      s.run(s.pilot.auth, (ctx) =>
        worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
      ),
    ).toThrow(/Occupy the helm first/);
    assertUntouched(seqOffline);
    s.operator((ctx) => {
      const seat = ctx.db.station.shipId.find(s.shipId)!;
      ctx.db.station.id.update({ ...seat, operational: true });
    });

    // 2. Clamped at a station berth: no-op, zero writes
    seedActiveFlight();
    s.operator((ctx) => {
      ctx.db.stationBerthClaim.insert({
        shipId: s.shipId,
        stationId: "st-precheck",
        berthKey: "st-precheck/1",
        berthId: "1",
        wantedBerthId: "",
        entryId: "",
        kind: "collar",
        characterId: s.characterId,
        phase: "docked",
        collarM: 0,
        shiftM: 0,
        fromX: startPos.x,
        fromY: startPos.y,
        fromVx: 0,
        fromVy: 0,
        fromHeading: 0,
        fromOmega: 0,
        toX: startPos.x,
        toY: startPos.y,
        toHeading: 0,
        moveSeconds: 0,
        collarOut: true,
        doorOpened: false,
        queuedMicros: 0n,
        phaseMicros: 0n,
        expiresMicros: 0n,
        revision: 1n,
      });
    });
    const seqBerth = s.db.inputControl.characterId.find(
      s.characterId,
    )!.sequence;
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    assertUntouched(seqBerth);
    s.operator((ctx) => ctx.db.stationBerthClaim.shipId.delete(s.shipId));

    // 3. Docked collar-to-collar: no-op, zero writes
    seedActiveFlight();
    s.operator((ctx) => {
      ctx.db.shipDockingLink.insert({
        id: "precheck-collar-link",
        collarAKey: "a",
        collarBKey: "b",
        shipAId: s.shipId,
        entryAId: "a",
        state: "docked",
        shipBId: "other-ship",
        entryBId: "b",
        systemId: startPos.systemId,
        requestedBy: ctx.sender,
        requestedByCharacterId: s.characterId,
        sealPressurized: true,
        revision: 1n,
        createdMicros: 0n,
        updatedMicros: 0n,
      });
    });
    const seqCollar = s.db.inputControl.characterId.find(
      s.characterId,
    )!.sequence;
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    assertUntouched(seqCollar);
    s.operator((ctx) =>
      ctx.db.shipDockingLink.id.delete("precheck-collar-link"),
    );

    // 4. Locked in jump transit: no-op, zero writes
    seedActiveFlight();
    s.operator((ctx) => {
      ctx.db.shipJumpDrive.insert({
        shipId: s.shipId,
        installed: true,
        tankSize: "medium",
        tankCapacityL: 140,
        fuelL: 100,
        phase: "transit",
        phaseStartedAtMicros: 0n,
        phaseDurationMicros: 10_000_000n,
        lastSteppedMicros: 0n,
        cooldownUntilMicros: 0n,
        sequenceId: 1n,
        activePilotCharacterId: s.characterId,
        originSystemId: startPos.systemId,
        targetSystemId: "other-sys",
        targetX: 0,
        targetY: 0,
        targetName: "Other",
        arrivalX: 0,
        arrivalY: 0,
        arrivalHeading: 0,
        energyChargedMJ: 0,
        energyRequiredMJ: 0,
        powerAvailableKw: 0,
        fuelPlannedL: 0,
        reasonCode: "",
        revision: 1n,
        guns: false,
      });
    });
    const seqTransit = s.db.inputControl.characterId.find(
      s.characterId,
    )!.sequence;
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    assertUntouched(seqTransit);
    s.operator((ctx) => ctx.db.shipJumpDrive.shipId.delete(s.shipId));
  }, 30_000);

  it("clears brake-only held input across all seven release paths via the shared helper", () => {
    const s = pilotedShip("space-brake-clear-paths-1", undefined, 23);
    const setBrakeOnly = () => {
      s.operator((ctx) => {
        const row = ctx.db.input.characterId.find(s.characterId)!;
        ctx.db.input.characterId.update({
          ...row,
          ...RELEASED_CONTROLS,
          brake: true,
        });
      });
      expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(true);
    };

    // Shared helper detects every single held control field individually
    for (const [k, v] of [
      ["throttle", 1],
      ["turn", -1],
      ["dx", 1],
      ["dy", -1],
      ["sprint", true],
      ["brake", true],
    ] as const) {
      expect(hasHeldControls({ ...RELEASED_CONTROLS, [k]: v })).toBe(true);
    }
    expect(hasHeldControls(RELEASED_CONTROLS)).toBe(false);

    // 1. input-control.ts clearMotion (window blur -> releaseInputControl)
    setBrakeOnly();
    s.run(s.pilot.auth, (ctx) => worldModule.releaseInputControl(ctx, {}));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
    // Re-claim control for remaining paths
    s.run(s.pilot.auth, (ctx) => worldModule.claimInputControl(ctx, {}));

    // 2. jump-drive.ts clearPilotAndShipInputs (both seated and standing)
    setBrakeOnly();
    s.operator((ctx) => clearJumpInputs(ctx, s.characterId, s.shipId));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);

    // 3. transit-gate.ts clearPilotAndShipInputs
    setBrakeOnly();
    s.operator((ctx) => clearGateInputs(ctx, s.characterId, s.shipId));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);

    // 4. eva.ts zeroInput (via clearEvaIntent)
    setBrakeOnly();
    s.operator((ctx) => clearEvaIntent(ctx, s.characterId));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);

    // 5. construction-passenger-authority.ts clearControls
    setBrakeOnly();
    s.operator((ctx) => clearPassengerControls(ctx, s.characterId));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);

    // 6. index.ts forced end of supercruise (docked while in shipTransit)
    setBrakeOnly();
    const pos = s.motion();
    s.operator((ctx) => {
      ctx.db.shipTransit.insert({
        shipId: s.shipId,
        systemId: pos.systemId,
        characterId: s.characterId,
        connectionId: s.pilot.auth.connectionId!.toHexString(),
        initialHeading: 0,
        goalX: undefined,
        goalY: undefined,
        speed: 0,
        reason: "",
        holdTicks: 0,
        ending: "",
      });
      ctx.db.shipDockingLink.insert({
        id: "forced-sc-end-link",
        collarAKey: "a",
        collarBKey: "b",
        shipAId: s.shipId,
        entryAId: "a",
        state: "docked",
        shipBId: "other-ship-sc",
        entryBId: "b",
        systemId: pos.systemId,
        requestedBy: ctx.sender,
        requestedByCharacterId: s.characterId,
        sealPressurized: true,
        revision: 1n,
        createdMicros: 0n,
        updatedMicros: 0n,
      });
    });
    s.stepWorldTicks(4);
    expect(s.db.shipTransit.shipId.find(s.shipId)?.reason).toBeTruthy();
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
    s.operator((ctx) => {
      ctx.db.shipDockingLink.id.delete("forced-sc-end-link");
      if (ctx.db.shipTransit.shipId.find(s.shipId))
        ctx.db.shipTransit.shipId.delete(s.shipId);
    });

    // 7. character-death.ts releaseForDeath
    setBrakeOnly();
    s.operator((ctx) => releaseForDeath(ctx, s.characterId, false));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);

    // Shared helpers do zero writes when already neutral
    let writes = 0;
    const neutral = { ...RELEASED_CONTROLS };
    const mockDb = {
      input: {
        characterId: {
          find: () => neutral,
          update: () => {
            writes++;
          },
        },
      },
    };
    expect(releaseAllControls(mockDb, "c")).toBe(false);
    expect(releasePilotControls(mockDb, "c", true)).toBe(false);
    expect(releasePilotControls(mockDb, "c", false)).toBe(false);
    expect(writes).toBe(0);
  }, 30_000);

  it("clears shipAfterburner.requested on releaseInputControl/reclaim so plain W and plain Space never stuck-ignite emergency stop", () => {
    clearSpaceBrakeFlip();
    const s = pilotedShip("space-brake-reclaim-1", undefined, 23);
    const setMoving = () => s.move({ vx: 0, vy: 28, heading: 0, omega: 0 });

    // Hold Shift+Space while moving -> emergency stop active & burner requested
    setMoving();
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setAfterburner(ctx, { enabled: true, sequence: s.next() }),
    );
    s.stepWorldTicks(3);
    const activeBurner = burnerOf(s.db, s.shipId);
    expect(activeBurner?.requested).toBe(true);
    expect(activeBurner?.brakeMode).toBe("emergency");
    expect(activeBurner?.mode).toBe("burn");
    const heatBeforeBlur = activeBurner?.heat ?? 0;
    expect(heatBeforeBlur).toBeGreaterThan(0);

    // Simulate window blur releasing control WITHOUT the client calling setAfterburner(false)
    s.run(s.pilot.auth, (ctx) => worldModule.releaseInputControl(ctx, {}));
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(false);
    expect(burnerOf(s.db, s.shipId)?.requested).toBe(false);

    // Simulate tab refocus reclaiming control
    s.run(s.pilot.auth, (ctx) => worldModule.claimInputControl(ctx, {}));
    const afterReclaim = burnerOf(s.db, s.shipId);
    expect(afterReclaim?.requested).toBe(false);

    // Plain W (no Shift) must NOT ignite afterburner (ordinary rated warmth only)
    const heatAtReclaim = afterReclaim?.heat ?? 0;
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setIntent(ctx, {
        throttle: 1,
        turn: 0,
        dx: 0,
        dy: 0,
        sprint: false,
        sequence: s.next(),
      }),
    );
    s.stepWorldTicks(6);
    const afterPlainW = burnerOf(s.db, s.shipId);
    expect(afterPlainW?.requested).toBe(false);
    expect(afterPlainW?.mode).toBe("");
    // 6 ticks of afterburner would add ~0.048 heat; rated W adds < 0.015.
    expect((afterPlainW?.heat ?? 0) - heatAtReclaim).toBeLessThan(0.02);

    // Plain Space (no Shift) must enter plain "brake", NOT "emergency"
    setMoving();
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    s.stepWorldTicks(3);
    const afterPlainSpace = burnerOf(s.db, s.shipId);
    expect(afterPlainSpace?.requested).toBe(false);
    expect(afterPlainSpace?.brakeMode).toBe("brake");
    expect(afterPlainSpace?.mode).toBe("");

    // Also verify autopilot takeover via setSpaceBrake reports "Manual control" and keeps brake=true
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: false, sequence: s.next() }),
    );
    const pos = s.motion();
    s.run(s.pilot.auth, (ctx) =>
      worldModule.startShipAutopilot(ctx, {
        goalX: pos.x + 1500,
        goalY: pos.y + 1500,
        sequence: s.next(),
      }),
    );
    expect(s.db.shipAutopilot.shipId.find(s.shipId)?.active).toBe(true);
    s.run(s.pilot.auth, (ctx) =>
      worldModule.setSpaceBrake(ctx, { enabled: true, sequence: s.next() }),
    );
    const ap = s.db.shipAutopilot.shipId.find(s.shipId);
    expect(ap?.active).toBe(false);
    expect(ap?.reason).toBe("Manual control");
    expect(s.db.input.characterId.find(s.characterId)?.brake).toBe(true);
  }, 30_000);
});
