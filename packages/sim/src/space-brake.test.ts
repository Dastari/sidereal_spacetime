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
  estimateTurnTime,
  IDLE_FLIP_MEMORY,
  SPACE_BRAKE,
  type FlipMemory,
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
  options: {
    withHeat?: boolean;
    heat0?: number;
    turn?: number;
    maxSteps?: number;
    heading0?: number;
    omega0?: number;
  } = {},
) {
  const maxSteps = options.maxSteps ?? 12_000;
  let motion = {
    x: 0,
    y: 0,
    vx: vx0,
    vy: vy0,
    heading: options.heading0 ?? 0,
    omega: options.omega0 ?? 0,
  };
  let flipMemory: FlipMemory = IDLE_FLIP_MEMORY;
  let prevFlipping = false;
  let flipped = false;
  let flipStarts = 0;
  let flipEnds = 0;
  let flipChanges = 0;
  let totalRotationRad = 0;
  let heat = { heat: options.heat0 ?? 0, locked: false };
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
          prevFlip: flipMemory,
        },
      );
      if (stopped.flipping !== prevFlipping) {
        flipChanges++;
        if (stopped.flipping) flipStarts++;
        else flipEnds++;
      }
      prevFlipping = stopped.flipping;
      flipMemory = stopped.flipMemory;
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
    const dHeading = Math.atan2(
      Math.sin(flight.motion.heading - motion.heading),
      Math.cos(flight.motion.heading - motion.heading),
    );
    totalRotationRad += Math.abs(dHeading);
    const nextSpeed = Math.hypot(flight.motion.vx, flight.motion.vy);
    const stopLin =
      (speed === 0 && nextSpeed <= 1e-12) ||
      (nextSpeed < speed && nextSpeed <= SYSTEM_CONTROL_REST.metresPerSecond);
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
    flipStarts,
    flipEnds,
    flipChanges,
    totalRotationDeg: (totalRotationRad * 180) / Math.PI,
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

  it("never ignites afterburner at 0 m/s when pilot holds Shift+Space with A/D", () => {
    let s = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
    let flipMemory: FlipMemory = IDLE_FLIP_MEMORY;
    for (let i = 0; i < 60; i++) {
      const stopped = applySpaceBrake(
        {
          bodyId: "wren",
          enabled: true,
          intent: { throttle: 0, turn: 1 },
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
          prevFlip: flipMemory,
        },
      );
      expect(stopped.mode).toBe("");
      expect(stopped.allBoosted).toBe(false);
      expect(stopped.engines.size).toBe(0);
      expect(stopped.flipping).toBe(false);
      flipMemory = stopped.flipMemory;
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
      expect(Math.hypot(s.vx, s.vy)).toBeLessThan(1e-9);
    }
    expect(s.omega).toBeGreaterThan(0.1);
  });

  it("keeps estimateTurnTime continuous across 0, switching curve, and ±π", () => {
    const env = albatross.envelope;
    const prof = PREFAB_FLIGHT_PROFILE;
    const step = 0.0005;
    // Analytic Hölder modulus of a double-integrator minimum time + settle ramp.
    const aMin = Math.min(env.angularPositive, env.angularNegative);
    const maxStepJump =
      (1 + 2 / Math.max(1, prof.angularGain)) * 2 * Math.sqrt(step / aMin) +
      0.02;
    for (const omega of [-1.2, -0.5, 0, 0.5, 1.2]) {
      let prev: number | undefined;
      for (let i = -6283; i <= 6283; i++) {
        const dH = i * step;
        const t = estimateTurnTime(dH, omega, env, prof);
        expect(Number.isFinite(t) && t >= 0).toBe(true);
        if (prev !== undefined) {
          expect(Math.abs(t - prev)).toBeLessThan(maxStepJump);
        }
        prev = t;
      }
      // Continuity across ±π seam
      const tPos = estimateTurnTime(Math.PI - step / 2, omega, env, prof);
      const tNeg = estimateTurnTime(-Math.PI + step / 2, omega, env, prof);
      expect(Math.abs(tPos - tNeg)).toBeLessThan(maxStepJump);
    }
    expect(estimateTurnTime(0, 0, env, prof)).toBe(0);
  });

  it("handles review edge cases (Albatross 172.2 m/s & Bastion 141 m/s) in at most one smooth turn", () => {
    const albSp = simulateStop(
      albatross.mass,
      albatross.actuators,
      albatross.envelope,
      0,
      172.2,
      "space",
      { heading0: 1.13, omega0: 1.08 },
    );
    const albEm = simulateStop(
      albatross.mass,
      albatross.actuators,
      albatross.envelope,
      0,
      172.2,
      "emergency",
      { heading0: 1.13, omega0: 1.08 },
    );
    const albSpinBrakeDeg =
      ((0.5 * 1.08 * 1.08) /
        (Math.min(
          albatross.envelope.angularPositive,
          albatross.envelope.angularNegative,
        ) *
          SPACE_BRAKE.emergencyThrust)) *
      (180 / Math.PI);
    expect(albEm.flipStarts).toBeLessThanOrEqual(1);
    expect(albEm.flipEnds).toBeLessThanOrEqual(1);
    expect(albEm.totalRotationDeg).toBeLessThan(albSpinBrakeDeg + 205);
    expect(albEm.finalSpeed).toBe(0);
    expect(albEm.seconds).toBeLessThanOrEqual(albSp.seconds);

    const basSp = simulateStop(
      bastion.mass,
      bastion.actuators,
      bastion.envelope,
      0,
      141,
      "space",
      { heading0: -0.39, omega0: -1.12 },
    );
    const basEm = simulateStop(
      bastion.mass,
      bastion.actuators,
      bastion.envelope,
      0,
      141,
      "emergency",
      { heading0: -0.39, omega0: -1.12 },
    );
    const basSpinBrakeDeg =
      ((0.5 * 1.12 * 1.12) /
        (Math.min(
          bastion.envelope.angularPositive,
          bastion.envelope.angularNegative,
        ) *
          SPACE_BRAKE.emergencyThrust)) *
      (180 / Math.PI);
    expect(basEm.flipStarts).toBeLessThanOrEqual(1);
    expect(basEm.flipEnds).toBeLessThanOrEqual(1);
    expect(basEm.totalRotationDeg).toBeLessThan(basSpinBrakeDeg + 205);
    expect(basEm.finalSpeed).toBe(0);
    expect(basEm.seconds).toBeLessThanOrEqual(basSp.seconds);
  });

  it("sweep over speed, heading, and spin across five plans: <=1 flip, bounded turn, rest 0, <= Space", () => {
    const plans = [
      ["Wren (S)", wren, false],
      ["Bastion (L)", bastion, false],
      ["Albatross (XL-drive)", albatross, false],
      ["Wren (no retro)", noRetro, true],
      ["Bastion (broken drive)", broken, false],
    ] as const;
    const speeds = [20, 35, 90, 141, 172.2, 200];
    const headings = [-0.39, 0, 1.13, Math.PI / 2, 2.4, Math.PI];
    const omegas = [-1.12, 0, 1.08];
    const rows: string[] = [];

    for (const [name, ship, lacksRetro] of plans) {
      let cases = 0;
      let flippedCount = 0;
      let maxStarts = 0;
      let maxEnds = 0;
      let maxRotZeroSpinDeg = 0;
      let maxExcessRotDeg = 0;
      let maxFinalSpeed = 0;
      let worstVsSpaceS = -Infinity;
      const aAngBoosted =
        Math.min(ship.envelope.angularPositive, ship.envelope.angularNegative) *
        SPACE_BRAKE.emergencyThrust;
      for (const speed of speeds) {
        for (const heading0 of headings) {
          for (const omega0 of omegas) {
            cases++;
            const em = simulateStop(
              ship.mass,
              ship.actuators,
              ship.envelope,
              0,
              speed,
              "emergency",
              { heading0, omega0 },
            );
            const sp = simulateStop(
              ship.mass,
              ship.actuators,
              ship.envelope,
              0,
              speed,
              "space",
              { heading0, omega0 },
            );
            if (em.flipped) flippedCount++;
            maxStarts = Math.max(maxStarts, em.flipStarts);
            maxEnds = Math.max(maxEnds, em.flipEnds);
            const spinBrakeDeg =
              ((0.5 * omega0 * omega0) / Math.max(0.05, aAngBoosted)) *
              (180 / Math.PI);
            const excessRotDeg = Math.max(
              0,
              em.totalRotationDeg - spinBrakeDeg,
            );
            if (omega0 === 0)
              maxRotZeroSpinDeg = Math.max(
                maxRotZeroSpinDeg,
                em.totalRotationDeg,
              );
            maxExcessRotDeg = Math.max(maxExcessRotDeg, excessRotDeg);
            maxFinalSpeed = Math.max(maxFinalSpeed, em.finalSpeed);

            const tag = `${name} v=${speed} h=${heading0.toFixed(2)} w=${omega0}`;
            expect(em.flipStarts, `${tag} flipStarts`).toBeLessThanOrEqual(1);
            expect(em.flipEnds, `${tag} flipEnds`).toBeLessThanOrEqual(1);
            expect(em.finalSpeed, `${tag} finalSpeed`).toBe(0);
            // At most half a turn (180°) + settling beyond mandatory initial spin braking.
            expect(
              excessRotDeg,
              `${tag} rotBeyondSpinBrake`,
            ).toBeLessThanOrEqual(205);
            if (!lacksRetro || sp.finalSpeed === 0) {
              const delta = em.seconds - sp.seconds;
              worstVsSpaceS = Math.max(worstVsSpaceS, delta);
              expect(em.seconds, `${tag} <= Space`).toBeLessThanOrEqual(
                sp.seconds + 1e-9,
              );
            }
          }
        }
      }
      rows.push(
        `${name}: cases=${cases}, flips=${flippedCount}, maxStarts=${maxStarts}, maxEnds=${maxEnds}, maxRot(w=0)=${maxRotZeroSpinDeg.toFixed(1)}°, maxRotAboveSpinBrake=${maxExcessRotDeg.toFixed(1)}°, maxFinalV=${maxFinalSpeed}, worstEmMinusSpace=${worstVsSpaceS === -Infinity ? "n/a" : worstVsSpaceS.toFixed(2) + "s"}`,
      );
    }
    console.log("SWEEP SUMMARY:\n" + rows.join("\n"));
  }, 120_000);

  it("handles real heat cycles (mid-flip overheat pause/resume) and initial spin without ever being slower than plain Space", () => {
    const cathedral = compilePrefabFlight(
      prefabById("au.l.cathedral-plan")!,
      catalog,
    );
    const mule = compilePrefabFlight(prefabById("ind.m.mule-plan")!, catalog);
    const albatross5x = {
      ...albatross,
      mass: {
        ...albatross.mass,
        massKg: albatross.mass.massKg * 5,
        inertiaKgM2: albatross.mass.inertiaKgM2 * 5,
      },
      envelope: {
        forward: albatross.envelope.forward / 5,
        reverse: albatross.envelope.reverse / 5,
        left: albatross.envelope.left / 5,
        right: albatross.envelope.right / 5,
        angularPositive: albatross.envelope.angularPositive / 5,
        angularNegative: albatross.envelope.angularNegative / 5,
      },
    };

    const reviewRepros = [
      {
        name: "Albatross v=200 h=0 w=0 heat0=0.7",
        ship: albatross,
        v: 200,
        vAng: 0,
        heading0: 0,
        omega0: 0,
        heat0: 0.7,
        maxRotDeg: 215,
      },
      {
        name: "Cathedral v=146.7 vAng=0.66 h=-0.36 w=1.08",
        ship: cathedral,
        v: 146.7,
        vAng: 0.66,
        heading0: -0.36,
        omega0: 1.08,
        heat0: 0,
        maxRotDeg: undefined,
      },
      {
        name: "Albatross 5x-mass v=200 h=0 w=0",
        ship: albatross5x,
        v: 200,
        vAng: 0,
        heading0: 0,
        omega0: 0,
        heat0: 0,
        maxRotDeg: 205,
      },
      {
        name: "Albatross v=285.3 vAng=4.12 h=-2.86 w=-1.99",
        ship: albatross,
        v: 285.3,
        vAng: 4.12,
        heading0: -2.86,
        omega0: -1.99,
        heat0: 0,
        maxRotDeg: undefined,
      },
      {
        name: "Bastion v=266.7 vAng=2.50 h=-0.23 w=-1.98",
        ship: bastion,
        v: 266.7,
        vAng: 2.5,
        heading0: -0.23,
        omega0: -1.98,
        heat0: 0,
        maxRotDeg: undefined,
      },
      {
        name: "Mule v=11.2 vAng=5.55 h=-0.58 w=-1.25",
        ship: mule,
        v: 11.2,
        vAng: 5.55,
        heading0: -0.58,
        omega0: -1.25,
        heat0: 0,
        maxRotDeg: undefined,
      },
    ];

    for (const c of reviewRepros) {
      const vx0 = -c.v * Math.sin(c.vAng);
      const vy0 = c.v * Math.cos(c.vAng);
      const sp = simulateStop(
        c.ship.mass,
        c.ship.actuators,
        c.ship.envelope,
        vx0,
        vy0,
        "space",
        {
          withHeat: true,
          heat0: c.heat0,
          heading0: c.heading0,
          omega0: c.omega0,
          maxSteps: 30_000,
        },
      );
      const em = simulateStop(
        c.ship.mass,
        c.ship.actuators,
        c.ship.envelope,
        vx0,
        vy0,
        "emergency",
        {
          withHeat: true,
          heat0: c.heat0,
          heading0: c.heading0,
          omega0: c.omega0,
          maxSteps: 30_000,
        },
      );
      expect(em.finalSpeed, `${c.name} finalSpeed`).toBe(0);
      expect(em.seconds, `${c.name} Em <= Space`).toBeLessThanOrEqual(
        sp.seconds + 1e-9,
      );
      if (c.maxRotDeg !== undefined) {
        expect(
          em.totalRotationDeg,
          `${c.name} totalRotationDeg`,
        ).toBeLessThanOrEqual(c.maxRotDeg);
      } else {
        expect(
          em.totalRotationDeg,
          `${c.name} rot bounded vs Space`,
        ).toBeLessThanOrEqual(sp.totalRotationDeg + 205);
      }
    }

    // Real-heat sweep across 5 plans, speeds, headings, and initial spins.
    const heatPlans = [
      ["Wren (S)", wren],
      ["Mule (M)", mule],
      ["Bastion (L)", bastion],
      ["Albatross (L)", albatross],
      ["Cathedral (L)", cathedral],
    ] as const;
    const speeds = [15, 60, 150, 220];
    const headings = [-0.4, 0, 1.5, Math.PI];
    const omegas = [-1.5, 0, 1.2];
    const summary: string[] = [];

    for (const [name, ship] of heatPlans) {
      let cases = 0;
      let worstEmMinusSpace = -Infinity;
      let maxFinalV = 0;
      for (const speed of speeds) {
        for (const heading0 of headings) {
          for (const omega0 of omegas) {
            cases++;
            const sp = simulateStop(
              ship.mass,
              ship.actuators,
              ship.envelope,
              0,
              speed,
              "space",
              { withHeat: true, heading0, omega0, maxSteps: 20_000 },
            );
            const em = simulateStop(
              ship.mass,
              ship.actuators,
              ship.envelope,
              0,
              speed,
              "emergency",
              { withHeat: true, heading0, omega0, maxSteps: 20_000 },
            );
            const tag = `${name} heat v=${speed} h=${heading0.toFixed(2)} w=${omega0}`;
            maxFinalV = Math.max(maxFinalV, em.finalSpeed);
            worstEmMinusSpace = Math.max(
              worstEmMinusSpace,
              em.seconds - sp.seconds,
            );
            expect(em.finalSpeed, `${tag} finalSpeed`).toBe(0);
            expect(em.seconds, `${tag} Em <= Space`).toBeLessThanOrEqual(
              sp.seconds + 1e-9,
            );
          }
        }
      }
      summary.push(
        `${name}: cases=${cases}, maxFinalV=${maxFinalV}, worstEmMinusSpace=${worstEmMinusSpace.toFixed(2)}s`,
      );
    }
    console.log("REAL-HEAT SWEEP SUMMARY:\n" + summary.join("\n"));
  }, 180_000);
});
