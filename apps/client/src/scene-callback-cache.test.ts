import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DOMAIN_REVISIONS,
  GAME_TABLE_DOMAINS,
  SHARED_SUPPLEMENTARY_TABLE_DOMAINS,
  type DbConnection,
  type DomainRevisions,
} from "@sidereal/net";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { prefabExteriorAssetId } from "@sidereal/sim/ship-exterior";
import {
  deliveryBerth,
  deliveryCrates,
} from "@sidereal/sim/station-delivery-ship";
import { shuttleVisits } from "@sidereal/sim/station-shuttles";
import { stationStructure } from "@sidereal/sim/station-structure";
import { isCrewHere } from "./component-control-ship";
import { authoredExhaustTelemetry } from "./construction-flight-presentation";
import {
  containerSelectionForShip,
  storageObjectDetails,
} from "./container-selection";
import { doorReadings, publishedExteriorModels } from "./eva";
import { jumpGateScene } from "./jump-gate";
import { PREFAB_OBJECT_PREFIX, prefabObjectDetails } from "./prefab-objects";
import {
  DOCK_SCENE_DOMAINS,
  DOCK_SCENE_TABLES,
  GATE_SCENE_DOMAINS,
  GATE_SCENE_TABLES,
  PREFAB_DETAILS_DOMAINS,
  PREFAB_DETAILS_TABLES,
  UNREVISIONED_SCENE_TABLES,
  createDockSceneCache,
  createGateSceneCache,
  createObjectTipCache,
  createPrefabDetailsCache,
  domainOfTable,
} from "./scene-callback-cache";
import { stationDockingScene } from "./station-docking";

type Db = DbConnection["db"];

function makeTable(key: string, rows: Record<string, unknown>[] = []) {
  return {
    rows,
    iter: () => rows.values(),
    count: () => BigInt(rows.length),
    [key]: { find: (id: unknown) => rows.find((row) => row[key] === id) },
  };
}

/**
 * Wraps a mock DB in a Proxy that records every `db.<tableName>` read.
 * Fails the test automatically if a function starts reading a DB table that is
 * not covered by the cache's declared table list and revision domains.
 */
function trackDbReads<T extends Record<string, unknown>>(db: T) {
  const accessed = new Set<string>();
  const proxy = new Proxy(db, {
    get(target, prop, receiver) {
      if (typeof prop === "string") accessed.add(prop);
      return Reflect.get(target, prop, receiver);
    },
  });
  return { db: proxy as unknown as Db, accessed };
}

function assertTablesCovered(
  accessed: ReadonlySet<string>,
  declared: readonly string[],
  domains: readonly string[],
  label: string,
) {
  const unrevisioned = new Set<string>(UNREVISIONED_SCENE_TABLES);
  const declaredSet = new Set<string>(declared);
  const domainSet = new Set<string>(domains);
  const uncovered: string[] = [];
  for (const table of accessed) {
    if (unrevisioned.has(table)) continue;
    if (!declaredSet.has(table)) {
      uncovered.push(table);
      continue;
    }
    const domain =
      table in GAME_TABLE_DOMAINS
        ? GAME_TABLE_DOMAINS[table as keyof typeof GAME_TABLE_DOMAINS]
        : SHARED_SUPPLEMENTARY_TABLE_DOMAINS[
            table as keyof typeof SHARED_SUPPLEMENTARY_TABLE_DOMAINS
          ];
    expect(
      domain,
      `${label}: ${table} must exist in @sidereal/net domains`,
    ).toBeDefined();
    expect(
      domainSet.has(domain),
      `${label}: domain ${domain} for ${table} must be in cache key`,
    ).toBe(true);
  }
  expect(
    uncovered,
    `${label}: uncovered db table reads found — add them to the cache table list and key`,
  ).toEqual([]);
}

const wayfarer = PREFAB_SHIPS.find((p) => p.id === "fed.m.wayfarer")!;
const wren = prefabById("fed.s.wren")!;
const catalog = defaultPrefabComponentCatalog();
const wayfarerDocJson = JSON.stringify(
  prefabConstructionDocument(wayfarer, catalog),
);
const wayfarerObjects = prefabShipObjects(wayfarer, catalog);

