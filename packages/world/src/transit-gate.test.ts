import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live?: boolean }) => {
    if (ctx.live === false) throw Error("Active game authentication required");
  },
  canReadGame: (ctx: { live?: boolean }) => ctx.live !== false,
}));
/** The ships somebody has in sight. Unless a test says otherwise, all of them. */
const sight = vi.hoisted(() => ({ ships: undefined as string[] | undefined }));
vi.mock("./shared-world-views", async (original) => ({
  ...(await original<typeof import("./shared-world-views")>()),
  visibleShipIds: (ctx: any) =>
    sight.ships ?? [...ctx.db.shipWorldMotion.iter()].map((m: any) => m.shipId),
}));
vi.mock("./combat", () => ({ clearAim: vi.fn() }));

let mockConstructionPilotAllowed = true;
vi.mock("./construction-pilot-authority", () => ({
  canConsumeConstructionPilot: () => mockConstructionPilotAllowed,
  canRecordConstructionPilot: () => mockConstructionPilotAllowed,
  // Nobody is known to sit there, so the refusal is not that of a busy server.
  constructionPilotRepository: () => ({ actor: () => {}, seat: () => {} }),
}));

import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { gateWait } from "@sidereal/sim/jump-gate";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  DEFAULT_JUMP_GATE_SPEC,
  DEFAULT_LINEAR_ACCELERATOR_SPEC,
  createDefaultTransitStructureSpec,
  sampleTransitTimeline,
  type TransitGateState,
} from "@sidereal/sim/transit-gate";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { SHIP_OPERATOR } from "./ship-operator";
import { TOW_MICROS, callShipTow, stepShipTows } from "./ship-tow";
import {
  MAX_TRANSIT_GATES_PER_TICK,
  TRANSIT_EXIT_SPEED_MPS,
  cancelShipTransit,
  isShipLockedInTransit,
  registerTransitGate,
  requestShipTransit,
  setTransitGateService,
  stepTransitGatesTick,
  visibleTransitGates,
} from "./transit-gate";

type Row = Record<string, any>;

function mockTable(
  primary = "id",
  indexes: Record<string, string | readonly string[]> = {},
) {
  const rows: Row[] = [];
  const table: any = {
    rows,
    iter: () => rows.values(),
    count: () => BigInt(rows.length),
    insert: (r: Row) => {
      if (rows.some((x) => x[primary] === r[primary])) {
        throw Error(`duplicate ${primary}: ${String(r[primary])}`);
      }
      rows.push({ ...r });
      return r;
    },
  };
  table[primary] = {
    find: (v: any) =>
      rows.find(
        (r) =>
          r[primary] === v ||
          (r[primary]?.isEqual && r[primary].isEqual(v)) ||
          (r[primary]?.toHexString &&
            v?.toHexString &&
            r[primary].toHexString() === v.toHexString()),
      ),
    update: (r: Row) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) throw Error(`missing ${primary}: ${String(r[primary])}`);
      rows[i] = { ...r };
    },
    delete: (v: any) => {
      const i = rows.findIndex((x) => x[primary] === v);
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, col] of Object.entries(indexes)) {
    const match = (r: Row, v: any) => {
      if (Array.isArray(col)) {
        return col.every((c, idx) => String(r[c]) === String(v[idx]));
      }
      return (
        r[col as string]?.isEqual?.(v) ||
        (r[col as string]?.toHexString &&
          v?.toHexString &&
          r[col as string].toHexString() === v.toHexString()) ||
        String(r[col as string]) === String(v)
      );
    };
    table[name] = {
      filter: (v: any) => rows.filter((r) => match(r, v)),
      find: (v: any) => rows.find((r) => match(r, v)),
    };
  }
  return table;
}

