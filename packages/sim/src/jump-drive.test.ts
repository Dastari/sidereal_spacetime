import { describe, expect, it } from "vitest";
import {
  JUMP_DRIVE_COOLDOWN_MICROS,
  JUMP_DRIVE_EXIT_MICROS,
  JUMP_DRIVE_OPENING_MICROS,
  checkQuantumFuel,
  chooseJumpArrivalPoint,
  evaluateJumpDriveStart,
  jumpDriveChargeDurationS,
  quantumFuelRequiredL,
  stepJumpDriveSequence,
  type JumpDriveSequenceState,
  type JumpDriveStartInput,
} from "./jump-drive";
import { jumpTravelMicros } from "./jump-travel";

const baseStart = (
  over: Partial<JumpDriveStartInput> = {},
): JumpDriveStartInput => ({
  sizeClass: "L",
  installed: true,
  driveDamaged: false,
  phase: "standby",
  nowMicros: 1_000_000n,
  cooldownUntilMicros: 0n,
  docked: false,
  inGate: false,
  distanceM: 800_000_000,
  powerAvailableKw: 2_000,
  shipMassKg: 158_000,
  fuelAvailableL: 280,
  ...over,
});

describe("jump-drive pure rules", () => {
  it("computes quantum fuel and proportional charge time per the released rules", () => {
    // Wiki table checks: mass_t * (0.25 + 0.45 * million_km)
    expect(Math.round(quantumFuelRequiredL(95_000, 800_000_000))).toBe(58);
    expect(Math.round(quantumFuelRequiredL(95_000, 57_000_000))).toBe(26);
    expect(Math.round(quantumFuelRequiredL(163_000, 800_000_000))).toBe(99);
    expect(Math.round(quantumFuelRequiredL(218_000, 800_000_000))).toBe(133);

    const short = checkQuantumFuel(65.43, 99.43);
    expect(short.ok).toBe(false);
    expect(short.text).toBe("Needs 99 l of quantum fuel. 34 l missing.");
    expect(checkQuantumFuel(120, 99).oneWayOnly).toBe(true);
    expect(checkQuantumFuel(220, 99).oneWayOnly).toBe(false);

    expect(jumpDriveChargeDurationS("L", 2_000)).toBe(15);
    expect(jumpDriveChargeDurationS("XL", 2_000)).toBe(20);
    expect(jumpDriveChargeDurationS("L", 1_714)).toBeCloseTo(17.5, 1);
    expect(jumpDriveChargeDurationS("L", 1_499)).toBe(Infinity);
  });

  it("refuses each invalid condition once", () => {
    const check = (over: Partial<JumpDriveStartInput>) =>
      evaluateJumpDriveStart(baseStart(over));
    expect(check({ sizeClass: "M" })).toMatchObject({
      ok: false,
      code: "only_large_ships",
    });
    expect(check({ installed: false })).toMatchObject({
      ok: false,
      code: "no_drive",
    });
    expect(check({ driveDamaged: true })).toMatchObject({
      ok: false,
      code: "drive_damaged",
    });
    expect(check({ phase: "charging" })).toMatchObject({
      ok: false,
      code: "already_active",
    });
    expect(check({ cooldownUntilMicros: 61_000_000n })).toMatchObject({
      ok: false,
      code: "on_cooldown",
    });
    expect(check({ docked: true })).toMatchObject({
      ok: false,
      code: "ship_docked",
    });
    expect(check({ inGate: true })).toMatchObject({
      ok: false,
      code: "in_gate",
    });
    expect(
      check({ heldBackReason: "Somebody of your crew is outside" }),
    ).toMatchObject({ ok: false, code: "held_back" });
    expect(check({ exclusionName: "Keystone" })).toMatchObject({
      ok: false,
      code: "too_close_to_obstacle",
    });
    expect(check({ distanceM: 1_200_000_000 })).toMatchObject({
      ok: false,
      code: "out_of_range",
    });
    expect(check({ distanceM: 1_000 })).toMatchObject({
      ok: false,
      code: "too_close_to_target",
    });
    expect(check({ powerAvailableKw: 1_400 })).toMatchObject({
      ok: false,
      code: "insufficient_power",
    });
    expect(check({ fuelAvailableL: 40 })).toMatchObject({
      ok: false,
      code: "insufficient_fuel",
    });
  });

  it("runs a jump as one unit and deducts quantum fuel exactly once on departure", () => {
    const start = evaluateJumpDriveStart(
      baseStart({ powerAvailableKw: 1_500 }),
    );
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    expect(start.chargeDurationS).toBeCloseTo(20, 5); // 15 s * (2000 / 1500)

    let state: JumpDriveSequenceState = {
      phase: "charging",
      phaseStartedAtMicros: 0n,
      phaseDurationMicros: 20_000_000n,
      lastSteppedMicros: 0n,
      cooldownUntilMicros: 0n,
      energyChargedMJ: 0,
      energyRequiredMJ: start.energyRequiredMJ,
      powerAvailableKw: 1_500,
      fuelPlannedL: start.fuelRequiredL,
      fuelAvailableL: 280,
      sequenceId: 1n,
      reasonCode: "",
    };
    const env = (nowMicros: bigint) => ({
      nowMicros,
      pilotAtHelm: true,
      docked: false,
      inGate: false,
      driveDamaged: false,
      powerAvailableKw: 1_500,
      distanceM: 1.2e9,
    });
    // Halfway through charge (10 s @ 1.5 MW = 15 MJ of 30 MJ): still charging, fuel untouched.
    let res = stepJumpDriveSequence(state, env(10_000_000n));
    state = res.state;
    expect(state.phase).toBe("charging");
    expect(state.fuelAvailableL).toBe(280);
    // Finish charging at 20 s -> opening, fuel still untouched.
    res = stepJumpDriveSequence(state, env(20_000_000n));
    state = res.state;
    expect(state.phase).toBe("opening");
    expect(state.fuelAvailableL).toBe(280);
    // Finish opening -> transit, fuel taken ONCE.
    res = stepJumpDriveSequence(
      state,
      env(20_000_000n + JUMP_DRIVE_OPENING_MICROS),
    );
    state = res.state;
    expect(state.phase).toBe("transit");
    expect(res.events).toEqual([
      { kind: "departure_commit", fuelConsumedL: start.fuelRequiredL },
    ]);
    expect(state.fuelAvailableL).toBeCloseTo(280 - start.fuelRequiredL, 6);
    const afterDepartFuel = state.fuelAvailableL;
    // Finish transit -> exit, fuel unchanged.
    const tArrive =
      20_000_000n + JUMP_DRIVE_OPENING_MICROS + jumpTravelMicros(1.2e9);
    expect(stepJumpDriveSequence(state, env(tArrive - 1n)).state).toBe(state);
    res = stepJumpDriveSequence(state, env(tArrive));
    state = res.state;
    expect(state.phase).toBe("exit");
    expect(res.events).toEqual([{ kind: "arrival_commit" }]);
    expect(state.fuelAvailableL).toBe(afterDepartFuel);
    // Finish exit -> 10-minute cooldown.
    const tDone = tArrive + JUMP_DRIVE_EXIT_MICROS;
    res = stepJumpDriveSequence(state, env(tDone));
    state = res.state;
    expect(state.phase).toBe("cooldown");
    expect(state.cooldownUntilMicros).toBe(tDone + JUMP_DRIVE_COOLDOWN_MICROS);
    // Cooldown ticks before cooldownUntilMicros return the exact same state (no write).
    const midCool = stepJumpDriveSequence(state, env(tDone + 60_000_000n));
    expect(midCool.state).toBe(state);
    expect(midCool.events).toEqual([]);
    // Cooldown ends -> standby.
    res = stepJumpDriveSequence(state, env(tDone + JUMP_DRIVE_COOLDOWN_MICROS));
    expect(res.state.phase).toBe("standby");
  });

  it("places arrival outside a planet when target is the planet centre, and returns undefined if blocked", () => {
    const planetCentre = { x: 100_000, y: 200_000 };
    const planet = { ...planetCentre, clearanceM: 50_500 };
    const spot = chooseJumpArrivalPoint(
      "ship-1:1",
      { x: 0, y: 0 },
      planetCentre,
      [planet],
      25,
    );
    expect(spot).toBeDefined();
    const dist = Math.hypot(spot!.x - planetCentre.x, spot!.y - planetCentre.y);
    expect(dist).toBeGreaterThanOrEqual(50_525);

    // Every ring blocked by surrounding hazards (none containing target) -> returns undefined.
    const impossible = chooseJumpArrivalPoint(
      "ship-1:2",
      { x: 0, y: 0 },
      planetCentre,
      Array.from({ length: 12 }, (_, i) => {
        const a = (i * Math.PI * 2) / 12;
        return {
          x: planetCentre.x + Math.cos(a) * 18_000,
          y: planetCentre.y + Math.sin(a) * 18_000,
          clearanceM: 17_000,
        };
      }),
      25,
    );
    expect(impossible).toBeUndefined();
  });
});