function makeDockDb(
  options: {
    visit?: boolean;
    berthState?: string;
    claimPhase?: string;
    claimMicros?: bigint;
    pad?: boolean;
    cargo?: boolean;
    delivery?: boolean;
    hangar?: boolean;
    hangarPhase?: string;
    autopilotOut?: boolean;
    motionX?: number;
  } = {},
) {
  const padBerth = plan.berths.find((b) => b.kind === "pad")!;
  const collarBerth = plan.berths.find((b) => b.kind === "collar")!;
  const chosenBerth = options.pad ? padBerth : collarBerth;
  const host = {
    stationId: "keystone",
    planId: plan.id,
    planRevision: plan.revision,
    name: "Keystone",
    systemId: "bosona",
    factionId: "security",
    revision: 1n,
    x: 900,
    y: -400,
    heading: 0.6,
  };
  const wrenDoors = publishedExteriorModels(
    prefabExteriorAssetId(wren.id),
    BigInt(wren.revision),
  )!.logic!.doors.map(({ deviceId }) => ({
    key: deviceId,
    shipId: "ship-2",
    deviceId,
    kind: "door",
    open: true,
  }));
  const dBerth = deliveryBerth(plan, "supply", {
    taken: new Set(),
    closed: new Set(),
  });
  const nowMicros = BigInt(Math.round(Date.now() * 1000));
  const raw = {
    ownCharacters: makeTable("id", [
      {
        id: "me",
        connected: true,
        shipId: options.visit ? "keystone" : "ship-1",
      },
    ]),
    ownActiveCharacter: makeTable("characterId", [
      { characterId: "me", revision: 1n },
    ]),
    ownStationVisit: makeTable(
      "characterId",
      options.visit
        ? [
            {
              characterId: "me",
              stationId: "keystone",
              returnShipId: "ship-1",
              deck: 0,
              hangarId: options.hangar ? "ship-1" : "",
            },
          ]
        : [],
    ),
    ownStationBerth: makeTable(
      "shipId",
      options.claimPhase
        ? [
            {
              shipId: "ship-1",
              stationId: "keystone",
              berthId: chosenBerth.id,
              phase: options.claimPhase,
              phaseMicros: options.claimMicros ?? 1n,
              moveSeconds: 4,
              entryId: "airlock",
              toX: 0,
              toY: 0,
              toHeading: 0,
              collarM: 2,
              shiftM: 0,
              revision: 1n,
            },
          ]
        : [],
    ),
    ownHangars: makeTable(
      "shipId",
      options.hangar
        ? [
            {
              shipId: "ship-1",
              stationId: "keystone",
              berthId: padBerth.id,
              phase: options.hangarPhase ?? "docked",
              phaseMicros: 1n,
              moveSeconds: 4,
              entryId: "airlock",
              toX: 0,
              toY: 0,
              toHeading: 0,
              collarM: 0,
              shiftM: 0,
              revision: 1n,
              enters: true,
              mine: true,
              shipName: "Wayfarer",
              ownerName: "Me",
              guests: [],
            },
          ]
        : [],
    ),
    ownEvaBody: makeTable("characterId", []),
    ownStationPower: makeTable("stationId", [
      { stationId: "keystone", faults: [{ id: "pump-1", kind: "broken" }] },
    ]),
    ownStationWarnings: makeTable("stationId", [
      { stationId: "keystone", armed: true },
    ]),
    ownShipAutopilot: makeTable(
      "shipId",
      options.autopilotOut
        ? [{ shipId: "ship-1", active: true, stage: "Undocking" }]
        : [],
    ),
    ownConstructionInstances: makeTable("id", [
      { id: "ship-1", documentJson: wayfarerDocJson },
    ]),
    visibleStations: makeTable("stationId", [
      host,
      {
        ...host,
        stationId: "outpost-b",
        name: "Outpost B",
        x: 5000,
        y: 0,
      },
    ]),
    visibleStationBerths: makeTable("key", [
      {
        key: "k1",
        stationId: "keystone",
        berthId: chosenBerth.id,
        state: options.berthState ?? "docked",
        shipId: "ship-1",
        collarM: 2,
        shiftM: 0,
        phaseMicros: options.claimMicros ?? 1n,
        revision: 1n,
      },
      {
        key: "k2",
        stationId: "keystone",
        berthId:
          collarBerth.id === chosenBerth.id
            ? plan.berths[2]!.id
            : collarBerth.id,
        state: "docked",
        shipId: "ship-2",
        collarM: 2,
        shiftM: 0,
        phaseMicros: 1n,
        revision: 1n,
      },
    ]),
    visibleStationHatches: makeTable("berthId", [
      {
        stationId: "keystone",
        berthId: collarBerth.id,
        phase: "open",
        revision: 1n,
      },
    ]),
    visibleStationCargo: makeTable(
      "containerId",
      options.cargo
        ? [
            {
              containerId: "crate-1",
              stationId: "keystone",
              bayId: collarBerth.id,
              sizeClass: "M",
              place: "beam",
              slotX: 0,
              slotY: 0,
              slotTurns: 0,
              emitterId: "e1",
              holdX: 0,
              holdY: 0,
              holdZ: 0,
              holdTurn: 0,
              doorX: 0,
              doorY: 0,
              atSeconds: 1,
              markMicros: nowMicros,
              heading: 0,
            },
          ]
        : [],
    ),
    visibleDeliveryShips: makeTable(
      "id",
      options.delivery && dBerth
        ? [
            {
              id: "del-1",
              stationId: "keystone",
              route: "supply",
              berthId: dBerth.berthId,
              collarM: dBerth.collarM,
              shiftM: dBerth.shiftM,
              arrivesMicros: nowMicros,
              sentMicros: nowMicros,
              crates: JSON.stringify(
                deliveryCrates(plan, "supply", dBerth, [30], []),
              ),
            },
          ]
        : [],
    ),
    visibleShipLogic: makeTable("key", wrenDoors),
    visibleShipMotion: makeTable("shipId", [
      {
        shipId: "ship-1",
        systemId: "bosona",
        x: options.motionX ?? 900,
        y: -400,
        heading: 0.6,
        vx: 0,
        vy: 0,
        serverTick: 100n,
      },
      {
        shipId: "ship-2",
        systemId: "bosona",
        x: 920,
        y: -380,
        heading: 0.6,
        vx: 0,
        vy: 0,
        serverTick: 100n,
      },
    ]),
    visibleShipDescriptions: makeTable("shipId", [
      {
        shipId: "ship-1",
        publishedExteriorAssetId: prefabExteriorAssetId(wayfarer.id),
        appearanceRevision: BigInt(wayfarer.revision),
      },
      {
        shipId: "ship-2",
        publishedExteriorAssetId: prefabExteriorAssetId(wren.id),
        appearanceRevision: BigInt(wren.revision),
      },
    ]),
  };
  return raw;
}

