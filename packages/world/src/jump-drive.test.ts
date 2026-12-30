import { describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({
  requireGame: () => {},
  canReadGame: () => true,
}));
vi.mock("./lifecycle", () => ({
  recordLifecycleEvent: vi.fn(),
}));
vi.mock("./combat", () => ({
  clearAim: vi.fn(),
}));

import { DEFAULT_JUMP_GATE_SPEC } from "@sidereal/sim/transit-gate";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  jumpDriveFootprints,
  jumpDrivePlace,
} from "@sidereal/sim/jump-drive-place";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { planRectToShip } from "@sidereal/sim/prefab-deck-objects";
import { compilePrefabShipSystems } from "@sidereal/sim/prefab-ship-systems";
import { powerDevices } from "@sidereal/sim/ship-power";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  JUMP_DRIVE_COOLDOWN_MICROS,
  JUMP_DRIVE_EXIT_MICROS,
  JUMP_DRIVE_OPENING_MICROS,
} from "@sidereal/sim/jump-drive";
import { module } from "@sidereal/content/prefabs/builders";
import { shipBuildCatalogFor } from "@sidereal/sim/prefab-catalog";
import { settleBuiltJumpDrive } from "./jump-drive-parts";
import { damageComponent } from "./combat-damage";
import {
  clearConstructionCollisionCache,
  constructionCollision,
} from "./construction-doors";
import { isShipInTheLight, isShipLockedInTransit } from "./gate-hold";
import {
  cancelShipJumpDrive,
  operatorSetShipJumpDrive,
  requestShipJumpDrive,
  shipJumpMassKg,
  stepShipJumpDrives,
  visibleShipJumpDrives,
} from "./jump-drive";

type Row = Record<string, any>;

function makeIdentity(hex: string) {
  return {
    hex,
    toHexString: () => hex,
    isEqual: (other: unknown) =>
      !!other &&
      typeof other === "object" &&
      "toHexString" in other &&
      (other as { toHexString(): string }).toHexString() === hex,
  };
}

function mockTable(
  pk: string,
  indexes: Record<string, string> = {},
  initial: Row[] = [],
) {
  const rows = new Map<string, Row>();
  let updates = 0;
  const keyOf = (v: unknown) =>
    v && typeof v === "object" && "toHexString" in v
      ? (v as { toHexString(): string }).toHexString()
      : String(v);
  for (const r of initial) rows.set(keyOf(r[pk]), r);
  const table: Row = {
    iter: () => [...rows.values()].values(),
    count: () => BigInt(rows.size),
    updateCount: () => updates,
    insert: (row: Row) => {
      rows.set(keyOf(row[pk]), row);
      return row;
    },
    delete: (row: Row) => rows.delete(keyOf(row[pk])),
    [pk]: {
      find: (id: unknown) => rows.get(keyOf(id)),
      update: (row: Row) => {
        updates++;
        rows.set(keyOf(row[pk]), row);
        return row;
      },
      delete: (id: unknown) => rows.delete(keyOf(id)),
    },
  };
  for (const [indexName, col] of Object.entries(indexes)) {
    table[indexName] = {
      filter: (val: unknown) => {
        const want = keyOf(val);
        return [...rows.values()].filter((r) => keyOf(r[col]) === want);
      },
    };
  }
  return table;
}

const albatross = prefabById("fed.l.albatross-fleet")!;
const bastion = prefabById("fed.l.bastion")!;
const wren = prefabById("fed.s.wren")!;
let fixtureSeq = 0;

/** The Albatross as its owner built it: with a drive and a tank of the plan (#1203). */
const buildCatalog = shipBuildCatalogFor(
  defaultPrefabComponentCatalog().revision,
);
const builtAlbatross = (() => {
  const place = jumpDrivePlace(albatross, defaultPrefabComponentCatalog())!;
  const part = (id: string, component: string, at: typeof place.drive) =>
    module(id, component, [at.at[0], at.at[1]], at.facing);
  return {
    ...albatross,
    mounts: [
      ...albatross.mounts,
      part("jump", "warp-drive.lg", place.drive),
      part("jump-tank", "quantum-tank.lg", place.tank!),
    ],
  };
})();

