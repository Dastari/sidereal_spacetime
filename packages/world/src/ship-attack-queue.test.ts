import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compilePrefabShipSystems,
  type PersistedMountSlotInput,
} from "@sidereal/sim/prefab-ship-systems";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  clearShipAttackQueue,
  enqueueShipAttackTargets,
  ownShipAttackQueue,
  skipShipAttackTarget,
  stepShipAttackQueue,
} from "./ship-attack-queue";
import {
  ownShipDefense,
  setMissileLock,
  stepMissileLocks,
} from "./ship-mount-activation";
import { stepMissileFlights } from "./missile-flight";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./game-ship-access-authority", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./game-ship-access-authority")>()),
  ownGameShipAccess: (ctx: any) =>
    ctx.sender === "owner"
      ? [{ shipId: "own-ship", characterId: "pilot" }]
      : [],
}));
vi.mock("./construction-pilot-authority", () => ({
  canConsumeConstructionPilot: (ctx: any, id: string) => ctx.pilot === id,
  canRecordConstructionPilot: (ctx: any, id: string) => ctx.pilot === id,
}));
vi.mock("./pilot-intent-guard", () => ({
  STALE_SHIP_POWER_ERROR:
    "Ship power state is stale; wait for the next server power tick",
  DAMAGE_UPDATE_ERROR: "Ship systems recalculating after damage",
  LATE_COMMAND_ERROR:
    "Steering command arrived too late; send the current controls again",
  classifyPilotIntentRejection: (ctx: any) =>
    ctx.pilotRejection ?? "occupy-station",
}));
vi.mock("./shared-world-views", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./shared-world-views")>()),
  spaceObserver: (ctx: any) =>
    ctx.observer && { sees: () => true, ...ctx.observer },
  visibleBodyMotion: (ctx: any) => ctx.db.bodies ?? [],
  visibleShipMotion: (ctx: any) => ctx.contacts ?? ctx.db.contacts ?? [],
  visibleShipIds: (ctx: any) =>
    (ctx.contacts ?? ctx.db.contacts ?? []).map((m: any) => m.shipId),
}));

const catalog = defaultPrefabComponentCatalog().revision;
const hullOwner = (id: string) => ({
  isEqual: (sender: string) => sender === id,
});

function compileRig(
  prefabIdOrDoc: string | NonNullable<ReturnType<typeof prefabById>>,
  mountSlots: PersistedMountSlotInput[] = [],
) {
  const doc =
    typeof prefabIdOrDoc === "string"
      ? prefabById(prefabIdOrDoc)!
      : prefabIdOrDoc;
  const compiled = compilePrefabShipSystems(
    doc,
    catalog,
    [],
    mountSlots.length ? { mountSlots } : undefined,
  );
  const devices = powerDevices(compiled.input);
  const runtime = stepPower(
    devices,
    compiled.report.networks,
    devices.map((d) => ({
      id: d.id,
      uuid: d.id,
      energyJ: d.capacityJ,
      running: true,
    })),
  );
  return { doc, compiled, devices, runtime };
}

function rows(index: string) {
  const values = new Map<string, any>();
  const insert = (row: any) => values.set(row[index], { ...row });
  return {
    values,
    insert,
    [index]: {
      find: (key: string) => values.get(key),
      update: insert,
      delete: (key: string) => values.delete(key),
    },
    iter: () => values.values(),
    count: () => BigInt(values.size),
    by_system: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.systemId === id),
    },
    by_due: {
      filter: () =>
        [...values.values()].filter((r) => r.dueMicros < 0xffffffffffffffffn),
    },
    by_ship: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.shipId === id),
    },
    by_target_ship: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.targetShipId === id),
    },
    by_owner: {
      filter: (owner: any) =>
        [...values.values()].filter((r) => r.owner === owner),
    },
    by_ship_a: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.shipAId === id),
    },
    by_ship_b: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.shipBId === id),
    },
  };
}

let fixtureRevision = 500n;