function makeFixture() {
  const wren = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const wrenDocJson = JSON.stringify(prefabConstructionDocument(wren, catalog));
  const wrenEva = prefabEvaModel(wren, catalog);

  const operatorId = Identity.fromString(SHIP_OPERATOR);
  const pilotOwner = Identity.fromString("1".repeat(64));
  const passengerOwner = Identity.fromString("2".repeat(64));
  const observerOwner = Identity.fromString("3".repeat(64));
  const remoteOwner = Identity.fromString("4".repeat(64));

  const db: any = {
    worldSystem: mockTable("id"),
    character: mockTable("id", { by_owner: "owner", by_ship: "shipId" }),
    ship: mockTable("id", { by_owner: "owner" }),
    station: mockTable("id", { shipId: "shipId" }),
    input: mockTable("characterId"),
    combatAim: mockTable("characterId"),
    actuatorOutput: mockTable("id", { by_ship: "shipId" }),
    shipWorldMotion: mockTable("shipId", { by_system: "systemId" }),
    worldAdmission: mockTable("characterId", {
      by_owner: "owner",
      by_system: "systemId",
    }),
    constructionInstance: mockTable("id"),
    constructionLocation: mockTable("characterId", {
      by_instance: "instanceId",
    }),
    constructionFlightBinding: mockTable("shipId"),
    constructionPilotSeat: mockTable("characterId"),
    constructionPassengerVisit: mockTable("characterId"),
    stationVisitorAdmission: mockTable("characterId"),
    evaBody: mockTable("characterId"),
    characterVitals: mockTable("characterId"),
    retiredIdentity: mockTable("source"),
    shipDockingLink: mockTable("id", {
      by_ship_a: "shipAId",
      by_ship_b: "shipBId",
      by_system: "systemId",
    }),
    objectLifecycle: mockTable("objectId"),
    lifecycleEvent: mockTable("eventId"),
    lifecycleOutbox: mockTable("id"),
    lifecycleCursor: mockTable("consumerId"),
    transitGateStructure: mockTable("gateId", { by_system: "systemId" }),
    transitGateState: mockTable("gateId", {
      by_system: "systemId",
      by_active_ship: "activeShipId",
    }),
    transitGateReceipt: mockTable("key", { by_actor: "actorId" }),
  };

  // Seed two star systems: sys-alpha and sys-beta.
  db.worldSystem.insert({
    id: "sys-alpha",
    seedRevision: 1n,
    seedSha256: "a".repeat(64),
    migrationRevision: 1n,
    lastSimulationTick: 10n,
  });
  db.worldSystem.insert({
    id: "sys-beta",
    seedRevision: 1n,
    seedSha256: "b".repeat(64),
    migrationRevision: 1n,
    lastSimulationTick: 25n,
  });

  // Ship 1: pilot's Wren prefab ship in sys-alpha positioned cleanly at (1000, 2000), heading 0.
  const cell1 = spatialCell({ x: 1000, y: 2000 });
  db.ship.insert({
    id: "ship-1",
    owner: pilotOwner,
    name: "Wren One",
    revision: 1n,
    x: 1000,
    y: 2000,
    vx: 0,
    vy: 5,
    heading: 0,
    omega: 0,
    massKg: 25_000,
    thrustN: 100_000,
    turnAcceleration: 1,
    tick: 10n,
  });
  db.constructionInstance.insert({
    id: "ship-1",
    revision: 1n,
    documentJson: wrenDocJson,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-1",
    systemId: "sys-alpha",
    x: 1000,
    y: 2000,
    vx: 0,
    vy: 5,
    heading: 0,
    omega: 0,
    serverTick: 10n,
    cellX: BigInt(cell1.cellX),
    cellY: BigInt(cell1.cellY),
  });
  db.station.insert({
    id: "helm-1",
    shipId: "ship-1",
    occupantId: "char-pilot",
    localX: 0,
    localY: 0,
    operational: true,
  });

  // Pilot character aboard ship-1.
  db.character.insert({
    id: "char-pilot",
    owner: pilotOwner,
    name: "Captain Ada",
    shipId: "ship-1",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.worldAdmission.insert({
    characterId: "char-pilot",
    owner: pilotOwner,
    shipId: "ship-1",
    systemId: "sys-alpha",
    revision: 1n,
  });
  db.constructionLocation.insert({
    characterId: "char-pilot",
    instanceId: "ship-1",
    deckId: "deck-0",
    visitId: "visit-pilot",
    revision: 1n,
  });
  db.input.insert({
    characterId: "char-pilot",
    sequence: 1n,
    throttle: 0.8,
    turn: 0.4,
    dx: 0,
    dy: 0,
    updatedMicros: 1_000_000n,
    sprint: false,
  });
  db.actuatorOutput.insert({
    id: "ship-1:main-0",
    shipId: "ship-1",
    actuatorId: "main-0",
    throttle: 0.8,
    tick: 10n,
  });

  // Admitted passenger aboard ship-1.
  db.character.insert({
    id: "char-passenger",
    owner: passengerOwner,
    name: "Passenger Bea",
    shipId: "ship-1",
    localX: 1,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.worldAdmission.insert({
    characterId: "char-passenger",
    owner: passengerOwner,
    shipId: "ship-1",
    systemId: "sys-alpha",
    revision: 3n,
  });
  db.constructionLocation.insert({
    characterId: "char-passenger",
    instanceId: "ship-1",
    deckId: "deck-0",
    visitId: "visit-passenger",
    revision: 1n,
  });
  db.constructionPassengerVisit.insert({
    characterId: "char-passenger",
    owner: passengerOwner,
    shipId: "ship-1",
    deckId: "deck-0",
    grantId: "grant-1",
    grantRevision: 1n,
    visitId: "visit-passenger",
    admissionRevision: 3n,
    revision: 1n,
  });

  // External observer aboard ship-2 in sys-alpha.
  const cell2 = spatialCell({ x: 1150, y: 2050 });
  db.ship.insert({
    id: "ship-2",
    owner: observerOwner,
    name: "Observer Craft",
    revision: 1n,
    x: 1150,
    y: 2050,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 20_000,
    thrustN: 80_000,
    turnAcceleration: 1,
    tick: 10n,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-2",
    systemId: "sys-alpha",
    x: 1150,
    y: 2050,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 10n,
    cellX: BigInt(cell2.cellX),
    cellY: BigInt(cell2.cellY),
  });
  db.character.insert({
    id: "char-observer",
    owner: observerOwner,
    name: "Watcher Cy",
    shipId: "ship-2",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.worldAdmission.insert({
    characterId: "char-observer",
    owner: observerOwner,
    shipId: "ship-2",
    systemId: "sys-alpha",
    revision: 1n,
  });
  db.constructionLocation.insert({
    characterId: "char-observer",
    instanceId: "ship-2",
    deckId: "deck-0",
    visitId: "visit-obs",
    revision: 1n,
  });

  // Remote observer in sys-beta.
  const cell3 = spatialCell({ x: 0, y: 0 });
  db.shipWorldMotion.insert({
    shipId: "ship-3",
    systemId: "sys-beta",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 25n,
    cellX: BigInt(cell3.cellX),
    cellY: BigInt(cell3.cellY),
  });
  db.character.insert({
    id: "char-remote",
    owner: remoteOwner,
    name: "Remote Dex",
    shipId: "ship-3",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.worldAdmission.insert({
    characterId: "char-remote",
    owner: remoteOwner,
    shipId: "ship-3",
    systemId: "sys-beta",
    revision: 1n,
  });

  let nowMicros = 10_000_000n;
  const ctxFor = (sender: Identity): any => ({
    sender,
    db,
    timestamp: { microsSinceUnixEpoch: nowMicros },
  });
  const advanceMicros = (delta: bigint) => {
    nowMicros += delta;
  };
  const setNowMicros = (value: bigint) => {
    nowMicros = value;
  };
  const getNowMicros = () => nowMicros;

  return {
    db,
    wrenEva,
    operatorId,
    pilotOwner,
    passengerOwner,
    observerOwner,
    remoteOwner,
    ctxFor,
    advanceMicros,
    setNowMicros,
    getNowMicros,
  };
}

function registerDefaultJumpGate(
  f: ReturnType<typeof makeFixture>,
  overrides: Partial<Parameters<typeof registerTransitGate>[1]> = {},
) {
  registerTransitGate(f.ctxFor(f.operatorId), {
    operationId: "op-reg-jg-1",
    gateId: "gate-alpha-beta",
    systemId: "sys-alpha",
    name: "Alpha-Beta Jump Gate",
    x: 1000,
    y: 2050,
    heading: 0,
    specJson: JSON.stringify(DEFAULT_JUMP_GATE_SPEC),
    destinationSystemId: "sys-beta",
    destinationGateId: "gate-beta-alpha",
    destinationX: -5000,
    destinationY: 3200,
    destinationHeading: Math.PI / 2,
    powerAvailableMW: 50,
    powered: true,
    expectedRevision: 0n,
    ...overrides,
  });
}

describe("modular jump gates & linear accelerators server authority (#248)", () => {
  beforeEach(() => {
    mockConstructionPilotAllowed = true;
  });

  it("enforces operator-only registration, spec validation, system existence, CAS, and idempotency", () => {
    const f = makeFixture();

    // Non-operator is rejected.
    expect(() =>
      registerTransitGate(f.ctxFor(f.pilotOwner), {
        operationId: "op-bad-actor",
        gateId: "gate-1",
        systemId: "sys-alpha",
        name: "Unauthorized Gate",
        x: 0,
        y: 0,
        heading: 0,
        specJson: JSON.stringify(DEFAULT_JUMP_GATE_SPEC),
        destinationSystemId: "sys-beta",
        destinationGateId: "gate-2",
        destinationX: 0,
        destinationY: 0,
        destinationHeading: 0,
        powerAvailableMW: 50,
        powered: true,
        expectedRevision: 0n,
      }),
    ).toThrow(/Deployment operator required/i);

    // Invalid spec is rejected.
    expect(() =>
      registerDefaultJumpGate(f, {
        operationId: "op-bad-spec",
        specJson: JSON.stringify({
          ...DEFAULT_LINEAR_ACCELERATOR_SPEC,
          railSegmentCount: 1, // below minRailSegmentCount (4)
        }),
      }),
    ).toThrow(/invalid_rail_segment_count/i);

    // Unknown origin or destination star system is rejected.
    expect(() =>
      registerDefaultJumpGate(f, {
        operationId: "op-bad-sys",
        destinationSystemId: "sys-nonexistent",
      }),
    ).toThrow(/Unknown destination star system/i);

    // Valid jump_gate registration initializes standby state at revision 1.
    registerDefaultJumpGate(f);
    const structure = f.db.transitGateStructure.gateId.find("gate-alpha-beta");
    const state = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(structure.kind).toBe("jump_gate");
    expect(structure.revision).toBe(1n);
    expect(state.phase).toBe("standby");
    expect(state.sequenceId).toBe(0n);
    expect(state.revision).toBe(1n);

    // Exact operationId replay is idempotent.
    registerDefaultJumpGate(f);
    expect(
      f.db.transitGateStructure.gateId.find("gate-alpha-beta").revision,
    ).toBe(1n);

    // Reusing operationId with different payload throws.
    expect(() =>
      registerDefaultJumpGate(f, { name: "Renamed Replay Conflict" }),
    ).toThrow(/Operation ID reused/i);

    // Valid linear_accelerator registration succeeds too.
    registerTransitGate(f.ctxFor(f.operatorId), {
      operationId: "op-reg-linac-1",
      gateId: "linac-alpha-beta",
      systemId: "sys-alpha",
      name: "Alpha-Beta Linear Accelerator",
      x: 1000,
      y: 2100,
      heading: 0,
      specJson: JSON.stringify(DEFAULT_LINEAR_ACCELERATOR_SPEC),
      destinationSystemId: "sys-beta",
      destinationGateId: "linac-beta-alpha",
      destinationX: 2500,
      destinationY: -1800,
      destinationHeading: 0,
      powerAvailableMW: 40,
      powered: true,
      expectedRevision: 0n,
    });
    expect(f.db.transitGateStructure.gateId.find("linac-alpha-beta").kind).toBe(
      "linear_accelerator",
    );
    expect(f.db.transitGateState.gateId.find("linac-alpha-beta").phase).toBe(
      "standby",
    );

    // CAS mismatch on update throws; matching expectedRevision updates cleanly.
    expect(() =>
      registerDefaultJumpGate(f, {
        operationId: "op-upd-bad-rev",
        name: "Updated Name",
        expectedRevision: 0n,
      }),
    ).toThrow(/Revision conflict/i);
    registerDefaultJumpGate(f, {
      operationId: "op-upd-good-rev",
      name: "Alpha-Beta Primary Gate",
      expectedRevision: 1n,
    });
    expect(f.db.transitGateStructure.gateId.find("gate-alpha-beta").name).toBe(
      "Alpha-Beta Primary Gate",
    );
    expect(
      f.db.transitGateStructure.gateId.find("gate-alpha-beta").revision,
    ).toBe(2n);
  });

  it("requires an active occupied pilot seat (rejecting non-pilot owners and docked ships) and cleanly denies ineligible ships", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);

    // 1. Non-pilot owner (standing, not occupying helm) is REJECTED.
    const helm = f.db.station.shipId.find("ship-1");
    f.db.station.id.update({ ...helm, occupantId: undefined });
    expect(() =>
      requestShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "op-non-pilot",
        gateId: "gate-alpha-beta",
        shipId: "ship-1",
      }),
    ).toThrow(/occupied control station required/i);

    // 2. Construction flight binding enforces the check of the pilot.
    f.db.station.id.update({ ...helm, occupantId: "char-pilot" });
    f.db.constructionFlightBinding.insert({
      shipId: "ship-1",
      owner: f.pilotOwner,
      lifecycle: "active",
    });
    mockConstructionPilotAllowed = false;
    expect(() =>
      requestShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "op-no-flight-auth",
        gateId: "gate-alpha-beta",
        shipId: "ship-1",
      }),
    ).toThrow(/occupied control station required/i);
    mockConstructionPilotAllowed = true;

    // 3. Actively docked ship is REJECTED.
    f.db.shipDockingLink.insert({
      id: "dock-1",
      collarAKey: "ship-1/airlock-0",
      collarBKey: "ship-2/airlock-0",
      shipAId: "ship-1",
      entryAId: "airlock-0",
      shipBId: "ship-2",
      entryBId: "airlock-0",
      systemId: "sys-alpha",
      state: "docked",
      requestedBy: f.pilotOwner,
      requestedByCharacterId: "char-pilot",
      sealPressurized: true,
      revision: 1n,
      createdMicros: 1n,
      updatedMicros: 1n,
    });
    expect(() =>
      requestShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "op-docked",
        gateId: "gate-alpha-beta",
        shipId: "ship-1",
      }),
    ).toThrow(/Undock ship before initiating transit/i);
    f.db.shipDockingLink.id.delete("dock-1");

    // 4. Misaligned ship -> cleanly commits "denied" with reasonCode "misaligned".
    const m = f.db.shipWorldMotion.shipId.find("ship-1");
    f.db.shipWorldMotion.shipId.update({ ...m, heading: Math.PI / 2 });
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-misaligned",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    let st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("denied");
    expect(st.reasonCode).toBe("misaligned");
    expect(st.activeShipId).toBe("");

    // After deniedMicros (2s), server tick returns gate to standby cleanly.
    f.advanceMicros(2_100_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "standby",
    );

    // 5. Oversized ship against small aperture gate -> cleanly commits "denied" with "ship_exceeds_aperture".
    const smallSpec = createDefaultTransitStructureSpec("jump_gate", {
      apertureRadiusM: Math.max(12, Math.floor(f.wrenEva.radiusM)),
      clearanceMarginM: 4,
    });
    registerTransitGate(f.ctxFor(f.operatorId), {
      operationId: "op-reg-small",
      gateId: "gate-small",
      systemId: "sys-alpha",
      name: "Tight Aperture Gate",
      x: 1000,
      y: 2050,
      heading: 0,
      specJson: JSON.stringify(smallSpec),
      destinationSystemId: "sys-beta",
      destinationGateId: "gate-small-exit",
      destinationX: 0,
      destinationY: 0,
      destinationHeading: 0,
      powerAvailableMW: 50,
      powered: true,
      expectedRevision: 0n,
    });
    f.db.shipWorldMotion.shipId.update({ ...m, heading: 0 });
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-oversized",
      gateId: "gate-small",
      shipId: "ship-1",
    });
    st = f.db.transitGateState.gateId.find("gate-small");
    expect(st.phase).toBe("denied");
    expect(st.reasonCode).toBe("ship_exceeds_aperture");

    // 6. Out-of-range and excessive-speed denials computed strictly server-side from shipWorldMotion.
    f.db.shipWorldMotion.shipId.update({ ...m, x: 5000, y: 5000, heading: 0 });
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-out-of-range",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("denied");
    expect(st.reasonCode).toBe("out_of_range");

    f.advanceMicros(2_100_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    f.db.shipWorldMotion.shipId.update({
      ...m,
      x: 1000,
      y: 2000,
      vx: 0,
      vy: 200,
      heading: 0,
    });
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-too-fast",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("denied");
    expect(st.reasonCode).toBe("excessive_speed");

    // 7. Dead pilot is rejected.
    f.advanceMicros(2_100_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    f.db.shipWorldMotion.shipId.update({
      ...m,
      x: 1000,
      y: 2000,
      vx: 0,
      vy: 5,
      heading: 0,
    });
    f.db.characterVitals.insert({
      characterId: "char-pilot",
      state: "dead",
    });
    expect(() =>
      requestShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "op-dead-pilot",
        gateId: "gate-alpha-beta",
        shipId: "ship-1",
      }),
    ).toThrow(/dead|alive|incapacitated|occupied/i);
  });

  it("a missing computer solve aborts alignment before departure", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "gate-loss",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    const state = () => f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(state().phase).toBe("alignment");
    f.db.shipPowerClock = mockTable("id");
    f.db.shipPowerState = mockTable("shipId");
    f.advanceMicros(50_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(state().phase).not.toBe("alignment");
    expect(state().activeShipId).toBe("");
  });

  it("executes full end-to-end 11-phase transit via server clock, atomically relocating ship and all aboard crew (pilot + passenger), and supports repeat travel", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);

    // Register return gate in sys-beta to also verify repeat travel (sequenceId 1 -> 2 on origin gate).
    registerTransitGate(f.ctxFor(f.operatorId), {
      operationId: "op-reg-return",
      gateId: "gate-beta-alpha",
      systemId: "sys-beta",
      name: "Beta-Alpha Return Gate",
      x: -5000,
      y: 3200,
      heading: Math.PI / 2,
      specJson: JSON.stringify(DEFAULT_LINEAR_ACCELERATOR_SPEC),
      destinationSystemId: "sys-alpha",
      destinationGateId: "gate-alpha-beta",
      destinationX: 1000,
      destinationY: 2050,
      destinationHeading: Math.PI,
      powerAvailableMW: 50,
      powered: true,
      expectedRevision: 0n,
    });

    // Initiate transit on gate-alpha-beta (jump_gate).
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-transit-1",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    let st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("alignment");
    expect(st.sequenceId).toBe(1n);
    expect(st.activeShipId).toBe("ship-1");
    expect(st.activePilotCharacterId).toBe("char-pilot");

    // alignment (2.5s) -> charging
    f.advanceMicros(2_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("charging");
    expect(st.energyRequiredMJ).toBe(100);

    // Mid-charging (1.0s at 50 MW -> 50 MJ)
    f.advanceMicros(1_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("charging");
    expect(st.energyChargedMJ).toBeCloseTo(50, 4);

    // Finish charging (another 1.0s -> 100 MJ, minChargingMicros=2.0s) -> opening
    f.advanceMicros(1_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("opening");

    // Finish opening (1.5s) -> transit (atomic departure_commit!)
    f.advanceMicros(1_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("transit");
    expect(isShipLockedInTransit(f.db, "ship-1")).toBe(true);

    // Verify departure_commit zeroed velocity, cleared stale helm inputs & actuator outputs.
    const midMotion = f.db.shipWorldMotion.shipId.find("ship-1");
    expect(midMotion.vx).toBe(0);
    expect(midMotion.vy).toBe(0);
    expect(midMotion.omega).toBe(0);
    expect(midMotion.systemId).toBe("sys-alpha");
    const pilotInput = f.db.input.characterId.find("char-pilot");
    expect(pilotInput.throttle).toBe(0);
    expect(pilotInput.turn).toBe(0);
    expect([...f.db.actuatorOutput.by_ship.filter("ship-1")]).toHaveLength(0);

    // Finish transit (3.0s) -> exit (atomic arrival_commit!)
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    st = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(st.phase).toBe("exit");
    // The gate still has it, until the end of the way out.
    expect(isShipLockedInTransit(f.db, "ship-1")).toBe(true);

    // Verify shipWorldMotion authoritatively relocated to sys-beta with gentle exit velocity.
    const arrivedMotion = f.db.shipWorldMotion.shipId.find("ship-1");
    const expectedCell = spatialCell({ x: -5000, y: 3200 });
    expect(arrivedMotion.systemId).toBe("sys-beta");
    expect(arrivedMotion.x).toBe(-5000);
    expect(arrivedMotion.y).toBe(3200);
    expect(arrivedMotion.cellX).toBe(BigInt(expectedCell.cellX));
    expect(arrivedMotion.cellY).toBe(BigInt(expectedCell.cellY));
    // Out at the front of the other gate: against the way in.
    expect(arrivedMotion.heading).toBeCloseTo(-Math.PI / 2, 6);
    expect(arrivedMotion.vx).toBeCloseTo(TRANSIT_EXIT_SPEED_MPS, 6);
    expect(arrivedMotion.vy).toBeCloseTo(0, 6);
    expect(arrivedMotion.omega).toBe(0);
    expect(arrivedMotion.serverTick).toBeGreaterThanOrEqual(25n);

    // Verify EVERY character aboard ship-1 (pilot + admitted passenger) transitioned to sys-beta!
    const pilotAdm = f.db.worldAdmission.characterId.find("char-pilot");
    const passengerAdm = f.db.worldAdmission.characterId.find("char-passenger");
    const passengerVisit =
      f.db.constructionPassengerVisit.characterId.find("char-passenger");
    const observerAdm = f.db.worldAdmission.characterId.find("char-observer");
    expect(pilotAdm.systemId).toBe("sys-beta");
    expect(passengerAdm.systemId).toBe("sys-beta");
    expect(passengerVisit.admissionRevision).toBe(passengerAdm.revision);
    // Bystander on ship-2 MUST remain in sys-alpha!
    expect(observerAdm.systemId).toBe("sys-alpha");

    // Verify lifecycle audit events were recorded for departure and arrival.
    const lifecyclePayloads = f.db.lifecycleEvent.rows.map((r: Row) =>
      JSON.parse(r.payloadJson),
    );
    expect(
      lifecyclePayloads.some(
        (p: any) => p.event === "transit.departure_commit",
      ),
    ).toBe(true);
    expect(
      lifecyclePayloads.some((p: any) => p.event === "transit.arrival_commit"),
    ).toBe(true);

    // Finish exit (1.5s) -> cooldown -> (3.0s) -> standby.
    f.advanceMicros(1_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "cooldown",
    );
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "standby",
    );

    // Travel back via linear_accelerator gate-beta-alpha to sys-alpha, then repeat gate-alpha-beta!
    const turnRound = () => {
      const row = f.db.shipWorldMotion.shipId.find("ship-1");
      f.db.shipWorldMotion.shipId.update({
        ...row,
        heading: row.heading + Math.PI,
      });
    };
    turnRound();
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-return-1",
      gateId: "gate-beta-alpha",
      shipId: "ship-1",
    });
    expect(f.db.transitGateState.gateId.find("gate-beta-alpha").phase).toBe(
      "alignment",
    );
    // Step through linear_accelerator phases (2s align + 2s charge + 1s open + 3.5s transit + 1.5s exit + 2.5s cooldown).
    for (const dt of [
      2_000_000n,
      2_000_000n,
      1_000_000n,
      3_500_000n,
      1_500_000n,
      2_500_000n,
    ]) {
      f.advanceMicros(dt);
      stepTransitGatesTick(f.ctxFor(f.operatorId));
    }
    expect(f.db.shipWorldMotion.shipId.find("ship-1").systemId).toBe(
      "sys-alpha",
    );
    expect(f.db.worldAdmission.characterId.find("char-pilot").systemId).toBe(
      "sys-alpha",
    );
    expect(
      f.db.worldAdmission.characterId.find("char-passenger").systemId,
    ).toBe("sys-alpha");

    // Repeat travel on gate-alpha-beta increments sequenceId 1n -> 2n!
    turnRound();
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-transit-2",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    const repeatState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(repeatState.phase).toBe("alignment");
    expect(repeatState.sequenceId).toBe(2n);
  });

  it("allows safe cancellation before point-of-no-return, rejects unauthorized cancel, and refuses cancel mid-transit", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);

    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-req-c1",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    // Advance into charging.
    f.advanceMicros(2_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "charging",
    );

    // Passenger / external observer cannot cancel another pilot's sequence.
    expect(() =>
      cancelShipTransit(f.ctxFor(f.passengerOwner), {
        operationId: "op-cancel-unauth",
        gateId: "gate-alpha-beta",
      }),
    ).toThrow(/Active pilot of the transiting ship/i);

    // Active pilot cancels safely during charging; stale helm input is cleared.
    f.db.input.characterId.update({
      ...f.db.input.characterId.find("char-pilot"),
      throttle: 0.5,
      turn: -0.3,
    });
    cancelShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-cancel-ok",
      gateId: "gate-alpha-beta",
    });
    const cancelled = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(cancelled.phase).toBe("cancelled");
    expect(cancelled.reasonCode).toBe("cancelled_by_request");
    expect(cancelled.activeShipId).toBe("");
    expect(f.db.input.characterId.find("char-pilot").throttle).toBe(0);
    expect(f.db.input.characterId.find("char-pilot").turn).toBe(0);

    // Step cancelled -> cooldown -> standby.
    f.advanceMicros(1_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "standby",
    );

    // Start new sequence and advance past departure_commit into "transit".
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-req-c2",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    for (const dt of [2_500_000n, 2_000_000n, 1_500_000n]) {
      f.advanceMicros(dt);
      stepTransitGatesTick(f.ctxFor(f.operatorId));
    }
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "transit",
    );

    // Cancellation past point-of-no-return is REFUSED for both pilot and operator!
    expect(() =>
      cancelShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "op-cancel-late-pilot",
        gateId: "gate-alpha-beta",
      }),
    ).toThrow(/past_point_of_no_return/i);
    expect(() =>
      cancelShipTransit(f.ctxFor(f.operatorId), {
        operationId: "op-cancel-late-op",
        gateId: "gate-alpha-beta",
      }),
    ).toThrow(/past_point_of_no_return/i);

    // Reconfiguring the gate while an active sequence is running is also rejected.
    expect(() =>
      registerDefaultJumpGate(f, {
        operationId: "op-reconfig-busy",
        name: "Illegal Mid-Transit Reconfig",
        expectedRevision: 1n,
      }),
    ).toThrow(/while a transit sequence is active/i);
  });

  it("aborts pre-commit sequence cleanly if ship departs entry zone and fail-safe relocates on mid-transit power loss", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);

    // 1. Ship leaves entry zone during alignment -> tick aborts cleanly with ship_departed_zone.
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-req-drift",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    const m = f.db.shipWorldMotion.shipId.find("ship-1");
    f.db.shipWorldMotion.shipId.update({ ...m, x: 5000, y: 5000 });
    f.advanceMicros(500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    const aborted = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(aborted.phase).toBe("cancelled");
    expect(aborted.reasonCode).toBe("ship_departed_zone");
    expect(aborted.activeShipId).toBe("");

    // Step back to standby and return ship to entry zone.
    f.advanceMicros(1_500_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "standby",
    );
    f.db.shipWorldMotion.shipId.update({ ...m, x: 1000, y: 2000 });

    // 2. Power loss mid-transit fires fail-safe arrival_commit so ship + crew arrive safely!
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-req-pl-fs",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    for (const dt of [2_500_000n, 2_000_000n, 1_500_000n]) {
      f.advanceMicros(dt);
      stepTransitGatesTick(f.ctxFor(f.operatorId));
    }
    const transitState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(transitState.phase).toBe("transit");

    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-pl-midtransit",
      gateId: "gate-alpha-beta",
      action: "power_loss",
      powerAvailableMW: 0,
      faultCode: "",
      lifecycle: "",
      expectedRevision: transitState.revision,
    });
    expect(f.db.transitGateState.gateId.find("gate-alpha-beta").phase).toBe(
      "power_loss",
    );
    expect(f.db.shipWorldMotion.shipId.find("ship-1").systemId).toBe(
      "sys-beta",
    );
    expect(f.db.worldAdmission.characterId.find("char-pilot").systemId).toBe(
      "sys-beta",
    );
    expect(
      f.db.worldAdmission.characterId.find("char-passenger").systemId,
    ).toBe("sys-beta");
  });

  it("handles power loss and fault injection (including fail-safe mid-transit arrival!) and operator recovery back to standby", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);

    // Non-operator cannot invoke setTransitGateService.
    expect(() =>
      setTransitGateService(f.ctxFor(f.pilotOwner), {
        operationId: "op-svc-unauth",
        gateId: "gate-alpha-beta",
        action: "power_loss",
        powerAvailableMW: 0,
        faultCode: "",
        lifecycle: "",
        expectedRevision: 1n,
      }),
    ).toThrow(/Deployment operator required/i);

    // Start transit and advance into post-commit "transit" phase.
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-req-fs1",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });
    for (const dt of [2_500_000n, 2_000_000n, 1_500_000n]) {
      f.advanceMicros(dt);
      stepTransitGatesTick(f.ctxFor(f.operatorId));
    }
    const transitState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(transitState.phase).toBe("transit");

    // CAS revision conflict is rejected.
    expect(() =>
      setTransitGateService(f.ctxFor(f.operatorId), {
        operationId: "op-svc-bad-cas",
        gateId: "gate-alpha-beta",
        action: "inject_fault",
        powerAvailableMW: 0,
        faultCode: "field_instability_fault",
        lifecycle: "",
        expectedRevision: transitState.revision - 1n,
      }),
    ).toThrow(/Revision conflict/i);

    // Inject fault mid-transit -> gate faults AND fail-safe arrival relocates ship + crew so nobody is stranded!
    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-svc-fault-midtransit",
      gateId: "gate-alpha-beta",
      action: "inject_fault",
      powerAvailableMW: 0,
      faultCode: "field_instability_fault",
      lifecycle: "",
      expectedRevision: transitState.revision,
    });
    const faultedState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(faultedState.phase).toBe("fault");
    expect(faultedState.reasonCode).toBe("field_instability_fault");
    expect(faultedState.activeShipId).toBe("");

    // Ship and both aboard crew members arrived safely at sys-beta via fail-safe commit!
    expect(f.db.shipWorldMotion.shipId.find("ship-1").systemId).toBe(
      "sys-beta",
    );
    expect(f.db.worldAdmission.characterId.find("char-pilot").systemId).toBe(
      "sys-beta",
    );
    expect(
      f.db.worldAdmission.characterId.find("char-passenger").systemId,
    ).toBe("sys-beta");
    expect(
      f.db.lifecycleEvent.rows.some((r: Row) => {
        const p = JSON.parse(r.payloadJson);
        return p.event === "transit.arrival_commit" && p.failsafe === true;
      }),
    ).toBe(true);

    // Recover gate from fault -> enters cooldown -> steps back to standby.
    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-svc-recover-1",
      gateId: "gate-alpha-beta",
      action: "recover",
      powerAvailableMW: 50,
      faultCode: "",
      lifecycle: "",
      expectedRevision: faultedState.revision,
    });
    const coolingState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(coolingState.phase).toBe("cooldown");
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    const standbyState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(standbyState.phase).toBe("standby");

    // Inject power_loss on standby gate -> latches power_loss -> recover restores standby!
    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-svc-power-loss",
      gateId: "gate-alpha-beta",
      action: "power_loss",
      powerAvailableMW: 0,
      faultCode: "",
      lifecycle: "",
      expectedRevision: standbyState.revision,
    });
    const powerLossState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(powerLossState.phase).toBe("power_loss");
    expect(powerLossState.powerAvailableMW).toBe(0);

    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-svc-recover-power",
      gateId: "gate-alpha-beta",
      action: "recover",
      powerAvailableMW: 60,
      faultCode: "",
      lifecycle: "",
      expectedRevision: powerLossState.revision,
    });
    f.advanceMicros(3_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    const finalState = f.db.transitGateState.gateId.find("gate-alpha-beta");
    expect(finalState.phase).toBe("standby");
    expect(finalState.powerAvailableMW).toBe(60);
  });

  it("projects identical visible_transit_gates rows to pilot and external observer in system, hides from other systems, and leaks zero private actor IDs", () => {
    const f = makeFixture();
    registerDefaultJumpGate(f);
    requestShipTransit(f.ctxFor(f.pilotOwner), {
      operationId: "op-vis-1",
      gateId: "gate-alpha-beta",
      shipId: "ship-1",
    });

    const pilotRows = visibleTransitGates(f.ctxFor(f.pilotOwner));
    const observerRows = visibleTransitGates(f.ctxFor(f.observerOwner));
    const remoteRows = visibleTransitGates(f.ctxFor(f.remoteOwner));

    expect(pilotRows).toHaveLength(1);
    expect(observerRows).toEqual(pilotRows);
    expect(remoteRows).toHaveLength(0);

    // Zero private actor/pilot IDs in projected row.
    const row = pilotRows[0]!;
    expect(Object.keys(row)).not.toContain("activePilotCharacterId");
    expect(Object.keys(row)).not.toContain("owner");
    expect(Object.keys(row)).not.toContain("actorId");
    expect(
      JSON.stringify(row, (_k, v) =>
        typeof v === "bigint" ? v.toString() : v,
      ),
    ).not.toContain("char-pilot");

    // Feeding projected row into sampleTransitTimeline yields bit-for-bit identical world cues!
    const toTimelineState = (r: typeof row): TransitGateState => ({
      gateId: r.gateId,
      kind: r.kind as TransitGateState["kind"],
      phase: r.phase,
      phaseStartedAtMicros: r.phaseStartedAtMicros,
      phaseDurationMicros: r.phaseDurationMicros,
      lastUpdatedAtMicros: r.phaseStartedAtMicros,
      sequenceId: r.sequenceId,
      activeShipId: r.activeShipId || null,
      originSystemId: r.systemId,
      destinationSystemId: r.destinationSystemId || null,
      destinationGateId: r.destinationGateId || null,
      energyChargedMJ: r.energyChargedMJ,
      energyRequiredMJ: r.energyRequiredMJ,
      powerAvailableMW: r.powerAvailableMW,
      reasonCode: (r.reasonCode || null) as TransitGateState["reasonCode"],
      revision: r.revision,
    });
    const sampleAt = f.getNowMicros() + 1_250_000n;
    const pilotSample = sampleTransitTimeline(
      toTimelineState(pilotRows[0]!),
      sampleAt,
      {
        observer: "pilot",
      },
    );
    const extSample = sampleTransitTimeline(
      toTimelineState(observerRows[0]!),
      sampleAt,
      {
        observer: "external_observer",
      },
    );
    expect(pilotSample.lightIntensity).toBe(extSample.lightIntensity);
    expect(pilotSample.shutterOpen).toBe(extSample.shutterOpen);
    expect(pilotSample.fieldLineIntensity).toBe(extSample.fieldLineIntensity);
    expect(pilotSample.spatialDistortion).toBe(extSample.spatialDistortion);
    expect(pilotSample.audioIntensity).toBe(extSample.audioIntensity);
  });

  it("bounds stepTransitGatesTick to MAX_TRANSIT_GATES_PER_TICK (64) active gates per tick", () => {
    const f = makeFixture();
    for (let i = 0; i < 70; i++) {
      const id = `gate-bulk-${String(i).padStart(3, "0")}`;
      registerDefaultJumpGate(f, {
        operationId: `op-bulk-${i}`,
        gateId: id,
        destinationGateId: `dest-${id}`,
        x: i * 10,
        y: 0,
      });
      // Put each gate in "denied" so it actively requires stepping back to standby.
      const st = f.db.transitGateState.gateId.find(id);
      f.db.transitGateState.gateId.update({
        ...st,
        phase: "denied",
        phaseStartedAtMicros: f.getNowMicros(),
        phaseDurationMicros: 2_000_000n,
      });
    }
    f.advanceMicros(3_000_000n);
    const firstBatch = stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(firstBatch).toBe(MAX_TRANSIT_GATES_PER_TICK);
    const secondBatch = stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(secondBatch).toBe(6);
  });
});

