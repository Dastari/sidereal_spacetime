import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { compilePrefabFlight } from "./prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import {
  deriveEnvelope,
  solveFlight,
  type Actuator,
  type FlightEnvelope,
} from "./ifcs";
import {
  cruiseBrakes,
  overdrive,
  stepEngineHeat,
  type OverdriveMode,
} from "./afterburner";
import {
  applySpaceBrake,
  brakeStopDistanceM,
  decideFlipBurn,
  SPACE_BRAKE,
} from "./space-brake";
import {
  atDraftHelm,
  compileDraftFlight,
  stepDraftFlight,
} from "./draft-flight";
import { SYSTEM_CONTROL_REST, type SystemFlightControl } from "./system-space";

const catalog = defaultPrefabComponentCatalog();

function simulateStop(
  mass: ReturnType<typeof compilePrefabFlight>["mass"],
  actuators: readonly Actuator[],
  envelope: FlightEnvelope,
  vx0: number,
  vy0: number,
  mode: "letgo" | "space" | "emergency",
  options: { withHeat?: boolean; turn?: number; maxSteps?: number } = {},
) {
  const maxSteps = options.maxSteps ?? 12_000;
  let motion = { x: 0, y: 0, vx: vx0, vy: vy0, heading: 0, omega: 0 };
  let prevFlip = false;
  let flipped = false;
  let flipChanges = 0;
  let heat = { heat: 0, locked: false };
  let steps = 0;
  for (; steps < maxSteps; steps++) {
    const speed = Math.hypot(motion.vx, motion.vy);
    if (speed === 0 && (options.turn ? true : motion.omega === 0)) break;
    const baseControl: SystemFlightControl = {
      bodyId: "test",
      enabled: true,
      intent: { throttle: 0, turn: options.turn ?? 0 },
      mass,
      actuators,
      envelope,
      profile: PREFAB_FLIGHT_PROFILE,
      maxForwardSpeed: SHIP_FLIGHT_SPEED.forward,
      maxReverseSpeed: SHIP_FLIGHT_SPEED.reverse,
    };
    let activeControl: SystemFlightControl = baseControl;
    let driveMode: OverdriveMode = "";
    let engines: ReadonlySet<string> = new Set();
    if (mode === "letgo") {
      const brakes = cruiseBrakes(motion, SHIP_FLIGHT_SPEED.forward);
      if (brakes.length) {
        activeControl = overdrive(baseControl, "brake", mass.massKg, brakes);
        driveMode = "brake";
      }
    } else {
      const emergency =
        mode === "emergency" && !(options.withHeat && heat.locked);
      const stopped = applySpaceBrake(
        baseControl,
        motion,
        SHIP_FLIGHT_SPEED.forward,
        {
          brake: true,
          emergency,
          emergencyRequested: mode === "emergency",
          prevFlip,
        },
      );
      if (stopped.flipping !== prevFlip) flipChanges++;
      prevFlip = stopped.flipping;
      if (stopped.flipping) flipped = true;
      activeControl = stopped.control;
      driveMode = stopped.mode;
      engines = stopped.engines;
    }
    const desired = activeControl.desired ?? {
      vx: 0,
      vy: 0,
      angularVelocity:
        (options.turn ?? 0) * activeControl.profile.maxAngularSpeed,
    };
    const flight = solveFlight(
      motion,
      desired,
      mass,
      activeControl.actuators,
      true,
      activeControl.profile,
      activeControl.envelope,
    );
    const nextSpeed = Math.hypot(flight.motion.vx, flight.motion.vy);
    const stopLin =
      nextSpeed < speed && nextSpeed <= SYSTEM_CONTROL_REST.metresPerSecond;
    const stopAng =
      !options.turn &&
      desired.heading === undefined &&
      Math.abs(flight.motion.omega) < Math.abs(motion.omega) &&
      Math.abs(flight.motion.omega) <= SYSTEM_CONTROL_REST.radiansPerSecond;
    motion = {
      ...flight.motion,
      vx: stopLin ? 0 : flight.motion.vx,
      vy: stopLin ? 0 : flight.motion.vy,
      omega: stopAng ? 0 : flight.motion.omega,
    };
    if (options.withHeat && steps % 3 === 2) {
      let load = 0;
      for (const c of flight.commands)
        if (engines.has(c.id)) load = Math.max(load, c.throttle);
      heat = stepEngineHeat(heat, load, driveMode);
    }
  }
  return {
    seconds: steps / 60,
    metres: Math.hypot(motion.x, motion.y),
    finalSpeed: Math.hypot(motion.vx, motion.vy),
    finalOmega: motion.omega,
    flipped,
    flipChanges,
    heat,
    motion,
  };
}