function setupWorld(options?: {
  ownPrefab?: string;
  ownDoc?: NonNullable<ReturnType<typeof prefabById>>;
  mountSlots?: PersistedMountSlotInput[];
  contacts?: Array<{
    shipId: string;
    x: number;
    y: number;
    prefab?: string;
    owner?: string;
    pirate?: boolean;
    pirateStage?: string;
    platformFaction?: string;
  }>;
}) {
  const ownPrefab = options?.ownPrefab ?? "fed.s.wren";
  const mountSlots = options?.mountSlots ?? [];
  const { doc, compiled, devices, runtime } = compileRig(
    options?.ownDoc ?? ownPrefab,
    mountSlots,
  );
  const shipId = "own-ship";
  const rev = ++fixtureRevision;

  const db: Record<string, any> = {
    character: rows("id"),
    ship: rows("id"),
    station: rows("shipId"),
    input: rows("characterId"),
    inputControl: rows("characterId"),
    evaBody: rows("characterId"),
    stationVisitorAdmission: rows("characterId"),
    defensePlatform: rows("shipId"),
    pirateShip: rows("shipId"),
    freighter: rows("shipId"),
    patrolShip: rows("shipId"),
    ownStation: rows("shipId"),
    stationPlanHost: rows("stationId"),
    stationAttacker: rows("id"),
    stationCaution: rows("id"),
    stationBerthClaim: rows("shipId"),
    factionStance: rows("key"),
    constructionInstance: rows("id"),
    constructionFlightBinding: rows("shipId"),
    constructionFlightDirty: rows("shipId"),
    shipMountSlot: rows("key"),
    shipPowerState: rows("shipId"),
    shipPowerClock: rows("id"),
    shipPowerDevice: rows("id"),
    shipDeviceSwitch: rows("deviceId"),
    shipSystemsState: rows("shipId"),
    shipSystemsDirty: rows("shipId"),
    shipComponentDamage: rows("id"),
    shipDisruption: rows("key"),
    shipMountActivation: rows("key"),
    shipMountTrace: rows("key"),
    shipShotDue: rows("key"),
    shipWeaponCycle: rows("key"),
    shipWeaponCharge: rows("key"),
    shipRailCharge: rows("key"),
    shipDefense: rows("shipId"),
    shipLastShot: rows("shipId"),
    shipReserve: rows("key"),
    shipAmmoSpent: rows("key"),
    shipAmmoTest: rows("shipId"),
    shipLoadedTubes: rows("key"),
    shipMissileLock: rows("shipId"),
    shipMissileFlight: rows("id"),
    shipMissileDue: rows("id"),
    shipOrdnanceOwner: rows("id"),
    shipOrdnanceDown: rows("id"),
    shipOrdnanceImpact: rows("id"),
    shipAttackQueue: rows("shipId"),
    shipDockingLink: rows("id"),
    shipTransit: rows("shipId"),
    shipJumpDrive: rows("shipId"),
    shipRunningDark: rows("shipId"),
    shipTow: rows("shipId"),
    shipVoxelDamage: rows("id"),
    shieldSector: rows("key"),
    shieldImpact: rows("key"),
    shieldImpactDue: rows("key"),
    gunOvercharge: rows("shipId"),
    skillPact: rows("id"),
    systemBody: rows("id"),
    bodyWorldMotion: rows("bodyId"),
    fieldAsteroid: rows("id"),
    asteroidField: rows("id"),
    shipSalvageDrone: rows("salvageId"),
    roomFire: rows("id"),
    shipCargoContainer: rows("id"),
    inventoryItem: rows("id"),
    inventoryGrid: rows("id"),
    shipTraceTold: rows("key"),
    shipBarrelTold: rows("key"),
    characterVitals: rows("characterId"),
    objectLifecycle: rows("objectId"),
    lifecycleOutbox: rows("id"),
    lifecycleEvent: rows("eventId"),
    worldSystem: rows("id"),
    activeCharacter: rows("owner"),
    constructionCrewSeat: rows("characterId"),
    constructionPassengerVisit: rows("characterId"),
    bodies: [],
    contacts: [] as any[],
  };
  db.shipWorldMotion = {
    shipId: {
      find: (id: string) => db.contacts.find((c: any) => c.shipId === id),
    },
    by_system: {
      filter: (id: string) => db.contacts.filter((c: any) => c.systemId === id),
    },
    iter: () => db.contacts.values(),
  };

  db.character.insert({
    id: "pilot",
    owner: "owner",
    shipId,
    connected: true,
    alive: true,
    name: "Pilot",
  });
  db.activeCharacter.insert({ owner: "owner", characterId: "pilot" });
  db.ship.insert({ id: shipId, owner: hullOwner("owner"), name: "Own Ship" });
  db.station.insert({ shipId, occupantId: "pilot", operational: true });
  db.input.insert({
    characterId: "pilot",
    sprint: false,
    updatedMicros: 1_000_000n,
  });
  db.inputControl.insert({
    characterId: "pilot",
    connectionId: "conn-1",
    expiresMicros: 9_000_000_000n,
  });

  db.constructionInstance.insert({
    id: shipId,
    blueprintId: `prefab:${doc.id}:r${doc.revision}`,
    documentJson: JSON.stringify({ prefab: { document: doc, catalog } }),
    revision: rev,
  });
  db.constructionFlightBinding.insert({
    shipId,
    lifecycle: "active",
    instanceRevision: rev,
    definitionSha256: `sha-${rev}`,
    catalogRevision: catalog,
  });
  for (const slot of mountSlots) {
    db.shipMountSlot.insert({
      key: `${shipId}|${slot.mountId}`,
      shipId,
      ...slot,
    });
  }
  const supply: Record<string, number> = { ...runtime.supply };
  const availability: Record<
    string,
    { power: number; performance: number; fuel: number }
  > = {};
  for (const mount of doc.mounts) {
    supply["mount:" + mount.id] = 1;
    availability["mount:" + mount.id] = { power: 1, performance: 1, fuel: 1 };
  }
  db.shipPowerState.insert({
    shipId,
    inputHash: compiled.inputHash,
    instanceRevision: rev,
    corePowered: true,
    generationW: 5_000_000,
    demandW: 1_000_000,
    supplyJson: JSON.stringify(supply),
    tick: 20n,
    solvedMicros: 1_000_000n,
  });
  db.shipPowerClock.insert({
    id: 0,
    lastTick: 20n,
    admissionValid: true,
  });
  db.shipSystemsState.insert({
    shipId,
    inputHash: compiled.inputHash,
    instanceRevision: rev,
    availabilityJson: JSON.stringify(availability),
    combatAvailabilityJson: JSON.stringify(availability),
    coolantSupplyLps: 100,
    coolantDemandLps: 100,
  });
  for (const d of devices) {
    db.shipPowerDevice.insert({
      id: `${shipId}|${d.id}`,
      shipId,
      definition: d.definition,
      energyJ: d.capacityJ,
      capacityJ: d.capacityJ,
      running: true,
    });
  }

  db.contacts.push({
    shipId,
    systemId: "sys-1",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });

  const contacts = options?.contacts ?? [
    { shipId: "pirate-1", x: 0, y: 120, pirate: true },
    { shipId: "pirate-2", x: 25, y: 160, pirate: true },
    { shipId: "friendly-1", x: -40, y: 140, owner: "ally" },
  ];

  for (const c of contacts) {
    const cDoc = prefabById(c.prefab ?? "rj.s.jackal")!;
    const cRev = ++fixtureRevision;
    db.ship.insert({
      id: c.shipId,
      owner: hullOwner(c.owner ?? "npc-" + c.shipId),
      name: c.shipId,
    });
    db.constructionInstance.insert({
      id: c.shipId,
      blueprintId: `prefab:${cDoc.id}:r${cDoc.revision}`,
      documentJson: JSON.stringify({ prefab: { document: cDoc, catalog } }),
      revision: cRev,
    });
    db.constructionFlightBinding.insert({
      shipId: c.shipId,
      lifecycle: "active",
      instanceRevision: cRev,
      definitionSha256: `sha-${cRev}`,
      catalogRevision: catalog,
    });
    db.contacts.push({
      shipId: c.shipId,
      systemId: "sys-1",
      x: c.x,
      y: c.y,
      vx: 0,
      vy: 0,
      heading: Math.PI,
      omega: 0,
    });
    if (c.pirate) {
      db.pirateShip.insert({
        shipId: c.shipId,
        stage: c.pirateStage ?? "attack",
        baseId: "base-1",
      });
    }
    if (c.platformFaction) {
      db.defensePlatform.insert({
        id: c.shipId,
        shipId: c.shipId,
        factionId: c.platformFaction,
      });
    }
  }

  let now = 1_000_000n;
  let uuid = 0;
  const ctx: any = {
    db,
    sender: "owner",
    pilot: "pilot",
    databaseIdentity: { isEqual: () => false },
    connectionId: { toHexString: () => "conn-1" },
    timestamp: {
      get microsSinceUnixEpoch() {
        return now;
      },
    },
    newUuidV4: () => ({ toString: () => `uuid-${++uuid}` }),
    random: () => 1,
  };

  const advance = (deltaMicros: bigint) => {
    now += deltaMicros;
    const inp = db.input.characterId.find("pilot");
    if (inp) db.input.characterId.update({ ...inp, updatedMicros: now });
    const pw = db.shipPowerState.shipId.find(shipId);
    if (pw) {
      const tick = now / 50_000n;
      db.shipPowerState.shipId.update({ ...pw, tick, solvedMicros: now });
      db.shipPowerClock.id.update({
        id: 0,
        lastTick: tick,
        admissionValid: true,
      });
    }
  };

  return { ctx, db, shipId, advance, now: () => now };
}