function makeGateDb(
  options: {
    gatePhase?: string;
    incomingPhase?: string;
    drivePhase?: string;
    systemId?: string;
    damaged?: boolean;
    dark?: boolean;
    onStation?: boolean;
  } = {},
) {
  return {
    ownCharacters: makeTable("id", [
      {
        id: "me",
        connected: true,
        shipId: options.onStation ? "keystone" : "ship-1",
      },
    ]),
    ownActiveCharacter: makeTable("characterId", [
      { characterId: "me", revision: 1n },
    ]),
    ownConstructionInstances: makeTable("id", [
      { id: "ship-1", documentJson: wayfarerDocJson },
    ]),
    visibleStations: makeTable("stationId", [
      { stationId: "keystone", systemId: options.systemId ?? "bosona" },
    ]),
    visibleShipMotion: makeTable(
      "shipId",
      options.onStation
        ? []
        : [
            {
              shipId: "ship-1",
              systemId: options.systemId ?? "bosona",
              x: 100,
              y: 0,
              heading: 0,
              vx: 0,
              vy: 0,
              serverTick: 100n,
            },
          ],
    ),
    visibleShipDescriptions: makeTable("shipId", [
      {
        shipId: "ship-1",
        publishedExteriorAssetId: prefabExteriorAssetId(wayfarer.id),
        appearanceRevision: BigInt(wayfarer.revision),
      },
    ]),
    visibleTransitGates: makeTable("gateId", [
      {
        gateId: "g1",
        systemId: "bosona",
        destinationGateId: "g2",
        destinationSystemId: "acubens",
        factionPaletteId: "security",
        look: "halves",
        x: 10000,
        y: 0,
        heading: 0,
        phase: options.gatePhase ?? "standby",
        phaseStartedAtMicros: 1n,
        phaseDurationMicros: 6_000_000n,
        sequenceId: 1n,
        activeShipId:
          (options.gatePhase ?? "standby") === "standby" ? "" : "ship-1",
        energyChargedMj: 100,
        energyRequiredMj: 100,
      },
      {
        gateId: "g2",
        systemId: "acubens",
        destinationGateId: "g1",
        destinationSystemId: "bosona",
        factionPaletteId: "security",
        look: "halves",
        x: 50000,
        y: 0,
        heading: 0,
        phase: options.incomingPhase ?? "standby",
        phaseStartedAtMicros: 1n,
        phaseDurationMicros: 6_000_000n,
        sequenceId: 1n,
        activeShipId:
          (options.incomingPhase ?? "standby") === "standby" ? "" : "other",
        energyChargedMj: 100,
        energyRequiredMj: 100,
      },
    ]),
    visibleShipJumpDrives: makeTable("shipId", [
      {
        shipId: "ship-1",
        installed: true,
        own: true,
        phase: options.drivePhase ?? "standby",
        phaseStartedAtMicros: 1n,
        phaseDurationMicros: 6_000_000n,
        sequenceId: 1n,
        energyChargedMj: 50,
        energyRequiredMj: 100,
        fuelL: 40,
        tankCapacityL: 80,
        tankSize: "medium",
        targetSystemId: "acubens",
        targetName: "Acubens",
      },
    ]),
    ownShipComponentDamage: makeTable(
      "objectId",
      options.damaged
        ? [
            {
              shipId: "ship-1",
              objectId: "jump-1",
              componentId: "warp-drive.lg.01",
              hp: 10,
              maxHp: 100,
              state: "damaged",
              performance: 0.4,
            },
          ]
        : [],
    ),
    ownShipPower: makeTable("shipId", [
      {
        shipId: "ship-1",
        generationW: options.dark ? 0 : 1000,
        energyJ: options.dark ? 0 : 5000,
      },
    ]),
  };
}

