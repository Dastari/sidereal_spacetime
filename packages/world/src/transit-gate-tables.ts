/**
 * Authoritative modular jump gate & linear accelerator tables and filtered view
 * projection (#248 Phase 2).
 *
 * All base tables are private (`public: false`). Clients read transit gate state
 * only through the system-scoped public view `visible_transit_gates`, which
 * never discloses private actor/pilot identifiers.
 */
import { table, t } from "spacetimedb/server";

/** Static modular transit structure placed in a star system. */
export const transitGateStructure = table(
  {
    name: "transit_gate_structure",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    gateId: t.string().primaryKey(),
    systemId: t.string(),
    kind: t.string(),
    name: t.string(),
    factionPaletteId: t.string(),
    x: t.f64(),
    y: t.f64(),
    heading: t.f64(),
    specJson: t.string(),
    destinationSystemId: t.string(),
    destinationGateId: t.string(),
    destinationX: t.f64(),
    destinationY: t.f64(),
    destinationHeading: t.f64(),
    powerAvailableMW: t.f64(),
    powered: t.bool(),
    faultCode: t.string(),
    lifecycle: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
    updatedMicros: t.u64(),
  },
);

/** Authoritative live 11-phase state for a modular transit structure. */
export const transitGateState = table(
  {
    name: "transit_gate_state",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      {
        accessor: "by_active_ship",
        algorithm: "btree",
        columns: ["activeShipId"],
      },
    ],
  },
  {
    gateId: t.string().primaryKey(),
    systemId: t.string(),
    kind: t.string(),
    phase: t.string(),
    phaseStartedAtMicros: t.u64(),
    phaseDurationMicros: t.u64(),
    sequenceId: t.u64(),
    activeShipId: t.string(),
    activePilotCharacterId: t.string(),
    originSystemId: t.string(),
    destinationSystemId: t.string(),
    destinationGateId: t.string(),
    energyChargedMJ: t.f64(),
    energyRequiredMJ: t.f64(),
    powerAvailableMW: t.f64(),
    reasonCode: t.string(),
    lastSteppedMicros: t.u64(),
    revision: t.u64(),
  },
);

/** Bounded per-actor idempotency receipts for transit gate operations. */
export const transitGateReceipt = table(
  {
    name: "transit_gate_receipt",
    public: false,
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    actorId: t.string(),
    requestJson: t.string(),
    gateId: t.string(),
    sequenceId: t.u64(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);

/**
 * Filtered public projection for `visible_transit_gates`.
 * Shared identically by pilot and external observers in the admitted star
 * system so `sampleTransitTimeline` renders synchronized cues without leaking
 * private actor/pilot IDs.
 */
export const visibleTransitGateProjection = t.row("TransitGateStatus", {
  gateId: t.string().primaryKey(),
  systemId: t.string(),
  kind: t.string(),
  name: t.string(),
  factionPaletteId: t.string(),
  x: t.f64(),
  y: t.f64(),
  heading: t.f64(),
  apertureRadiusM: t.f64(),
  corridorLengthM: t.f64(),
  sectorCount: t.u32(),
  towerCount: t.u32(),
  railSegmentCount: t.u32(),
  destinationSystemId: t.string(),
  destinationGateId: t.string(),
  phase: t.string(),
  phaseStartedAtMicros: t.u64(),
  phaseDurationMicros: t.u64(),
  sequenceId: t.u64(),
  activeShipId: t.string(),
  energyChargedMJ: t.f64(),
  energyRequiredMJ: t.f64(),
  powerAvailableMW: t.f64(),
  reasonCode: t.string(),
  revision: t.u64(),
  /** `@sidereal/content/jump-gates`; "" without a picture. */
  look: t.string(),
});