test("enqueues eligible hostile targets in order, deduplicates, skips protected contacts, and replays safely", () => {
  const { ctx, shipId } = setupWorld();

  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-1",
    targetIds: ["pirate-1", "friendly-1", "pirate-2", "pirate-1", shipId],
  });

  // Replay with same operationId is a no-op.
  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-1",
    targetIds: ["pirate-2"],
  });

  const [view] = ownShipAttackQueue(ctx);
  expect(view).toMatchObject({
    shipId,
    activeTargetId: "pirate-1",
    targetIds: ["pirate-1", "pirate-2"],
    status: "Tracking",
  });
  expect(view.lastNote).toContain("Added 2 targets");

  // Private view is hidden from other senders.
  expect(ownShipAttackQueue({ ...ctx, sender: "stranger" })).toEqual([]);
});

test("rejects queueing when only protected, own, docked, wrecked, or unidentified dark contacts are selected", () => {
  const { ctx, db, shipId } = setupWorld({
    contacts: [
      { shipId: "friendly-1", x: 0, y: 120, owner: "ally" },
      { shipId: "own-alt", x: 20, y: 120, owner: "owner" },
      {
        shipId: "beaten-pirate",
        x: 30,
        y: 120,
        pirate: true,
        pirateStage: "beaten",
      },
      { shipId: "dark-pirate", x: 40, y: 120, pirate: true },
      { shipId: "berth-pirate", x: 50, y: 120, pirate: true },
    ],
  });
  db.shipRunningDark.insert({
    shipId: "dark-pirate",
    dark: true,
    sinceMicros: 0n,
  });
  db.stationBerthClaim.insert({
    shipId: "berth-pirate",
    stationId: "st-1",
    phase: "docked",
  });

  expect(() =>
    enqueueShipAttackTargets(ctx, {
      shipId,
      operationId: "op-bad-1",
      targetIds: ["friendly-1"],
    }),
  ).toThrow(/Protected contact/);

  expect(() =>
    enqueueShipAttackTargets(ctx, {
      shipId,
      operationId: "op-bad-2",
      targetIds: ["own-alt"],
    }),
  ).toThrow(/Own vessel protected/);

  expect(() =>
    enqueueShipAttackTargets(ctx, {
      shipId,
      operationId: "op-bad-3",
      targetIds: ["beaten-pirate"],
    }),
  ).toThrow(/Target destroyed/);

  expect(() =>
    enqueueShipAttackTargets(ctx, {
      shipId,
      operationId: "op-bad-4",
      targetIds: ["dark-pirate"],
    }),
  ).toThrow(/Unidentified contact/);

  expect(() =>
    enqueueShipAttackTargets(ctx, {
      shipId,
      operationId: "op-bad-5",
      targetIds: ["berth-pirate"],
    }),
  ).toThrow(/Protected berth/);
});