describe("scene-callback-cache table & domain coverage", () => {
  beforeEach(() => {
    const station = stationStructure(plan.id, plan.revision)!;
    let now = Date.now();
    while (shuttleVisits(station, now, now + 60_000).length) now += 30_000;
    vi.useFakeTimers({ now });
  });
  afterEach(() => vi.useRealTimers());

  it("covers every db table read by stationDockingScene across all branches", () => {
    const allAccessed = new Set<string>();
    const scenarios = [
      makeDockDb({ claimPhase: "docked" }),
      makeDockDb({ visit: true, hangar: true, pad: true }),
      makeDockDb({ claimPhase: "sinking", berthState: "sinking", pad: true }),
      makeDockDb({ cargo: true, delivery: true }),
      makeDockDb({ autopilotOut: true }),
    ];
    for (const raw of scenarios) {
      const { db, accessed } = trackDbReads(raw);
      stationDockingScene(db, false);
      stationDockingScene(db, true);
      for (const t of accessed) allAccessed.add(t);
    }
    expect(allAccessed.size).toBeGreaterThanOrEqual(12);
    assertTablesCovered(
      allAccessed,
      DOCK_SCENE_TABLES,
      DOCK_SCENE_DOMAINS,
      "stationDockingScene",
    );
  });

  it("covers every db table read by jumpGateScene across all branches", () => {
    const allAccessed = new Set<string>();
    const scenarios = [
      makeGateDb({}),
      makeGateDb({ gatePhase: "opening" }),
      makeGateDb({ gatePhase: "transit" }),
      makeGateDb({ incomingPhase: "cooldown" }),
      makeGateDb({ drivePhase: "transit", damaged: true, dark: true }),
      makeGateDb({ onStation: true }),
    ];
    for (const raw of scenarios) {
      const { db, accessed } = trackDbReads(raw);
      jumpGateScene(db);
      for (const t of accessed) allAccessed.add(t);
    }
    expect(allAccessed.size).toBeGreaterThanOrEqual(8);
    assertTablesCovered(
      allAccessed,
      GATE_SCENE_TABLES,
      GATE_SCENE_DOMAINS,
      "jumpGateScene",
    );
  });

  it("covers every db table read by prefabDetailsOf across owner and crew branches", () => {
    const comp = wayfarerObjects.find((o) => o.kind === "component")!;
    const raw = {
      ownConstructionInstances: makeTable("id", [
        { id: "ship-1", documentJson: wayfarerDocJson },
      ]),
      ownShips: makeTable("id", [{ id: "ship-1", name: "Wayfarer" }]),
      ownCharacters: makeTable("id", [
        { id: "me", connected: true, shipId: "ship-1", localX: 0, localY: 0 },
      ]),
      ownActiveCharacter: makeTable("characterId", [
        { characterId: "me", revision: 1n },
      ]),
      ownConstructionLocation: makeTable("characterId", [
        { characterId: "me", instanceId: "ship-1", deckId: "deck-0" },
      ]),
      visibleShipLogic: makeTable("key", []),
      ownShipComponentDamage: makeTable("objectId", [
        {
          shipId: "ship-1",
          objectId: comp.id,
          hp: 80,
          maxHp: 100,
          state: "damaged",
          performance: 0.8,
        },
      ]),
      ownShipWeapons: makeTable("id", []),
      ownShipTanks: makeTable("mountId", [
        {
          shipId: "ship-1",
          mountId: comp.sourceId,
          remainingL: 40,
          capacityL: 80,
        },
      ]),
      ownShipSwitches: makeTable("deviceId", [
        {
          shipId: "ship-1",
          mountId: comp.sourceId,
          deviceId: "sw-1",
          reachable: true,
          atConsole: true,
          enabled: true,
          revision: 1n,
        },
      ]),
      ownRepairBays: makeTable("deviceId", []),
      ownAuthoredFlightPowerFittings: makeTable("sourceDeviceId", [
        {
          shipId: "ship-1",
          kind: "reactor",
          sourceDeviceId: `mount-${comp.sourceId}`,
          powered: true,
        },
      ]),
      ownAuthoredFlightFittings: makeTable("id", []),
      ownAuthoredFlightActuators: makeTable("id", []),
      ownShipInventoryGrants: makeTable("id", []),
      ownInventoryItems: makeTable("id", []),
      ownShipCargoContainers: makeTable("id", []),
    };
    const { db, accessed } = trackDbReads(raw);

    // Mirror the exact App.tsx reads that feed prefabDetailsOf.
    isCrewHere(db);
    const throttles = authoredExhaustTelemetry(
      "ship-1",
      [...db.ownAuthoredFlightFittings.iter()],
      [...db.ownAuthoredFlightActuators.iter()],
    );
    const logicRows = [...db.visibleShipLogic.iter()];
    const weaponRows = [...db.ownShipWeapons.iter()].filter(
      (r) => r.shipId === "ship-1",
    );
    const damage = [...db.ownShipComponentDamage.iter()].filter(
      (d) => d.shipId === "ship-1",
    );
    const tanks = [...db.ownShipTanks.iter()].filter(
      (t) => t.shipId === "ship-1",
    );
    const switches = [...db.ownShipSwitches.iter()];
    const repairBays = [...db.ownRepairBays.iter()];
    const powerFittings = [...db.ownAuthoredFlightPowerFittings.iter()].filter(
      (f) => f.shipId === "ship-1",
    );
    const visit = [...db.ownConstructionLocation.iter()][0];
    const items = [...db.ownInventoryItems.iter()];
    const containers = [...db.ownShipCargoContainers.iter()];
    const instance = [...db.ownConstructionInstances.iter()][0];
    const active = [...db.ownActiveCharacter.iter()][0];
    expect(instance && active && items && containers).toBeDefined();

    const details = storageObjectDetails(
      prefabObjectDetails(
        PREFAB_OBJECT_PREFIX + comp.id,
        wayfarer,
        catalog,
        "owner",
        {
          doorReadings: doorReadings(logicRows, "ship-1", null),
          shipId: "ship-1",
          weaponRows,
          tanks,
          switches,
          repairBays,
          powerFittings,
          throttles,
          damage,
        },
        { localX: 0, localY: 0 },
      ),
      containerSelectionForShip(
        PREFAB_OBJECT_PREFIX + comp.id,
        [],
        visit
          ? {
              instanceId: visit.instanceId,
              deckId: visit.deckId,
              ship: { doc: wayfarer, catalog, furnishings: {} },
            }
          : undefined,
      ),
      true,
    );
    expect(details).toBeDefined();
    assertTablesCovered(
      accessed,
      PREFAB_DETAILS_TABLES,
      PREFAB_DETAILS_DOMAINS,
      "prefabDetailsOf",
    );
  });

  it("assertTablesCovered fails when an uncovered db table read is added", () => {
    const accessed = new Set(["ownCharacters", "ownNewUncoveredTable"]);
    expect(() =>
      assertTablesCovered(
        accessed,
        DOCK_SCENE_TABLES,
        DOCK_SCENE_DOMAINS,
        "regression-check",
      ),
    ).toThrow(/uncovered db table reads/i);
  });
});