function createFixture(
  prefab = albatross,
  fullConstruction = false,
  catalog = defaultPrefabComponentCatalog(),
) {
  const pilotOwner = makeIdentity("owner-pilot");
  const guestOwner = makeIdentity("owner-guest");
  const bystanderOwner = makeIdentity("owner-bystander");
  const operatorHex = "a".repeat(64);
  const operatorOwner = makeIdentity(operatorHex);

  let nowMicros = 100_000_000n;
  const shipId = `ship-jump-${++fixtureSeq}`;
  const catalogRevision = catalog.revision;
  const constructionDoc = fullConstruction
    ? prefabConstructionDocument(prefab, catalog)
    : undefined;
  const deckId = constructionDoc?.layout.playableDeckId ?? "d0";
  const docJson = JSON.stringify(
    constructionDoc ?? {
      prefab: {
        document: prefab,
        catalog: catalogRevision,
      },
    },
  );

  // Real compiled power devices (running reactors + full batteries) for `availableJumpDrivePowerKw`.
  const compiled = compilePrefabShipSystems(prefab, catalogRevision, []);
  const installedDevices = powerDevices(compiled.input, "combat").map(
    (d, i) => ({
      id: `${shipId}-dev-${i}`,
      shipId,
      mountId: d.id,
      definition: `${catalogRevision}/${d.definition}`,
      energyJ: d.capacityJ,
      running: d.generationW > 0,
      issuedMicros: 0n,
    }),
  );

  const cell = spatialCell({ x: 50_000, y: 0 });
  const shipWorldMotion = mockTable("shipId", { by_system: "systemId" }, [
    {
      shipId,
      systemId: HOME_SYSTEM,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      x: 50_000,
      y: 0,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
      serverTick: 10n,
    },
    {
      shipId: "other-ship",
      systemId: HOME_SYSTEM,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
      x: 50_100,
      y: 0,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
      serverTick: 10n,
    },
  ]);
  shipWorldMotion.by_cell = {
    filter: ([sys, cx, cy]: [string, bigint, bigint]) =>
      [...shipWorldMotion.iter()].filter(
        (r: Row) => r.systemId === sys && r.cellX === cx && r.cellY === cy,
      ),
  };

  const db: Row = {
    worldSystem: mockTable("id", {}, [
      { id: HOME_SYSTEM, lastSimulationTick: 10n },
      { id: ACUBENS.id, lastSimulationTick: 10n },
    ]),
    systemMapDefinition: mockTable("id", {}, [
      {
        id: ACUBENS.id,
        revision: 1n,
        documentJson: JSON.stringify(ACUBENS.map),
      },
    ]),
    stationTester: mockTable("owner", {}, [
      { owner: pilotOwner, addedMicros: 1n },
      { owner: bystanderOwner, addedMicros: 1n },
    ]),
    shipOperatorOperation: mockTable("operationId"),
    ship: mockTable("id", {}, [
      {
        id: shipId,
        owner: pilotOwner,
        name: "Albatross Test",
        x: 50_000,
        y: 0,
        vx: 0,
        vy: 0,
        heading: 0,
        omega: 0,
        tick: 10n,
        revision: 1n,
      },
      {
        id: "other-ship",
        owner: bystanderOwner,
        name: "Watcher",
        x: 50_100,
        y: 0,
        vx: 0,
        vy: 0,
        heading: 0,
        omega: 0,
        tick: 10n,
        revision: 1n,
      },
    ]),
    shipWorldMotion,
    shipMotion: mockTable("id"),
    spaceContacts: mockTable("observerId"),
    shipCell: mockTable("shipId"),
    shipPlace: mockTable("shipId", { by_system: "systemId" }, [
      { shipId, systemId: HOME_SYSTEM, cellX: 0n, cellY: 0n },
      { shipId: "other-ship", systemId: HOME_SYSTEM, cellX: 0n, cellY: 0n },
    ]),
    constructionInstance: mockTable("id", {}, [
      {
        id: shipId,
        revision: 1n,
        blueprintSha256: "sha",
        spawnDeckId: deckId,
        documentJson: docJson,
      },
    ]),
    constructionFlightCompiled: mockTable("shipId", {}, [
      { shipId, massKg: 158_000 },
    ]),
    constructionFlightBinding: mockTable("shipId"),
    constructionFlightReview: mockTable("characterId"),
    constructionPassengerVisit: mockTable("characterId"),
    constructionDoor: mockTable("id", { by_deck: "deckId" }),
    constructionCargoAssembly: mockTable("id", { by_instance: "instanceId" }),
    shipCargoContainer: mockTable("id", { by_ship: "shipId" }),
    shipLogicState: mockTable("key", { by_ship: "shipId" }),
    shipFurnishingState: mockTable("shipId"),
    factoryLine: mockTable("id", { by_instance: "instanceId" }),
    constructionLocation: mockTable(
      "characterId",
      { by_instance: "instanceId" },
      [
        { characterId: "pilot", instanceId: shipId, deckId },
        { characterId: "guest", instanceId: shipId, deckId },
      ],
    ),
    stationVisitorAdmission: mockTable("characterId"),
    character: mockTable("id", { by_owner: "owner", by_ship: "shipId" }, [
      {
        id: "pilot",
        owner: pilotOwner,
        name: "Pilot",
        shipId,
        localX: 0,
        localY: 100,
        connected: true,
      },
      {
        id: "guest",
        owner: guestOwner,
        name: "Guest",
        shipId,
        localX: 0,
        localY: 100,
        connected: true,
      },
      {
        id: "bystander",
        owner: bystanderOwner,
        name: "Bystander",
        shipId: "other-ship",
        localX: 0,
        localY: 0,
        connected: true,
      },
    ]),
    activeCharacterSession: mockTable("owner", {}, [
      { owner: pilotOwner, characterId: "pilot" },
      { owner: guestOwner, characterId: "guest" },
      { owner: bystanderOwner, characterId: "bystander" },
    ]),
    characterVitals: mockTable("characterId"),
    worldAdmission: mockTable("characterId", { by_system: "systemId" }, [
      {
        characterId: "pilot",
        owner: pilotOwner,
        shipId,
        systemId: HOME_SYSTEM,
        revision: 1n,
      },
      {
        characterId: "guest",
        owner: guestOwner,
        shipId,
        systemId: HOME_SYSTEM,
        revision: 1n,
      },
      {
        characterId: "bystander",
        owner: bystanderOwner,
        shipId: "other-ship",
        systemId: HOME_SYSTEM,
        revision: 1n,
      },
    ]),
    station: mockTable("shipId", {}, [
      {
        id: "helm-1",
        shipId,
        operational: true,
        occupantId: "pilot",
      },
    ]),
    input: mockTable("characterId"),
    combatAim: mockTable("characterId"),
    actuatorOutput: mockTable("id", { by_ship: "shipId" }),
    shipPowerState: mockTable("shipId", {}, [
      {
        shipId,
        corePowered: true,
        generationW: 3_000_000,
        demandW: 400_000,
        supplyJson: "{}",
      },
    ]),
    shipPowerDevice: mockTable("id", { by_ship: "shipId" }, installedDevices),
    shipCharge: mockTable("shipId"),
    shipRunning: mockTable("shipId"),
    shipDeviceSwitch: mockTable("deviceId", { by_ship: "shipId" }),
    shipDisruption: mockTable("id", { by_ship: "shipId" }),
    shipComponentDamage: mockTable("id", { by_ship: "shipId" }),
    shipJumpDrive: mockTable("shipId"),
    shipJumpDriveReceipt: mockTable("key", { by_actor: "actorId" }),
    transitGateStructure: mockTable("gateId", { by_system: "systemId" }, [
      {
        gateId: "here",
        systemId: HOME_SYSTEM,
        destinationGateId: "there",
        destinationSystemId: ACUBENS.id,
        x: 500_000,
        y: 0,
        specJson: JSON.stringify(DEFAULT_JUMP_GATE_SPEC),
      },
      {
        gateId: "there",
        systemId: ACUBENS.id,
        x: ACUBENS.gate.x,
        y: ACUBENS.gate.y,
        specJson: JSON.stringify(DEFAULT_JUMP_GATE_SPEC),
      },
    ]),
    transitGateState: mockTable("gateId", { by_active_ship: "activeShipId" }),
    stationPlanHost: mockTable("stationId", { by_system: "systemId" }),
    stationBerthClaim: mockTable("shipId"),
    shipDockingLink: mockTable("id", {
      by_ship_a: "shipAId",
      by_ship_b: "shipBId",
    }),
    shipTransit: mockTable("shipId"),
    shipTow: mockTable("shipId"),
    evaBody: mockTable("characterId", { by_anchor: "anchorShipId" }),
    stationVisit: mockTable("characterId"),
    systemBody: mockTable("id", { by_system: "systemId" }),
    bodyWorldMotion: mockTable("bodyId"),
    fieldAsteroid: mockTable("id", { by_system: "systemId" }),
    shipPolicy: mockTable("id", {}, [{ id: 0, operator: operatorOwner }]),
    shipRunningDark: mockTable("shipId"),
    shipSystemsDirty: mockTable("shipId"),
    constructionFlightDirty: mockTable("shipId"),
    shipJetsShown: mockTable("shipId"),
    shipMountSlot: mockTable("id", { by_ship: "shipId" }),
    shipServiceRoute: mockTable("id", { by_ship: "shipId" }),
    shipServiceFeedthrough: mockTable("id", { by_ship: "shipId" }),
    componentCatalogSnapshot: mockTable("pin"),
    retiredIdentity: mockTable("source"),
    connectionPresence: mockTable("connectionId"),
    authSession: mockTable("connectionId", { by_owner: "owner" }, [
      {
        connectionId: "c-pilot",
        owner: pilotOwner,
        game: true,
        expiresMicros: 999_999_999_999n,
        revoked: false,
      },
      {
        connectionId: "c-guest",
        owner: guestOwner,
        game: true,
        expiresMicros: 999_999_999_999n,
        revoked: false,
      },
      {
        connectionId: "c-bystander",
        owner: bystanderOwner,
        game: true,
        expiresMicros: 999_999_999_999n,
        revoked: false,
      },
    ]),
  };

  const ctx = (sender = pilotOwner): any => ({
    db,
    sender,
    env: { SIDEREAL_OPERATOR_IDENTITY: operatorHex },
    timestamp: { microsSinceUnixEpoch: nowMicros },
  });

  const advance = (micros: bigint) => {
    nowMicros += micros;
  };

  const fit = (fuelL = 280, tankSize = "large") =>
    operatorSetShipJumpDrive(ctx(operatorOwner), {
      operationId: `fit-${nowMicros}-${fuelL}`,
      shipId,
      installed: true,
      tankSize,
      fuelL,
    });

  return {
    db,
    shipId,
    pilotOwner,
    guestOwner,
    bystanderOwner,
    operatorOwner,
    ctx,
    advance,
    fit,
    now: () => nowMicros,
  };
}