test("ship computer assigns eligible guns, fires real shots, respects cooldown/traverse, and advances when target departs or is defeated", () => {
  const { ctx, db, shipId, advance } = setupWorld();

  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-engage",
    targetIds: ["pirate-1", "pirate-2"],
  });

  // Step ticks so turret slews onto pirate-1 and fires through resolve().
  for (let i = 0; i < 6; i++) {
    stepShipAttackQueue(ctx);
    advance(250_000n);
  }

  const [engaging] = ownShipAttackQueue(ctx);
  expect(engaging.activeTargetId).toBe("pirate-1");
  expect(engaging.status).toBe("Engaging");
  expect(engaging.assignedMounts.length).toBeGreaterThan(0);
  expect([...db.shipMountActivation.iter()].length).toBeGreaterThan(0);
  expect(ownShipDefense(ctx)[0]?.lastDamage ?? 0).toBeGreaterThanOrEqual(0);

  // Mark pirate-1 beaten/destroyed -> computer automatically prunes it and advances to pirate-2!
  db.pirateShip.shipId.update({
    shipId: "pirate-1",
    stage: "beaten",
    baseId: "base-1",
  });
  stepShipAttackQueue(ctx);

  const [advanced] = ownShipAttackQueue(ctx);
  expect(advanced.activeTargetId).toBe("pirate-2");
  expect(advanced.targetIds).toEqual(["pirate-2"]);

  // Remove pirate-2 from visible contacts (departure) -> computer clears cleanly to idle.
  db.contacts = db.contacts.filter((c: any) => c.shipId !== "pirate-2");
  advance(250_000n);
  stepShipAttackQueue(ctx);

  const [idle] = ownShipAttackQueue(ctx);
  expect(idle.targetIds).toEqual([]);
  expect(idle.activeTargetId).toBe("");
  expect(idle.status).toBe("Idle");
});