describe("scene-callback-cache invalidation & time-driven safety", () => {
  beforeEach(() => {
    const station = stationStructure(plan.id, plan.revision)!;
    let now = Date.now();
    while (shuttleVisits(station, now, now + 60_000).length) now += 30_000;
    vi.useFakeTimers({ now });
  });
  afterEach(() => vi.useRealTimers());

  it("docks cache hits while stationary and never freezes sinking pads, extending stairs, cargo beams, or ship motion", () => {
    const cache = createDockSceneCache();
    const raw = makeDockDb({ claimPhase: "docked", pad: false });
    const conn = { db: raw } as unknown as DbConnection;
    const rev: DomainRevisions = { ...EMPTY_DOMAIN_REVISIONS };

    const first = cache.get(conn, rev, true, undefined, 1000);
    expect(first.recomputed).toBe(true);
    const second = cache.get(conn, rev, true, undefined, 1016);
    expect(second.recomputed).toBe(false);
    expect(second.scene).toBe(first.scene);

    // 1000 ms visitor-shuttle poll triggers refresh so clock-driven shuttles are never missed.
    const poll = cache.get(conn, rev, true, undefined, 2000);
    expect(poll.recomputed).toBe(true);

    // Un-revisioned visibleShipMotion change invalidates immediately (e.g. flying to another station).
    const freeRaw = makeDockDb({ motionX: 900 });
    const freeConn = { db: freeRaw } as unknown as DbConnection;
    const nearA = cache.get(freeConn, rev, false, undefined, 3000);
    expect(nearA.scene?.stationId).toBe("keystone");
    (freeRaw.visibleShipMotion.rows[0] as Record<string, unknown>).x = 4900;
    const nearB = cache.get(freeConn, rev, false, undefined, 3016);
    expect(nearB.recomputed).toBe(true);
    expect(nearB.scene?.stationId).toBe("outpost-b");

    // Sinking landing pad lift: padMotion advances every frame with serverSeconds -> never cached!
    const nowMicros = BigInt(Math.round(Date.now() * 1000));
    const padRaw = makeDockDb({
      pad: true,
      berthState: "sinking",
      claimPhase: "sinking",
      claimMicros: nowMicros,
    });
    const padConn = { db: padRaw } as unknown as DbConnection;
    const pad1 = cache.get(padConn, rev, false, undefined, 4000);
    expect(pad1.timeActive).toBe(true);
    vi.advanceTimersByTime(1000);
    const pad2 = cache.get(padConn, rev, false, undefined, 5000);
    expect(pad2.recomputed).toBe(true);
    expect(pad2.scene?.pads?.[0]?.motion.down).toBeGreaterThan(
      pad1.scene?.pads?.[0]?.motion.down ?? 0,
    );

    // Extending boarding stairs right at phase start (stairs === 0): never freezes at 0!
    const stairsMicros = BigInt(Math.round(Date.now() * 1000));
    const stairsRaw = makeDockDb({
      pad: true,
      berthState: "docked",
      claimPhase: "docked",
      claimMicros: stairsMicros,
    });
    const stairsConn = { db: stairsRaw } as unknown as DbConnection;
    const s1 = cache.get(stairsConn, rev, false, undefined, 6000);
    expect(s1.timeActive).toBe(true);
    vi.advanceTimersByTime(1000);
    const s2 = cache.get(stairsConn, rev, false, undefined, 7000);
    expect(s2.recomputed).toBe(true);
    expect(s2.scene?.landed?.[0]?.stairs).toBeGreaterThan(
      s1.scene?.landed?.[0]?.stairs ?? -1,
    );
  });

  it("gates cache hits on standby, invalidates on damage/power/systemId, and bypasses during active & cooldown phases", () => {
    const cache = createGateSceneCache();
    const raw = makeGateDb({});
    const conn = { db: raw } as unknown as DbConnection;
    let rev: DomainRevisions = { ...EMPTY_DOMAIN_REVISIONS };

    // Standby gates + standby drive -> cached across frames!
    const g1 = cache.get(conn, rev);
    expect(g1.recomputed).toBe(true);
    expect(g1.timeActive).toBe(false);
    const g2 = cache.get(conn, rev);
    expect(g2.recomputed).toBe(false);
    expect(g2.scene).toBe(g1.scene);

    // Component damage & power live in `shipLogic`: must invalidate drive state!
    expect(domainOfTable("ownShipComponentDamage")).toBe("shipLogic");
    expect(domainOfTable("ownShipPower")).toBe("shipLogic");
    raw.ownShipComponentDamage.rows.push({
      shipId: "ship-1",
      objectId: "jump-1",
      componentId: "warp-drive.lg.01",
      hp: 0,
      maxHp: 100,
      state: "destroyed",
      performance: 0,
    });
    rev = { ...rev, shipLogic: rev.shipLogic + 1 };
    const gDamaged = cache.get(conn, rev);
    expect(gDamaged.recomputed).toBe(true);
    expect(gDamaged.scene?.drive?.destroyed).toBe(true);

    // Cross-system incoming gate in `cooldown` fades arrivingLight with time -> never cached!
    (raw.visibleTransitGates.rows[1] as Record<string, unknown>).phase =
      "cooldown";
    rev = { ...rev, eva: rev.eva + 1 };
    const gCool1 = cache.get(conn, rev);
    expect(gCool1.recomputed).toBe(true);
    expect(gCool1.timeActive).toBe(true);
    const gCool2 = cache.get(conn, rev);
    expect(gCool2.recomputed).toBe(true);

    // Back to standby, un-revisioned systemId change in visibleShipMotion invalidates!
    (raw.visibleTransitGates.rows[1] as Record<string, unknown>).phase =
      "standby";
    rev = { ...rev, eva: rev.eva + 1 };
    const bosona = cache.get(conn, rev);
    expect(bosona.scene?.gates.map((g) => g.id)).toEqual(["g1"]);
    (raw.visibleShipMotion.rows[0] as Record<string, unknown>).systemId =
      "acubens";
    const acubens = cache.get(conn, rev);
    expect(acubens.recomputed).toBe(true);
    expect(acubens.scene?.gates.map((g) => g.id)).toEqual(["g2"]);
  });

  it("prefab details cache invalidates on tanks (combat), power fittings/throttles/switches/repair bays (flight), damage (shipLogic), and door travel", () => {
    const cache = createPrefabDetailsCache();
    const conn = {} as DbConnection;
    const engine =
      wayfarerObjects.find(
        (o) => o.kind === "component" && o.componentId?.startsWith("thruster."),
      ) ?? wayfarerObjects.find((o) => o.kind === "component")!;
    const id = PREFAB_OBJECT_PREFIX + engine.id;
    let rev: DomainRevisions = { ...EMPTY_DOMAIN_REVISIONS };
    let fuelL = 40;
    let powered = true;
    let throttleVal = 0.25;
    let hp = 100;
    let travel = [{ id: "door-1", open: 0 }];
    let throttles = [
      { actuatorId: `ship-1:mount-${engine.sourceId}`, throttle: throttleVal },
    ];
    const containers: unknown[] = [];
    let computes = 0;

    const read = () =>
      cache.get(
        id,
        {
          conn,
          revisions: rev,
          shipId: "ship-1",
          role: "owner",
          worksHere: false,
          ready: true,
          prefabShip: wayfarer,
          actor: { id: "me", localX: 0, localY: 0 },
          shipStores: undefined,
          displayedOutputs: throttles,
          containers,
          visitInstanceId: "ship-1",
          visitDeckId: "deck-0",
          logicShipId: "ship-1",
          logicModel: undefined,
          travel,
        },
        () => ({
          shipId: "ship-1",
          travel,
          tanks: [
            { mountId: engine.sourceId, remainingL: fuelL, capacityL: 80 },
          ],
          powerFittings: [
            {
              kind: "thruster",
              sourceDeviceId: `mount-${engine.sourceId}`,
              powered,
            },
          ],
          throttles,
          damage: [
            {
              objectId: engine.id,
              hp,
              maxHp: 100,
              state: hp < 100 ? "damaged" : "pristine",
              performance: hp / 100,
            },
          ],
        }),
        (ctx) => {
          computes++;
          return prefabObjectDetails(id, wayfarer, catalog, "owner", ctx, {
            localX: 0,
            localY: 0,
          });
        },
      );

    const first = read();
    expect(computes).toBe(1);
    expect(read()).toBe(first);
    expect(computes).toBe(1);

    // 1. Tank level change (`ownShipTanks` -> `combat`).
    expect(domainOfTable("ownShipTanks")).toBe("combat");
    fuelL = 20;
    rev = { ...rev, combat: rev.combat + 1 };
    const afterFuel = read();
    expect(computes).toBe(2);
    expect(afterFuel?.stats.find((s) => s.label === "Fuel")?.value).toContain(
      "20 / 80",
    );

    // 2. Power fitting change (`ownAuthoredFlightPowerFittings` -> `flight`).
    expect(domainOfTable("ownAuthoredFlightPowerFittings")).toBe("flight");
    powered = false;
    rev = { ...rev, flight: rev.flight + 1 };
    read();
    expect(computes).toBe(3);

    // 3. Throttle change (`displayedOutputs` / `flight`).
    throttleVal = 0.8;
    throttles = [
      { actuatorId: `ship-1:mount-${engine.sourceId}`, throttle: throttleVal },
    ];
    rev = { ...rev, flight: rev.flight + 1 };
    const afterThrottle = read();
    expect(computes).toBe(4);
    expect(
      afterThrottle?.stats.find((s) => s.label === "Throttle")?.value,
    ).toBe("80%");

    // 4. Component damage change (`ownShipComponentDamage` -> `shipLogic`).
    expect(domainOfTable("ownShipComponentDamage")).toBe("shipLogic");
    hp = 50;
    rev = { ...rev, shipLogic: rev.shipLogic + 1 };
    const afterDamage = read();
    expect(computes).toBe(5);
    expect(
      afterDamage?.stats.find((s) => s.label === "Integrity")?.value,
    ).toContain("50 /");

    // 5. Door travel array change (live renderer animation).
    travel = [{ id: "door-1", open: 0.5 }];
    read();
    expect(computes).toBe(6);
  });

  it("objectTip cache keeps reference stability when unchanged and updates when box or state moves", () => {
    const cache = createObjectTipCache();
    const tip = {
      object: { id: "obj-1", name: "Console", own: true },
      rows: [],
      by: "near",
      commands: new Map(),
    } as unknown as Parameters<typeof cache.forTip>[0];
    let builds = 0;
    const build = () => {
      builds++;
      return { id: "obj-1", name: "Console", rows: [], brief: true };
    };
    const r1 = cache.forTip(
      tip,
      false,
      true,
      false,
      { x: 100, y: 200, w: 40, h: 40 },
      { x: 50, y: 50, w: 20, h: 20 },
      build,
    );
    // Identical box values (even a fresh ScreenBox object) keep the cached reference.
    const r2 = cache.forTip(
      tip,
      false,
      true,
      false,
      { x: 100, y: 200, w: 40, h: 40 },
      { x: 50, y: 50, w: 20, h: 20 },
      build,
    );
    expect(r2).toBe(r1);
    expect(builds).toBe(1);

    // Moved anchor invalidates immediately.
    const r3 = cache.forTip(
      tip,
      false,
      true,
      false,
      { x: 104, y: 200, w: 40, h: 40 },
      { x: 50, y: 50, w: 20, h: 20 },
      build,
    );
    expect(r3).not.toBe(r1);
    expect(builds).toBe(2);
  });
});