describe("a gate with a picture (#248)", () => {
  const SPEC = {
    ...DEFAULT_JUMP_GATE_SPEC,
    apertureRadiusM: 32,
    entryZoneRadiusM: 110,
    maxApproachSpeedMps: 20,
    factionPaletteId: "security",
    look: "halves",
  };
  function pair(look = "halves") {
    const f = makeFixture();
    f.db.stationPlanHost = mockTable("stationId", { by_system: "systemId" });
    f.db.stationTester = mockTable("owner");
    f.db.characterWallet = mockTable("characterId");
    f.db.stationVisit = mockTable("characterId", { by_station: "stationId" });
    f.db.evaBody = mockTable("characterId", { by_anchor: "anchorShipId" });
    const near = { x: 1000, y: 2062, heading: 0 },
      far = { x: 90_000, y: 500, heading: Math.PI / 2 };
    for (const [gateId, at, to, destinationGateId] of [
      ["gate-near", near, far, "gate-far"],
      ["gate-far", far, near, "gate-near"],
    ] as const)
      registerTransitGate(f.ctxFor(f.operatorId), {
        operationId: `place-${gateId}`,
        gateId,
        systemId: "sys-alpha",
        name: "Test Gate",
        ...at,
        specJson: JSON.stringify({ ...SPEC, look }),
        destinationSystemId: "sys-alpha",
        destinationGateId,
        destinationX: to.x,
        destinationY: to.y,
        destinationHeading: to.heading + Math.PI,
        powerAvailableMW: 50,
        powered: true,
        expectedRevision: 0n,
      });
    f.db.stationTester.insert({ owner: f.pilotOwner, addedMicros: 0n });
    let n = 0;
    const move = (shipId: string, at: Row) =>
      f.db.shipWorldMotion.shipId.update({
        ...f.db.shipWorldMotion.shipId.find(shipId),
        ...at,
      });
    return {
      ...f,
      near,
      far,
      move,
      ask: () =>
        requestShipTransit(f.ctxFor(f.pilotOwner), {
          operationId: `ask-${++n}`,
          gateId: "gate-near",
          shipId: "ship-1",
        }),
      /** Steps of the world until the phase is over. */
      until(phase: string, each?: (row: Row) => void) {
        for (let i = 0; i < 400; i++) {
          f.advanceMicros(50_000n);
          stepTransitGatesTick(f.ctxFor(f.operatorId));
          each?.(f.db.shipWorldMotion.shipId.find("ship-1"));
          if (f.db.transitGateState.gateId.find("gate-near").phase === phase)
            return;
        }
        throw Error(`never ${phase}`);
      },
    };
  }

  it("limits wild gates to M and keeps repeat and interrupted arrivals clear of other ships", () => {
    const f = pair("wild");
    for (const name of ["systemBody", "fieldAsteroid"])
      f.db[name] = mockTable("id", { by_system: "systemId" });
    const fit = (size: "L" | "M", revision: bigint) =>
      f.db.constructionInstance.id.update({
        id: "ship-1",
        revision,
        documentJson: JSON.stringify(
          prefabConstructionDocument(
            PREFAB_SHIPS.find((p) => p.sizeClass === size)!,
            defaultPrefabComponentCatalog(),
          ),
        ),
      });
    fit("L", 4n);
    expect(f.ask).toThrow(/up to size M/);
    fit("M", 5n);
    const distance = () => {
      const { x, y } = f.db.shipWorldMotion.shipId.find("ship-1");
      const d = Math.hypot(x - f.far.x, y - f.far.y);
      expect(d).toBeGreaterThanOrEqual(2000);
      expect(d).toBeLessThanOrEqual(5000);
      return { x, y };
    };
    f.ask();
    f.until("standby");
    const first = distance();
    f.move("ship-1", { x: 1000, y: 2000, heading: 0, vx: 0, vy: 0 });
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship-1"),
      shipId: "ship-2",
      ...first,
    });
    f.ask();
    f.until("transit");
    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "wild-loss",
      gateId: "gate-near",
      action: "power_loss",
      powerAvailableMW: 0,
      faultCode: "",
      lifecycle: "",
      expectedRevision: f.db.transitGateState.gateId.find("gate-near").revision,
    });
    const second = distance();
    expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeGreaterThan(
      150,
    );
  });

  it("stands as two halves that only testers know, and so does the gate", () => {
    const f = pair();
    expect(
      f.db.stationPlanHost.rows.map((r: Row) => [r.stationId, r.stage]),
    ).toEqual(
      ["near-1", "near-2", "far-1", "far-2"].map((id) => [
        `gate-${id}`,
        "testers",
      ]),
    );
    expect(visibleTransitGates(f.ctxFor(f.pilotOwner))).toMatchObject([
      { gateId: "gate-far", look: "halves" },
      { gateId: "gate-near" },
    ]);
    expect(visibleTransitGates(f.ctxFor(f.observerOwner))).toEqual([]);
    f.db.stationTester.owner.delete(f.db.stationTester.rows[0].owner);
    expect(() => f.ask()).toThrow(/not found/);
    // The same from another system: that would tell that it exists (#1786).
    f.db.transitGateStructure.gateId.update({
      ...f.db.transitGateStructure.gateId.find("gate-near"),
      systemId: "sys-beta",
    });
    expect(() => f.ask()).toThrow(/not found/);
  });

  it("says what is missing before it opens", () => {
    const f = pair(),
      crew = { characterId: "char-passenger", anchorShipId: "" };
    f.move("ship-1", { heading: 1 });
    expect(() => f.ask()).toThrow("Turn the bow to the gate");
    // Behind the gate.
    f.move("ship-1", { heading: 0, y: 2120 });
    expect(() => f.ask()).toThrow("in front of the gate");
    f.move("ship-1", { y: 2000 });
    f.db.evaBody.insert(crew);
    expect(() => f.ask()).toThrow("outside");
    f.db.evaBody.characterId.delete(crew.characterId);
    f.ask();
    // Whoever steps out while it charges stops it.
    f.until("charging");
    f.db.evaBody.insert(crew);
    f.until("cancelled");
    expect(f.db.shipWorldMotion.shipId.find("ship-1").y).toBe(2000);
    // Another ship between this one and the light.
    f.until("standby");
    f.db.evaBody.characterId.delete(crew.characterId);
    f.move("ship-2", { x: 1000, y: 2040 });
    expect(() => f.ask()).toThrow("in front of the light");
  });

  it("shows its other half in another system, but not which ship is on its way", () => {
    const f = pair();
    for (const [table, row] of [
      [f.db.transitGateStructure, { gateId: "gate-far", systemId: "sys-beta" }],
      [
        f.db.transitGateStructure,
        { gateId: "gate-near", destinationSystemId: "sys-beta" },
      ],
      [f.db.transitGateState, { gateId: "gate-far", systemId: "sys-beta" }],
    ] as const)
      table.gateId.update({ ...table.gateId.find(row.gateId), ...row });
    for (const host of f.db.stationPlanHost.rows) host.stage = "public";
    const seen = (owner: Identity) =>
      visibleTransitGates(f.ctxFor(owner)).map((g) => [
        g.gateId,
        g.phase,
        g.activeShipId,
      ]);
    f.ask();
    expect(seen(f.pilotOwner)).toEqual([
      ["gate-far", "standby", ""],
      ["gate-near", "alignment", "ship-1"],
    ]);
    // Who does not see the ship learns that the gate is in use, not by whom (#1786).
    sight.ships = [];
    onTestFinished(() => void (sight.ships = undefined));
    expect(seen(f.remoteOwner)).toEqual([
      ["gate-far", "standby", ""],
      ["gate-near", "alignment", ""],
    ]);
  });

  it("takes the fare once, as the ship goes in, and never keeps anybody away from home", () => {
    const f = pair(),
      medium = PREFAB_SHIPS.find(({ sizeClass }) => sizeClass === "M")!,
      credits = () =>
        f.db.characterWallet.characterId.find("char-pilot").credits;
    f.db.currencyChange = mockTable("id");
    f.db.characterWallet.insert({
      characterId: "char-pilot",
      owner: f.pilotOwner,
      credits: 130n,
      revision: 1n,
    });
    f.db.constructionInstance.id.update({
      id: "ship-1",
      revision: 2n,
      documentJson: JSON.stringify(
        prefabConstructionDocument(medium, defaultPrefabComponentCatalog()),
      ),
    });
    f.ask();
    f.until("opening");
    expect(credits()).toBe(130n);
    f.until("standby");
    expect(credits()).toBe(30n);
    expect(f.db.currencyChange.rows).toHaveLength(1);
    // Away from home it takes the last 30 credits instead of refusing.
    f.move("ship-1", { ...f.near, y: f.near.y - 62, vx: 0, vy: 0 });
    f.ask();
    f.until("transit");
    expect(credits()).toBe(0n);
    f.until("standby");

    // At home, spending credits while the gate charges aborts before departure rather than jumping free.
    f.db.worldSystem.insert({
      ...f.db.worldSystem.id.find("sys-alpha"),
      id: HOME_SYSTEM,
    });
    for (const [table, key, id] of [
      [f.db.transitGateStructure, "gateId", "gate-near"],
      [f.db.transitGateState, "gateId", "gate-near"],
      [f.db.shipWorldMotion, "shipId", "ship-1"],
      [f.db.worldAdmission, "characterId", "char-pilot"],
    ] as const)
      table[key].update({ ...table[key].find(id), systemId: HOME_SYSTEM });
    f.db.transitGateState.gateId.update({
      ...f.db.transitGateState.gateId.find("gate-near"),
      originSystemId: HOME_SYSTEM,
    });
    f.db.characterWallet.characterId.update({
      ...f.db.characterWallet.characterId.find("char-pilot"),
      credits: 100n,
    });
    f.move("ship-1", { ...f.near, y: f.near.y - 62, vx: 0, vy: 0 });
    f.ask();
    f.until("charging");
    f.db.characterWallet.characterId.update({
      ...f.db.characterWallet.characterId.find("char-pilot"),
      credits: 20n,
    });
    f.advanceMicros(50_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-near").phase).toBe(
      "cancelled",
    );
    expect(credits()).toBe(20n);
  });
  it("does not leave the system while its crew is on a station or the other one is full", () => {
    const f = pair(),
      gate = f.db.transitGateStructure.gateId.find("gate-near");
    f.db.transitGateStructure.gateId.update({
      ...gate,
      destinationSystemId: "sys-beta",
      destinationGateId: "beacon",
    });
    f.db.stationVisit.insert({ characterId: "char-passenger" });
    expect(() => f.ask()).toThrow("on a station");
    f.db.stationVisit.characterId.delete("char-passenger");
    for (let i = 0; i < 255; i++)
      f.db.shipWorldMotion.insert({
        shipId: `full-${i}`,
        systemId: "sys-beta",
      });
    expect(() => f.ask()).toThrow("no room for another ship");
    f.db.shipWorldMotion.shipId.delete("full-0");
    f.ask();
  });

  it("pulls the ship in, holds it in the light and throws it out of the other gate", () => {
    const f = pair();
    f.ask();
    expect(() =>
      requestShipTransit(f.ctxFor(f.pilotOwner), {
        operationId: "second",
        gateId: "gate-near",
        shipId: "ship-1",
      }),
    ).toThrow();
    f.until("transit");
    const y: number[] = [];
    let held = 0;
    f.until("exit", (row) => {
      if (row.x > 50_000) return;
      y.push(row.y);
      if (row.y === f.near.y) held++;
    });
    expect(y).toEqual([...y].sort((a, b) => a - b));
    // The gate is 89 km from here: the shortest time there is.
    expect(held / 20).toBeCloseTo(6, 0);
    f.until("cooldown");
    const out = f.db.shipWorldMotion.shipId.find("ship-1");
    // In front of the other gate, away from it, slow enough to take over, and beside those who wait.
    expect(out.x).toBeCloseTo(f.far.x + 74, 0);
    expect(out.y).toBeCloseTo(f.far.y - 14, 3);
    expect(out.vx).toBeGreaterThan(5);
    expect(Math.sin(out.heading)).toBeCloseTo(-1);
    expect(Math.hypot(out.vx, out.vy)).toBeLessThan(15);
    expect(isShipLockedInTransit(f.db, "ship-1")).toBe(false);
  });

  it("keeps the ship in the light while somebody is in the way out, but not for ever", () => {
    const f = pair(),
      gate = () => f.db.transitGateState.gateId.find("gate-near"),
      seconds = () => Number(gate().phaseDurationMicros) / 1e6;
    f.ask();
    f.until("transit");
    const planned = seconds();
    expect(planned).toBeCloseTo(6.8);
    // Across both lanes.
    f.move("ship-2", { x: 90_000 + 40, y: 505 });
    for (let i = 0; i < 176; i++) {
      f.advanceMicros(50_000n);
      stepTransitGatesTick(f.ctxFor(f.operatorId));
    }
    expect(gate().phase).toBe("transit");
    // The way is free again: it comes out within the time already given.
    f.move("ship-2", { x: 90_000 - 400 });
    const given = seconds();
    f.until("exit");
    expect(seconds()).toBe(1.5);
    expect(given).toBeLessThanOrEqual(planned + 4);
    f.until("standby");

    f.move("ship-1", { x: 1000, y: 2000, heading: 0 });
    f.ask();
    f.until("transit");
    f.move("ship-2", { x: 90_000 + 40, y: 505 });
    let steps = 0;
    f.until("exit", () => steps++);
    expect(steps / 20).toBeCloseTo(planned + 10, 0);
    // It never comes out into the other ship, but beside the way, and stays there.
    const beside = f.db.shipWorldMotion.shipId.find("ship-1");
    f.until("cooldown");
    const { x, y } = f.db.shipWorldMotion.shipId.find("ship-1");
    expect([x, y]).toEqual([beside.x, beside.y]);
    expect(x).toBeGreaterThan(f.far.x + 140);
  });

  it("lets a ship wait in its lane while another one comes out beside it", () => {
    const f = pair(),
      gate = () => f.db.transitGateState.gateId.find("gate-near");
    // In front of the far gate, bow to the light, in the right half of the way.
    f.move("ship-2", {
      ...gateWait(f.far, GATE_LOOKS.halves!),
      heading: f.far.heading,
    });
    f.ask();
    f.until("transit");
    const planned = gate().phaseDurationMicros;
    f.until("exit", () =>
      expect(gate().phaseDurationMicros).toBeLessThanOrEqual(planned),
    );
    f.until("cooldown");
    const [a, b] = ["ship-1", "ship-2"].map((id) =>
      f.db.shipWorldMotion.shipId.find(id),
    );
    expect(Math.abs(a.y - b.y)).toBeCloseTo(28);
  });

  it("has one front: a wrong end is refused, and turning a gate turns the way out to it", () => {
    const f = pair(),
      row = () => f.db.transitGateStructure.gateId.find("gate-near"),
      turn = (heading: number, destinationHeading: number) =>
        registerTransitGate(f.ctxFor(f.operatorId), {
          ...f.db.transitGateStructure.gateId.find("gate-far"),
          operationId: `turn-${heading}-${destinationHeading}`,
          heading,
          destinationHeading,
          expectedRevision: 1n,
        });
    expect(() => turn(Math.PI, 0)).toThrow("front of gate-near");
    expect(row().destinationHeading).toBe(-Math.PI / 2);
    turn(Math.PI, Math.PI);
    expect(row()).toMatchObject({ destinationHeading: 0, revision: 3n });
    f.ask();
    f.until("cooldown");
    const out = f.db.shipWorldMotion.shipId.find("ship-1");
    expect(out.y).toBeCloseTo(f.far.y + 74, 0);
    expect(out.heading).toBeCloseTo(0);
  });

  it("lands cleanly past the exit after a server restart or power loss mid-transit, and aborts pre-commit if the pilot leaves", () => {
    const f = pair();
    f.ask();
    f.until("charging");
    // Pilot stands up from the helm before the light -> sequence cancels cleanly.
    const helm = f.db.station.shipId.find("ship-1");
    f.db.station.id.update({ ...helm, occupantId: undefined });
    f.advanceMicros(50_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-near").phase).toBe(
      "cancelled",
    );
    expect(f.db.shipWorldMotion.shipId.find("ship-1").x).toBe(1000);
    f.db.station.id.update({ ...helm, occupantId: "char-pilot" });
    f.until("standby");

    // Server restart / long pause during transit: skips past exit straight to standby,
    // yet ship still lands safely at outM (74 m past destination gate), never inside it.
    f.ask();
    f.until("transit");
    f.advanceMicros(30_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.db.transitGateState.gateId.find("gate-near").phase).toBe(
      "standby",
    );
    const out = f.db.shipWorldMotion.shipId.find("ship-1");
    expect(out.x).toBeCloseTo(f.far.x + 74, 1);
    expect(out.y).toBeCloseTo(f.far.y - 14, 3);

    // Failsafe arrival on power loss mid-transit also lands safely at outM.
    f.move("ship-1", { x: 1000, y: 2000, heading: 0, vx: 0, vy: 0 });
    f.ask();
    f.until("transit");
    const rev = f.db.transitGateState.gateId.find("gate-near").revision;
    setTransitGateService(f.ctxFor(f.operatorId), {
      operationId: "op-power-loss-look",
      gateId: "gate-near",
      action: "power_loss",
      powerAvailableMW: 0,
      faultCode: "",
      lifecycle: "",
      expectedRevision: rev,
    });
    const out2 = f.db.shipWorldMotion.shipId.find("ship-1");
    expect(out2.x).toBeCloseTo(f.far.x + 74, 1);
    expect(out2.y).toBeCloseTo(f.far.y - 14, 3);
  });

  /** The ring gate to a system 0.9 million km away. */
  function far() {
    const f = pair(),
      gate = f.db.transitGateStructure.gateId.find("gate-near");
    for (const r of [gate, f.db.transitGateStructure.gateId.find("gate-far")])
      f.db.transitGateStructure.gateId.update({
        ...r,
        ...(r === gate
          ? { destinationSystemId: "sys-beta", destinationX: 0.9e9 - 1e6 }
          : { systemId: "sys-beta", x: 0.9e9 - 1e6 }),
      });
    f.db.transitGateState.gateId.update({
      ...f.db.transitGateState.gateId.find("gate-far"),
      systemId: "sys-beta",
    });
    const row = () => f.db.transitGateState.gateId.find("gate-near"),
      ship = () => f.db.shipWorldMotion.shipId.find("ship-1"),
      input = (characterId: string) => f.db.input.characterId.find(characterId);
    return { ...f, row, ship, input };
  }

  it("charges for 4 seconds, and travels by the distance to the other system", () => {
    const f = far();
    f.ask();
    f.until("charging");
    const charge = f.row().phaseStartedAtMicros;
    f.until("transit");
    // 4 s of charge and 1.5 s until the mouth is open.
    expect(Number(f.row().phaseStartedAtMicros - charge) / 1e6).toBe(5.5);
    // 0.8 s to the light, then 6 s and 6.2 s for each million km squared.
    expect(Number(f.row().phaseDurationMicros) / 1e6).toBeCloseTo(11.8, 1);
  });

  it("lets the crew walk about in hyperspace, also the pilot, and keeps the seat still", () => {
    const f = far(),
      walk = { dx: 1, dy: 0, sprint: true, throttle: 1 };
    f.ask();
    f.until("transit");
    const helm = f.db.station.shipId.find("ship-1");
    f.db.input.characterId.update({ ...f.input("char-pilot"), ...walk });
    f.until("transit");
    expect(f.input("char-pilot")).toMatchObject({ dx: 0, throttle: 0 });
    f.db.station.id.update({ ...helm, occupantId: undefined });
    f.db.input.characterId.update({ ...f.input("char-pilot"), ...walk });
    f.until("transit");
    expect(f.input("char-pilot")).toMatchObject({
      ...{ dx: 1, sprint: true, throttle: 0 },
    });
    f.until("cooldown");
    expect(f.ship().systemId).toBe("sys-beta");
  });

  it("brings everybody along when the pilot dies and signs off on the way, over a restart of the server", () => {
    const f = far();
    f.ask();
    f.until("transit");
    f.db.characterVitals.insert({ characterId: "char-pilot", state: "dead" });
    f.db.character.id.update({
      ...f.db.character.id.find("char-pilot"),
      connected: false,
    });
    // Down for 8 seconds: the flight goes on where it would be.
    f.advanceMicros(8_000_000n);
    stepTransitGatesTick(f.ctxFor(f.operatorId));
    expect(f.row().phase).toBe("transit");
    f.until("cooldown");
    expect(f.ship()).toMatchObject({ systemId: "sys-beta" });
    for (const id of ["char-pilot", "char-passenger"])
      expect(f.db.worldAdmission.characterId.find(id).systemId).toBe(
        "sys-beta",
      );
  });

  it("counts ships already in transit against the destination system cap", () => {
    const f = pair(),
      gate = f.db.transitGateStructure.gateId.find("gate-near");
    f.db.transitGateStructure.gateId.update({
      ...gate,
      destinationSystemId: "sys-beta",
      destinationGateId: "beacon",
    });
    for (let i = 0; i < 254; i++)
      f.db.shipWorldMotion.insert({
        shipId: `full-${i}`,
        systemId: "sys-beta",
      });
    // 1 ship in sys-beta already (ship-remote) + 254 = 255, plus 1 in transit = 256 -> refused.
    f.db.transitGateState.insert({
      gateId: "gate-other",
      systemId: "sys-alpha",
      originSystemId: "sys-alpha",
      destinationSystemId: "sys-beta",
      destinationGateId: "beacon-2",
      phase: "transit",
      activeShipId: "ship-in-flight",
    });
    expect(() => f.ask()).toThrow("no room for another ship");
    f.db.transitGateState.gateId.delete("gate-other");
    f.ask();
  });
});