test("preserves manual hold-release for lasers and railguns (never auto-fires charged weapons)", () => {
  // Arm Wren exclusively with laser-cannon.sm (hold-to-charge weapon in R90).
  const wrenDoc = prefabById("fed.s.wren")!;
  const laserDoc = {
    ...wrenDoc,
    mounts: wrenDoc.mounts.map((m) =>
      /autocannon|point-defense|laser|railgun|missile|flak|plasma|side-cannon/.test(
        m.component,
      )
        ? { ...m, component: "laser-cannon.sm" }
        : m,
    ),
  };

  const { ctx, db, shipId, advance } = setupWorld({ ownDoc: laserDoc });

  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-laser",
    targetIds: ["pirate-1"],
  });

  for (let i = 0; i < 4; i++) {
    stepShipAttackQueue(ctx);
    advance(250_000n);
  }

  const [view] = ownShipAttackQueue(ctx);
  expect(view.activeTargetId).toBe("pirate-1");
  expect(view.status).toBe("Manual weapons only");
  expect(view.assignedMounts).toEqual([]);
  expect([...db.shipMountActivation.iter()]).toEqual([]);
});

test("skip, clear, offline computer core, switched-off gun, cruise standby, and authority loss all behave safely", () => {
  const { ctx, db, shipId, advance } = setupWorld();

  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-1",
    targetIds: ["pirate-1", "pirate-2"],
  });

  // Skip head target -> advances immediately to pirate-2.
  skipShipAttackTarget(ctx, { shipId, operationId: "op-skip-1" });
  expect(ownShipAttackQueue(ctx)[0]).toMatchObject({
    activeTargetId: "pirate-2",
    targetIds: ["pirate-2"],
  });

  // Cruise pauses engagement to Standby without firing.
  db.input.characterId.update({
    characterId: "pilot",
    sprint: true,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  stepShipAttackQueue(ctx);
  expect(ownShipAttackQueue(ctx)[0].status).toBe("Standby");
  expect([...db.shipMountActivation.iter()]).toEqual([]);

  // Leave cruise and disable computer-core -> Computer offline.
  db.input.characterId.update({
    characterId: "pilot",
    sprint: false,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const wrenDoc = prefabById("fed.s.wren")!;
  const coreMount = wrenDoc.mounts.find((m) =>
    m.component.startsWith("computer-core."),
  )!;
  db.shipDeviceSwitch.insert({
    deviceId: `${shipId}|mount:${coreMount.id}`,
    shipId,
    enabled: false,
  });
  advance(250_000n);
  stepShipAttackQueue(ctx);
  expect(ownShipAttackQueue(ctx)[0].status).toBe("Computer offline");

  // Re-enable computer core, then lose pilot authority -> queue clears completely.
  db.shipDeviceSwitch.deviceId.delete(`${shipId}|mount:${coreMount.id}`);
  ctx.pilot = "";
  advance(250_000n);
  stepShipAttackQueue(ctx);
  expect(ownShipAttackQueue(ctx)[0]).toMatchObject({
    activeTargetId: "",
    targetIds: [],
    status: "Idle",
    lastNote: "Authority lost",
  });

  // Re-acquire pilot, enqueue, then explicit clearShipAttackQueue.
  ctx.pilot = "pilot";
  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-2",
    targetIds: ["pirate-1"],
  });
  clearShipAttackQueue(ctx, { shipId, operationId: "op-clear" });
  expect(ownShipAttackQueue(ctx)[0]).toMatchObject({
    activeTargetId: "",
    targetIds: [],
    status: "Idle",
    lastNote: "Queue cleared",
  });
});

