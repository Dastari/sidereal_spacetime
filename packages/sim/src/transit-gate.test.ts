import { describe, expect, it } from "vitest";
import {
  DEFAULT_JUMP_GATE_SPEC,
  DEFAULT_LINEAR_ACCELERATOR_SPEC,
  DEFAULT_TRANSIT_DURATIONS_MICROS,
  TRANSIT_GATE_PHASES,
  TRANSIT_STRUCTURE_KINDS,
  cancelTransitSequence,
  computeTransitScaleMetrics,
  createDefaultTransitStructureSpec,
  createTransitGateState,
  evaluateShipTransitEligibility,
  injectTransitFault,
  injectTransitPowerLoss,
  isTransitGatePhase,
  isTransitLodTier,
  isTransitObserverRole,
  isTransitStructureKind,
  recoverTransitGate,
  requestTransitSequence,
  resolveTransitLodTier,
  sampleTransitTimeline,
  stepTransitGate,
  validateTransitStructureSpec,
  type TransitGateEvent,
  type TransitGateState,
  type TransitPowerSupply,
  type TransitRouteDescriptor,
  type TransitShipDescriptor,
  type TransitStructureSpec,
} from "./transit-gate";
import * as simBarrel from "./index";

const SEC = 1_000_000n;

function makeRoute(
  overrides?: Partial<TransitRouteDescriptor>,
): TransitRouteDescriptor {
  return {
    originSystemId: "sys-sol",
    destinationSystemId: "sys-vega",
    destinationGateId: "gate-vega-alpha",
    routeOpen: true,
    destinationReady: true,
    energyRequiredMJ: 100,
    ...overrides,
  };
}

function makeShip(
  overrides?: Partial<TransitShipDescriptor>,
): TransitShipDescriptor {
  return {
    shipId: "ship-corvette-01",
    boundingRadiusM: 18,
    lengthM: 36,
    massKg: 420_000,
    distanceToEntryM: 120,
    headingErrorRad: 0.05,
    relativeSpeedMps: 12,
    authorized: true,
    factionId: "concord",
    ...overrides,
  };
}

function makePower(
  overrides?: Partial<TransitPowerSupply>,
): TransitPowerSupply {
  return {
    online: true,
    powerAvailableMW: 50,
    energyBudgetMJ: 500,
    ...overrides,
  };
}