it("tows a stranded ship home with its crew, and waits while somebody is outside (#248)", () => {
  const f = makeFixture(),
    { db } = f,
    system = db.worldSystem.id.find("sys-beta");
  db.worldSystem.insert({ ...system, id: HOME_SYSTEM });
  for (const name of ["shipTow", "bodyWorldMotion", "systemBody"])
    db[name] = mockTable(name === "shipTow" ? "shipId" : "id", {
      by_system: "systemId",
    });
  db.evaBody = mockTable("characterId", { by_anchor: "anchorShipId" });
  for (const name of ["Fitting", "Compiled", "Dirty"])
    db[`constructionFlight${name}`] = mockTable("shipId", {
      by_ship: "shipId",
    });
  for (const name of ["shipComponentDamage", "shipPowerDevice"])
    db[name] = mockTable("id", { by_ship: "shipId" });
  db.shipDeviceSwitch = mockTable("deviceId", { by_ship: "shipId" });
  db.shipPowerState = mockTable("shipId");
  db.shipPowerClock = mockTable("id");
  registerDefaultJumpGate(f);
  const call = (owner = f.pilotOwner, on = true) =>
    callShipTow(f.ctxFor(owner), { call: on });
  const after = (micros: bigint) => {
    f.advanceMicros(micros);
    stepShipTows(f.ctxFor(f.operatorId));
    return db.shipWorldMotion.shipId.find("ship-1").systemId;
  };
  expect(() => call(f.passengerOwner)).toThrow("Only the owner");
  // This ship has no flight data, so it cannot fly. An engine that was only switched off is no reason.
  db.shipPowerDevice.insert({ id: "e", shipId: "ship-1", mountId: "mount:e" });
  db.shipDeviceSwitch.insert({
    deviceId: "e",
    shipId: "ship-1",
    enabled: false,
  });
  expect(() => call()).toThrow("switched off");
  db.shipDeviceSwitch.deviceId.delete("e");
  call();
  expect(() => call()).toThrow("on its way");
  call(f.pilotOwner, false);
  expect(after(TOW_MICROS)).toBe("sys-alpha");
  call();
  expect(after(TOW_MICROS - 1n)).toBe("sys-alpha");
  db.evaBody.insert({ characterId: "char-passenger", anchorShipId: "" });
  expect(after(1n)).toBe("sys-alpha");
  db.evaBody.characterId.delete("char-passenger");
  expect(after(10_000_000n)).toBe(HOME_SYSTEM);
  for (const id of ["char-pilot", "char-passenger"])
    expect(db.worldAdmission.characterId.find(id).systemId).toBe(HOME_SYSTEM);
  expect(db.shipWorldMotion.shipId.find("ship-1")).toMatchObject({
    vx: 0,
    vy: 0,
  });
  expect(db.input.characterId.find("char-pilot").throttle).toBe(0);
  expect(db.shipTow.rows).toEqual([]);
  // It still cannot fly, and at home it is no less stuck (#422).
  call();

  // A stale tow row for a deleted ship must clear itself without throwing inside the world step.
  db.shipTow.insert({ shipId: "ship-deleted", endsMicros: 0n });
  db.shipWorldMotion.insert({
    ...db.shipWorldMotion.shipId.find("ship-1"),
    shipId: "ship-deleted",
    systemId: "sys-alpha",
  });
  stepShipTows(f.ctxFor(f.operatorId));
  expect(db.shipTow.shipId.find("ship-deleted")).toBeUndefined();
});
