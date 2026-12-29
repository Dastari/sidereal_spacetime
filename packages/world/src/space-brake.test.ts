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
});