describe("transit-gate (#248)", () => {
  it("exports transit-gate contract cleanly through @sidereal/sim barrel", () => {
    expect(simBarrel.TRANSIT_GATE_PHASES).toEqual(TRANSIT_GATE_PHASES);
    expect(simBarrel.TRANSIT_STRUCTURE_KINDS).toEqual(TRANSIT_STRUCTURE_KINDS);
    expect(typeof simBarrel.requestTransitSequence).toBe("function");
    expect(typeof simBarrel.stepTransitGate).toBe("function");
    expect(typeof simBarrel.sampleTransitTimeline).toBe("function");
    expect(TRANSIT_GATE_PHASES).toHaveLength(11);
    expect(isTransitStructureKind("jump_gate")).toBe(true);
    expect(isTransitStructureKind("linear_accelerator")).toBe(true);
    expect(isTransitStructureKind("hyper_rail")).toBe(false);
    expect(isTransitGatePhase("power_loss")).toBe(true);
    expect(isTransitGatePhase("invalid")).toBe(false);
    expect(isTransitObserverRole("pilot")).toBe(true);
    expect(isTransitObserverRole("external_observer")).toBe(true);
    expect(isTransitLodTier("mid")).toBe(true);
  });

  describe("modular structure specs & ship clearance eligibility", () => {
    it("validates jump_gate and linear_accelerator specs and computes ship-relative scale metrics", () => {
      expect(validateTransitStructureSpec(DEFAULT_JUMP_GATE_SPEC)).toEqual({
        ok: true,
      });
      expect(
        validateTransitStructureSpec(DEFAULT_LINEAR_ACCELERATOR_SPEC),
      ).toEqual({ ok: true });

      const gateMetrics = computeTransitScaleMetrics(DEFAULT_JUMP_GATE_SPEC);
      expect(gateMetrics.apertureDiameterM).toBe(160);
      expect(gateMetrics.clearanceMarginM).toBe(4);
      expect(gateMetrics.effectiveApertureRadiusM).toBe(76);
      expect(gateMetrics.apertureToShipRatio).toBeCloseTo(160 / 24, 6);
      expect(gateMetrics.corridorToShipRatio).toBeCloseTo(48 / 24, 6);

      const accelMetrics = computeTransitScaleMetrics(
        DEFAULT_LINEAR_ACCELERATOR_SPEC,
      );
      expect(accelMetrics.corridorToShipRatio).toBeCloseTo(480 / 24, 6);
      expect(accelMetrics.effectiveApertureRadiusM).toBe(44);
    });

    it("rejects out-of-bounds modular assembly counts, non-finite dimensions, and invalid palettes", () => {
      const badCases: readonly [TransitStructureSpec, string][] = [
        [
          createDefaultTransitStructureSpec("jump_gate", { sectorCount: 3 }),
          "invalid_sector_count",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", { towerCount: 1 }),
          "invalid_tower_count",
        ],
        [
          createDefaultTransitStructureSpec("linear_accelerator", {
            railSegmentCount: 2,
          }),
          "invalid_rail_segment_count",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", {
            railSegmentCount: -1,
          }),
          "invalid_rail_segment_count",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", {
            apertureRadiusM: Number.NaN,
          }),
          "invalid_aperture_radius",
        ],
        [
          createDefaultTransitStructureSpec("linear_accelerator", {
            corridorLengthM: 20,
          }),
          "invalid_corridor_length",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", {
            factionPaletteId: "  ",
          }),
          "invalid_faction_palette",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", {
            shipScaleReferenceM: 0,
          }),
          "invalid_ship_scale_reference",
        ],
        [
          createDefaultTransitStructureSpec("jump_gate", {
            clearanceMarginM: 80,
          }),
          "invalid_clearance_margin",
        ],
      ];

      for (const [spec, expectedCode] of badCases) {
        const res = validateTransitStructureSpec(spec);
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.code).toBe(expectedCode);
        }
      }
    });

    it("evaluates ship aperture clearance, alignment, authorization, route, and power budgets", () => {
      const eligible = evaluateShipTransitEligibility(
        DEFAULT_JUMP_GATE_SPEC,
        makeRoute(),
        makeShip(),
        makePower(),
      );
      expect(eligible).toEqual({
        ok: true,
        clearanceMarginM: 4,
        effectiveApertureRadiusM: 76,
        energyRequiredMJ: 100,
        estimatedChargeMicros: 2n * SEC,
      });

      // Exact aperture clearance boundary passes; exceeding by 0.1 m is denied
      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip({ boundingRadiusM: 76 }),
          makePower(),
        ).ok,
      ).toBe(true);

      const oversized = evaluateShipTransitEligibility(
        DEFAULT_JUMP_GATE_SPEC,
        makeRoute(),
        makeShip({ boundingRadiusM: 76.1 }),
        makePower(),
      );
      expect(oversized).toMatchObject({
        ok: false,
        reasonCode: "ship_exceeds_aperture",
      });

      // Check all key denial categories
      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip({ authorized: false }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "unauthorized" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip(),
          makePower({ online: false }),
        ),
      ).toMatchObject({ ok: false, reasonCode: "power_offline" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip(),
          makePower({ powerAvailableMW: 10 }),
        ),
      ).toMatchObject({ ok: false, reasonCode: "insufficient_power" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute({ energyRequiredMJ: 200 }),
          makeShip(),
          makePower({ energyBudgetMJ: 150 }),
        ),
      ).toMatchObject({ ok: false, reasonCode: "insufficient_energy" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute({ routeOpen: false }),
          makeShip(),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "route_closed" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute({ destinationReady: false }),
          makeShip(),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "destination_unavailable" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute({ allowedFactionIds: ["vanguard"] }),
          makeShip({ factionId: "concord" }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "faction_restricted" });

      expect(
        evaluateShipTransitEligibility(
          createDefaultTransitStructureSpec("linear_accelerator", {
            maxShipLengthM: 80,
          }),
          makeRoute(),
          makeShip({ lengthM: 85 }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "ship_exceeds_length" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute({ maxShipMassKg: 250_000 }),
          makeShip({ massKg: 300_000 }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "ship_exceeds_mass" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip({ distanceToEntryM: 500 }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "out_of_range" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip({ headingErrorRad: 0.9 }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "misaligned" });

      expect(
        evaluateShipTransitEligibility(
          DEFAULT_JUMP_GATE_SPEC,
          makeRoute(),
          makeShip({ relativeSpeedMps: 75 }),
          makePower(),
        ),
      ).toMatchObject({ ok: false, reasonCode: "excessive_speed" });
    });
  });

  describe("authoritative state machine lifecycle", () => {
    it("steps through full jump_gate happy path with exact energy integration and atomic departure/arrival commits", () => {
      const t0 = 10_000_000n;
      let state: TransitGateState = createTransitGateState(
        {
          gateId: "gate-sol-01",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );
      expect(state.phase).toBe("standby");
      expect(state.sequenceId).toBe(0n);

      const req = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 150 }), // 150 MJ / 50 MW = 3.0 s charging
          ship: makeShip(),
          power: makePower({ powerAvailableMW: 50 }),
        },
        t0,
      );
      expect(req.accepted).toBe(true);
      state = req.state;
      expect(state.phase).toBe("alignment");
      expect(state.sequenceId).toBe(1n);
      expect(state.activeShipId).toBe("ship-corvette-01");
      expect(state.destinationSystemId).toBe("sys-vega");
      expect(state.destinationGateId).toBe("gate-vega-alpha");

      // A second ship requesting transit while active must be rejected without corrupting state
      const conflict = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute(),
          ship: makeShip({ shipId: "ship-intruder-02" }),
          power: makePower(),
        },
        t0 + 500_000n,
      );
      expect(conflict.accepted).toBe(false);
      expect(conflict.reasonCode).toBe("gate_busy");
      expect(conflict.state).toBe(state);
      expect(state.activeShipId).toBe("ship-corvette-01");

      // Step in 500 ms increments across entire sequence
      const d = DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate;
      const phasesSeen: string[] = [state.phase];
      const allEvents: TransitGateEvent[] = [...req.events];

      let now = t0;
      const totalExpectedMicros =
        d.alignmentMicros +
        3n * SEC + // charging: 150 MJ / 50 MW
        d.openingMicros +
        d.transitMicros +
        d.exitMicros +
        d.cooldownMicros;

      let sawMidChargeEnergy = false;
      for (let step = 1; step <= 40; step++) {
        now = t0 + BigInt(step) * 500_000n;
        const stepped = stepTransitGate(
          state,
          { powerOnline: true, powerAvailableMW: 50 },
          now,
        );
        state = stepped.state;
        allEvents.push(...stepped.events);
        if (phasesSeen[phasesSeen.length - 1] !== state.phase) {
          phasesSeen.push(state.phase);
        }
        if (state.phase === "charging" && state.energyChargedMJ > 0) {
          sawMidChargeEnergy = true;
          expect(state.energyChargedMJ).toBeLessThanOrEqual(150);
        }
      }

      expect(sawMidChargeEnergy).toBe(true);
      expect(phasesSeen).toEqual([
        "alignment",
        "charging",
        "opening",
        "transit",
        "exit",
        "cooldown",
        "standby",
      ]);

      // Verify atomic commit events & exact timestamps
      const departure = allEvents.find((e) => e.kind === "departure_commit");
      const arrival = allEvents.find((e) => e.kind === "arrival_commit");
      const completed = allEvents.find((e) => e.kind === "sequence_completed");

      expect(departure).toEqual({
        kind: "departure_commit",
        gateId: "gate-sol-01",
        sequenceId: 1n,
        shipId: "ship-corvette-01",
        originSystemId: "sys-sol",
        destinationSystemId: "sys-vega",
        destinationGateId: "gate-vega-alpha",
        energyConsumedMJ: 150,
        atMicros: t0 + d.alignmentMicros + 3n * SEC + d.openingMicros,
      });

      expect(arrival).toEqual({
        kind: "arrival_commit",
        gateId: "gate-sol-01",
        sequenceId: 1n,
        shipId: "ship-corvette-01",
        originSystemId: "sys-sol",
        destinationSystemId: "sys-vega",
        destinationGateId: "gate-vega-alpha",
        failsafe: false,
        atMicros:
          t0 + d.alignmentMicros + 3n * SEC + d.openingMicros + d.transitMicros,
      });

      expect(completed).toEqual({
        kind: "sequence_completed",
        gateId: "gate-sol-01",
        sequenceId: 1n,
        shipId: "ship-corvette-01",
        originSystemId: "sys-sol",
        destinationSystemId: "sys-vega",
        destinationGateId: "gate-vega-alpha",
        atMicros:
          t0 +
          d.alignmentMicros +
          3n * SEC +
          d.openingMicros +
          d.transitMicros +
          d.exitMicros,
      });

      // Final standby state has zero leaked state from prior ship/route
      expect(state.phase).toBe("standby");
      expect(state.phaseStartedAtMicros).toBe(t0 + totalExpectedMicros);
      expect(state.activeShipId).toBeNull();
      expect(state.destinationSystemId).toBeNull();
      expect(state.destinationGateId).toBeNull();
      expect(state.energyChargedMJ).toBe(0);
      expect(state.energyRequiredMJ).toBe(0);
      expect(state.reasonCode).toBeNull();

      // Coarse single-step equivalence: jumping directly across the entire sequence
      // produces identical atomic commit timestamps and final standby state.
      const coarseStart = requestTransitSequence(
        createTransitGateState(
          {
            gateId: "gate-sol-01",
            kind: "jump_gate",
            originSystemId: "sys-sol",
            powerAvailableMW: 50,
          },
          t0,
        ),
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 150 }),
          ship: makeShip(),
          power: makePower({ powerAvailableMW: 50 }),
        },
        t0,
      );
      const coarseEnd = stepTransitGate(
        coarseStart.state,
        { powerOnline: true, powerAvailableMW: 50 },
        t0 + totalExpectedMicros,
      );
      expect(coarseEnd.state.phase).toBe("standby");
      expect(
        coarseEnd.events.find((e) => e.kind === "departure_commit"),
      ).toEqual(departure);
      expect(coarseEnd.events.find((e) => e.kind === "arrival_commit")).toEqual(
        arrival,
      );
      expect(
        coarseEnd.events.find((e) => e.kind === "sequence_completed"),
      ).toEqual(completed);
    });

    it("supports intra-system linear_accelerator transit sequences", () => {
      const t0 = 5_000_000n;
      const gate = createTransitGateState(
        {
          gateId: "accel-sol-inner",
          kind: "linear_accelerator",
          originSystemId: "sys-sol",
          powerAvailableMW: 40,
        },
        t0,
      );
      const req = requestTransitSequence(
        gate,
        {
          spec: DEFAULT_LINEAR_ACCELERATOR_SPEC,
          route: makeRoute({
            originSystemId: "sys-sol",
            destinationSystemId: "sys-sol",
            destinationGateId: "accel-sol-outer",
            energyRequiredMJ: 80,
          }),
          ship: makeShip({ boundingRadiusM: 20, headingErrorRad: 0.02 }),
          power: makePower({ powerAvailableMW: 40 }),
        },
        t0,
      );
      expect(req.accepted).toBe(true);
      expect(req.state.phase).toBe("alignment");

      const done = stepTransitGate(
        req.state,
        { powerOnline: true, powerAvailableMW: 40 },
        t0 + 20n * SEC,
      );
      expect(done.state.phase).toBe("standby");
      expect(
        done.events.filter((e) => e.kind === "departure_commit"),
      ).toHaveLength(1);
      expect(
        done.events.filter((e) => e.kind === "arrival_commit"),
      ).toHaveLength(1);
      expect(
        done.events.filter((e) => e.kind === "sequence_completed"),
      ).toHaveLength(1);
    });
  });

  describe("exceptional states, interruptions, recovery, and repeat travel", () => {
    it("handles denied state and auto-recovers back to standby", () => {
      const t0 = 1_000_000n;
      let state = createTransitGateState(
        {
          gateId: "gate-sol-02",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );

      const denied = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ routeOpen: false }),
          ship: makeShip(),
          power: makePower(),
        },
        t0,
      );
      expect(denied.accepted).toBe(false);
      expect(denied.reasonCode).toBe("route_closed");
      state = denied.state;
      expect(state.phase).toBe("denied");
      expect(state.reasonCode).toBe("route_closed");
      expect(state.activeShipId).toBeNull();
      expect(state.sequenceId).toBe(0n);

      const cleared = stepTransitGate(
        state,
        { powerOnline: true, powerAvailableMW: 50 },
        t0 + DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate.deniedMicros,
      );
      expect(cleared.state.phase).toBe("standby");
      expect(cleared.state.reasonCode).toBeNull();
    });

    it("cancels safely pre-commit (charging), transitions cancelled -> cooldown -> standby, and refuses mid-transit cancel", () => {
      const t0 = 2_000_000n;
      const d = DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate;
      let state = createTransitGateState(
        {
          gateId: "gate-sol-03",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );

      state = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 200 }),
          ship: makeShip({ shipId: "ship-cancel-1" }),
          power: makePower({ powerAvailableMW: 50 }),
        },
        t0,
      ).state;

      // Advance into charging (1s into charging -> 50 MJ stored)
      state = stepTransitGate(
        state,
        { powerOnline: true, powerAvailableMW: 50 },
        t0 + d.alignmentMicros + 1n * SEC,
      ).state;
      expect(state.phase).toBe("charging");
      expect(state.energyChargedMJ).toBeCloseTo(50, 5);

      const cancelled = cancelTransitSequence(
        state,
        t0 + d.alignmentMicros + 1n * SEC,
        "cancelled_by_request",
      );
      expect(cancelled.ok).toBe(true);
      expect(cancelled.state.phase).toBe("cancelled");
      expect(cancelled.state.energyChargedMJ).toBe(0);
      expect(cancelled.state.activeShipId).toBeNull();
      expect(cancelled.events).toContainEqual(
        expect.objectContaining({
          kind: "sequence_aborted",
          shipId: "ship-cancel-1",
          fromPhase: "charging",
          energyDischargedMJ: 50,
          failsafeExit: false,
        }),
      );

      // cancelled -> cooldown -> standby
      const afterCancelHold = stepTransitGate(
        cancelled.state,
        { powerOnline: true, powerAvailableMW: 50 },
        cancelled.state.phaseStartedAtMicros + d.cancelledMicros,
      );
      expect(afterCancelHold.state.phase).toBe("cooldown");

      const backToStandby = stepTransitGate(
        afterCancelHold.state,
        { powerOnline: true, powerAvailableMW: 50 },
        afterCancelHold.state.phaseStartedAtMicros + d.cooldownMicros,
      );
      expect(backToStandby.state.phase).toBe("standby");

      // Now start a new sequence (sequenceId increments 1n -> 2n) and enter transit
      const seq2Start = backToStandby.state.phaseStartedAtMicros;
      let seq2 = requestTransitSequence(
        backToStandby.state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 100 }),
          ship: makeShip({ shipId: "ship-committed-2" }),
          power: makePower({ powerAvailableMW: 50 }),
        },
        seq2Start,
      ).state;
      expect(seq2.sequenceId).toBe(2n);

      seq2 = stepTransitGate(
        seq2,
        { powerOnline: true, powerAvailableMW: 50 },
        seq2Start + d.alignmentMicros + 2n * SEC + d.openingMicros + 500_000n,
      ).state;
      expect(seq2.phase).toBe("transit");

      // Mid-transit cancellation must be refused without mutating state
      const refused = cancelTransitSequence(
        seq2,
        seq2.lastUpdatedAtMicros + 100_000n,
      );
      expect(refused.ok).toBe(false);
      expect(refused.reasonCode).toBe("past_point_of_no_return");
      expect(refused.state).toBe(seq2);
    });

    it("handles power_loss and fault interruptions with fail-safe mid-transit arrival, recovery, and clean repeat travel", () => {
      const t0 = 50_000_000n;
      const d = DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate;
      let state = createTransitGateState(
        {
          gateId: "gate-sol-04",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );

      // Sequence 1: interrupted by power_loss during charging
      state = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 200 }),
          ship: makeShip({ shipId: "ship-alpha" }),
          power: makePower({ powerAvailableMW: 50 }),
        },
        t0,
      ).state;
      state = stepTransitGate(
        state,
        { powerOnline: true, powerAvailableMW: 50 },
        t0 + d.alignmentMicros + 2n * SEC,
      ).state;
      expect(state.phase).toBe("charging");
      expect(state.energyChargedMJ).toBeCloseTo(100, 5);

      const powerLost = injectTransitPowerLoss(
        state,
        t0 + d.alignmentMicros + 2n * SEC,
      );
      state = powerLost.state;
      expect(state.phase).toBe("power_loss");
      expect(state.energyChargedMJ).toBe(0);
      expect(state.powerAvailableMW).toBe(0);
      expect(state.activeShipId).toBeNull();
      expect(powerLost.events).toContainEqual(
        expect.objectContaining({
          kind: "sequence_aborted",
          shipId: "ship-alpha",
          reasonCode: "power_loss",
          energyDischargedMJ: 100,
          failsafeExit: false,
        }),
      );

      // Refuses recovery if grid power is still offline
      expect(
        recoverTransitGate(state, state.lastUpdatedAtMicros + 1n * SEC, {
          powerOnline: false,
        }),
      ).toMatchObject({ ok: false, reasonCode: "power_offline" });

      // Recover into cooldown -> standby
      const recovered1 = recoverTransitGate(
        state,
        state.lastUpdatedAtMicros + 1n * SEC,
        { powerOnline: true, powerAvailableMW: 60 },
      );
      expect(recovered1.ok).toBe(true);
      expect(recovered1.state.phase).toBe("cooldown");

      state = stepTransitGate(
        recovered1.state,
        { powerOnline: true, powerAvailableMW: 60 },
        recovered1.state.phaseStartedAtMicros + d.cooldownMicros,
      ).state;
      expect(state.phase).toBe("standby");

      // Sequence 2: fault injected mid-transit emits fail-safe arrival_commit so ship is never lost
      const t2 = state.phaseStartedAtMicros;
      state = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({ energyRequiredMJ: 120 }),
          ship: makeShip({ shipId: "ship-beta" }),
          power: makePower({ powerAvailableMW: 60 }),
        },
        t2,
      ).state;
      expect(state.sequenceId).toBe(2n);

      state = stepTransitGate(
        state,
        { powerOnline: true, powerAvailableMW: 60 },
        t2 + d.alignmentMicros + 2n * SEC + d.openingMicros + 1n * SEC,
      ).state;
      expect(state.phase).toBe("transit");

      const faulted = injectTransitFault(
        state,
        state.lastUpdatedAtMicros + 200_000n,
        "field_instability_fault",
      );
      state = faulted.state;
      expect(state.phase).toBe("fault");
      expect(state.reasonCode).toBe("field_instability_fault");
      expect(state.activeShipId).toBeNull();
      expect(faulted.events).toContainEqual(
        expect.objectContaining({
          kind: "arrival_commit",
          shipId: "ship-beta",
          failsafe: true,
        }),
      );
      expect(faulted.events).toContainEqual(
        expect.objectContaining({
          kind: "sequence_aborted",
          shipId: "ship-beta",
          failsafeExit: true,
          reasonCode: "field_instability_fault",
        }),
      );

      // Recover from fault -> cooldown -> standby, then run Sequence 3 cleanly
      const recovered2 = recoverTransitGate(
        state,
        state.lastUpdatedAtMicros + 1n * SEC,
      );
      expect(recovered2.ok).toBe(true);
      state = stepTransitGate(
        recovered2.state,
        { powerOnline: true, powerAvailableMW: 50 },
        recovered2.state.phaseStartedAtMicros + d.cooldownMicros,
      ).state;
      expect(state.phase).toBe("standby");

      const t3 = state.phaseStartedAtMicros;
      const seq3Req = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute({
            destinationSystemId: "sys-sirius",
            destinationGateId: "gate-sirius-01",
            energyRequiredMJ: 100,
          }),
          ship: makeShip({ shipId: "ship-gamma" }),
          power: makePower({ powerAvailableMW: 50 }),
        },
        t3,
      );
      expect(seq3Req.accepted).toBe(true);
      expect(seq3Req.state.sequenceId).toBe(3n);
      expect(seq3Req.state.activeShipId).toBe("ship-gamma");
      expect(seq3Req.state.destinationSystemId).toBe("sys-sirius");

      const seq3Done = stepTransitGate(
        seq3Req.state,
        { powerOnline: true, powerAvailableMW: 50 },
        t3 + 30n * SEC,
      );
      expect(seq3Done.state.phase).toBe("standby");
      expect(seq3Done.state.sequenceId).toBe(3n);
      expect(seq3Done.state.activeShipId).toBeNull();
      expect(seq3Done.events).toContainEqual(
        expect.objectContaining({
          kind: "sequence_completed",
          sequenceId: 3n,
          shipId: "ship-gamma",
          destinationSystemId: "sys-sirius",
        }),
      );
    });

    it("cancels safely if ship departs alignment zone before departure_commit", () => {
      const t0 = 1_000_000n;
      let state = createTransitGateState(
        {
          gateId: "gate-sol-05",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );
      state = requestTransitSequence(
        state,
        {
          spec: DEFAULT_JUMP_GATE_SPEC,
          route: makeRoute(),
          ship: makeShip(),
          power: makePower(),
        },
        t0,
      ).state;

      const stepped = stepTransitGate(
        state,
        { powerOnline: true, powerAvailableMW: 50, shipPresent: false },
        t0 + 500_000n,
      );
      expect(stepped.state.phase).toBe("cancelled");
      expect(stepped.state.reasonCode).toBe("ship_departed_zone");
    });
  });

  describe("shared presentation timeline, dual-observer determinism, reducedMotion, and LOD", () => {
    it("produces bit-for-bit identical world cues for pilot and external_observer across all 11 phases", () => {
      const t0 = 100_000_000n;
      const base = createTransitGateState(
        {
          gateId: "gate-sol-01",
          kind: "jump_gate",
          originSystemId: "sys-sol",
          powerAvailableMW: 50,
        },
        t0,
      );

      const statesByPhase: readonly TransitGateState[] =
        TRANSIT_GATE_PHASES.map((phase) => ({
          ...base,
          phase,
          phaseStartedAtMicros: t0,
          phaseDurationMicros:
            phase === "standby" || phase === "fault" || phase === "power_loss"
              ? 0n
              : 2n * SEC,
          lastUpdatedAtMicros: t0,
          sequenceId: 4n,
          energyChargedMJ: phase === "charging" ? 50 : 0,
          energyRequiredMJ: 100,
          powerAvailableMW: phase === "power_loss" ? 0 : 50,
        }));

      for (const st of statesByPhase) {
        const sampleTime = t0 + 800_000n;
        const pilot = sampleTransitTimeline(st, sampleTime, {
          observer: "pilot",
          lodTier: "near",
        });
        const external = sampleTransitTimeline(st, sampleTime, {
          observer: "external_observer",
          lodTier: "near",
        });

        // World-visible cues must match bit-for-bit between both observers
        expect(pilot.phase).toBe(st.phase);
        expect(external.phase).toBe(st.phase);
        expect(pilot.phaseProgress).toBe(external.phaseProgress);
        expect(pilot.energyChargeRatio).toBe(external.energyChargeRatio);
        expect(pilot.statusColorToken).toBe(external.statusColorToken);
        expect(pilot.lightIntensity).toBe(external.lightIntensity);
        expect(pilot.lightPulseHz).toBe(external.lightPulseHz);
        expect(pilot.shutterOpen).toBe(external.shutterOpen);
        expect(pilot.fieldLineIntensity).toBe(external.fieldLineIntensity);
        expect(pilot.fieldLineSpeed).toBe(external.fieldLineSpeed);
        expect(pilot.spatialDistortion).toBe(external.spatialDistortion);
        expect(pilot.apertureGlow).toBe(external.apertureGlow);
        expect(pilot.audioIntensity).toBe(external.audioIntensity);
        expect(pilot.arrivalFlash).toBe(external.arrivalFlash);
        expect(pilot.beamCorridorProgress).toBe(external.beamCorridorProgress);

        // External observer never gets yanked into pilot camera handoff / FOV warp
        expect(external.cameraTransition).toBe(0);
        expect(external.fieldOfViewBoost).toBe(0);

        // All normalized cues remain finite and within [0, 1]
        for (const s of [pilot, external]) {
          for (const val of [
            s.phaseProgress,
            s.energyChargeRatio,
            s.lightIntensity,
            s.shutterOpen,
            s.fieldLineIntensity,
            s.fieldLineSpeed,
            s.spatialDistortion,
            s.apertureGlow,
            s.audioIntensity,
            s.arrivalFlash,
            s.beamCorridorProgress,
            s.cameraTransition,
            s.cameraShake,
            s.fieldOfViewBoost,
          ]) {
            expect(Number.isFinite(val)).toBe(true);
            expect(val).toBeGreaterThanOrEqual(0);
            expect(val).toBeLessThanOrEqual(1);
          }
        }
      }

      // Specific phase cue sanity checks
      const transitState = statesByPhase.find((s) => s.phase === "transit")!;
      const transitPilot = sampleTransitTimeline(transitState, t0 + 1n * SEC, {
        observer: "pilot",
      });
      expect(transitPilot.shutterOpen).toBe(1);
      expect(transitPilot.cameraTransition).toBeGreaterThan(0.8);
      expect(transitPilot.fieldOfViewBoost).toBeGreaterThan(0.5);
      expect(transitPilot.beamCorridorProgress).toBeCloseTo(0.5, 5);

      const exitState = statesByPhase.find((s) => s.phase === "exit")!;
      const exitStart = sampleTransitTimeline(exitState, t0 + 50_000n, {
        observer: "external_observer",
      });
      const exitLate = sampleTransitTimeline(exitState, t0 + 1_800_000n, {
        observer: "external_observer",
      });
      expect(exitStart.arrivalFlash).toBeGreaterThan(0.8);
      expect(exitLate.arrivalFlash).toBeLessThan(0.1);

      const powerLossState = statesByPhase.find(
        (s) => s.phase === "power_loss",
      )!;
      const dark = sampleTransitTimeline(powerLossState, t0 + 1n * SEC);
      expect(dark.lightIntensity).toBe(0);
      expect(dark.shutterOpen).toBe(0);
      expect(dark.audioIntensity).toBe(0);
      expect(dark.statusColorToken).toBe("power_off");
    });

    it("clamps shake, FOV warp, distortion, strobe rate, and flash peaks under reducedMotion while preserving readability", () => {
      const t0 = 5_000_000n;
      const transitState: TransitGateState = {
        ...createTransitGateState(
          {
            gateId: "gate-sol-01",
            kind: "jump_gate",
            originSystemId: "sys-sol",
            powerAvailableMW: 50,
          },
          t0,
        ),
        phase: "transit",
        phaseStartedAtMicros: t0,
        phaseDurationMicros: 3n * SEC,
        sequenceId: 2n,
      };

      const standard = sampleTransitTimeline(transitState, t0 + 1_500_000n, {
        observer: "pilot",
        reducedMotion: false,
      });
      const reduced = sampleTransitTimeline(transitState, t0 + 1_500_000n, {
        observer: "pilot",
        reducedMotion: true,
      });

      expect(standard.cameraShake).toBeGreaterThan(0.8);
      expect(standard.spatialDistortion).toBeGreaterThan(0.8);
      expect(standard.lightPulseHz).toBeGreaterThan(2);

      expect(reduced.cameraShake).toBe(0);
      expect(reduced.fieldOfViewBoost).toBe(0);
      expect(reduced.spatialDistortion).toBeLessThanOrEqual(0.15);
      expect(reduced.lightPulseHz).toBeLessThanOrEqual(0.5);
      expect(reduced.fieldLineSpeed).toBeLessThanOrEqual(0.35);
      expect(reduced.renderDetail.enableDistortionPass).toBe(false);

      // Phase readability remains intact
      expect(reduced.phase).toBe("transit");
      expect(reduced.statusColorToken).toBe("active_white");
      expect(reduced.shutterOpen).toBe(1);
      expect(reduced.lightIntensity).toBe(1);

      // Arrival flash is also clamped under reducedMotion
      const exitState: TransitGateState = {
        ...transitState,
        phase: "exit",
        phaseDurationMicros: 1_500_000n,
      };
      const exitReduced = sampleTransitTimeline(exitState, t0 + 10_000n, {
        observer: "pilot",
        reducedMotion: true,
      });
      expect(exitReduced.arrivalFlash).toBeLessThanOrEqual(0.35);
      expect(exitReduced.arrivalFlash).toBeGreaterThan(0.2);
    });

    it("resolves LOD tiers by distance and respects webFallback detail caps", () => {
      expect(resolveTransitLodTier(200, 80)).toBe("near");
      expect(resolveTransitLodTier(1_200, 80)).toBe("mid");
      expect(resolveTransitLodTier(5_000, 80)).toBe("far");
      expect(resolveTransitLodTier(undefined, 80)).toBe("near");

      const t0 = 1_000_000n;
      const transitState: TransitGateState = {
        ...createTransitGateState(
          {
            gateId: "gate-sol-01",
            kind: "jump_gate",
            originSystemId: "sys-sol",
            powerAvailableMW: 50,
          },
          t0,
        ),
        phase: "transit",
        phaseStartedAtMicros: t0,
        phaseDurationMicros: 3n * SEC,
      };

      const farSample = sampleTransitTimeline(transitState, t0 + 1_500_000n, {
        observer: "external_observer",
        observerDistanceM: 4_000,
        apertureRadiusM: 80,
      });
      expect(farSample.lodTier).toBe("far");
      expect(farSample.cameraShake).toBe(0);
      expect(farSample.spatialDistortion).toBeLessThanOrEqual(0.2);
      expect(farSample.renderDetail.enableDistortionPass).toBe(false);
      expect(farSample.renderDetail.enableVolumetricBloom).toBe(false);

      const webFallbackSample = sampleTransitTimeline(
        transitState,
        t0 + 1_500_000n,
        {
          observer: "pilot",
          lodTier: "near",
          webFallback: true,
        },
      );
      expect(webFallbackSample.webFallback).toBe(true);
      expect(webFallbackSample.spatialDistortion).toBeLessThanOrEqual(0.25);
      expect(webFallbackSample.renderDetail.enableDistortionPass).toBe(false);
      expect(webFallbackSample.renderDetail.enableVolumetricBloom).toBe(false);
      expect(webFallbackSample.shutterOpen).toBe(1);
    });
  });
});