describe("server jump-drive authority", () => {
  it("needs a known route to another system through departure, even for a correctly guessed destination", () => {
    const f = createFixture(albatross);
    f.fit();
    const far = f.db.transitGateStructure.gateId.find("there");
    const hide = () =>
      f.db.transitGateStructure.gateId.update({
        ...far,
        heading: 0,
        specJson: JSON.stringify({ ...DEFAULT_JUMP_GATE_SPEC, look: "halves" }),
      });
    const ask = (operationId: string) =>
      requestShipJumpDrive(f.ctx(f.pilotOwner), {
        operationId,
        shipId: f.shipId,
        targetSystemId: far.systemId,
        targetX: far.x,
        targetY: far.y,
        targetName: "",
      });
    f.db.stationTester.owner.delete(f.pilotOwner);
    hide();
    expect(() => ask("unknown")).toThrow(
      /^Choose a destination you know on the map$/,
    );
    f.db.transitGateStructure.gateId.update(far);
    ask("known");
    expect(visibleShipJumpDrives(f.ctx(f.pilotOwner))[0]?.targetSystemId).toBe(
      far.systemId,
    );
    hide();
    expect(visibleShipJumpDrives(f.ctx(f.pilotOwner))[0]).toMatchObject({
      targetSystemId: "",
      targetName: "",
    });
    f.advance(500_000n);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
    });
  });

  it("checks the pilot's station and gate access on request and throughout charging", () => {
    const f = createFixture(albatross);
    f.fit();
    const at = { systemId: HOME_SYSTEM, x: 40_000, y: 0 };
    f.db.stationPlanHost.insert({
      ...at,
      stationId: "restricted",
      stage: "testers",
      name: "Station",
    });
    const request = (operationId: string) =>
      requestShipJumpDrive(f.ctx(f.pilotOwner), {
        operationId,
        shipId: f.shipId,
        targetSystemId: ACUBENS.id,
        targetX: ACUBENS.gate.x,
        targetY: ACUBENS.gate.y,
        targetName: ACUBENS.name,
      });
    expect(() => request("tester")).toThrow(/20 km.*Station/);
    f.db.stationTester.owner.delete(f.pilotOwner);
    // A gate with no visible parts must not supply a second refusal.
    f.db.transitGateStructure.insert({
      ...at,
      gateId: "restricted-gate",
      name: "Gate",
      lifecycle: "active",
      specJson: JSON.stringify({ ...DEFAULT_JUMP_GATE_SPEC, look: "halves" }),
    });
    request("ordinary");
    f.advance(500_000n);
    stepShipJumpDrives(f.ctx(f.bystanderOwner));
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).phase).toBe("charging");
    f.db.stationTester.insert({ owner: f.pilotOwner, addedMicros: f.now() });
    f.advance(500_000n);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
    });
  });

  it("loss of the computer during charge aborts without spending jump fuel", () => {
    const f = createFixture(albatross);
    f.fit(280, "large");
    requestShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "jump-loss",
      shipId: f.shipId,
      targetSystemId: ACUBENS.id,
      targetX: ACUBENS.gate.x,
      targetY: ACUBENS.gate.y,
      targetName: "",
    });
    // From now on require the real grid. No solve is available.
    Object.assign(f.db, { shipPowerClock: mockTable("id") });
    f.db.shipPowerState.shipId.delete(f.shipId);
    f.advance(50_000n);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
      reasonCode: "helm_left",
    });
  });

  it("runs a complete large-ship jump to Acubens with crew, deducts fuel once, and writes zero rows during cooldown", () => {
    const f = createFixture(albatross);
    f.fit(280, "large");

    const massBefore = shipJumpMassKg(f.db as any, f.shipId);
    expect(massBefore).toBeGreaterThan(158_000);

    requestShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "jump-1",
      shipId: f.shipId,
      targetSystemId: ACUBENS.id,
      targetX: ACUBENS.gate.x,
      targetY: ACUBENS.gate.y,
      targetName: ACUBENS.name,
    });
    // Replay with the same operationId is a no-op.
    requestShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "jump-1",
      shipId: f.shipId,
      targetSystemId: ACUBENS.id,
      targetX: ACUBENS.gate.x,
      targetY: ACUBENS.gate.y,
      targetName: ACUBENS.name,
    });

    const started = f.db.shipJumpDrive.shipId.find(f.shipId);
    expect(started.phase).toBe("charging");
    expect(started.sequenceId).toBe(1n);
    expect(started.fuelL).toBe(280);
    const plannedFuel = started.fuelPlannedL;
    expect(plannedFuel).toBeGreaterThan(90);

    // Anyone near sees an active charge, without the private fuel and target.
    f.db.stationTester.owner.delete(f.bystanderOwner);
    const bystanderRows = visibleShipJumpDrives(f.ctx(f.bystanderOwner));
    expect(bystanderRows).toHaveLength(1);
    expect(bystanderRows[0]).toMatchObject({
      shipId: f.shipId,
      own: false,
      phase: "charging",
      fuelL: 0,
      targetName: "",
    });

    // Advance charging in 5 s slices (fleet Albatross has ~1.5-2.0 MW; allow up to 25 s).
    for (let i = 0; i < 6; i++) {
      if (f.db.shipJumpDrive.shipId.find(f.shipId).phase !== "charging") break;
      f.advance(5_000_000n);
      stepShipJumpDrives(f.ctx());
    }
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).phase).toBe("opening");
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).fuelL).toBe(280);

    // Opening completes -> transit, fuel taken ONCE, ship locked in the light.
    f.advance(JUMP_DRIVE_OPENING_MICROS);
    stepShipJumpDrives(f.ctx());
    const inTransit = f.db.shipJumpDrive.shipId.find(f.shipId);
    expect(inTransit.phase).toBe("transit");
    expect(inTransit.fuelL).toBeCloseTo(280 - plannedFuel, 6);
    expect(isShipInTheLight(f.db as any, f.shipId)).toBe(true);
    expect(isShipLockedInTransit(f.db as any, f.shipId)).toBe(true);

    // Once committed the independent transit must finish, even without a solve.
    Object.assign(f.db, { shipPowerClock: mockTable("id") });
    f.db.shipPowerState.shipId.delete(f.shipId);
    // Transit completes -> arrival in Acubens with crew, a few km off target.
    // The time follows the distance, as at a gate.
    const travel = f.db.shipJumpDrive.shipId.find(f.shipId).phaseDurationMicros;
    expect(Number(travel) / 1e6).toBeCloseTo(10, 0);
    // Whoever reloads the page on the way learns the time of the server from the place of the ship,
    // and the drive itself is not written.
    const written = f.db.shipJumpDrive.updateCount();
    f.advance(5_000_000n);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipWorldMotion.shipId.find(f.shipId).serverTick).toBe(
      f.now() / 50_000n,
    );
    expect(f.db.shipJumpDrive.updateCount()).toBe(written);
    f.advance(travel - 5_000_000n);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).phase).toBe("exit");
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).fuelL).toBeCloseTo(
      280 - plannedFuel,
      6,
    );
    const arrivedMotion = f.db.shipWorldMotion.shipId.find(f.shipId);
    expect(arrivedMotion.systemId).toBe(ACUBENS.id);
    const offsetM = Math.hypot(
      arrivedMotion.x - ACUBENS.gate.x,
      arrivedMotion.y - ACUBENS.gate.y,
    );
    expect(offsetM).toBeGreaterThanOrEqual(2_000);
    expect(offsetM).toBeLessThanOrEqual(6_000);
    expect(f.db.worldAdmission.characterId.find("pilot").systemId).toBe(
      ACUBENS.id,
    );
    expect(f.db.worldAdmission.characterId.find("guest").systemId).toBe(
      ACUBENS.id,
    );

    // Exit completes -> 10-minute cooldown, ship unlocked.
    f.advance(JUMP_DRIVE_EXIT_MICROS);
    stepShipJumpDrives(f.ctx());
    const cooling = f.db.shipJumpDrive.shipId.find(f.shipId);
    expect(cooling.phase).toBe("cooldown");
    expect(cooling.cooldownUntilMicros).toBe(
      f.now() + JUMP_DRIVE_COOLDOWN_MICROS,
    );
    expect(isShipLockedInTransit(f.db as any, f.shipId)).toBe(false);

    // Zero row writes while cooling down.
    const updatesAtCooldownStart = f.db.shipJumpDrive.updateCount();
    for (let i = 0; i < 5; i++) {
      f.advance(60_000_000n);
      stepShipJumpDrives(f.ctx());
    }
    expect(f.db.shipJumpDrive.updateCount()).toBe(updatesAtCooldownStart);
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).phase).toBe("cooldown");

    // Writes exactly once when cooldown expires.
    f.advance(JUMP_DRIVE_COOLDOWN_MICROS);
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.updateCount()).toBe(updatesAtCooldownStart + 1);
    expect(f.db.shipJumpDrive.shipId.find(f.shipId).phase).toBe("standby");
  });

  it("arrives outside a large planet when target is the planet centre", () => {
    const f = createFixture(albatross);
    f.fit(280, "large");
    const targetX = ACUBENS.map.center.x;
    const targetY = ACUBENS.map.center.y;
    f.db.systemBody.insert({
      id: "giant-star",
      systemId: ACUBENS.id,
      kind: "star",
      authoredKey: "acubens",
      radius: 40_000,
    });
    f.db.bodyWorldMotion.insert({
      bodyId: "giant-star",
      systemId: ACUBENS.id,
      x: targetX,
      y: targetY,
    });

    requestShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "jump-planet-center",
      shipId: f.shipId,
      targetSystemId: ACUBENS.id,
      targetX,
      targetY,
      targetName: "Acubens Star",
    });
    const row = f.db.shipJumpDrive.shipId.find(f.shipId);
    const dist = Math.hypot(row.arrivalX - targetX, row.arrivalY - targetY);
    expect(dist).toBeGreaterThanOrEqual(40_500);
  });

  it("charges a drive however many others cool down", () => {
    const f = createFixture(albatross);
    f.fit(280, "large");
    requestShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "jump-busy",
      shipId: f.shipId,
      targetSystemId: ACUBENS.id,
      targetX: ACUBENS.gate.x,
      targetY: ACUBENS.gate.y,
      targetName: ACUBENS.name,
    });
    const row = f.db.shipJumpDrive.shipId.find(f.shipId);
    for (let i = 0; i < 64; i++)
      f.db.shipJumpDrive.insert({
        ...row,
        shipId: `#${i}`,
        phase: "cooldown",
        cooldownUntilMicros: f.now() + 600_000_000n,
      });
    f.advance(1_000_000n);
    stepShipJumpDrives(f.ctx());
    expect(
      f.db.shipJumpDrive.shipId.find(f.shipId).energyChargedMJ,
    ).toBeGreaterThan(0);
  });

  it("refuses each disallowed jump case once", () => {
    // 1. Small ship cannot fit a jump drive.
    const small = createFixture(wren);
    expect(() => small.fit(140, "medium")).toThrow(/size L and XL/i);

    const f = createFixture(albatross);
    f.fit(280, "large");
    const req = (op: string, over: Record<string, unknown> = {}) =>
      requestShipJumpDrive(f.ctx(f.pilotOwner), {
        operationId: op,
        shipId: f.shipId,
        targetSystemId: ACUBENS.id,
        targetX: ACUBENS.gate.x,
        targetY: ACUBENS.gate.y,
        targetName: ACUBENS.name,
        ...over,
      });

    // 2. An ordinary player may jump: from here on nobody is a tester.
    f.db.stationTester.owner.delete(f.pilotOwner);

    // 3. Uncompiled ship mass refused (no invented default mass).
    f.db.constructionFlightCompiled.shipId.delete(f.shipId);
    expect(() => req("ref-mass")).toThrow(/mass is not compiled/i);
    f.db.constructionFlightCompiled.insert({
      shipId: f.shipId,
      massKg: 158_000,
    });

    // 4. Docked refused.
    f.db.stationBerthClaim.insert({
      shipId: f.shipId,
      phase: "docked",
    });
    expect(() => req("ref-docked")).toThrow(/Undock/i);
    f.db.stationBerthClaim.shipId.delete(f.shipId);

    // 5. Crew outside in EVA refused.
    f.db.evaBody.insert({
      characterId: "guest",
      systemId: HOME_SYSTEM,
      anchorShipId: "",
    });
    expect(() => req("ref-eva")).toThrow(/outside/i);
    f.db.evaBody.characterId.delete("guest");

    // 6. Within 20 km of a station / gate / planet refused.
    f.db.stationPlanHost.insert({
      stationId: "keystone",
      systemId: HOME_SYSTEM,
      name: "Keystone",
      stage: "public",
      x: 40_000,
      y: 0,
    });
    expect(() => req("ref-station")).toThrow(/20 km.*Keystone/i);
    f.db.stationPlanHost.stationId.delete("keystone");

    // 7. Below 1,500 kW power refused (reactor switched off via shipDeviceSwitch).
    const reactorDevice = [...f.db.shipPowerDevice.iter()].find((d: Row) =>
      String(d.definition).includes("reactor."),
    )!;
    f.db.shipDeviceSwitch.insert({
      deviceId: reactorDevice.id,
      shipId: f.shipId,
      enabled: false,
    });
    expect(() => req("ref-power")).toThrow(/1,500 kW/i);
    f.db.shipDeviceSwitch.deviceId.delete(reactorDevice.id);

    // 8. Insufficient quantum fuel refused with exact shortage text.
    f.fit(30, "large");
    expect(() => req("ref-fuel")).toThrow(
      /Needs \d+ l of quantum fuel.*missing/i,
    );
    f.fit(280, "large");

    // 9. Non-pilot owner (vacated helm) refused.
    f.db.station.shipId.update({
      id: "helm-1",
      shipId: f.shipId,
      operational: true,
      occupantId: "",
    });
    expect(() => req("ref-helm")).toThrow(/control station/i);
  });

  it("stops charging without losing fuel when helm is left, reactor is hit, or pilot cancels", () => {
    const f = createFixture(albatross);
    f.fit(280, "large");
    const start = (op: string) =>
      requestShipJumpDrive(f.ctx(f.pilotOwner), {
        operationId: op,
        shipId: f.shipId,
        targetSystemId: ACUBENS.id,
        targetX: ACUBENS.gate.x,
        targetY: ACUBENS.gate.y,
        targetName: ACUBENS.name,
      });

    // A. Leaving helm aborts charge and keeps fuel.
    start("int-helm");
    f.advance(4_000_000n);
    f.db.station.shipId.update({
      id: "helm-1",
      shipId: f.shipId,
      operational: true,
      occupantId: "",
    });
    stepShipJumpDrives(f.ctx());
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
      energyChargedMJ: 0,
      reasonCode: "helm_left",
    });

    // B. Reactor hit aborts charge immediately via shared interruptJumpDriveOnHit and keeps fuel.
    f.db.station.shipId.update({
      id: "helm-1",
      shipId: f.shipId,
      operational: true,
      occupantId: "pilot",
    });
    start("int-reactor");
    const reactorMount = albatross.mounts.find((m) =>
      m.component.startsWith("reactor."),
    )!;
    const hit = damageComponent(
      f.ctx(f.pilotOwner),
      f.shipId,
      `mount:${reactorMount.id}`,
      50,
      true,
    );
    expect(hit.damage).toBeGreaterThan(0);
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
      energyChargedMJ: 0,
      reasonCode: "reactor_hit",
    });

    // C. Pilot cancel aborts charge and keeps fuel.
    start("int-cancel");
    cancelShipJumpDrive(f.ctx(f.pilotOwner), {
      operationId: "do-cancel",
      shipId: f.shipId,
    });
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)).toMatchObject({
      phase: "standby",
      fuelL: 280,
      reasonCode: "cancelled",
    });
  });

  it("upgrades the quantum tank without changing its footprint or adding fuel", () => {
    const f = createFixture(builtAlbatross, false, buildCatalog);
    const table = f.db.shipJumpDrive.shipId;
    settleBuiltJumpDrive(f.ctx(), f.shipId, albatross, builtAlbatross);
    table.update({ ...table.find(f.shipId), fuelL: 175 });
    const upgraded = {
      ...builtAlbatross,
      mounts: builtAlbatross.mounts.map((m) =>
        m.id === "jump-tank" ? { ...m, component: "quantum-tank.t5.lg" } : m,
      ),
    };
    settleBuiltJumpDrive(f.ctx(), f.shipId, builtAlbatross, upgraded);
    expect(table.find(f.shipId)).toMatchObject({
      tankSize: "large",
      tankCapacityL: 420,
      fuelL: 175,
    });
  });

  it("follows the plan of the ship: built, tank shot to pieces, taken out (#1203)", () => {
    const f = createFixture(builtAlbatross, false, buildCatalog);
    const row = () => f.db.shipJumpDrive.shipId.find(f.shipId);
    settleBuiltJumpDrive(f.ctx(), f.shipId, albatross, builtAlbatross);
    expect(row()).toMatchObject({
      installed: true,
      tankSize: "large",
      tankCapacityL: 280,
      fuelL: 0,
    });
    // Built again without a change of the drive: nothing is written.
    const { revision } = row();
    settleBuiltJumpDrive(f.ctx(), f.shipId, builtAlbatross, builtAlbatross);
    expect(row().revision).toBe(revision);

    f.db.shipJumpDrive.shipId.update({ ...row(), fuelL: 280 });
    damageComponent(
      f.ctx(f.pilotOwner),
      f.shipId,
      "mount:jump-tank",
      100_000,
      true,
    );
    expect(row().fuelL).toBe(0);
    expect(() =>
      requestShipJumpDrive(f.ctx(f.pilotOwner), {
        operationId: "without-tank",
        shipId: f.shipId,
        targetSystemId: ACUBENS.id,
        targetX: ACUBENS.gate.x,
        targetY: ACUBENS.gate.y,
        targetName: ACUBENS.name,
      }),
    ).toThrow(/tank is destroyed/i);

    settleBuiltJumpDrive(f.ctx(), f.shipId, builtAlbatross, albatross);
    expect(row()).toBeUndefined();
  });

  it("refuses fitting when no free place exists, when a person stands on the spot, or when loose crates block it", () => {
    const catalog = defaultPrefabComponentCatalog();
    // A. No free place on an L-class ship whose eligible rooms were changed to corridors.
    const cramped = {
      ...bastion,
      rooms: bastion.rooms.map((r) => {
        if (!["engineering", "cargo", "workshop", "armory"].includes(r.type))
          return r;
        const { cargoGrid: _drop, ...rest } = r;
        return { ...rest, type: "corridor" as const };
      }),
    };
    const fCramped = createFixture(cramped);
    expect(() =>
      operatorSetShipJumpDrive(fCramped.ctx(fCramped.operatorOwner), {
        operationId: "fit-no-space",
        shipId: fCramped.shipId,
        installed: true,
        tankSize: "large",
        fuelL: 280,
      }),
    ).toThrow(/no free place for a jump drive/i);

    // B. Person standing on drive or tank footprint refuses fitting until they step clear.
    const f = createFixture(bastion, true);
    const fp = jumpDriveFootprints(bastion, catalog, "large")!;
    const centre = (r: readonly [number, number, number, number]) => {
      const v = planRectToShip(bastion, r);
      return [(v[0][0] + v[2][0]) / 2, (v[0][1] + v[2][1]) / 2] as const;
    };
    const [driveX, driveY] = centre(fp.drive);
    const [tankX, tankY] = centre(fp.tank!);
    const guest = f.db.character.id.find("guest");

    f.db.character.id.update({ ...guest, localX: driveX, localY: driveY });
    expect(() =>
      operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
        operationId: "fit-person-drive",
        shipId: f.shipId,
        installed: true,
        tankSize: "large",
        fuelL: 280,
      }),
    ).toThrow(/move clear of the jump drive space/i);

    f.db.character.id.update({ ...guest, localX: tankX, localY: tankY });
    expect(() =>
      operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
        operationId: "fit-person-tank",
        shipId: f.shipId,
        installed: true,
        tankSize: "large",
        fuelL: 280,
      }),
    ).toThrow(/move clear of the jump drive space/i);

    // Stepping clear allows fitting, unless a loose crate sits on the drive or tank spot.
    f.db.character.id.update({ ...guest, localX: 0, localY: 100 });
    const deckId = f.db.constructionInstance.id.find(f.shipId).spawnDeckId;
    f.db.shipCargoContainer.insert({
      id: "crate-on-drive",
      shipId: f.shipId,
      deckId,
      sizeClass: "cargo-crate-small",
      x: Math.floor(fp.drive[0] + 0.5),
      y: Math.floor(fp.drive[1] + 0.5),
      quarterTurns: 0,
    });
    expect(() =>
      operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
        operationId: "fit-crate-drive",
        shipId: f.shipId,
        installed: true,
        tankSize: "large",
        fuelL: 280,
      }),
    ).toThrow(/move loose crates clear/i);

    // Moving the crate to the tank spot still refuses.
    f.db.shipCargoContainer.id.update({
      id: "crate-on-drive",
      shipId: f.shipId,
      deckId,
      sizeClass: "cargo-crate-small",
      x: Math.floor(fp.tank![0] + 0.5),
      y: Math.floor(fp.tank![1] + 0.5),
      quarterTurns: 0,
    });
    expect(() =>
      operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
        operationId: "fit-crate-tank",
        shipId: f.shipId,
        installed: true,
        tankSize: "large",
        fuelL: 280,
      }),
    ).toThrow(/move loose crates clear/i);

    // Removing the crate allows fitting cleanly.
    f.db.shipCargoContainer.id.delete("crate-on-drive");
    operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
      operationId: "fit-clear",
      shipId: f.shipId,
      installed: true,
      tankSize: "large",
      fuelL: 280,
    });
    expect(f.db.shipJumpDrive.shipId.find(f.shipId)?.installed).toBe(true);
  });

  it("blocks walking collision over fitted drive and tank on server and clears on removal", () => {
    clearConstructionCollisionCache();
    const catalog = defaultPrefabComponentCatalog();
    const f = createFixture(bastion, true);
    const instance = f.db.constructionInstance.id.find(f.shipId);
    const deckId = instance.spawnDeckId;
    const fp = jumpDriveFootprints(bastion, catalog, "large")!;
    const place = jumpDrivePlace(bastion, catalog, "large")!;
    const centre = (r: readonly [number, number, number, number]) => {
      const v = planRectToShip(bastion, r);
      return [(v[0][0] + v[2][0]) / 2, (v[0][1] + v[2][1]) / 2] as [
        number,
        number,
      ];
    };
    const driveSpot = centre(fp.drive);
    const tankSpot = centre(fp.tank!);
    const [dx, dy] =
      place.drive.facing === "fore"
        ? [2.5, 0]
        : place.drive.facing === "aft"
          ? [-2.5, 0]
          : place.drive.facing === "port"
            ? [0, 2.5]
            : [0, -2.5];
    const [ax, ay] = [place.drive.at[0] + dx, place.drive.at[1] + dy];
    const approachSpot = planRectToShip(bastion, [ax, ay, ax, ay])[0];

    // Before fitting: both spots are walkable.
    const before = constructionCollision(f.ctx(), instance, deckId);
    expect(
      canOccupyDeck(
        before,
        { shipId: f.shipId, deckId, position: driveSpot },
        0.3,
      ),
    ).toBe(true);
    expect(
      canOccupyDeck(
        before,
        { shipId: f.shipId, deckId, position: tankSpot },
        0.3,
      ),
    ).toBe(true);

    // After fitting: drive and tank block walking, console approach stays walkable.
    f.fit(280, "large");
    const fitted = constructionCollision(f.ctx(), instance, deckId);
    expect(
      canOccupyDeck(
        fitted,
        { shipId: f.shipId, deckId, position: driveSpot },
        0.3,
      ),
    ).toBe(false);
    expect(
      canOccupyDeck(
        fitted,
        { shipId: f.shipId, deckId, position: tankSpot },
        0.3,
      ),
    ).toBe(false);
    expect(
      canOccupyDeck(
        fitted,
        { shipId: f.shipId, deckId, position: approachSpot },
        0.3,
      ),
    ).toBe(true);

    // After removal: both spots are walkable again.
    operatorSetShipJumpDrive(f.ctx(f.operatorOwner), {
      operationId: "remove-drive",
      shipId: f.shipId,
      installed: false,
      tankSize: "",
      fuelL: 0,
    });
    const removed = constructionCollision(f.ctx(), instance, deckId);
    expect(
      canOccupyDeck(
        removed,
        { shipId: f.shipId, deckId, position: driveSpot },
        0.3,
      ),
    ).toBe(true);
    expect(
      canOccupyDeck(
        removed,
        { shipId: f.shipId, deckId, position: tankSpot },
        0.3,
      ),
    ).toBe(true);
  });
});