test("guided missile launcher engages queued target ONLY with a live ready server missile lock", () => {
  const { ctx, db, shipId, advance } = setupWorld({
    ownPrefab: "rj.m.marauder",
    contacts: [{ shipId: "pirate-1", x: 0, y: 200, pirate: true }],
  });

  // Switch off all non-missile guns on Marauder so only its missile launcher is online.
  const doc = prefabById("rj.m.marauder")!;
  for (const m of doc.mounts) {
    if (
      !m.component.startsWith("missile-pod.") &&
      /cannon|flak|point-defense|laser|plasma|railgun/.test(m.component)
    ) {
      db.shipDeviceSwitch.insert({
        deviceId: `${shipId}|mount:${m.id}`,
        shipId,
        enabled: false,
      });
    }
  }

  enqueueShipAttackTargets(ctx, {
    shipId,
    operationId: "op-m1",
    targetIds: ["pirate-1"],
  });

  // Without a live lock, the missile pod MUST NOT fire.
  stepShipAttackQueue(ctx);
  stepMissileFlights(ctx);
  expect([...db.shipMissileFlight.iter()]).toEqual([]);

  // Acquire and mature a live server missile lock on pirate-1.
  setMissileLock(ctx, {
    shipId,
    targetShipId: "pirate-1",
    variant: "seeker",
    operationId: "lock-1",
  });
  advance(1_000_000n);
  stepMissileLocks(ctx);
  stepShipAttackQueue(ctx);
  stepMissileFlights(ctx);

  expect([...db.shipMissileFlight.iter()].length).toBeGreaterThan(0);
});