describe("space brake and emergency stop", () => {
  const wren = compilePrefabFlight(prefabById("fed.s.wren-plan")!, catalog);
  const bastion = compilePrefabFlight(
    prefabById("fed.l.bastion-plan")!,
    catalog,
  );
  const albatross = compilePrefabFlight(
    prefabById("fed.l.albatross-plan")!,
    catalog,
  );
  const noRetroActs = wren.actuators.filter(
    (a) => Math.cos(a.rotation) >= -0.999999,
  );
  const noRetro = {
    mass: wren.mass,
    actuators: noRetroActs,
    envelope: {
      ...deriveEnvelope(noRetroActs, wren.mass),
      cruiseSpeed: wren.envelope.cruiseSpeed,
    },
  };
  const brokenDriveId = bastion.actuators.find(
    (a) => Math.cos(a.rotation) > 0.999999 && !a.definitionId?.includes("#"),
  )!.placedObjectId;
  const brokenActs = bastion.actuators.map((a) =>
    a.placedObjectId.startsWith(brokenDriveId) ? { ...a, availability: 0 } : a,
  );
  const broken = {
    mass: bastion.mass,
    actuators: brokenActs,
    envelope: {
      ...deriveEnvelope(brokenActs, bastion.mass),
      cruiseSpeed: bastion.envelope.cruiseSpeed,
    },
  };

  it.each([
    ["Wren (S)", wren, false],
    ["Bastion (L)", bastion, false],
    ["Albatross (XL-drive)", albatross, false],
    ["Wren without retro jets", noRetro, true],
    ["Bastion with one broken drive", broken, false],
  ] as const)(
    "%s: Space <= let-go, Shift+Space <= Space, exact rest 0 everywhere",
    (_name, ship, lacksRetro) => {
      const cruise = ship.envelope.cruiseSpeed ?? 150;
      const cases = [
        ["ordinary", 0, SHIP_FLIGHT_SPEED.forward],
        ["cruise", 0, cruise],
        ["slide", SHIP_FLIGHT_SPEED.forward, 0],
      ] as const;
      for (const [label, vx, vy] of cases) {
        const lg = simulateStop(
          ship.mass,
          ship.actuators,
          ship.envelope,
          vx,
          vy,
          "letgo",
        );
        const sp = simulateStop(
          ship.mass,
          ship.actuators,
          ship.envelope,
          vx,
          vy,
          "space",
        );
        const em = simulateStop(
          ship.mass,
          ship.actuators,
          ship.envelope,
          vx,
          vy,
          "emergency",
        );

        expect(em.finalSpeed, `${label} emergency rest`).toBe(0);
        if (!lacksRetro || label === "slide") {
          expect(sp.finalSpeed, `${label} space rest`).toBe(0);
          expect(
            sp.seconds,
            `${label} space time <= letgo`,
          ).toBeLessThanOrEqual(lg.seconds);
          expect(sp.metres, `${label} space dist <= letgo`).toBeLessThanOrEqual(
            lg.metres + 1e-6,
          );
          // Space must stop clearly sooner to complete rest than letting go.
          expect(
            sp.seconds,
            `${label} space clearly faster than letgo`,
          ).toBeLessThan(lg.seconds - 2);
          expect(
            em.seconds,
            `${label} emerg time <= space`,
          ).toBeLessThanOrEqual(sp.seconds);
          expect(em.metres, `${label} emerg dist <= space`).toBeLessThanOrEqual(
            sp.metres + 1e-6,
          );
        } else {
          // Without retro jets, emergency stop flips to burn main drives and halts cleanly.
          expect(em.flipped, `${label} no-retro flips`).toBe(true);
          expect(em.seconds).toBeLessThan(15);
        }
        // Flip decision must not flicker: at most one entry and one release near rest.
        expect(em.flipChanges, `${label} no flicker`).toBeLessThanOrEqual(2);
      }
    },
    30_000,
  );

  it("holds at exact rest with zero jitter once stopped", () => {
    let s = { x: 0, y: 0, vx: 0, vy: 0, heading: 0.4, omega: 0 };
    for (let i = 0; i < 60; i++) {
      const stopped = applySpaceBrake(
        {
          bodyId: "wren",
          enabled: true,
          intent: { throttle: 1, turn: 0 },
          mass: wren.mass,
          actuators: wren.actuators,
          envelope: wren.envelope,
          profile: PREFAB_FLIGHT_PROFILE,
          maxForwardSpeed: 30,
          maxReverseSpeed: 12,
        },
        s,
        30,
        {
          brake: true,
          emergency: true,
          emergencyRequested: true,
          prevFlip: false,
        },
      );
      expect(stopped.mode).toBe("");
      expect(stopped.brakeMode).toBe("emergency");
      const r = solveFlight(
        s,
        stopped.control.desired!,
        wren.mass,
        stopped.control.actuators,
        true,
        stopped.control.profile,
        stopped.control.envelope,
      );
      s = r.motion;
      expect(Math.hypot(s.vx, s.vy)).toBe(0);
      expect(s.omega).toBe(0);
      expect(r.commands.every((c) => c.throttle === 0)).toBe(true);
    }
  });

  it("lets pilot keep manual A/D steering during brake and suppresses flip-and-burn", () => {
    const res = simulateStop(
      albatross.mass,
      albatross.actuators,
      albatross.envelope,
      30,
      0,
      "emergency",
      { turn: 1 },
    );
    expect(res.flipped).toBe(false);
    expect(res.finalSpeed).toBe(0);
    expect(res.motion.omega).toBeGreaterThan(0.05);
  });

  it("never flips at low speed and uses hysteresis without flickering", () => {
    const low = decideFlipBurn(
      { vx: 0, vy: SPACE_BRAKE.flipMinSpeedMs - 1, heading: 0, omega: 0 },
      noRetro.envelope,
      noRetro.envelope,
      PREFAB_FLIGHT_PROFILE,
      false,
      false,
    );
    expect(low.flip).toBe(false);

    const entered = decideFlipBurn(
      { vx: 30, vy: 0, heading: 0, omega: 0 },
      albatross.envelope,
      albatross.envelope,
      PREFAB_FLIGHT_PROFILE,
      false,
      false,
    );
    expect(entered.flip).toBe(true);

    const stayed = decideFlipBurn(
      { vx: 6, vy: 0, heading: 0, omega: 0 },
      albatross.envelope,
      albatross.envelope,
      PREFAB_FLIGHT_PROFILE,
      true,
      false,
    );
    expect(stayed.flip).toBe(true);

    const released = decideFlipBurn(
      { vx: SPACE_BRAKE.flipReleaseSpeedMs - 0.5, vy: 0, heading: 0, omega: 0 },
      albatross.envelope,
      albatross.envelope,
      PREFAB_FLIGHT_PROFILE,
      true,
      false,
    );
    expect(released.flip).toBe(false);
  });

  it("falls back to plain brake when emergency burner overheats", () => {
    const res = simulateStop(
      albatross.mass,
      albatross.actuators,
      albatross.envelope,
      0,
      200,
      "emergency",
      { withHeat: true },
    );
    expect(res.finalSpeed).toBe(0);
    // Burner heats up during the long cruise stop, trips, and plain brake finishes cleanly.
    expect(res.seconds).toBeLessThan(40);
  });

  it("estimates falling stopping distance with emergency <= plain", () => {
    const d30Plain = brakeStopDistanceM(
      { vx: 0, vy: 30, heading: 0 },
      bastion.envelope,
      "brake",
      PREFAB_FLIGHT_PROFILE,
    )!;
    const d30Emerg = brakeStopDistanceM(
      { vx: 0, vy: 30, heading: 0 },
      bastion.envelope,
      "emergency",
      PREFAB_FLIGHT_PROFILE,
    )!;
    const d15Plain = brakeStopDistanceM(
      { vx: 0, vy: 15, heading: 0 },
      bastion.envelope,
      "brake",
      PREFAB_FLIGHT_PROFILE,
    )!;
    const d0 = brakeStopDistanceM(
      { vx: 0, vy: 0, heading: 0 },
      bastion.envelope,
      "brake",
      PREFAB_FLIGHT_PROFILE,
    )!;
    expect(d30Emerg).toBeLessThan(d30Plain);
    expect(d15Plain).toBeLessThan(d30Plain);
    expect(d0).toBe(0);
  });

  it("works the same in draft trial flight (draft-flight.ts)", () => {
    const model = compileDraftFlight(
      prefabById("fed.s.wren-plan")!,
      catalog.revision,
    );
    const state = atDraftHelm(model, 120);
    // Accelerate forward first
    stepDraftFlight(
      model,
      state,
      {
        throttle: 1,
        turn: 0,
        fire: false,
        target: 0,
        aimX: 0,
        aimY: 0,
        boost: false,
        cruise: false,
        brake: false,
      },
      60,
    );
    const vStart = Math.hypot(state.frame.motion.vx, state.frame.motion.vy);
    expect(vStart).toBeGreaterThan(20);
    // Engage Shift+Space emergency stop even while throttle=1 and cruise=true are sent
    const fuelBefore = state.frame.fuel;
    stepDraftFlight(
      model,
      state,
      {
        throttle: 1,
        turn: 0,
        fire: false,
        target: 0,
        aimX: 0,
        aimY: 0,
        boost: true,
        cruise: true,
        brake: true,
      },
      20,
    );
    expect(state.frame.brakeMode).toBe("emergency");
    expect(state.frame.fuel).toBeLessThan(fuelBefore);
    expect(state.engine.heat).toBeGreaterThan(0);
    stepDraftFlight(
      model,
      state,
      {
        throttle: 1,
        turn: 0,
        fire: false,
        target: 0,
        aimX: 0,
        aimY: 0,
        boost: true,
        cruise: true,
        brake: true,
      },
      80,
    );
    expect(Math.hypot(state.frame.motion.vx, state.frame.motion.vy)).toBe(0);
  });
});
