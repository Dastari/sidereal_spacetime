import { stepShotsTold } from "./ship-shots-told";
import { giantAsRow } from "./giant-asteroids";
import { TEST_HEART, TEST_SHELL } from "./giant-test-plan";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { mountOrigin, partPoint } from "@sidereal/sim/ship-defense";
import { SHIP_OPERATOR } from "./ship-operator";
import { resolveShipStrike, tickShipShields } from "./ship-shields";
import {
  flightsIn,
  stepMissileFlights,
  visibleMissiles,
  visibleOrdnanceImpacts,
} from "./missile-flight";
import {
  ownShipRearm,
  ownRearmStation,
  resetTestShip,
  setShipAmmoTest,
} from "./ship-rearm";
import { shipAmmoPrice } from "@sidereal/content/ship-ammunition";
import { expect, test, vi } from "vitest";
import { shipHullPercent } from "./combat-damage";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compilePrefabShipSystems,
  type PersistedMountSlotInput,
} from "@sidereal/sim/prefab-ship-systems";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  gunsLoaded,
  scannersSee,
  ownShipWeapons,
  ownScannerContacts,
  syncScannerSight,
  ownTargetIntel,
  ownScannerPlot,
  setShipFireMode,
  visibleShipBarrels,
  readShipArmament,
  launchShipMissile as commandLaunch,
  setMissileLock,
  ownMissileLock,
  stepMissileLocks,
  stepRailCharges,
  stepWeaponCooling,
  visibleShipRailCharges,
  fireShipMountAt,
  shipChargeTrigger,
  shipFireGroup,
  setShipDefense,
  stepShipDefense,
  stepPlatformDefense,
  ownShipDefense,
  ownShipShots,
  visibleShipMountTraces,
} from "./ship-mount-activation";
import { applyShipStrike } from "./ship-strike";
import {
  shipToWorld,
  castEvaHullBeam,
  hullSurfaceAt,
  prefabEvaModel,
} from "@sidereal/sim/eva";
import { ARMOUR_HP } from "@sidereal/sim/structure-strike";
const MISSILE = shipAmmoPrice("missile-std");

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
// Pilot authority and spatial admission have their own integration suites.
vi.mock("./game-ship-access-authority", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./game-ship-access-authority")>()),
  ownGameShipAccess: (ctx: any) =>
    ctx.sender === "owner" ? [{ shipId: "wren", characterId: "pilot" }] : [],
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

/** With the start of the next world step, which sets the missiles flying. */
const launchShipMissile: typeof commandLaunch = (ctx, command) => {
  commandLaunch(ctx, command);
  stepMissileFlights(ctx);
};
const shipId = "wren";
const hullOwner = { isEqual: (sender: string) => sender === "owner" };
const cmd = { shipId, mountId: "turret", operationId: "test-1" };
const document = prefabById("fed.s.wren")!;
const catalog = defaultPrefabComponentCatalog().revision;
function compileRig(
  document: NonNullable<ReturnType<typeof prefabById>>,
  mountSlots: PersistedMountSlotInput[] = [],
) {
  const compiled = compilePrefabShipSystems(document, catalog, [], {
    mountSlots,
  });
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

  return { compiled, runtime };
}
const wren = compileRig(document);
const { runtime } = wren;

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
  };
}
// Each fixture replaces the same test ship. Its instance revision, unlike
// the authored prefab revision, must be unique for the binding cache.
let nextInstanceRevision = 0n;
function fixture(
  prefab = document,
  mountSlots: PersistedMountSlotInput[] = [],
) {
  const { compiled, runtime } =
    prefab === document && !mountSlots.length
      ? wren
      : compileRig(prefab, mountSlots);
  const events = new Map<string, any>();
  const actor = { owner: "owner", id: "pilot", connected: true, shipId };
  const seat = { operational: true, occupantId: actor.id };
  const system = {
    inputHash: compiled.inputHash,
    instanceRevision: ++nextInstanceRevision,
  };
  const power = {
    ...system,
    corePowered: true,
    supplyJson: JSON.stringify(runtime.supply),
    tick: 20n,
    solvedMicros: 1_000_000n,
  };
  let uuid = 0;
  const ctx: any = {
    newUuidV4: () => ({ toString: () => "rocket-" + ++uuid }),
    sender: "owner",
    pilot: actor.id,
    contacts: [],
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
    connectionId: { toHexString: () => "socket" },
    db: {
      contacts: [{ shipId, x: 0, y: 0, heading: 0, systemId: "home" }],
      shipMissileFlight: rows("id"),
      shipMissileDue: rows("id"),
      shipOrdnanceImpact: rows("id"),
      shipOrdnanceDown: rows("id"),
      shipOrdnanceOwner: rows("id"),
      shipDisruption: rows("key"),
      shieldSector: rows("key"),
      shieldImpact: rows("key"),
      shieldImpactDue: rows("key"),
      shipDefense: rows("shipId"),
      shipLastShot: rows("shipId"),
      shipMissileLock: rows("shipId"),
      shipWeaponCycle: rows("key"),
      shipWeaponCharge: rows("key"),
      shipPowerDevice: rows("id"),
      shipDeviceSwitch: rows("deviceId"),
      shipRailCharge: rows("key"),
      shipFireGroupState: rows("key"),
      shipReserve: rows("key"),
      shipAmmoTest: rows("shipId"),
      shipAmmoSpent: rows("key"),
      shipMountTrace: rows("key"),
      shipShotDue: rows("key"),
      shipTraceTold: rows("key"),
      shipBarrelTold: rows("key"),
      inputControl: {
        characterId: { find: () => ({ connectionId: "socket" }) },
      },
      characterVitals: { characterId: { find: () => undefined } },
      input: {
        characterId: {
          find: () => ({ updatedMicros: power.solvedMicros, sprint: false }),
        },
      },
      character: {
        id: { find: () => actor },
        by_owner: { filter: (id: string) => (id === "owner" ? [actor] : []) },
      },
      ship: {
        id: {
          find: (id: string) =>
            id === shipId ? { id, owner: hullOwner } : undefined,
        },
      },
      station: { shipId: { find: () => seat } },
      evaBody: { characterId: { find: () => undefined } },
      stationVisitorAdmission: { characterId: { find: () => undefined } },
      constructionFlightBinding: { shipId: { find: () => ({ shipId }) } },
      constructionInstance: {
        id: {
          find: (id: string) => ({
            id,
            blueprintId: "player:ship",
            revision: id === shipId ? system.instanceRevision : 1n,
            documentJson: JSON.stringify({
              prefab: { document: id === shipId ? prefab : document, catalog },
            }),
          }),
        },
      },
      shipMountSlot: {
        by_ship: { filter: () => mountSlots },
      },
      shipComponentDamage: rows("id"),
      constructionFlightDirty: rows("shipId"),
      objectLifecycle: rows("objectId"),
      lifecycleOutbox: rows("id"),
      lifecycleEvent: rows("eventId"),
      worldSystem: rows("id"),
      shipSystemsState: {
        shipId: {
          find: (id: string) =>
            id === shipId ? system : { ...system, instanceRevision: 1n },
        },
      },
      shipSystemsDirty: rows("shipId"),
      shipPowerState: {
        shipId: {
          find: (id: string) =>
            id === shipId ? power : { ...power, instanceRevision: 1n },
        },
      },
      shipPowerClock: {
        id: { find: () => ({ lastTick: power.tick, admissionValid: true }) },
      },
      shipMountActivation: {
        key: {
          find: (id: string) => events.get(id),
          update: (row: any) => events.set(row.key, row),
        },
        insert: (row: any) => events.set(row.key, row),
        by_ship: {
          filter: (id: string) =>
            [...events.values()].filter((e) => e.shipId === id),
        },
      },
    },
  };
  ctx.db.shipWorldMotion = {
    shipId: {
      find: (id: string) => ctx.db.contacts.find((c: any) => c.shipId === id),
    },
    by_system: {
      filter: (id: string) =>
        ctx.db.contacts
          .filter((c: any) => c.systemId === id)
          .map((c: any) => ({ vx: 0, vy: 0, omega: 0, ...c })),
    },
  };
  ctx.db.bodyWorldMotion = {
    by_system: {
      filter: (id: string) =>
        (ctx.db.bodies ?? [])
          .filter((c: any) => c.systemId === id)
          .map((c: any) => ({ vx: 0, vy: 0, ...c })),
    },
  };
  function advance(micros = 400_000n) {
    ctx.timestamp.microsSinceUnixEpoch += micros;
    power.solvedMicros += micros;
    power.tick = power.solvedMicros / 50_000n;
  }
  return { ctx, actor, seat, power, events, advance };
}

/** The pilot's fire key, straight ahead. */
const fire = (ctx: any, command: typeof cmd) =>
  fireShipMountAt(ctx, { ...command, localHeading: 0 });
/** The pilot's missile key: the lock gives the bearing. */
const launch = (ctx: any, command: typeof guided) =>
  launchShipMissile(ctx, { ...command, payload: "he", localHeading: 0 });

test("powered Wren accepts all three roof mounts independently and bounds replay history", () => {
  const { ctx, events, advance } = fixture();
  for (const mountId of ["turret", "guns-a", "guns-b"])
    fire(ctx, { ...cmd, mountId });
  expect(events.size).toBe(3);
  expect(() => fire(ctx, { ...cmd, operationId: "early" })).toThrow(/cooling/);
  advance();
  fire(ctx, { ...cmd, operationId: "second" });
  advance();
  fire(ctx, cmd);
  expect(events.get("wren/turret").sequence).toBe(2n);
  for (let i = 3; i <= 22; i++) {
    fire(ctx, { ...cmd, operationId: String(i) });
    advance();
  }
  expect(events.get("wren/turret").recentRequests).toHaveLength(16);
  expect(events.get("wren/turret").sequence).toBe(22n);
});

test("owner alone cannot activate a mount, including after pilot authority is lost", () => {
  const { ctx, actor, seat, events } = fixture();
  expect(() => fire(ctx, { ...cmd, shipId: "other" })).toThrow(
    /may not use the guns/,
  );
  seat.occupantId = "stranger";
  expect(() => fire(ctx, cmd)).toThrow(/Sit down to use the guns/);
  seat.occupantId = actor.id;
  ctx.pilot = "revoked";
  expect(() => fire(ctx, cmd)).toThrow(/pilot/);
  expect(() => fireShipMountAt(ctx, { ...cmd, localHeading: 0 })).toThrow(
    /pilot/,
  );
  ctx.pilot = actor.id;
  ctx.db.evaBody.characterId.find = () => ({});
  expect(() => fire(ctx, cmd)).toThrow(/may not use the guns/);
  expect(events.size).toBe(0);
});

test("invalid ID, non-weapon, missing and unsocketed mounts fail closed", () => {
  const { ctx, events } = fixture();
  expect(() => fire(ctx, { ...cmd, operationId: "" })).toThrow(/Invalid/);
  expect(() => fire(ctx, { ...cmd, mountId: "sensor" })).toThrow(
    /Incompatible/,
  );
  expect(() => fire(ctx, { ...cmd, mountId: "missing" })).toThrow(/Unknown/);
  ctx.db.shipMountSlot.by_ship.filter = () => [
    {
      mountId: "turret",
      socketedItemId: "",
      componentDefinitionId: "",
    },
  ];
  expect(() => fire(ctx, cmd)).toThrow(/Incompatible/);
  expect(events.size).toBe(0);
});

test("fresh power, compiled availability and per-placement supply are required", () => {
  const { ctx, power, events } = fixture();
  ctx.timestamp.microsSinceUnixEpoch += 100_001n;
  expect(() => fire(ctx, cmd)).toThrow(/unavailable/);
  ctx.timestamp.microsSinceUnixEpoch = power.solvedMicros;
  power.corePowered = false;
  expect(() => fire(ctx, cmd)).toThrow(/unavailable/);
  power.corePowered = true;
  power.supplyJson = JSON.stringify({ ...runtime.supply, "mount:turret": 0 });
  expect(() => fire(ctx, cmd)).toThrow(/unavailable/);
  power.supplyJson = JSON.stringify(runtime.supply);
  ctx.db.shipSystemsDirty.shipId.find = () => ({});
  expect(() => fire(ctx, cmd)).toThrow(/unavailable/);
  expect(events.size).toBe(0);
});

test("replays and cooldowns cannot drain reserves twice", () => {
  const { ctx } = fixture();
  fire(ctx, cmd);
  const [first] = ownShipDefense(ctx);
  expect(first.shotsLeft).toBeGreaterThan(0);
  fire(ctx, cmd);
  expect(() => fire(ctx, { ...cmd, operationId: "retry" })).toThrow(/cooling/);
  expect(ownShipDefense(ctx)).toEqual([first]);
  const [row] = ctx.db.shipReserve.values.values();
  row.spentGrams = 999999999n;
  expect(() => fire(ctx, { ...cmd, mountId: "guns-b" })).toThrow(/rounds left/);
});
test("auto ignores neutral ships, pauses in cruise and clears on lease loss", () => {
  const { ctx, events, advance } = fixture();
  setShipDefense(ctx, { shipId, enabled: true });
  ctx.contacts = [
    { shipId, x: 0, y: 0, heading: 0 },
    { shipId: "neutral", x: 0, y: 45, heading: 0 },
  ];
  advance();
  stepShipDefense(ctx);
  expect(ownShipDefense(ctx)[0]).toMatchObject({
    status: "Scanning",
    enabled: true,
  });
  expect(events.size).toBe(0);
  ctx.db.input.characterId.find = () => ({
    sprint: true,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  advance();
  stepShipDefense(ctx);
  expect(ownShipDefense(ctx)[0].status).toBe("Standby");
  ctx.db.inputControl.characterId.find = () => ({ connectionId: "changed" });
  advance();
  stepShipDefense(ctx);
  expect(ownShipDefense(ctx)[0].enabled).toBe(false);
  expect(events.size).toBe(0);
});

test("automation waits behind neutral hulls, crosses no system boundary and forgets stale hostility", () => {
  const { ctx, advance, events } = fixture();
  const local = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  const target = { ...local, shipId: "target", y: 85 };
  const neutral = { ...local, shipId: "bystander", y: 40 };
  ctx.db.contacts = [local, neutral, target];
  setShipDefense(ctx, { shipId, enabled: true });
  const record = ctx.db.shipDefense.shipId.find(shipId);
  record.attacker = target.shipId;
  record.untilMicros = ctx.timestamp.microsSinceUnixEpoch + 1500000n;
  function tick() {
    advance();
    stepShipDefense(ctx);
    return ownShipDefense(ctx)[0].status;
  }
  expect(tick()).toBe("Blocked");
  ctx.db.contacts = [local, { ...target, systemId: "elsewhere" }];
  expect(tick()).toBe("Scanning");
  ctx.db.contacts = [local, { ...target, y: -85 }];
  expect(tick()).toBe("Scanning");
  ctx.db.contacts = [local, target];
  expect(tick()).toBe("Scanning");
  expect(events.size).toBe(0);
  expect(ctx.db.shipReserve.values.size).toBe(0);
});

test("a disabled scanner cannot arm defense or spend the shared reserve", () => {
  const { ctx, power } = fixture();
  power.supplyJson = JSON.stringify({ ...runtime.supply, "mount:sensor": 0 });
  expect(() => setShipDefense(ctx, { shipId, enabled: true })).toThrow(
    /scanner/,
  );
  expect(ownShipDefense(ctx)).toEqual([]);
  expect(ctx.db.shipReserve.values.size).toBe(0);
});

test("manual turret bearings cross the stern while fixed cones still constrain manual fire", () => {
  const { ctx, events, advance } = fixture();
  setShipDefense(ctx, { shipId, enabled: true });
  for (const localHeading of [NaN, Infinity, -Infinity]) {
    expect(() => fireShipMountAt(ctx, { ...cmd, localHeading })).toThrow(
      /heading|arc/,
    );
  }
  expect(() =>
    fireShipMountAt(ctx, { ...cmd, mountId: "guns-a", localHeading: 0.25 }),
  ).toThrow(/arc/);
  expect(events.size).toBe(0);
  expect(ctx.db.shipReserve.values.size).toBe(0);
  expect(ownShipDefense(ctx)[0].enabled).toBe(true);
  fireShipMountAt(ctx, { ...cmd, localHeading: Math.PI / 2 });
  expect(ownShipDefense(ctx)[0]).toMatchObject({
    enabled: false,
    status: "Manual",
  });
  expect(ownShipShots(ctx)).toEqual([
    expect.objectContaining({
      localHeading: Math.PI / 2,
      distanceM: 400,
      hit: false,
    }),
  ]);
  setShipDefense(ctx, { shipId, enabled: true });
  advance();
  fireShipMountAt(ctx, { ...cmd, operationId: "other", localHeading: Math.PI });
  expect(events.get("wren/turret").sequence).toBe(2n);
  fireShipMountAt(ctx, { ...cmd, mountId: "guns-a", localHeading: -0.2 });
  expect(
    ctx.db.shipMountTrace.key.find("wren/guns-a").localHeading,
  ).toBeCloseTo(-0.2);
});

test("others are told of a shot with the next world step, whoever is aboard at once", () => {
  const { ctx, advance } = fixture();
  const other = { ...ctx, sender: "stranger", contacts: [{ shipId }] },
    told = (who: any) => [visibleShipMountTraces(who), visibleShipBarrels(who)];
  fire(ctx, cmd);
  const own = ownShipShots(ctx);
  expect(own).toHaveLength(1);
  expect(told(other)).toEqual([[], []]);
  stepShotsTold(ctx);
  const live = told(other),
    [[trace], [barrel]] = live as any;
  expect({ ...trace, ...barrel }).toEqual(own[0]);
  advance();
  fire(ctx, { ...cmd, operationId: "second" });
  expect(told(other)).toEqual(live);
  stepShotsTold(ctx);
  expect(told(other)[0]![0]).toMatchObject({ sequence: 2n });
  expect(told(other)[1]![0]).toMatchObject({ sequence: 2n });
  // The ship is replaced or gone just after a shot: the step does not bring its old gun back.
  advance();
  fire(ctx, { ...cmd, operationId: "third" });
  for (const name of ["shipMountTrace", "shipTraceTold", "shipBarrelTold"])
    for (const { key } of [...ctx.db[name].iter()])
      ctx.db[name].key.delete(key);
  stepShotsTold(ctx);
  expect(told(other)).toEqual([[], []]);
});

test("rotated helm salvo damages only the first admitted hull on the requested bearing", () => {
  const { ctx } = fixture();
  const source = {
    shipId,
    x: 20,
    y: -50,
    heading: Math.PI / 2,
    systemId: "home",
  };
  ctx.db.contacts = [
    source,
    { ...source, shipId: "far", y: -210 },
    { ...source, shipId: "wrong-system", y: -80, systemId: "elsewhere" },
    { ...source, shipId: "boresight", x: -50 },
    { ...source, shipId: "near", y: -130 },
  ];
  fireShipMountAt(ctx, { ...cmd, localHeading: Math.PI / 2 });
  const [trace] = ownShipShots(ctx);
  expect(trace).toMatchObject({ hit: true, localHeading: Math.PI / 2 });
  expect(trace.distanceM).toBeGreaterThan(65);
  expect(trace.distanceM).toBeLessThan(80);
  expect([...ctx.db.shipComponentDamage.values.values()]).toEqual([
    expect.objectContaining({ shipId: "near", revision: 1n }),
  ]);
  expect(ctx.db.shipDefense.shipId.find("near").attacker).toBe(shipId);
  expect(ownShipDefense(ctx)[0].lastDamage).toBeGreaterThan(0);
  expect(ctx.db.lifecycleEvent.values.size).toBe(1);
});

test("a shot at a beaten pirate can reach the outside without restarting the fight", () => {
  const { ctx } = fixture();
  const source = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  ctx.db.contacts = [source, { ...source, shipId: "pirate", y: 80 }];
  ctx.db.pirateShip = {
    count: () => 1n,
    iter: () => [],
    shipId: { find: (id: string) => id === "pirate" && { stage: "beaten" } },
  };
  fireShipMountAt(ctx, { ...cmd, localHeading: 0 });
  expect(ownShipShots(ctx)[0].hit).toBe(true);
  const damage = ctx.db.shipComponentDamage.by_ship.filter("pirate");
  expect(damage).toHaveLength(1);
  const mount = document.mounts.find(
    (m) => "mount:" + m.id === damage[0].objectId,
  );
  expect(["face", "top"]).toContain(mount?.attach);
  expect(ctx.db.shipDefense.shipId.find("pirate")).toBeUndefined();
});

test("a helm shot strikes the occupied hull cell it touched and records private repairable damage", () => {
  const { ctx } = fixture();
  ctx.db.shipVoxelDamage = rows("id");
  ctx.db.ship = rows("id");
  ctx.db.ship.insert({ id: shipId, owner: hullOwner });
  const source = {
    shipId,
    x: 20,
    y: -50,
    heading: Math.PI / 2,
    systemId: "home",
  };
  ctx.db.contacts = [source, { ...source, shipId: "near", y: -130 }];
  fireShipMountAt(ctx, { ...cmd, localHeading: Math.PI / 2 });
  const cells = [...ctx.db.shipVoxelDamage.values.values()];
  expect(cells).toEqual([
    expect.objectContaining({ shipId: "near", deckIndex: 0, revision: 1n }),
  ]);
  const [cell] = cells;
  expect(cell.integrity).toBeGreaterThan(0);
  expect(cell.integrity).toBeLessThan(1);
  const hull = prefabEvaModel(document, defaultPrefabComponentCatalog());
  const centre = [(cell.vx + 0.5) / 16, (cell.vy + 0.5) / 16] as const;
  expect(hullSurfaceAt(hull, centre)).toBeDefined();
  // A fresh cell soaks a light round: no mount behind it is touched yet.
  expect(ctx.db.shipComponentDamage.values.size).toBe(0);
  expect(ctx.db.shipDefense.shipId.find("near").attacker).toBe(shipId);
});

test("post-shield structure absorbs at the surface cell, then a breach passes the full hit to the mount", () => {
  const { ctx } = fixture();
  ctx.db.shipVoxelDamage = rows("id");
  ctx.db.ship = rows("id");
  ctx.db.contacts = [
    { shipId, x: 0, y: 0, heading: 0, systemId: "home" },
    { shipId: "victim", x: 0, y: 200, heading: 0, systemId: "home" },
  ];
  const hull = prefabEvaModel(document, defaultPrefabComponentCatalog());
  const r = hull.radiusM + 5;
  const hit = castEvaHullBeam(
    hull,
    { x: 0, y: 0, heading: 0 },
    [r, 0.3],
    -Math.PI / 2,
    r * 2,
  )!;
  const strike = (amount: number, id: string) =>
    applyShipStrike(
      ctx,
      shipId,
      "victim",
      hit.point,
      amount,
      "kinetic",
      id,
      [1, 0],
    );
  const first = strike(ARMOUR_HP.hull + 60, "c1");
  expect(first).toMatchObject({ structural: ARMOUR_HP.hull });
  const [row] = [...ctx.db.shipVoxelDamage.values.values()];
  expect(row).toMatchObject({ shipId: "victim", integrity: 0, revision: 1n });
  expect(typeof first !== "string" && first.cell).toBe(row.id);
  const after = [...ctx.db.shipComponentDamage.values.values()];
  expect(after).toHaveLength(1);
  const hpAfterFirst = after[0].hp;
  // Breached: nothing left to absorb, the same contact goes straight through.
  const second = strike(30, "c2");
  expect(second).toMatchObject({ structural: 0, cell: row.id });
  expect(ctx.db.shipVoxelDamage.values.size).toBe(1);
  expect(ctx.db.shipVoxelDamage.id.find(row.id).revision).toBe(1n);
  expect(ctx.db.shipComponentDamage.id.find(after[0].id).hp).toBeLessThan(
    hpAfterFirst,
  );
  // Without the private table (older fixtures) strikes fall back to mount damage only.
  delete ctx.db.shipVoxelDamage;
  expect(strike(10, "c3")).toMatchObject({ structural: 0, cell: undefined });
});

test("Marauder spends eight missiles per salvo and observes its twelve-second cooldown", () => {
  const { ctx, advance, events } = fixture(prefabById("rj.m.marauder")!);
  const salvo = { ...cmd, mountId: "missiles", localHeading: 0.05 };
  const source = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  ctx.db.contacts = [source, { ...source, shipId: "target", x: -10, y: 100 }];
  fireShipMountAt(ctx, salvo);
  expect(ownShipDefense(ctx)[0].shotsLeft).toBe(1);
  expect(ownShipDefense(ctx)[0].lastDamage).toBe(0);
  // In no list before the step sets them flying.
  expect(ctx.db.shipMissileFlight.count()).toBe(0n);
  stepMissileFlights(ctx);
  expect(ctx.db.shipMissileFlight.count()).toBe(8n);
  expect(ctx.db.shipMissileDue.count()).toBe(0n);
  expect(ctx.db.shipReserve.key.find("wren/ammo").spentGrams).toBe(360000n);
  expect(ctx.db.shipReserve.key.find("wren/mag")).toBeUndefined();
  const next = { ...salvo, operationId: "second" };
  advance(11_999_999n);
  fireShipMountAt(ctx, salvo);
  expect(() => fireShipMountAt(ctx, next)).toThrow(/cooling/);
  advance(1n);
  ctx.db.contacts = [source];
  fireShipMountAt(ctx, next);
  expect(ownShipDefense(ctx)[0].shotsLeft).toBe(0);
  expect(ownShipShots(ctx)[0]).toMatchObject({
    distanceM: 400,
    hit: false,
  });
  advance(12_000_000n);
  expect(() =>
    fireShipMountAt(ctx, { ...salvo, operationId: "third" }),
  ).toThrow(/launcher empty/);
  expect(events.get("wren/missiles").sequence).toBe(2n);
});

test("a launcher needs a live matching magazine and an installed, powered weapon", () => {
  const { ctx, power, events } = fixture(prefabById("rj.m.marauder")!);
  const salvo = { ...cmd, mountId: "missiles", localHeading: 0 };
  const supply = JSON.parse(power.supplyJson);
  power.supplyJson = JSON.stringify({ ...supply, "mount:missiles": 0 });
  expect(() => fireShipMountAt(ctx, salvo)).toThrow(/unavailable/);
  power.supplyJson = JSON.stringify(supply);
  const empty = { socketedItemId: "", componentDefinitionId: "" };
  ctx.db.shipMountSlot.by_ship.filter = () => [{ ...empty, mountId: "ammo" }];
  expect(() => fireShipMountAt(ctx, salvo)).toThrow(/Magazine/);
  ctx.db.shipMountSlot.by_ship.filter = () => [
    { ...empty, mountId: "missiles" },
  ];
  expect(() => fireShipMountAt(ctx, salvo)).toThrow(/Incompatible/);
  expect(events.size).toBe(0);
  expect(ctx.db.shipReserve.values.size).toBe(0);
});

test("a fitted launcher uses its own salvo, requires a matching tile and cannot claim an oversized socket", () => {
  const marauder = prefabById("rj.m.marauder")!;
  // Match the canonical property order of persistedMountSlotsOf for the input hash.
  const slot = {
    mountId: "missiles",
    deckId: "main",
    frameKind: "roof.fixed.md",
    socketedItemId: "physical-pod",
    componentDefinitionId: "missile-pod.sm",
  };
  const { ctx } = fixture(marauder, [slot]);
  const salvo = { ...cmd, mountId: "missiles", localHeading: 0 };
  fireShipMountAt(ctx, salvo);
  expect(ctx.db.shipReserve.key.find("wren/ammo").spentGrams).toBe(180000n);
  expect(ownShipDefense(ctx)[0].shotsLeft).toBe(3);
  const oversized = fixture(marauder, [
    {
      ...slot,
      frameKind: "roof.fixed.lg",
      componentDefinitionId: "missile-pod.lg",
    },
  ]);
  expect(() => fireShipMountAt(oversized.ctx, salvo)).toThrow(/Incompatible/);
  expect(oversized.events.size).toBe(0);
});

test("only local scenery can intercept an aimed shot and no hull behind it takes damage", () => {
  const { ctx } = fixture();
  const source = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  ctx.db.contacts = [source, { ...source, shipId: "target", y: 100 }];
  ctx.db.bodies = [
    { bodyId: "foreign", systemId: "away", x: 0, y: 15 },
    { bodyId: "rock", systemId: "home", x: 0, y: 45 },
  ];
  ctx.db.systemBody = { id: { find: () => ({ radius: 6 }) } };
  fireShipMountAt(ctx, { ...cmd, localHeading: 0 });
  const [trace] = ownShipShots(ctx);
  expect(trace.hit).toBe(true);
  expect(trace.distanceM).toBeGreaterThan(35);
  expect(trace.distanceM).toBeLessThan(45);
  expect(ctx.db.shipComponentDamage.values.size).toBe(0);
  expect(ctx.db.shipReserve.values.size).toBe(1);
});

test.each([
  ["fed.l.bastion", 720_000n],
  ["rj.l.maw", 900_000n],
] as const)(
  "%s launchers spend their own salvos from one reserve",
  (id, spentGrams) => {
    const { ctx, events } = fixture(prefabById(id)!);
    for (const mountId of ["missiles-s", "missiles-p"]) {
      expect(() =>
        fireShipMountAt(ctx, { ...cmd, mountId, localHeading: 0.3 }),
      ).toThrow(/arc/);
      fireShipMountAt(ctx, { ...cmd, mountId, localHeading: 0 });
    }
    expect(events.size).toBe(2);
    expect(ctx.db.shipReserve.values.size).toBe(1);
    expect(ctx.db.shipReserve.key.find("wren/mag").spentGrams).toBe(spentGrams);
  },
);

function serviceFixture(prefab = prefabById("rj.m.marauder")!) {
  const f = fixture(prefab);
  const db = f.ctx.db;
  const owner = { isEqual: (id: unknown) => id === f.actor.owner };
  db.ship = { id: { find: () => ({ owner }) } };
  db.shipAmmoSpent.by_slot = {
    filter: (slot: string) =>
      [...db.shipAmmoSpent.values.values()].filter((r: any) => r.slot === slot),
  };
  db.stationCommerceReceipt = rows("id");
  db.stationCommerceReceipt.by_actor = {
    filter: () => db.stationCommerceReceipt.values.values(),
  };
  db.characterWallet = rows("characterId");
  db.currencyChange = rows("id");
  db.characterWallet.insert({
    characterId: f.actor.id,
    owner,
    revision: 1n,
    credits: 3000n,
  });
  const shot = { ...cmd, mountId: "missiles", localHeading: 0.02 };
  return { ...f, db, shot };
}

test("test ammunition is opt-in and scoped to the authorized pilot. Real spending survives toggles", () => {
  const { ctx, db, shot, advance } = serviceFixture();
  const toggle = { shipId, enabled: true, operationId: "test-fire" };
  expect(() => setShipAmmoTest(ctx, toggle)).toThrow(/access/);
  db.shipAmmoTest.insert({ shipId, characterId: "pilot", enabled: false });
  fireShipMountAt(ctx, shot);
  setShipAmmoTest(ctx, toggle);
  advance(12000000n);
  fireShipMountAt(ctx, { ...shot, operationId: "free-shot" });
  const missiles = () =>
    ownShipWeapons(ctx).find((row) => row.mountId === "missiles")?.ammoLeft;
  expect(missiles()).toBe(8);
  expect(ownShipRearm(ctx)[0]).toMatchObject({ unlimited: true });
  db.shipAmmoTest.insert({ shipId, characterId: "other", enabled: true });
  advance(12000000n);
  fireShipMountAt(ctx, { ...shot, operationId: "spent-shot" });
  expect(missiles()).toBe(0);
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    canTest: false,
    unlimited: false,
  });
});

vi.mock("./ship-manifest", () => ({ looseRounds: () => new Map() }));

test("Marauder rotating guns debit different calibres of the same magazine without crossing feeds", () => {
  const { ctx } = serviceFixture();
  const read = (id: string) =>
    ownShipWeapons(ctx).find((row) => row.mountId === id);
  expect(read("guns")).toMatchObject({
    component: "autocannon.lg",
    powered: true,
    ammoLeft: 5000,
    ammoCapacity: 5000,
  });
  expect(read("flak")).toMatchObject({
    powered: true,
    ammoLeft: 1666,
    ammoCapacity: 1666,
  });
  expect(read("missiles")).toMatchObject({ powered: true, ammoLeft: 16 });
  fireShipMountAt(ctx, { ...cmd, mountId: "guns", localHeading: Math.PI });
  fireShipMountAt(ctx, { ...cmd, mountId: "flak", localHeading: -Math.PI });
  expect(read("guns")).toMatchObject({
    ammoLeft: 4996,
    lastFiredMicros: 1000000n,
  });
  expect(ownShipWeapons({ ...ctx, sender: "guest" })).toEqual([]);
});

test("power updates reuse stock armament but a changed socket takes precedence", () => {
  const { ctx } = fixture();
  const stock = readShipArmament(ctx, shipId);
  expect(readShipArmament(ctx, shipId)).toBe(stock);
  ctx.db.shipMountSlot.by_ship.filter = () => [
    { mountId: "turret", socketedItemId: "", componentDefinitionId: "" },
  ];
  expect(readShipArmament(ctx, shipId)?.installed("turret")).toBeUndefined();
  ctx.db.shipMountSlot.by_ship.filter = () => [];
  expect(readShipArmament(ctx, shipId)).toBe(stock);
  expect(stock?.installed("turret")).toBeDefined();
});

const designation = {
  shipId,
  targetShipId: "target",
  variant: "seeker",
  operationId: "lock",
};
const guided = { ...designation, mountId: "missiles", operationId: "launch" };
function lockFixture() {
  const f = fixture(prefabById("rj.m.marauder")!);
  const source = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  const target = { ...source, shipId: "target", x: -7, y: 110 };
  // Only the launcher has a solved power grid in this fixture. An EMP
  // hitting a contact must never invalidate the launcher's power row.
  f.ctx.db.shipPowerState.shipId.find = (id: string) =>
    id === shipId ? f.power : undefined;
  f.ctx.db.contacts = [source, target];
  return { ...f, source, target };
}
test("supercruise blocks weapons before the first power solve even without a sprint input", () => {
  const { ctx, events } = lockFixture();
  const online = () => ownShipWeapons(ctx).some((w) => w.powered);
  expect(online()).toBe(true);
  ctx.db.shipTransit = { shipId: { find: () => ({ reason: "", speed: 0 }) } };
  expect(online()).toBe(false);
  expect(() => fire(ctx, { ...cmd, mountId: "guns" })).toThrow(
    /Leave cruise before firing/,
  );
  expect(() => setMissileLock(ctx, designation)).toThrow(
    /Leave cruise before locking/,
  );
  expect(events.size).toBe(0);
});

test("seeker acquires over server time, follows target motion, and honours replay, cooldown and privacy", () => {
  const { ctx, target, advance, events } = lockFixture();
  setMissileLock(ctx, designation);
  expect(ownMissileLock(ctx)[0]).toMatchObject({
    targetShipId: target.shipId,
    ready: false,
    readyMicros: 1800000n,
  });
  expect(ownMissileLock({ ...ctx, sender: "other" })).toEqual([]);
  expect(() => launch(ctx, guided)).toThrow(/lock/);
  advance(600000n);
  stepMissileLocks(ctx);
  setMissileLock(ctx, designation);
  setMissileLock(ctx, { ...designation, operationId: "lock-again" });
  expect(ownMissileLock(ctx)[0].ready).toBe(false);
  advance(200000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  target.x += 17;
  expect(() => launch(ctx, { ...guided, variant: "breaker" })).toThrow(/lock/);
  expect(() => launch(ctx, { ...guided, mountId: "guns" })).toThrow(
    /unavailable/,
  );
  launch(ctx, guided);
  launch(ctx, guided);
  expect(() => launch(ctx, { ...guided, operationId: "again" })).toThrow(
    /cooling/,
  );
  expect(events.size).toBe(1);
  expect(ownShipShots(ctx)[0]).toMatchObject({
    hit: false,
    sequence: 1n,
  });
  expect(ownShipShots(ctx)[0].localHeading).toBeLessThan(-0.1);
  expect(ownShipDefense(ctx)[0]).toMatchObject({ shotsLeft: 1 });
  expect(ownShipDefense(ctx)[0].lastDamage).toBe(0);
  expect(ctx.db.shipMissileFlight.count()).toBe(8n);
  advance(12000000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  advance(48000000n);
  expect(() => launch(ctx, { ...guided, operationId: "late" })).toThrow(/lock/);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)).toEqual([]);
});
test("locked launch remains scoped to live scanner, line of sight, cone, target and pilot", () => {
  for (const kind of [
    "obstacle",
    "cone",
    "distant",
    "system",
    "lease",
    "sensor",
    "pilot",
  ]) {
    const { ctx, source, target, power, advance } = lockFixture();
    setMissileLock(ctx, designation);
    advance(800000n);
    stepMissileLocks(ctx);
    if (kind === "obstacle")
      ctx.db.contacts.push({ ...source, shipId: "friend", x: -6, y: 60 });
    if (kind === "cone") target.x = 40;
    if (kind === "distant") target.y = 450;
    if (kind === "system") target.systemId = "elsewhere";
    if (kind === "lease") {
      ctx.db.inputControl.characterId.find = () => ({ connectionId: "new" });
    }
    if (kind === "sensor")
      power.supplyJson = JSON.stringify({
        ...JSON.parse(power.supplyJson),
        "mount:sensor": 0,
      });
    if (kind === "pilot") ctx.pilot = "revoked";
    expect(() => launch(ctx, guided), kind).toThrow();
    expect(ctx.db.shipReserve.values.size).toBe(0);
    advance();
    stepMissileLocks(ctx);
    expect(ownMissileLock(ctx), kind).toEqual([]);
  }
});
test("breaker needs a closer contact and longer acquisition, cancellations prevent stale launch", () => {
  const { ctx, target, advance } = lockFixture();
  target.y = 310;
  const breaker = { ...designation, variant: "breaker" };
  expect(() => setMissileLock(ctx, breaker)).toThrow(/unavailable/);
  expect(() => setMissileLock(ctx, { ...breaker, variant: "spoof" })).toThrow(
    /unavailable/,
  );
  target.y = 130;
  setMissileLock(ctx, breaker);
  advance(1200000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(false);
  advance(600000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  setMissileLock(ctx, {
    ...designation,
    targetShipId: "",
    operationId: "cancel",
  });
  setMissileLock(ctx, breaker);
  expect(ownMissileLock(ctx)).toEqual([]);
  expect(() => launch(ctx, { ...guided, variant: "breaker" })).toThrow(/lock/);
});

test("triple heavy gun rotates through all three sockets and shares cooldown with full salvo", () => {
  const { ctx, advance, events } = fixture(prefabById("rj.m.marauder")!);
  const guns = { ...cmd, mountId: "guns", localHeading: Math.PI };
  const read = () => ownShipWeapons(ctx).find((w) => w.mountId === "guns")!;
  expect(read()).toMatchObject({
    mode: "rotating",
    barrelCount: 3,
    cooldownMs: 750,
    damagePerShot: 240,
    roundsPerShot: 1,
  });
  for (let i = 0; i < 3; i++) {
    fireShipMountAt(ctx, { ...guns, operationId: "gun-" + i });
    expect(ownShipShots(ctx)[0]).toMatchObject({
      component: "autocannon.lg",
      barrelMask: 1 << i,
      sequence: BigInt(i + 1),
    });
    advance(750000n);
  }
  const mode = { ...guns, mode: "salvo", operationId: "salvo" };
  setShipFireMode(ctx, mode);
  expect(read()).toMatchObject({
    mode: "salvo",
    cooldownMs: 2250,
    damagePerShot: 720,
    roundsPerShot: 3,
  });
  const fire = { ...guns, operationId: "full" };
  fireShipMountAt(ctx, fire);
  fireShipMountAt(ctx, fire);
  expect(ownShipShots(ctx)[0]).toMatchObject({
    barrelMask: 7,
    sequence: 4n,
  });
  expect(read().ammoLeft).toBe(4994);
  const heat = read().heatJ;
  expect(heat).toBeGreaterThan(81000);
  setShipFireMode(ctx, { ...mode, mode: "rotating", operationId: "rotate" });
  setShipFireMode(ctx, mode);
  expect(read().mode).toBe("rotating");
  advance(2249999n);
  expect(() => fireShipMountAt(ctx, guns)).toThrow(/cooling/);
  expect(events.get("wren/guns").sequence).toBe(4n);
  expect(read().heatJ).toBeLessThan(heat);
  advance(1n);
  fireShipMountAt(ctx, guns);
  expect(ownShipShots(ctx)[0].barrelMask).toBe(1);
  expect(visibleShipBarrels({ ...ctx, sender: "unknown" })).toEqual([]);
  expect(() => setShipFireMode(ctx, { ...guns, mode: "bad" })).toThrow(/mode/);
  expect(() => setShipFireMode(ctx, { ...mode, mountId: "flak" })).toThrow(
    /triple/,
  );
  ctx.pilot = "revoked";
  expect(() => setShipFireMode(ctx, { ...mode, operationId: "other" })).toThrow(
    /pilot/,
  );
});
test("sustained heavy salvo overheats before the next volley without spending rounds", () => {
  const { ctx, advance } = fixture(prefabById("rj.m.marauder")!);
  const guns = { ...cmd, mountId: "guns", localHeading: 0 };
  setShipFireMode(ctx, { ...guns, mode: "salvo" });
  for (let i = 0; i < 3; i++) {
    fireShipMountAt(ctx, { ...guns, operationId: "gun-" + i });
    advance(2250000n);
  }
  const read = () => ownShipWeapons(ctx).find((w) => w.mountId === "guns")!;
  expect(() => fireShipMountAt(ctx, guns)).toThrow(/overheated/);
  expect(read().ammoLeft).toBe(4991);
  advance(10000000n);
  expect(read().heatJ).toBe(0);
  fireShipMountAt(ctx, guns);
  expect(read().ammoLeft).toBe(4988);
});
test("a gun that has cooled is stored as cold, and one that is still warm keeps its heat (#616)", () => {
  const { ctx, advance } = fixture(prefabById("rj.m.marauder")!);
  const stored = () => ctx.db.shipWeaponCycle.key.find("wren/guns");
  const step = (micros: bigint) => {
    const previous = ctx.timestamp.microsSinceUnixEpoch;
    advance(micros);
    stepWeaponCooling(ctx, previous);
  };
  setShipFireMode(ctx, { ...cmd, mountId: "guns", mode: "salvo" });
  fireShipMountAt(ctx, { ...cmd, mountId: "guns", localHeading: Math.PI });
  const shot = stored();
  const { coolingW } = ownShipWeapons(ctx).find((w) => w.mountId === "guns")!;
  const coldMicros = BigInt(Math.ceil((shot.heatJ / coolingW) * 1e6));
  step(coldMicros - 1000n);
  expect(stored()).toBe(shot);
  const next = 5_000_000n;
  step(next - (ctx.timestamp.microsSinceUnixEpoch % next));
  // Only the heat: the station guns count from the time of the shot, clients from its sequence.
  expect(stored()).toEqual({ ...shot, heatJ: 0 });
});
test("Cool Hands takes 15% off the heat of the pilot's guns, and shows it", () => {
  const { ctx, advance } = fixture(prefabById("fed.m.crest")!);
  const read = () =>
    ownShipWeapons(ctx).find((w: any) => w.mountId === "laser")!;
  const pilot = ctx.db.station.shipId.find(cmd.shipId).occupantId;
  ctx.db.characterSkill = { by_character: { filter: () => [] } };
  ctx.db.characterTalent = {
    by_character: {
      filter: (id: string) => (id === pilot ? [{ node: "cool-hands" }] : []),
    },
  };
  ctx.db.shipPowerDevice.insert({
    id: "bat",
    shipId,
    mountId: "mount:battery",
    definition: "c/battery.md@1",
    energyJ: 216_000_000,
    running: false,
    issuedMicros: 0n,
  });
  ctx.db.shipPowerDevice.insert({
    id: "laser-dev",
    shipId,
    mountId: "mount:laser",
    definition: "c/laser-cannon.md@1",
    energyJ: 0,
    running: false,
    issuedMicros: 0n,
  });
  expect(read().heatPerShotJ).toBeCloseTo(77000 * 0.85);
  expect(read().chargeMs).toBe(600);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "begin",
    operationId: "ch-begin",
    localHeading: 0,
    aimM: 0,
  });
  const chargeRow = ctx.db.shipRailCharge.key.find("wren/laser");
  expect(chargeRow.heatFactor).toBeCloseTo(0.85);
  // Simulate progressive charge completion + progressive heat accumulation (no second spike at release).
  advance(600_000n);
  ctx.db.shipRailCharge.key.update({ ...chargeRow, fundedJ: 110_000 });
  ctx.db.shipWeaponCycle.insert({
    key: "wren/laser",
    shipId,
    mountId: "laser",
    sequence: 0n,
    component: "laser-cannon.md",
    barrelMask: 0,
    mode: "single",
    nextBarrel: 0,
    nextFireMicros: 0n,
    heatJ: 77000 * 0.85,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    recentRequests: [],
  });
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "release",
    operationId: "ch-rel",
    localHeading: 0,
    aimM: 0,
  });
  expect(read().heatJ).toBeCloseTo(77000 * 0.85);
});

test("Cool Hands: the pilot's guns keep their full damage 10% further out", () => {
  /** One round of the turret on a ship so far away, and what it did there. */
  const shoot = (metres: number, node = "") => {
    const { ctx } = fixture(),
      at = { x: 0, y: 0, heading: 0, systemId: "home" };
    ctx.db.characterSkill = { by_character: { filter: () => [] } };
    ctx.db.characterTalent = {
      by_character: { filter: () => (node ? [{ node }] : []) },
    };
    ctx.db.contacts = [
      { ...at, shipId },
      { ...at, shipId: "target", y: metres },
    ];
    fireShipMountAt(ctx, { ...cmd, localHeading: 0 });
    return {
      damage: ownShipDefense(ctx)[0].lastDamage,
      distance: ownShipShots(ctx)[0].distanceM,
    };
  };
  const near = shoot(150).damage,
    plain = shoot(310),
    skilled = shoot(310, "cool-hands");
  // The gun and the hull stand a few metres nearer than the ships do.
  expect(plain.distance).toBeGreaterThan(285);
  expect(plain.distance).toBeLessThan(308);
  expect(plain.damage).toBeLessThan(near * 0.97);
  expect(skilled.damage).toBeCloseTo(near, 6);
});

test("Crest laser charges progressively on hold, fires only on deliberate release, cancels on early release, and never consumes rounds", () => {
  const { ctx, advance, events } = fixture(prefabById("fed.m.crest")!);
  const read = () => ownShipWeapons(ctx).find((w) => w.mountId === "laser")!;
  ctx.db.shipPowerDevice.insert({
    id: "laser-dev",
    shipId,
    mountId: "mount:laser",
    definition: "c/laser-cannon.md@1",
    energyJ: 0,
    running: false,
    issuedMicros: 0n,
  });
  expect(read()).toMatchObject({
    energyPerShotJ: 110000,
    heatPerShotJ: 77000,
    roundsPerShot: 0,
    ammoLeft: -1,
    chargeMs: 600,
    powered: false,
  });
  // Without battery/reactor energy available, starting a laser charge is refused.
  expect(() =>
    shipChargeTrigger(ctx, {
      shipId,
      mountId: "laser",
      action: "begin",
      operationId: "empty-begin",
      localHeading: 0,
      aimM: 0,
    }),
  ).toThrow(/Not enough power to charge/);

  // Install charged battery (unbanked ship, no capacitor): laser uses grid budget.
  ctx.db.shipPowerDevice.insert({
    id: "bat",
    shipId,
    mountId: "mount:battery",
    definition: "c/battery.md@1",
    energyJ: 216_000_000,
    running: false,
    issuedMicros: 0n,
  });
  expect(read().energyBudgetId).toMatch(/^grid:/);
  expect(read().powered).toBe(true);

  // Early release cancels undercharged shot cleanly without firing.
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "begin",
    operationId: "early-begin",
    localHeading: 0,
    aimM: 0,
  });
  advance(250_000n);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "release",
    operationId: "early-rel",
    localHeading: 0,
    aimM: 0,
  });
  expect(events.size).toBe(0);
  expect(ctx.db.shipRailCharge.key.find("wren/laser").active).toBe(false);

  // Full hold + deliberate release discharges once with zero second heat spike.
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "begin",
    operationId: "full-begin",
    localHeading: 0,
    aimM: 0,
  });
  advance(600_000n);
  const row = ctx.db.shipRailCharge.key.find("wren/laser");
  ctx.db.shipRailCharge.key.update({ ...row, fundedJ: 110_000 });
  ctx.db.shipWeaponCycle.insert({
    key: "wren/laser",
    shipId,
    mountId: "laser",
    sequence: 0n,
    component: "laser-cannon.md",
    barrelMask: 0,
    mode: "single",
    nextBarrel: 0,
    nextFireMicros: 0n,
    heatJ: 60_000,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    recentRequests: [],
  });
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "release",
    operationId: "full-rel",
    localHeading: 0.05,
    aimM: 0,
  });
  // Replay of release cannot discharge a second time.
  shipChargeTrigger(ctx, {
    shipId,
    mountId: "laser",
    action: "release",
    operationId: "full-rel",
    localHeading: 0.05,
    aimM: 0,
  });
  expect(events.get("wren/laser").sequence).toBe(1n);
  expect(ctx.db.shipMountTrace.key.find("wren/laser").localHeading).toBeCloseTo(
    0.05,
  );
  // Zero second heat spike on release.
  expect(read().heatJ).toBeCloseTo(60_000, 1);
  expect(ctx.db.shipReserve.values.size).toBe(0);
});

test("with only two heavy rounds left a rejected salvo leaves both rounds available for rotation", () => {
  const { ctx } = fixture(prefabById("rj.m.marauder")!);
  const guns = { ...cmd, mountId: "guns", localHeading: 0 };
  const read = () => ownShipWeapons(ctx).find((w) => w.mountId === "guns")!;
  setShipFireMode(ctx, { ...guns, mode: "salvo", operationId: "salvo" });
  const round = readShipArmament(ctx, shipId)!.definitions.ammoTypes.find(
    (a) => a.id === "ac-30mm",
  )!;
  const spentGrams =
    BigInt(Math.round(round.massKgPerRound * 1000)) *
    BigInt(read().ammoCapacity - 2);
  ctx.db.shipReserve.insert({ key: "wren/mag", spentGrams });
  expect(read().ammoLeft).toBe(2);
  expect(() => fireShipMountAt(ctx, guns)).toThrow(/Reloading: 2 of 3/);
  expect(read().heatJ).toBe(0);
  expect(ownShipShots(ctx)).toEqual([]);
  expect(read().ammoLeft).toBe(2);
  setShipFireMode(ctx, { ...guns, mode: "rotating", operationId: "rotate" });
  fireShipMountAt(ctx, guns);
  expect(read().ammoLeft).toBe(1);
});

const rocket = {
  ...guided,
  localHeading: 0,
  payload: "he",
  variant: "standard",
  targetShipId: "",
};
/** The ship lies 400 m north of a station that its owner knows; its nose points away. */
function nearStation(ctx: any) {
  ctx.db.ship = { id: { find: (id: string) => ({ id, owner: hullOwner }) } };
  ctx.db.stationTester = { owner: { find: () => ({}) } };
  ctx.db.stationAttacker = rows("id");
  ctx.db.stationCaution = rows("id");
  const host = {
    stationId: "keystone",
    planId: "keystone",
    planRevision: 3,
    systemId: "home",
    stage: "testers",
    x: 0,
    y: -400,
    heading: 0,
  };
  ctx.db.stationPlanHost = {
    by_system: { filter: (id: string) => (id === "home" ? [host] : []) },
    stationId: { find: () => host },
  };
  return () => [...ctx.db.stationCaution.iter()].map((m: any) => m.step);
}
test("whoever fires or launches near a station and does not hit it has done nothing to it", () => {
  const { ctx } = lockFixture(),
    words = nearStation(ctx);
  fireShipMountAt(ctx, { ...cmd, mountId: "flak", localHeading: 0 });
  launchShipMissile(ctx, rocket);
  expect(words()).toEqual([]);
});
test("a shot at the wall of a station meets it and drains its field", () => {
  const { ctx } = fixture();
  const words = nearStation(ctx),
    host = ctx.db.stationPlanHost.stationId.find();
  // 32 m from the wall in front of emitter 13, nose to the wall.
  Object.assign(host, { x: 159.5, y: 170, heading: Math.PI });
  for (const [name, key] of [
    ["stationPower", "stationId"],
    ["stationPowerDevice", "id"],
    ["stationPowerFault", "id"],
    ["stationSectionPower", "id"],
  ] as const) {
    const table: any = rows(key);
    table.by_station = {
      filter: (id: string) =>
        [...table.values.values()].filter((r) => r.stationId === id),
    };
    ctx.db[name] = table;
  }
  for (const mountId of ["turret", "guns-a", "guns-b"])
    fireShipMountAt(ctx, { ...cmd, mountId, localHeading: 0 });
  // Three guns at once: one friendly word.
  expect(words()).toEqual([1]);
  expect([...ctx.db.stationAttacker.iter()]).toEqual([]);
  for (const { hit, distanceM } of ctx.db.shipMountTrace.iter()) {
    expect(hit).toBe(true);
    expect(distanceM).toBeGreaterThan(29);
    expect(distanceM).toBeLessThan(33);
  }
  const field = [...ctx.db.shieldSector.iter()];
  expect(field).toHaveLength(8);
  expect(field.filter((r: any) => r.chargeHp < r.capacityHp)).toHaveLength(1);
});
test("breaking up a missile near a station offends nobody", () => {
  const { ctx } = lockFixture(),
    words = nearStation(ctx),
    arc = readShipArmament(ctx, shipId)!.arcs.find((a) => a.mount === "flak")!,
    [x, y] = mountOrigin(prefabById("rj.m.marauder")!, arc);
  ctx.db.shipMissileFlight.insert({
    id: "first",
    shipId: "enemy",
    mountId: "pod",
    sequence: 1n,
    systemId: "home",
    x,
    y: y + 80,
    payload: "he",
  });
  fireShipMountAt(ctx, { ...cmd, mountId: "flak", localHeading: 0 });
  expect(flightsIn(ctx, "home")).toEqual([]);
  expect(words()).toEqual([]);
});
test("ballistic missile salvo moves across several server frames, impacts only once then expires privately", () => {
  const { ctx, advance } = lockFixture();
  ctx.observer = { admitted: { systemId: "home" }, point: { x: 0, y: 0 } };
  ctx.db.ship = rows("id");
  ctx.db.ship.insert({ id: shipId, owner: hullOwner });
  launchShipMissile(ctx, rocket);
  launchShipMissile(ctx, rocket);
  expect(visibleMissiles(ctx)).toHaveLength(8);
  expect(visibleMissiles(ctx)[0]).not.toHaveProperty("targetShipId");
  expect(visibleMissiles({ ...ctx, contacts: [] })[0]).toMatchObject({
    shipId: "",
    mountId: "",
  });
  expect(
    visibleMissiles({ ...ctx, contacts: ctx.db.contacts })[0],
  ).toMatchObject({ shipId, mountId: "missiles" });
  expect(visibleMissiles({ ...ctx, observer: undefined })).toEqual([]);
  expect(
    visibleMissiles({
      ...ctx,
      observer: { ...ctx.observer, point: { x: 800, y: 0 } },
    }),
  ).toEqual([]);
  const initial = visibleMissiles(ctx)[0];
  advance(50000n);
  stepMissileFlights(ctx);
  stepMissileFlights(ctx);
  expect(initial.vy).toBeCloseTo(14);
  expect(visibleMissiles(ctx)[0].vy).toBeCloseTo(14 + 114 / 48);
  expect(visibleMissiles(ctx)[0].y).toBeCloseTo(
    initial.y + 14 * 0.05 + ((114 / 2.4) * 0.05 ** 2) / 2,
  );
  expect(ctx.db.shipComponentDamage.count()).toBe(0n);
  for (let i = 0; i < 40; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(visibleOrdnanceImpacts(ctx)).toHaveLength(8);
  expect(visibleOrdnanceImpacts(ctx)[0].hit).toBe(true);
  expect(visibleMissiles(ctx)).toEqual([]);
  expect(ctx.db.shipComponentDamage.count()).toBeGreaterThan(0n);
  expect(ownShipDefense(ctx)[0].lastDamage).toBeGreaterThan(0);
  advance(1250000n);
  stepMissileFlights(ctx);
  expect(visibleOrdnanceImpacts(ctx)).toEqual([]);
});
test("a salvo outlives a removed ship without restoring its helm state", () => {
  const { ctx, advance } = lockFixture();
  launchShipMissile(ctx, rocket);
  ctx.db.ship = rows("id");
  ctx.db.shipLastShot.shipId.delete(shipId);
  for (const { id } of [...ctx.db.shipOrdnanceOwner.iter()])
    ctx.db.shipOrdnanceOwner.id.delete(id);
  for (let i = 0; i < 40; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(ctx.db.shipComponentDamage.count()).toBeGreaterThan(0n);
  expect(ctx.db.shipLastShot.shipId.find(shipId)).toBeFalsy();
  expect(ctx.db.shipOrdnanceOwner.count()).toBe(0n);
});
test("homing follows only its acquired contact, losing it permanently on departure", () => {
  const { ctx, target, advance } = lockFixture();
  setMissileLock(ctx, designation);
  advance(800000n);
  stepMissileLocks(ctx);
  launchShipMissile(ctx, { ...guided, localHeading: 0, payload: "cluster" });
  const first = () => [...ctx.db.shipMissileFlight.iter()][0];
  const vx = first().vx;
  target.x += 20;
  advance(50000n);
  stepMissileFlights(ctx);
  expect(first().vx).toBeGreaterThan(vx);
  target.systemId = "away";
  advance(50000n);
  stepMissileFlights(ctx);
  const lost = first();
  expect(lost.targetShipId).toBe("");
  target.systemId = "home";
  target.x -= 30;
  advance(50000n);
  stepMissileFlights(ctx);
  expect(first().vx).toBe(lost.vx);
});
test("launcher rejects spoofed payloads, laser mounts, forged locks and over-cap batches before any debit", () => {
  const { ctx } = lockFixture();
  for (const change of [
    { payload: "zero" },
    { mountId: "guns" },
    { targetShipId: "target" },
    { variant: "seeker" },
    { variant: "breaker", targetShipId: "target" },
    { localHeading: NaN },
  ]) {
    expect(() => launchShipMissile(ctx, { ...rocket, ...change })).toThrow();
  }
  ctx.db.shipMissileFlight.count = () => 190n;
  expect(() => launchShipMissile(ctx, rocket)).toThrow(/capacity/);
  expect(ctx.db.shipReserve.count()).toBe(0n);
  expect(ctx.db.shipWeaponCycle.count()).toBe(0n);
});

test.each(["emp", "cluster", "he"])(
  "%s resolves direct and nearby hits with separate geometry and no cross-system splash",
  (payload) => {
    const { ctx, advance, target } = lockFixture();
    launchShipMissile(ctx, { ...rocket, payload });
    const first = [...ctx.db.shipMissileFlight.iter()][0];
    const flank = { ...target, shipId: "flank", x: first.x + 15 };
    target.x = first.x;
    ctx.db.contacts.push(
      flank,
      { ...target, shipId: "distant", x: first.x + 45 },
      { ...flank, shipId: "foreign", systemId: "away" },
    );
    for (let i = 0; i < 41; i++) {
      advance(50000n);
      stepMissileFlights(ctx);
    }
    const impacted = (id: string) =>
      ctx.db.shipComponentDamage.by_ship.filter(id).length > 0;
    const disabled = (id: string) =>
      ctx.db.shipDisruption.by_ship.filter(id).length > 0;
    expect(impacted("target")).toBe(payload !== "emp");
    expect(disabled("target")).toBe(payload === "emp");
    expect(disabled("flank")).toBe(payload === "emp");
    expect(impacted("flank")).toBe(payload === "cluster");
    for (const id of ["distant", "foreign", "wren"]) {
      expect(impacted(id)).toBe(false);
      expect(disabled(id)).toBe(false);
    }
  },
);
test("a moving hull between endpoint samples intercepts before the intended target", () => {
  const { ctx, advance, target } = lockFixture();
  launchShipMissile(ctx, rocket);
  const first = [...ctx.db.shipMissileFlight.iter()][0];
  ctx.db.contacts.push({
    ...target,
    shipId: "crossing",
    x: first.x + 25,
    y: first.y + 0.7,
    vx: 1000,
  });
  advance(50000n);
  stepMissileFlights(ctx);
  expect(ctx.db.shipOrdnanceImpact.count()).toBe(8n);
  expect(
    ctx.db.shipComponentDamage.by_ship.filter("crossing").length,
  ).toBeGreaterThan(0);
  expect(ctx.db.shipComponentDamage.by_ship.filter("target")).toHaveLength(0);
});
test("missiles blocked by scenery cannot tunnel or damage a ship behind it", () => {
  const { ctx, advance } = lockFixture();
  launchShipMissile(ctx, rocket);
  const first = [...ctx.db.shipMissileFlight.iter()][0];
  ctx.db.bodies = [
    { x: first.x + 0.56, y: first.y + 8, bodyId: "rock", systemId: "home" },
  ];
  ctx.db.systemBody = { id: { find: () => ({ radius: 1 }) } };
  for (let i = 0; i < 9; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(ctx.db.shipOrdnanceImpact.count()).toBe(8n);
  expect(ctx.db.shipComponentDamage.count()).toBe(0n);
});
test("a miss expires at range without applying splash, and server restart never replays stale missiles", () => {
  const { ctx, advance } = lockFixture();
  ctx.db.contacts.length = 1;
  launchShipMissile(ctx, rocket);
  ctx.observer = { admitted: { systemId: "home" }, point: { x: 0, y: 0 } };
  const initial = visibleMissiles(ctx)[0];
  for (let i = 0; i < 48; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(visibleMissiles(ctx)[0].vy).toBeCloseTo(128);
  expect(visibleMissiles(ctx)[0].y).toBeCloseTo(initial.y + 170.4);
  for (let i = 0; i < 36; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect([...ctx.db.shipOrdnanceImpact.iter()][0].y).toBeCloseTo(
    initial.y + 400,
  );
  expect(ctx.db.shipMissileFlight.count()).toBe(0n);
  expect(ctx.db.shipOrdnanceImpact.count()).toBe(8n);
  expect([...ctx.db.shipOrdnanceImpact.iter()].every((r) => !r.hit)).toBe(true);
  advance(12000000n);
  launchShipMissile(ctx, { ...rocket, operationId: "second" });
  advance(12000000n);
  stepMissileFlights(ctx);
  expect(ctx.db.shipMissileFlight.count()).toBe(0n);
  expect(ctx.db.shipOrdnanceImpact.count()).toBe(0n);
});

test("a powered sector absorbs incoming salvo and flashes at the offset surface, EMP suppresses subsequent fire", () => {
  const { ctx, advance } = lockFixture();
  tickShipShields(ctx, "target", 100000, 100, 2, true);
  for (const s of [...ctx.db.shieldSector.by_ship.filter("target")])
    ctx.db.shieldSector.key.update({ ...s, chargeHp: s.capacityHp });
  launchShipMissile(ctx, rocket);
  for (let i = 0; i < 41; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  stepShotsTold(ctx);
  expect(ctx.db.shieldImpactDue.count()).toBe(0n);
  expect(ctx.db.shieldImpact.count()).toBeGreaterThan(0n);
  expect(ctx.db.shipComponentDamage.count()).toBe(0n);
  expect([...ctx.db.shieldImpact.iter()][0].offsetM).toBeGreaterThan(0);
  advance(12000000n);
  ctx.db.shipDisruption.insert({
    key: "wren|missiles",
    untilMicros: ctx.timestamp.microsSinceUnixEpoch + 1000000n,
  });
  expect(() =>
    launchShipMissile(ctx, { ...rocket, operationId: "denied" }),
  ).toThrow(/unavailable/);
});
test("a 45 m berth intercept leaves a visible launch phase before the rocket hits", () => {
  const { ctx, advance } = lockFixture();
  ctx.db.contacts.length = 1;
  launchShipMissile(ctx, rocket);
  const first = [...ctx.db.shipMissileFlight.iter()][0];
  ctx.db.bodies = [
    { x: first.x + 0.56, y: first.y + 46, bodyId: "rock", systemId: "home" },
  ];
  ctx.db.systemBody = { id: { find: () => ({ radius: 1 }) } };
  for (let i = 0; i < 22; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(ctx.db.shipMissileFlight.count()).toBe(8n);
  advance(50000n);
  stepMissileFlights(ctx);
  expect(ctx.db.shipOrdnanceImpact.count()).toBe(8n);
});
test("the slower 72 m/s torpedo motor still covers full range before safety expiry", () => {
  const { ctx, advance } = lockFixture();
  ctx.db.contacts.length = 1;
  launchShipMissile(ctx, rocket);
  const first = [...ctx.db.shipMissileFlight.iter()][0];
  for (const row of ctx.db.shipMissileFlight.iter())
    ctx.db.shipMissileFlight.id.update({
      ...row,
      component: "torpedo-launcher.md",
      vy: 72,
    });
  ctx.observer = { admitted: { systemId: "home" }, point: { x: 0, y: 0 } };
  for (let i = 0; i < 48; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect(visibleMissiles(ctx)[0].vy).toBeCloseTo(72);
  expect(visibleMissiles(ctx)[0].y).toBeCloseTo(first.y + 103.2);
  for (let i = 0; i < 83; i++) {
    advance(50000n);
    stepMissileFlights(ctx);
  }
  expect([...ctx.db.shipOrdnanceImpact.iter()][0].y).toBeCloseTo(first.y + 400);
});

function platformFixture(prefab = prefabById("fed.s.sentinel")!) {
  const f = fixture(prefab);
  const { ctx, seat } = f;
  seat.occupantId = "";
  seat.operational = false;
  ctx.pilot = "";
  const db = ctx.db;
  const source = {
    shipId,
    x: 0,
    y: 0,
    heading: 0,
    systemId: "home",
    vx: 0,
    vy: 0,
    omega: 0,
  };
  const near = { ...source, shipId: "near", y: 100 };
  const far = { ...source, shipId: "far", x: 53, y: 145 };
  db.contacts = [source, far, near];
  db.shipWorldMotion.shipId = {
    find: (id: string) => db.contacts.find((row: any) => row.shipId === id),
  };
  const rig = readShipArmament(ctx, shipId)!;
  const guns = rig.arcs.filter(
    (a) => a.kind === "turret" && a.category === "weapon",
  );
  const core = rig.doc.mounts.find(
    (m) => rig.installed(m.id)?.kind === "computer-core",
  )!.id;
  const scanners = rig.arcs
    .filter((a) => a.category === "sensor")
    .map((a) => a.mount);
  const magazines = rig.doc.mounts
    .filter((m) => rig.installed(m.id)?.magazine)
    .map((m) => m.id);
  const tick = () =>
    stepPlatformDefense(ctx, shipId, (id) => id === "near" || id === "far");
  return { ...f, db, source, near, far, guns, core, scanners, magazines, tick };
}

test("an uncrewed Sentinel uses each powered turret, turns its traces and pays for volleys from its real magazine", () => {
  const { ctx, db, tick, guns, near, advance, events } = platformFixture();
  expect(guns).toHaveLength(4);
  tick();
  expect(events.size).toBe(guns.length);
  expect(db.shipComponentDamage.by_ship.filter("near").length).toBeGreaterThan(
    0,
  );
  expect(db.shipComponentDamage.by_ship.filter("far")).toHaveLength(0);
  expect(db.shipDefense.shipId.find("near").attacker).toBe(shipId);
  expect(db.shipDefense.shipId.find(shipId)).toBeUndefined();
  const spent = () =>
    [...db.shipReserve.iter()].reduce(
      (sum: number, r: any) => sum + Number(r.spentGrams),
      0,
    );
  const initial = spent();
  const layout = readShipArmament(ctx, shipId)!;
  const round = layout.definitions.ammoTypes.find(
    (a) => a.id === layout.installed(guns[0].mount)?.weapon?.ammoType,
  )!;
  const shot = round.massKgPerRound * 1000 * 2;
  expect(initial).toBe(shot * guns.length);
  ctx.contacts = [{ shipId }];
  const traces = ownShipShots(ctx);
  expect(traces).toHaveLength(guns.length);
  expect(
    traces.every(
      (t) => t.hit && t.sequence === 1n && Math.abs(t.localHeading) < 0.25,
    ),
  ).toBe(true);
  for (const gun of guns)
    expect(
      db.shipWeaponCycle.key.find(shipId + "/" + gun.mount).heatJ,
    ).toBeGreaterThan(0);
  advance(200000n);
  tick();
  expect(spent()).toBe(initial);
  near.x = -48;
  // Slower than the same guns of a ship.
  advance(400000n);
  tick();
  expect(spent()).toBe(initial);
  advance(1200000n);
  tick();
  expect(spent()).toBe(2 * initial);
  expect(
    ownShipShots(ctx).every((t) => t.sequence === 2n && t.localHeading > 0.25),
  ).toBe(true);
});

test("a platform hits a ship that keeps still and mostly misses one that flies across its sights", () => {
  const hits = (vx: number, vy = 0) => {
    const { ctx, db, near, far, tick, advance } = platformFixture();
    Object.assign(near, { vx, vy });
    far.systemId = "away";
    ctx.contacts = [{ shipId }];
    let n = 0,
      shots = 0;
    for (let i = 0; i < 14; i++) {
      tick();
      for (const { hit } of ownShipShots(ctx)) {
        shots++;
        n += +hit;
      }
      db.shipComponentDamage.values.clear();
      advance(1800000n);
    }
    expect(shots).toBe(56);
    return n / shots;
  };
  expect(hits(0)).toBeGreaterThan(0.95);
  expect(hits(30)).toBeLessThan(0.7);
  expect(hits(60)).toBeLessThan(0.4);
  // Straight at it, or away from it, is no better a target.
  expect(hits(0, -30)).toBeLessThan(0.7);
  expect(hits(0, 30)).toBeLessThan(0.7);
});

test("the three guns of a starter ship need about half a minute for a platform", () => {
  const { ctx, advance } = fixture(),
    { db } = ctx,
    own = { shipId, x: 0, y: 0, heading: 0, systemId: "home" },
    find = db.constructionInstance.id.find;
  db.contacts = [own, { ...own, shipId: "platform", y: 121 }];
  db.shipWorldMotion.shipId = {
    find: (id: string) => db.contacts.find((row: any) => row.shipId === id),
  };
  db.defensePlatform = {
    shipId: { find: (id: string) => (id === "platform" ? {} : undefined) },
  };
  db.constructionInstance.id.find = (id: string) =>
    id === "platform"
      ? {
          ...find(id),
          documentJson: JSON.stringify({
            prefab: { document: prefabById("fed.s.sentinel"), catalog },
          }),
        }
      : find(id);
  const core = () => shipHullPercent(ctx, "platform"),
    seen = [core()];
  let ms = 0;
  while (core() && ms < 60_000) {
    for (const mountId of ["turret", "guns-a", "guns-b"])
      if (core()) fire(ctx, { ...cmd, mountId, operationId: mountId + ms });
    advance();
    ms += 400;
    seen.push(core());
  }
  expect(ms / 1000).toBeGreaterThan(15);
  expect(ms / 1000).toBeLessThan(40);
  // Every hit shows: nobody shoots for half a minute at a number that stands still.
  expect(seen[0]).toBe(100);
  expect(seen[Math.floor(seen.length / 2)]).toBeLessThan(75);
});

test("a friendly blocks the closest target, allowing a clear second target without friendly fire", () => {
  const { db, near, tick, events } = platformFixture();
  db.station.shipId.find = () => undefined;
  db.contacts.push({ ...near, shipId: "friendly", y: 85 });
  tick();
  expect(events.size).toBeGreaterThan(0);
  expect(db.shipComponentDamage.by_ship.filter("far").length).toBeGreaterThan(
    0,
  );
  expect(db.shipComponentDamage.by_ship.filter("near")).toHaveLength(0);
  expect(db.shipComponentDamage.by_ship.filter("friendly")).toHaveLength(0);
});

test("the autonomous platform does not shoot through scenery, outside local sensor space, or at neutrals", () => {
  const { ctx, db, near, far, events, tick } = platformFixture();
  stepPlatformDefense(ctx, shipId, () => false);
  expect(events.size).toBe(0);
  far.systemId = "other";
  near.y = 425;
  tick();
  expect(events.size).toBe(0);
  near.y = 100;
  db.bodies = [{ bodyId: "rock", systemId: "home", x: 0, y: 70 }];
  db.systemBody = { id: { find: () => ({ radius: 16 }) } };
  tick();
  expect(events.size).toBe(0);
  expect(db.shipReserve.count()).toBe(0n);
  db.bodies = [];
  tick();
  expect(events.size).toBeGreaterThan(0);
});

test("Sentinel firmware fails closed on manual control, stale power, disrupted systems, exhausted stores, or another prefab", () => {
  for (const failure of [
    "occupied",
    "manual",
    "stale",
    "scanner",
    "magazine",
    "computer",
    "gun",
    "empty",
    "ordinary",
    "reactor",
    "heat",
  ]) {
    const {
      ctx,
      db,
      seat,
      core,
      scanners,
      magazines,
      guns,
      power,
      tick,
      events,
    } = platformFixture(failure === "ordinary" ? document : undefined);
    if (failure === "occupied") seat.occupantId = "pilot";
    if (failure === "manual")
      db.shipDefense.insert({ shipId, pilotId: "pilot" });
    if (failure === "stale") ctx.timestamp.microsSinceUnixEpoch += 100001n;
    if (failure === "reactor") power.corePowered = false;
    if (failure === "scanner") {
      const supply = JSON.parse(power.supplyJson);
      for (const id of scanners) supply["mount:" + id] = 0;
      power.supplyJson = JSON.stringify(supply);
    }
    if (failure === "empty")
      for (const id of magazines)
        db.shipReserve.insert({
          key: shipId + "/" + id,
          spentGrams: 9999999999n,
        });
    if (failure === "heat")
      for (const gun of guns)
        db.shipWeaponCycle.insert({
          key: shipId + "/" + gun.mount,
          heatJ: 10000000,
          updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    for (const id of failure === "magazine"
      ? magazines
      : failure === "computer"
        ? [core]
        : failure === "gun"
          ? guns.map((g) => g.mount)
          : []) {
      db.shipDisruption.insert({
        key: shipId + "|" + id,
        untilMicros: 2000000n,
      });
    }
    tick();
    expect(events.size, failure).toBe(0);
    expect(db.shipAmmoSpent.count(), failure).toBe(0n);
  }
});

test("registered defense platforms refuse manual firing even with stale seat credentials", () => {
  const { ctx, db, actor, seat, guns, events, tick } = platformFixture();
  db.defensePlatform = { shipId: { find: () => ({ id: "sentinel", shipId }) } };
  ctx.pilot = seat.occupantId = actor.id;
  seat.operational = true;
  expect(() => fire(ctx, { ...cmd, mountId: guns[0].mount })).toThrow(
    /may not use the guns/,
  );
  tick();
  expect(events.size).toBe(0);
});

test("the remaining Sentinel turrets defend aft using the backup magazine", () => {
  const { ctx, db, near, far, guns, tick, events, magazines } =
    platformFixture();
  near.y = -100;
  far.systemId = "away";
  db.shipReserve.insert({
    key: shipId + "/" + magazines[0],
    spentGrams: 999999999n,
  });
  db.shipDisruption.insert({
    key: shipId + "|" + guns[0].mount,
    untilMicros: 2000000n,
  });
  tick();
  expect(events.size).toBe(3);
  expect(events.has(shipId + "/" + guns[0].mount)).toBe(false);
  expect(
    db.shipReserve.key.find(shipId + "/" + magazines[1]).spentGrams,
  ).toBeGreaterThan(0n);
  ctx.contacts = [{ shipId }];
  expect(ownShipShots(ctx).every((t) => Math.abs(t.localHeading) > 3)).toBe(
    true,
  );
});

test("the chart filters admitted ships by powered scanner arc and current return-fire threat", () => {
  const { ctx, power, advance } = fixture();
  const local = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  const other = { ...local, shipId: "near", y: 80 };
  ctx.contacts = [
    local,
    other,
    { ...other, shipId: "far", y: 401 },
    { ...other, shipId: "away", systemId: "away" },
  ];
  ctx.db.defensePlatform = rows("shipId");
  ctx.db.factionStance = rows("key");
  const view = () => ownScannerContacts(ctx);
  expect(view()).toEqual([
    {
      shipId: "near",
      sourceId: shipId,
      faction: "Independent",
      hostile: false,
      atWar: false,
      platform: false,
    },
  ]);
  ctx.db.shipDefense.insert({
    shipId,
    attacker: "near",
    untilMicros: power.solvedMicros + 100000n,
  });
  expect(view()[0].hostile).toBe(true);
  advance();
  stepShipDefense(ctx);
  expect(view()[0].hostile).toBe(false);
  ctx.db.defensePlatform.insert({ shipId: "near", factionId: "federation" });
  ctx.db.factionStance.insert({
    key: "f:federation/p:pilot",
    standing: 0,
    atWar: true,
  });
  expect(view()[0]).toMatchObject({
    faction: "Orion Crest",
    hostile: true,
    atWar: true,
    platform: true,
  });
  ctx.sender = "stranger";
  expect(view()).toEqual([]);
  ctx.sender = "owner";
  ctx.db.shipDisruption.insert({
    key: shipId + "|sensor",
    untilMicros: power.solvedMicros + 100000n,
  });
  expect(view()).toEqual([]);
  advance();
  expect(view()).toHaveLength(1);
  power.supplyJson = "{}";
  expect(view()).toEqual([]);
});

function scannerFixture(id = "fed.l.bastion") {
  const f = fixture(prefabById(id)!);
  const { ctx } = f;
  const local = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  ctx.contacts = [local];
  ctx.db.contacts = [local];
  ctx.db.shipWorldMotion.shipId = {
    find: (id: string) => ctx.db.contacts.find((m: any) => m.shipId === id),
  };
  ctx.db.defensePlatform = rows("shipId");
  ctx.db.factionStance = rows("key");
  ctx.db.systemBody = rows("id");
  ctx.db.systemZone = { by_system: { filter: () => [] } };
  ctx.db.bodyWorldMotion = rows("bodyId");
  ctx.db.stationInstance = rows("stationId");
  ctx.db.systemZone = rows("id");
  ctx.db.stationPlanHost = rows("stationId");
  ctx.db.constructionFlightCompiled = rows("shipId");
  ctx.db.scannerMarkKey = rows("id");
  ctx.db.scannerMarkKey.insert({ id: 1, value: "server", sinceMicros: 0n });
  const plot = () => ownScannerPlot(ctx)[0];
  return { ...f, local, plot };
}

test("scanner sight reuses this step's contacts, uncharted positions and previous sight", () => {
  const { ctx, local } = scannerFixture();
  const { db } = ctx;
  db.scannerSight = rows("observerId");
  db.shipMountSlot = rows("id");
  db.spaceContacts = rows("observerId");
  db.scannerSight.insert({ observerId: "gone", sightJson: "{}" });
  const rock = { systemId: "home", bodyId: "rock", x: 0, y: 42 };
  const planet = { ...rock, bodyId: "planet" };
  const source = {
    ...local,
    cellX: 0n,
    cellY: 0n,
    serverTick: 1n,
    vx: 0,
    vy: 0,
    omega: 0,
  };
  const other = { ...source, shipId: "other", y: 65 };
  const contact = {
    observerId: shipId,
    shipsJson: JSON.stringify([shipId, "other", "missing"]),
    bodiesJson: JSON.stringify(["rock", "foreign", "gone"]),
  };
  db.systemBody.insert({ systemId: "home", id: "planet", charted: true });
  db.bodyWorldMotion.insert(planet);
  db.bodyWorldMotion.insert(rock);
  db.spaceContacts.insert(contact);
  const scans = vi.spyOn(db.spaceContacts, "iter");
  const finds = vi.spyOn(db.scannerSight.observerId, "find");
  const reads = vi.spyOn(db.bodyWorldMotion.bodyId, "find");
  const updates = vi.spyOn(db.scannerSight.observerId, "update");
  const frame = {
    motionsById: new Map([
      [shipId, source],
      ["other", other],
    ]),
    contacts: [contact],
    bodiesById: new Map([
      ["rock", rock],
      ["foreign", { ...rock, bodyId: "foreign", systemId: "away" }],
    ]),
  };
  const hits = () =>
    Object.values(JSON.parse(db.scannerSight.values.get(shipId).sightJson))
      .flat()
      .sort();
  syncScannerSight(ctx, frame);
  expect(db.scannerSight.values.has("gone")).toBe(false);
  expect(new Set(hits())).toEqual(new Set(["rock", "planet", "other"]));
  syncScannerSight(ctx, frame);
  expect(updates).not.toHaveBeenCalled();
  rock.y = 1e9;
  db.bodyWorldMotion.insert(rock);
  other.systemId = "away";
  syncScannerSight(ctx, frame);
  expect(new Set(hits())).toEqual(new Set(["planet"]));
  expect(updates).toHaveBeenCalledTimes(1);
  frame.contacts.length = 0;
  db.spaceContacts.values.clear();
  syncScannerSight(ctx, frame);
  expect(db.scannerSight.values.size).toBe(0);
  expect(scans).not.toHaveBeenCalled();
  expect(finds).not.toHaveBeenCalled();
  expect(reads.mock.calls).toEqual([["planet"], ["planet"], ["planet"]]);
});

test("a rock echo is anonymous, coarse and goes away with coverage", () => {
  const { ctx, local, plot, power } = scannerFixture();
  const place = giantAsRow({
    id: "scanner-test",
    version: 1n,
    systemId: "home",
    x: 17,
    y: 2811,
    shellJson: JSON.stringify(TEST_SHELL),
    heartJson: JSON.stringify(TEST_HEART),
    contentsJson: "",
  });
  ctx.db.giantAsteroid = rows("id");
  ctx.db.giantAsteroidPlan = rows("id");
  ctx.db.giantAsteroid.insert(place);
  ctx.db.giantAsteroidPlan.insert(place);
  expect(plot().echoes).toEqual([
    {
      channel: "Rock",
      contactId: expect.stringMatching(/^[0-9a-f]{32}$/),
      x: 0,
      y: 2800,
      station: false,
      platform: false,
      hostile: false,
      atWar: false,
      faction: "Unknown",
    },
  ]);
  local.heading = Math.PI;
  expect(plot().echoes).toEqual([]);
  local.heading = 0;
  local.y = -4000;
  expect(plot().echoes).toEqual([]);
  local.y = 0;
  power.supplyJson = "{}";
  expect(plot()).toBeUndefined();
});

test("the Bastion plots signals outside discovery without extending visual motion, across only its fitted sector", () => {
  const { ctx, power, local, plot } = scannerFixture();
  expect(plot().arcs).toEqual([
    { x: -8, y: 1, rangeM: 6000, arcDeg: 120, boresightRad: 0 },
  ]);
  const other = { ...local, x: -8, y: 6000, shipId: "hot" };
  ctx.db.contacts.push(
    other,
    { ...other, shipId: "beyond", y: 6002 },
    { ...other, shipId: "rear", y: -850 },
    { ...other, shipId: "local", y: 85 },
    { ...other, shipId: "foreign", systemId: "away", y: 800 },
  );
  ctx.db.shipWeaponCycle.insert({
    key: "hot/turret",
    shipId: "hot",
    mountId: "turret",
    component: "autocannon.sm",
    updatedMicros: power.solvedMicros,
    heatJ: 4000000,
  });
  expect(plot().echoes).toEqual([
    {
      contactId: expect.stringMatching(/^[0-9a-f]{32}$/),
      x: 0,
      y: 6000,
      channel: "Thermal",
      station: false,
      hostile: false,
      atWar: false,
      platform: false,
      faction: "Independent",
    },
  ]);
  expect(ownScannerContacts(ctx)).toEqual([]);
  const key = plot().echoes[0].contactId;
  expect(plot().echoes[0].contactId).toBe(key);
  // Another key gives another mark, so a client cannot match it with an id it knows.
  const secret = ctx.db.scannerMarkKey.id.find(1);
  secret.value = "later";
  expect(plot().echoes[0].contactId).not.toBe(key);
  secret.value = "";
  expect(plot().echoes).toEqual([]);
  secret.value = "server";
  local.heading = Math.PI;
  expect(plot().echoes).toHaveLength(1);
  expect(plot().echoes[0].contactId).not.toBe(key);
  ctx.db.shipDisruption.insert({
    key: shipId + "|dish",
    untilMicros: power.solvedMicros + 100000n,
  });
  expect(plot()).toBeUndefined();
  expect(scannerFixture("fed.s.wren").plot().arcs[0].rangeM).toBe(3000);
});
test("offline, EVA and unowned sensors return no plot, gravity is passive and active stations share the signature test", () => {
  const { ctx, power, local, plot } = scannerFixture();
  ctx.db.stationInstance.insert({
    stationId: "dock",
    constructionInstanceId: "platform",
    systemId: "home",
    x: 0,
    y: 1800,
    lifecycle: "active",
    factionId: "federation",
  });
  for (const [id, kind, x] of [
    ["sun", "star", 1e8],
    ["rock", "planet", 1e8],
    ["planet", "planet", 1e6],
    ["foreign", "star", 500],
  ] as const) {
    ctx.db.systemBody.insert({
      id,
      kind,
      systemId: "home",
      radius: 20,
      massKg: 0,
    });
    ctx.db.bodyWorldMotion.insert({
      bodyId: id,
      x,
      y: 0,
      systemId: id === "foreign" ? "away" : "home",
    });
  }
  expect(plot().gravity.map((b) => b.bodyId)).toEqual(["sun", "planet"]);
  expect(plot().echoes[0]).toMatchObject({
    station: true,
    faction: "Orion Crest",
  });
  local.heading = Math.PI;
  expect(plot().echoes).toEqual([]);
  expect(plot().gravity).toHaveLength(2);
  power.corePowered = false;
  expect(plot()).toBeUndefined();
  power.corePowered = true;
  ctx.sender = "stranger";
  expect(plot()).toBeUndefined();
  ctx.sender = "owner";
  ctx.db.evaBody.characterId.find = () => ({});
  expect(plot()).toBeUndefined();
});

test("a Wren running its drives lights up beyond the parked signature and goes dark again when it coasts", () => {
  const { ctx, power, plot, local } = scannerFixture();
  const id = "drive-test";
  const target = { ...local, shipId: id, x: -8, y: 5700 };
  ctx.db.contacts.push(target);
  const running = {
    ...power,
    instanceRevision: 1n,
    supplyJson: JSON.stringify(runtime.supply),
    generationW: 200000,
    demandW: 200000,
  };
  ctx.db.shipPowerState.shipId.find = (key: string) =>
    key === id ? running : power;
  ctx.db.shipSystemsState.shipId.find = ctx.db.shipPowerState.shipId.find;
  const drives = document.mounts.map((m) => ({
    id: m.id,
    placedObjectId: id + ":mount-" + m.id,
  }));
  ctx.db.constructionFlightCompiled.insert({
    shipId: id,
    status: "ready",
    actuatorsJson: JSON.stringify(drives),
  });
  let throttle = 0;
  const mounts = document.mounts.map((m) => m.id);
  ctx.db.shipRunning = {
    shipId: {
      find: (key: string) =>
        key === id && { ...running, throttles: mounts.map(() => throttle) },
    },
  };
  ctx.db.shipRunningOrder = { shipId: { find: () => ({ drives: mounts }) } };
  expect(plot().echoes).toEqual([]);
  throttle = 1;
  expect(plot().echoes[0]).toMatchObject({ channel: "EM", y: 5700 });
  throttle = 0;
  expect(plot().echoes).toEqual([]);
  target.y = 4500;
  expect(plot().echoes[0]).toMatchObject({ channel: "Thermal" });
  running.corePowered = false;
  expect(plot().echoes).toEqual([]);
  target.y = 1400;
  expect(plot().echoes[0]).toMatchObject({ channel: "Mass" });
});

test("Bastion range reset recovers a disabled helm and both banks without a pilot or cargo debit", () => {
  const { ctx, db, seat, actor, power } = serviceFixture(
    prefabById("fed.l.bastion")!,
  );
  seat.occupantId = "";
  power.corePowered = false;
  db.shipOperatorOperation = rows("operationId");
  db.shipTransit = rows("shipId");
  db.gameShipAccess = rows("shipId");
  db.shipComponentDamage = rows("id");
  db.shipVoxelDamage = rows("id");
  db.constructionFlightBinding = rows("shipId");
  db.constructionFlightFitting = rows("id");
  db.shipSystemsDirty = rows("shipId");
  db.constructionFlightDirty = rows("shipId");
  db.constructionFlightBinding.insert({ shipId, revision: 3n });
  for (const id of ["core", "drive"])
    db.constructionFlightFitting.insert({
      id,
      shipId,
      sourceDeviceId: "mount-" + id,
      installed: true,
      kind: id === "core" ? "computer" : "actuator",
      availability: id === "core" ? 0 : 1,
      revision: 2n,
    });
  for (const id of ["helm", "core"])
    db.shipComponentDamage.insert({ id, shipId, hp: 0 });
  db.shipComponentDamage.insert({ id: "foreign", shipId: "other", hp: 1 });
  db.shipVoxelDamage.insert({ id: "hole", shipId });
  for (const slot of [shipId + "/mag", shipId + "/ammo", "other/ammo"]) {
    db.shipReserve.insert({ key: slot, spentGrams: 1000n });
    db.shipAmmoSpent.insert({ key: slot + ":debt", slot, grams: 1000n });
  }
  tickShipShields(ctx, shipId, 2400, 50, 2, true);
  for (const s of [...db.shieldSector.by_ship.filter(shipId)])
    db.shieldSector.key.update({ ...s, chargeHp: s.capacityHp });
  const hit = () =>
    resolveShipStrike(ctx, shipId, [0, 18], 100, "energy", "mount:helm");
  for (let i = 0; i < 2; i++) expect(hit().physical).toBe(0);
  expect(hit().physical).toBe(100);
  expect(db.shieldSector.key.find(shipId + "|4").chargeHp).toBe(300);
  tickShipShields(ctx, shipId, 2400, 0, 2, false);
  const args = {
    characterId: actor.id,
    shipId,
    operationId: "test-bastion-001",
  };
  const reset = () => resetTestShip(ctx, args);
  ctx.sender = { toHexString: () => "player" };
  expect(reset).toThrow(/operator/);
  ctx.sender = { toHexString: () => SHIP_OPERATOR };
  expect(reset).toThrow(/owned ship/);
  db.gameShipAccess.insert({ shipId, characterId: actor.id });
  db.shipTransit.insert({ shipId, reason: "" });
  expect(reset).toThrow(/supercruise/);
  expect(db.shipComponentDamage.count()).toBe(3n);
  db.shipTransit.shipId.delete(shipId);
  reset();
  expect(db.shipComponentDamage.count()).toBe(1n);
  expect(db.shipComponentDamage.id.find("foreign").hp).toBe(1);
  expect(db.shipVoxelDamage.count()).toBe(0n);
  for (const id of ["core", "drive"])
    expect(db.constructionFlightFitting.id.find(id)).toMatchObject({
      availability: 1,
      revision: 3n,
    });
  expect(db.shipSystemsDirty.count()).toBe(1n);
  expect(db.constructionFlightDirty.count()).toBe(1n);
  expect(db.shipAmmoSpent.count()).toBe(1n);
  expect(db.shipReserve.key.find("other/ammo").spentGrams).toBe(1000n);
  for (const slot of ["ammo", "mag"])
    expect(db.shipReserve.key.find(shipId + "/" + slot).spentGrams).toBe(0n);
  expect(db.characterWallet.characterId.find(actor.id).credits).toBe(3000n);
  expect(seat.occupantId).toBe("");
  expect(db.shieldSector.key.find(shipId + "|0")).toMatchObject({
    chargeHp: 300,
    powered: false,
  });
  tickShipShields(ctx, shipId, 2400, 50, 2, true);
  expect(hit().physical).toBe(0);
  reset();
  expect(db.shieldSector.key.find(shipId + "|0").chargeHp).toBe(150);
  expect(() => resetTestShip(ctx, { ...args, shipId: "other" })).toThrow(
    /already|reused/,
  );
});

test("a proximity shell breaks up a cluster without detonating payloads, crossing scenery or hitting own missiles", () => {
  const { ctx, source } = lockFixture();
  ctx.contacts = [source];
  const arc = readShipArmament(ctx, shipId)!.arcs.find(
    (a) => a.mount === "flak",
  )!;
  const [x, y] = mountOrigin(prefabById("rj.m.marauder")!, arc);
  const shots = ctx.db.shipMissileFlight;
  for (const [id, dx, dy] of [
    ["first", 1, 80],
    ["wing", 8, 81],
    ["far", 22, 80],
    ["beyond", 0, 86],
    ["own", 0, 70],
  ] as const) {
    shots.insert({
      id,
      shipId: id === "own" ? shipId : "enemy",
      mountId: "pod",
      sequence: 1n,
      systemId: "home",
      x: x + dx,
      y: y + dy,
      launchedMicros: ctx.timestamp.microsSinceUnixEpoch,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      payload: "he",
    });
  }
  ctx.db.bodies = [{ bodyId: "rock", systemId: "home", x, y: y + 87 }];
  ctx.db.systemBody = { id: { find: () => ({ radius: 3 }) } };
  fireShipMountAt(ctx, { ...cmd, mountId: "flak", localHeading: 0 });
  // No other gun finds them any more; the eye sees it with the next step.
  expect(flightsIn(ctx, "home").map((m) => m.id)).toEqual([
    "far",
    "beyond",
    "own",
  ]);
  expect(shots.count()).toBe(5n);
  stepMissileFlights(ctx);
  expect(shots.id.find("first")).toBeUndefined();
  expect([...ctx.db.shipOrdnanceImpact.iter()].map((m) => m.payload)).toEqual([
    "intercept",
    "intercept",
  ]);
  expect(ctx.db.shipMountTrace.key.find(shipId + "/flak")).toMatchObject({
    hit: true,
    distanceM: 80,
  });
});

test("Umbrella: auto defence also breaks up a missile that flies at the ship it covers, its own first", () => {
  const { ctx, target, advance } = lockFixture(),
    arc = readShipArmament(ctx, shipId)!.arcs.find((a) => a.mount === "flak")!,
    [x, y] = mountOrigin(prefabById("rj.m.marauder")!, arc),
    shots = ctx.db.shipMissileFlight,
    left = () => flightsIn(ctx, "home").map((m) => m.id);
  const missile = (id: string, targetShipId: string, far: number, side = 0) =>
    shots.insert({
      ...{ id, targetShipId, shipId: "enemy", mountId: "pod", sequence: 1n },
      ...{
        systemId: "home",
        x: x + side,
        y: y + far,
        vx: 0,
        vy: 50,
        payload: "he",
      },
    });
  setShipDefense(ctx, { shipId, enabled: true });
  missile("at-friend", target.shipId, 60);
  stepShipDefense(ctx);
  expect(left()).toEqual(["at-friend"]);
  ctx.db.skillPact = rows("key");
  ctx.db.skillPact.insert({
    ...{ key: "u", kind: "umbrella", shipId, otherShipId: target.shipId },
  });
  // Too far apart: the friend is on their own.
  target.y = 310;
  advance();
  stepShipDefense(ctx);
  expect(left()).toEqual(["at-friend"]);
  target.y = 110;
  missile("at-us", shipId, 70, 40);
  advance();
  stepShipDefense(ctx);
  expect(left()).toEqual(["at-friend"]);
  advance(5_000_000n);
  stepShipDefense(ctx);
  expect([ownShipDefense(ctx)[0].status, left()]).toEqual(["Intercepting", []]);
});

test("Overcharge: guns fire twice as fast at full heat, missiles do not, and then nothing fires", () => {
  const { ctx, advance } = lockFixture(),
    over = rows("shipId");
  ctx.db.gunOvercharge = over;
  const gun = () => ctx.db.shipWeaponCycle.key.find(shipId + "/guns"),
    pause = () => {
      const before = ctx.timestamp.microsSinceUnixEpoch;
      fire(ctx, { ...cmd, mountId: "guns", operationId: "o" + before });
      return Number(gun().nextFireMicros - before);
    },
    normal = pause(),
    heat = gun().heatJ;
  advance(60_000_000n);
  over.insert({ shipId, phase: "fast", untilMicros: 1n << 60n });
  expect(pause()).toBeCloseTo(normal / 2, -1);
  expect(gun().heatJ).toBeCloseTo(heat, 5);
  advance(60_000_000n);
  over.insert({ shipId, phase: "locked", untilMicros: 1n << 60n });
  expect(pause).toThrow(/Guns are locked/);
  expect(() => launch(ctx, guided)).toThrow();
  const [shown] = ownShipWeapons(ctx).filter((w) => w.mountId === "guns");
  expect(shown.nextFireMicros).toBe(1n << 60n);
});

test("local target intel is tiered, scoped by receiver cone and withdrawn on power or ownership loss", () => {
  for (const [id, tier] of [
    ["fed.s.wren", 1],
    ["fed.l.bastion", 2],
  ] as const) {
    const { ctx, power } = fixture(prefabById(id)!);
    const local = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
    ctx.contacts = [
      local,
      { ...local, shipId: "target", y: 95 },
      { ...local, shipId: "behind", y: -95 },
      { ...local, shipId: "off", y: 450 },
    ];
    ctx.db.bodies = [{ ...local, bodyId: "planet", y: 180 }];
    ctx.db.shieldSector.insert({
      key: "a",
      shipId: "target",
      powered: true,
      chargeHp: 19,
      capacityHp: 50,
    });
    const data = ownTargetIntel(ctx);
    expect(data.map((row) => row.key)).toEqual([
      "space:ship:target",
      "space:body:planet",
    ]);
    expect(data[0]).toMatchObject({
      tier,
      condition: tier === 1 ? "" : "Intact",
      shieldPercent: tier === 1 ? -1 : 38,
      hullPercent: tier === 1 ? -1 : 100,
    });
    ctx.sender = "guest";
    expect(ownTargetIntel(ctx)).toEqual([]);
    ctx.sender = "owner";
    power.corePowered = false;
    expect(ownTargetIntel(ctx)).toEqual([]);
  }
});
test.each(["star", "planet", "moon"])(
  "%s is never a gun or missile blocker",
  (kind) => {
    const { ctx, source, advance } = lockFixture();
    ctx.contacts = [source];
    ctx.db.contacts = [source];
    ctx.db.systemBody = { id: { find: () => ({ radius: 18, kind }) } };
    ctx.db.bodies = [{ bodyId: "scenery", systemId: "home", x: 0, y: 24 }];
    fireShipMountAt(ctx, { ...cmd, mountId: "guns", localHeading: 0 });
    expect(ctx.db.shipMountTrace.key.find(shipId + "/guns").hit).toBe(false);
    launchShipMissile(ctx, rocket);
    for (let i = 0; i < 15; i++) {
      advance(50000n);
      stepMissileFlights(ctx);
    }
    expect(ctx.db.shipMissileFlight.count()).toBe(8n);
    expect(ctx.db.shipOrdnanceImpact.count()).toBe(0n);
  },
);

// A frigate with two fixed rail mounts, a capacitor.lg bank, and a hostile hull on the port bore.
function railFixture(capEnergyJ = 12_600_000) {
  const prefab = prefabById("fed.l.bastion")!;
  const f = fixture(prefab);
  const rails = readShipArmament(f.ctx, shipId)!.arcs.filter((a) =>
    a.component.startsWith("railgun."),
  );
  const rail = rails[0]!;
  const local = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  f.ctx.contacts = f.ctx.db.contacts = [local];
  f.ctx.db.shipPowerDevice.insert({
    id: "cap",
    shipId,
    mountId: "mount:capacitor",
    definition: "c/capacitor.lg@1",
    energyJ: capEnergyJ,
    running: false,
    issuedMicros: 0n,
  });
  for (const r of rails) {
    f.ctx.db.shipPowerDevice.insert({
      id: "dev-" + r.mount,
      shipId,
      mountId: "mount:" + r.mount,
      definition: "c/" + r.component + "@1",
      energyJ: 0,
      running: false,
      issuedMicros: 0n,
    });
  }
  const setCap = (energyJ: number) => {
    const cap = f.ctx.db.shipPowerDevice.id.find("cap");
    f.ctx.db.shipPowerDevice.id.update({ ...cap, energyJ });
  };
  const capJ = () => f.ctx.db.shipPowerDevice.id.find("cap").energyJ;
  let n = 0;
  const pull = (operationId = "rail-" + ++n, mountId = rail.mount) =>
    fireShipMountAt(f.ctx, {
      shipId,
      mountId,
      operationId,
      localHeading: rail.boresightRad,
    });
  const hold = (mountId = rail.mount, heading = rail.boresightRad) =>
    shipChargeTrigger(f.ctx, {
      shipId,
      mountId,
      action: "hold",
      operationId: "",
      localHeading: heading,
      aimM: 0,
    });
  // This fixture advances in 100 ms increments. The real 50 ms power step is tested in ship-power.test.ts.
  const step = (ms: number, keepHeld = true) => {
    for (let t = 0; t < ms; t += 100) {
      f.advance(100_000n);
      if (keepHeld && t % 200 === 0) hold("");
      for (const row of [...f.ctx.db.shipRailCharge.by_ship.filter(shipId)]) {
        if (!row.active || !row.requiredJ || row.fundedJ >= row.requiredJ)
          continue;
        if (f.ctx.timestamp.microsSinceUnixEpoch >= row.expiresMicros) continue;
        const rateW =
          row.requiredJ /
          Math.max(0.05, Number(row.readyMicros - row.startedMicros) / 1e6);
        const want = Math.min(row.requiredJ - row.fundedJ, rateW * 0.1);
        // The real power solver isolates switched-off stores before dispensing energy.
        if (f.ctx.db.shipDeviceSwitch.deviceId.find("cap")?.enabled === false)
          continue;
        const give = Math.min(capJ(), want);
        if (give > 0) {
          setCap(capJ() - give);
          f.ctx.db.shipRailCharge.key.update({
            ...row,
            fundedJ: Math.min(row.requiredJ, row.fundedJ + give),
          });
        }
      }
      stepRailCharges(f.ctx);
    }
  };
  const key = shipId + "/" + rail.mount;
  const spent = () =>
    [...f.ctx.db.shipReserve.iter()].reduce(
      (sum: number, r: any) => sum + Number(r.spentGrams),
      0,
    );
  return { ...f, rail, rails, pull, hold, step, key, spent, setCap, capJ };
}

test("a railgun drains connected capacitors progressively over 2.4 s, fires once on release without double billing, and leaks no bank fields publicly", () => {
  const { ctx, rail, step, key, spent, events, capJ } = railFixture();
  const startCap = capJ();
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "begin",
    operationId: "begin",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  expect(events.size).toBe(0);
  expect(spent()).toBe(0);
  ctx.contacts = [{ shipId }];
  const [charge] = visibleShipRailCharges({ ...ctx, sender: "observer" });
  expect(charge).toMatchObject({ key, sequence: 1n });
  expect(charge).not.toHaveProperty("recentRequests");
  expect(charge).not.toHaveProperty("pilotId");
  expect(charge).not.toHaveProperty("fundedJ");
  expect(charge).not.toHaveProperty("requiredJ");
  expect(charge).not.toHaveProperty("deviceId");
  expect(charge.readyMicros - charge.startedMicros).toBe(2_400_000n);
  expect(
    visibleShipRailCharges({ ...ctx, contacts: [], sender: "observer" }),
  ).toEqual([]);
  ctx.contacts = ctx.db.contacts;
  // Private readiness view reflects committed energy immediately (12.6 MJ - 2.4 MJ = 10.2 MJ) and excludes non-crew.
  expect(ownShipWeapons({ ...ctx, sender: "guest" })).toEqual([]);
  const own = ownShipWeapons(ctx).find((w) => w.mountId === rail.mount)!;
  expect(own).toMatchObject({
    switchedOn: true,
    mountOnline: true,
    energyBudgetId: "cap:mount:capacitor",
    energyBudgetAvailableJ: 10_200_000,
    shotEnergyNeededJ: 0,
    chargeMs: 2400,
    chargeFunded: false,
  });
  // Mid-charge: capacitor progressively drained, release before full cancels (never fires early).
  step(1200, true);
  expect(capJ()).toBeCloseTo(startCap - 1_200_000, 0);
  // Replayed start is a safe no-op.
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "begin",
    operationId: "begin",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  step(1200, true);
  expect(capJ()).toBeCloseTo(startCap - 2_400_000, 0);
  // Primed hold draws zero additional capacitor energy and never auto-fires.
  step(600, true);
  expect(capJ()).toBeCloseTo(startCap - 2_400_000, 0);
  expect(events.size).toBe(0);
  expect(
    ownShipWeapons(ctx).find((w) => w.mountId === rail.mount)!.chargeFunded,
  ).toBe(true);
  // Deliberate release discharges at release aim without draining capacitor again.
  const releaseHeading = rail.boresightRad + 0.04;
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "release",
    operationId: "fire",
    localHeading: releaseHeading,
    aimM: 0,
  });
  expect(events.get(key).sequence).toBe(1n);
  expect(ctx.db.shipMountTrace.key.find(key).localHeading).toBeCloseTo(
    releaseHeading,
  );
  expect(spent()).toBe(6000);
  expect(capJ()).toBeCloseTo(startCap - 2_400_000, 0);
  expect(visibleShipRailCharges(ctx)).toEqual([]);
  // Late replays of either command cannot charge or fire again.
  step(9000, false);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "begin",
    operationId: "begin",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "release",
    operationId: "fire",
    localHeading: releaseHeading,
    aimM: 0,
  });
  expect(visibleShipRailCharges(ctx)).toEqual([]);
  expect(events.get(key).sequence).toBe(1n);
});

test("railgun refuses to start without enough capacitor energy and allows next wind-up during final cooldown", () => {
  const { ctx, rail, step, key, events, setCap } = railFixture(1_500_000);
  expect(() =>
    shipChargeTrigger(ctx, {
      shipId,
      mountId: rail.mount,
      action: "begin",
      operationId: "short",
      localHeading: rail.boresightRad,
      aimM: 0,
    }),
  ).toThrow(/Not enough capacitor energy/);
  expect(visibleShipRailCharges(ctx)).toEqual([]);
  setCap(12_600_000);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "begin",
    operationId: "s1-b",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  step(2400, true);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "release",
    operationId: "s1-r",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  expect(events.get(key).sequence).toBe(1n);
  step(7500, false);
  expect(() =>
    shipChargeTrigger(ctx, {
      shipId,
      mountId: rail.mount,
      action: "begin",
      operationId: "s2-early",
      localHeading: rail.boresightRad,
      aimM: 0,
    }),
  ).toThrow(/cooling down/);
  step(100, false);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "begin",
    operationId: "s2-b",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  expect(visibleShipRailCharges(ctx)).toHaveLength(1);
  step(2400, true);
  shipChargeTrigger(ctx, {
    shipId,
    mountId: rail.mount,
    action: "release",
    operationId: "s2-r",
    localHeading: rail.boresightRad,
    aimM: 0,
  });
  expect(events.get(key).sequence).toBe(2n);
});

test("a held charge cancels safely with no involuntary fire and no energy refund on cancel, heartbeat timeout, power/computer loss, capacitor switch-off, cruise, or helm loss", () => {
  for (const interrupt of [
    // Explicit cancel (blur / UI capture / ESC) even when 100% funded.
    (f: ReturnType<typeof railFixture>) =>
      shipChargeTrigger(f.ctx, {
        shipId,
        mountId: "",
        action: "cancel",
        operationId: "",
        localHeading: 0,
        aimM: 0,
      }),
    // Heartbeat expiry (disconnect / stalled client).
    (f: ReturnType<typeof railFixture>) => f.step(1200, false),
    // Mount power loss.
    (f: ReturnType<typeof railFixture>) => {
      const supply = JSON.parse(f.power.supplyJson);
      supply["mount:" + f.rail.mount] = 0;
      f.power.supplyJson = JSON.stringify(supply);
      f.step(400, true);
      supply["mount:" + f.rail.mount] = 1;
      f.power.supplyJson = JSON.stringify(supply);
    },
    // Computer core offline.
    (f: ReturnType<typeof railFixture>) => {
      f.power.corePowered = false;
      f.step(400, true);
      f.power.corePowered = true;
    },
    // Cruise / sprint activation.
    (f: ReturnType<typeof railFixture>) => {
      const find = f.ctx.db.input.characterId.find;
      f.ctx.db.input.characterId.find = () => ({ ...find(), sprint: true });
      f.step(400, true);
      f.ctx.db.input.characterId.find = find;
    },
    // Helm authority loss (hold rejected while unseated; stepRailCharges cancels cleanly).
    (f: ReturnType<typeof railFixture>) => {
      f.seat.occupantId = "";
      expect(() => f.hold("")).toThrow(/Sit down to use the guns/);
      f.step(400, false);
      f.seat.occupantId = f.actor.id;
    },
  ]) {
    const f = railFixture(12_600_000);
    shipChargeTrigger(f.ctx, {
      shipId,
      mountId: f.rail.mount,
      action: "begin",
      operationId: "int-b1",
      localHeading: f.rail.boresightRad,
      aimM: 0,
    });
    f.step(2400, true);
    const capAfterCharge = f.capJ();
    expect(capAfterCharge).toBeCloseTo(12_600_000 - 2_400_000, 0);
    interrupt(f);
    expect(visibleShipRailCharges(f.ctx)).toEqual([]);
    expect(f.events.size).toBe(0);
    expect(f.spent()).toBe(0);
    // No free energy refunded on cancel!
    expect(f.capJ()).toBeCloseTo(capAfterCharge, 0);
    // Next begin starts fresh rather than discharging.
    shipChargeTrigger(f.ctx, {
      shipId,
      mountId: f.rail.mount,
      action: "begin",
      operationId: "int-b2",
      localHeading: f.rail.boresightRad,
      aimM: 0,
    });
    expect(f.events.size).toBe(0);
    expect(visibleShipRailCharges(f.ctx)).toHaveLength(1);
  }

  // Capacitor switched off mid-charge cancels safely with no involuntary fire and no energy refund.
  const capOff = railFixture(12_600_000);
  shipChargeTrigger(capOff.ctx, {
    shipId,
    mountId: capOff.rail.mount,
    action: "begin",
    operationId: "cap-off-b1",
    localHeading: capOff.rail.boresightRad,
    aimM: 0,
  });
  capOff.step(1200, true);
  const capMid = capOff.capJ();
  expect(capMid).toBeCloseTo(12_600_000 - 1_200_000, 0);
  capOff.ctx.db.shipDeviceSwitch.insert({
    deviceId: "cap",
    shipId,
    enabled: false,
    revision: 1n,
  });
  capOff.step(400, true);
  expect(visibleShipRailCharges(capOff.ctx)).toEqual([]);
  expect(capOff.events.size).toBe(0);
  expect(capOff.spent()).toBe(0);
  expect(capOff.capJ()).toBeCloseTo(capMid, 0);
});

test("shipFireGroup onboard computer enforces Together partial-bank non-overcommit, Alternate banks + altBanksMask + aimValid, Round robin + rrLastGroupsMask, mixed groups, and non-throwing invalid release cancel", () => {
  // 1. Together with partial capacitor (3.0 MJ for two 2.4 MJ Bastion railguns): only 1st railgun starts, zero overcommit.
  const partial = railFixture(3_000_000);
  const bothMembers = JSON.stringify(
    partial.rails.map((r) => ({
      mountId: r.mount,
      localHeading: r.boresightRad,
      aimValid: true,
    })),
  );
  shipFireGroup(partial.ctx, {
    shipId,
    group: 1,
    mode: "together",
    membersJson: bothMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "g-partial-1",
  });
  const activePartial = visibleShipRailCharges(partial.ctx);
  expect(activePartial).toHaveLength(1);
  expect(activePartial[0]!.mountId).toBe(partial.rails[0]!.mount);
  // Second railgun sees only 600 kJ left -> not funded.
  const w2 = ownShipWeapons(partial.ctx).find(
    (w) => w.mountId === partial.rails[1]!.mount,
  )!;
  expect(w2.energyBudgetAvailableJ).toBe(600_000);
  expect(w2.shotEnergyNeededJ).toBe(2_400_000);
  expect(w2.powered).toBe(false);

  // Invalid release aim (outside firing arc or aimValid: false) cancels cleanly without throwing/rolling back.
  partial.step(2400, true);
  shipFireGroup(partial.ctx, {
    shipId,
    group: 1,
    mode: "together",
    membersJson: JSON.stringify(
      partial.rails.map((r) => ({
        mountId: r.mount,
        localHeading: 0,
        aimValid: false,
      })),
    ),
    action: "release",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "g-partial-rel-invalid",
  });
  expect(partial.events.size).toBe(0);
  expect(visibleShipRailCharges(partial.ctx)).toEqual([]);
  expect(partial.capJ()).toBeCloseTo(600_000, 0);

  // 2. Alternate mode on Bastion railguns: rotates even/odd banks and updates altBanksMask.
  const alt = railFixture(12_600_000);
  const altMembers = JSON.stringify(
    alt.rails.map((r) => ({
      mountId: r.mount,
      localHeading: r.boresightRad,
      aimValid: true,
    })),
  );
  expect(ownShipWeapons(alt.ctx)[0]!.altBanksMask).toBe(0);
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: altMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "alt-1",
  });
  expect(visibleShipRailCharges(alt.ctx).map((c) => c.mountId)).toEqual([
    alt.rails[0]!.mount,
  ]);
  expect(ownShipWeapons(alt.ctx)[0]!.altBanksMask).toBe(1);
  // Replaying the same operationId is a safe no-op and never flips altBanksMask twice.
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: altMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "alt-1",
  });
  expect(ownShipWeapons(alt.ctx)[0]!.altBanksMask).toBe(1);
  // Hold refreshes lease without starting bank 1 or auto-firing bank 0.
  alt.step(2400, true);
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: altMembers,
    action: "release",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "alt-1-rel",
  });
  expect(alt.events.get(shipId + "/" + alt.rails[0]!.mount).sequence).toBe(1n);
  expect(alt.events.get(shipId + "/" + alt.rails[1]!.mount)).toBeUndefined();
  // Next press selects odd bank (rail[1]) and flips altBanksMask back to 0.
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: altMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "alt-2",
  });
  expect(visibleShipRailCharges(alt.ctx).map((c) => c.mountId)).toEqual([
    alt.rails[1]!.mount,
  ]);
  expect(ownShipWeapons(alt.ctx)[0]!.altBanksMask).toBe(0);
  // Cancel odd bank and test aimValid: false on bank 0 — falls through to bank 1 without shifting parity.
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: altMembers,
    action: "cancel",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "",
  });
  shipFireGroup(alt.ctx, {
    shipId,
    group: 1,
    mode: "alternate",
    membersJson: JSON.stringify([
      {
        mountId: alt.rails[0]!.mount,
        localHeading: alt.rails[0]!.boresightRad,
        aimValid: false,
      },
      {
        mountId: alt.rails[1]!.mount,
        localHeading: alt.rails[1]!.boresightRad,
        aimValid: true,
      },
    ]),
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "alt-3-aiminvalid",
  });
  expect(visibleShipRailCharges(alt.ctx).map((c) => c.mountId)).toEqual([
    alt.rails[1]!.mount,
  ]);
  expect(ownShipWeapons(alt.ctx)[0]!.altBanksMask).toBe(0);

  // 3. Round robin & mixed group on Crest (instant turret + hold-to-charge laser + instant pd) + switched-off exclusion.
  const crest = fixture(prefabById("fed.m.crest")!);
  crest.ctx.db.shipPowerDevice.insert({
    id: "bat",
    shipId,
    mountId: "mount:battery",
    definition: "c/battery.md@1",
    energyJ: 216_000_000,
    running: false,
    issuedMicros: 0n,
  });
  crest.ctx.db.shipPowerDevice.insert({
    id: "laser-dev",
    shipId,
    mountId: "mount:laser",
    definition: "c/laser-cannon.md@1",
    energyJ: 0,
    running: false,
    issuedMicros: 0n,
  });
  crest.ctx.db.shipPowerDevice.insert({
    id: "pd-dev",
    shipId,
    mountId: "mount:pd",
    definition: "c/point-defense.sm@1",
    energyJ: 0,
    running: false,
    issuedMicros: 0n,
  });
  // Switch off `pd`: excluded from readiness and never fired.
  crest.ctx.db.shipDeviceSwitch.insert({
    deviceId: "pd-dev",
    shipId,
    enabled: false,
    revision: 1n,
  });
  const supply = JSON.parse(crest.power.supplyJson);
  supply["mount:pd"] = 0;
  crest.power.supplyJson = JSON.stringify(supply);
  const pdStatus = ownShipWeapons(crest.ctx).find((w) => w.mountId === "pd")!;
  expect(pdStatus.switchedOn).toBe(false);
  expect(pdStatus.mountOnline).toBe(false);

  const mixedMembers = JSON.stringify([
    { mountId: "turret", localHeading: 0, aimValid: true },
    { mountId: "laser", localHeading: 0, aimValid: true },
    { mountId: "pd", localHeading: 0, aimValid: true },
  ]);
  // Together on mixed group: turret fires immediately, laser starts charging, switched-off pd is skipped.
  shipFireGroup(crest.ctx, {
    shipId,
    group: 2,
    mode: "together",
    membersJson: mixedMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "mix-1",
  });
  expect(crest.events.get(shipId + "/turret").sequence).toBe(1n);
  expect(crest.events.get(shipId + "/pd")).toBeUndefined();
  expect(crest.ctx.db.shipRailCharge.key.find(shipId + "/laser").active).toBe(
    true,
  );
  // Held tick after turret cooldown fires turret again while refreshing laser lease (laser does NOT auto-fire).
  crest.advance(500_000n);
  shipFireGroup(crest.ctx, {
    shipId,
    group: 2,
    mode: "together",
    membersJson: mixedMembers,
    action: "hold",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "",
  });
  expect(crest.events.get(shipId + "/turret").sequence).toBe(2n);
  expect(crest.events.get(shipId + "/laser")).toBeUndefined();
  // Round robin exposes rrLastGroupsMask on group 3, rotates to hold-to-charge laser on next press, and skips switched-off pd.
  crest.advance(600_000n);
  shipFireGroup(crest.ctx, {
    shipId,
    group: 3,
    mode: "round_robin",
    membersJson: mixedMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "rr-1",
  });
  const turretW = ownShipWeapons(crest.ctx).find(
    (w) => w.mountId === "turret",
  )!;
  expect(turretW.rrLastGroupsMask & (1 << 2)).toBe(1 << 2);
  // Cancel group 2's active laser charge so group 3 round-robin can rotate onto laser next.
  shipFireGroup(crest.ctx, {
    shipId,
    group: 2,
    mode: "together",
    membersJson: mixedMembers,
    action: "cancel",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "",
  });
  crest.advance(600_000n);
  shipFireGroup(crest.ctx, {
    shipId,
    group: 3,
    mode: "round_robin",
    membersJson: mixedMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "rr-2",
  });
  const laserW = ownShipWeapons(crest.ctx).find((w) => w.mountId === "laser")!;
  expect(laserW.rrLastGroupsMask & (1 << 2)).toBe(1 << 2);
  expect(crest.ctx.db.shipRailCharge.key.find(shipId + "/laser").active).toBe(
    true,
  );
  // Next press in round robin skips switched-off pd and wraps cleanly back to turret.
  crest.advance(600_000n);
  const turretBeforeWrap = crest.events.get(shipId + "/turret").sequence;
  shipFireGroup(crest.ctx, {
    shipId,
    group: 3,
    mode: "round_robin",
    membersJson: mixedMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "rr-3",
  });
  expect(crest.events.get(shipId + "/turret").sequence).toBe(
    turretBeforeWrap + 1n,
  );
  expect(crest.events.get(shipId + "/pd")).toBeUndefined();
  // Replaying rr-3 with the same operationId is a safe no-op.
  shipFireGroup(crest.ctx, {
    shipId,
    group: 3,
    mode: "round_robin",
    membersJson: mixedMembers,
    action: "begin",
    variant: "standard",
    payload: "he",
    targetShipId: "",
    operationId: "rr-3",
  });
  expect(crest.events.get(shipId + "/turret").sequence).toBe(
    turretBeforeWrap + 1n,
  );
});

test("unbanked railgun refit reports cap:none and refuses charging while disjoint cap/grid prevents double-counting", () => {
  // Refit railgun.md onto unbanked fed.m.crest (no capacitor installed).
  const crest = prefabById("fed.m.crest")!;
  const unbankedDoc = {
    ...crest,
    mounts: crest.mounts.map((m) =>
      m.id === "laser" ? { ...m, component: "railgun.md" } : m,
    ),
  };
  const f = fixture(unbankedDoc);
  f.ctx.db.shipPowerDevice.insert({
    id: "bat",
    shipId,
    mountId: "mount:battery",
    definition: "c/battery.md@1",
    energyJ: 216_000_000,
    running: false,
    issuedMicros: 0n,
  });
  const w = ownShipWeapons(f.ctx).find((r) => r.mountId === "laser")!;
  expect(w.energyBudgetId).toBe("cap:none");
  expect(w.energyBudgetAvailableJ).toBe(0);
  expect(w.shotEnergyNeededJ).toBe(900_000);
  expect(w.powered).toBe(false);
  expect(() =>
    shipChargeTrigger(f.ctx, {
      shipId,
      mountId: "laser",
      action: "begin",
      operationId: "unbanked-rail",
      localHeading: 0,
      aimM: 0,
    }),
  ).toThrow(/No capacitor connected/);

  // Mixed railgun + laser on the SAME power island (Bastion with one rail replaced by laser-cannon.lg):
  // cap: and grid: budgets must be strictly disjoint (zero double-counting of capacitor joules).
  const bastion = prefabById("fed.l.bastion")!;
  const hybridDoc = {
    ...bastion,
    mounts: bastion.mounts.map((m) =>
      m.id === "rail-p" ? { ...m, component: "laser-cannon.lg" } : m,
    ),
  };
  const h = fixture(hybridDoc);
  h.ctx.db.shipPowerDevice.insert({
    id: "cap",
    shipId,
    mountId: "mount:capacitor",
    definition: "c/capacitor.lg@1",
    energyJ: 2_400_000,
    running: false,
    issuedMicros: 0n,
  });
  h.ctx.db.shipPowerDevice.insert({
    id: "bat",
    shipId,
    mountId: "mount:battery",
    definition: "c/battery.lg@1",
    energyJ: 1_000_000,
    running: false,
    issuedMicros: 0n,
  });
  const railRow = ownShipWeapons(h.ctx).find((r) => r.mountId === "rail-s")!;
  const laserRow = ownShipWeapons(h.ctx).find((r) => r.mountId === "rail-p")!;
  expect(railRow.energyBudgetId).toBe("cap:mount:capacitor");
  expect(railRow.energyBudgetAvailableJ).toBe(2_400_000);
  expect(laserRow.energyBudgetId).toBe("grid:mount:battery");
  // Laser budget is strictly battery-deliverable (800 kW * 0.9 s = 720 kJ), NOT 2.4 MJ + 720 kJ!
  expect(laserRow.energyBudgetAvailableJ).toBeLessThanOrEqual(720_000);
  expect(laserRow.energyBudgetAvailableJ).toBeGreaterThanOrEqual(320_000);
});

test("rotary bursts absorb network jitter without exceeding their sustained rate", () => {
  const f = fixture(prefabById("rj.l.maw")!);
  const { ctx, advance, events } = f;
  const arc = readShipArmament(ctx, shipId)!.arcs.find((a) =>
    a.component.startsWith("point-defense."),
  )!;
  ctx.contacts = ctx.db.contacts;
  let n = 0;
  const pull = () =>
    fireShipMountAt(ctx, {
      shipId,
      mountId: arc.mount,
      operationId: "pd-" + ++n,
      localHeading: arc.boresightRad,
    });
  pull();
  advance(130_000n);
  expect(pull).toThrow(/cooling down/);
  advance(10_000n);
  pull();
  // An early burst borrows from the next deadline.
  advance(150_000n);
  expect(pull).toThrow(/cooling down/);
  // Hammering the trigger for two seconds gains only the one grace burst.
  for (let t = 0; t < 2000; t += 10) {
    advance(10_000n);
    try {
      pull();
    } catch {}
  }
  const shots = Number(events.get(shipId + "/" + arc.mount).sequence);
  expect(shots).toBeLessThanOrEqual(13);
  expect(shots).toBeGreaterThanOrEqual(11);
  const [reserve] = [...ctx.db.shipReserve.iter()];
  expect(Number(reserve.spentGrams)).toBe(shots * 6 * 120);
});

test("side guns fire from the side of a hull: one shot from each barrel, and only away from the ship", () => {
  const base = prefabById("rj.m.marauder-plan")!;
  const side = (id: string, component: string, x: number) => ({
    id,
    component,
    attach: "face" as const,
    at: [x, -6] as [number, number],
    normal: "starboard" as const,
  });
  const { ctx } = fixture({
    ...base,
    mounts: [
      ...base.mounts,
      side("cannon", "side-cannon.lg", 11.5),
      side("tube", "torpedo-launcher.md", 15),
      {
        id: "torpedoes",
        component: "magazine.torpedo.lg",
        attach: "interior",
        at: [0, 0],
      },
      {
        id: "shells",
        component: "magazine.ballistic.lg",
        attach: "interior",
        at: [0, 3],
      },
    ],
  });
  const starboard = -Math.PI / 2;
  for (const mountId of ["cannon", "tube"])
    expect(() =>
      fireShipMountAt(ctx, { ...cmd, mountId, localHeading: 0 }),
    ).toThrow(/arc/i);
  fireShipMountAt(ctx, { ...cmd, mountId: "cannon", localHeading: starboard });
  const spent = () =>
    [...ctx.db.shipReserve.values.values()].map((r: any) => r.spentGrams);
  expect(spent()).toEqual([7500n]);
  fireShipMountAt(ctx, { ...cmd, mountId: "tube", localHeading: starboard });
  expect(spent()).toEqual([7500n, 600000n]);
  stepMissileFlights(ctx);
  const [torpedo] = [...ctx.db.shipMissileFlight.values.values()] as any[];
  expect(torpedo).toMatchObject({ mountId: "tube", damage: 1400 });
  expect(torpedo.vx).toBeGreaterThan(0);
});

test("point defense warns clearly when no single magazine can supply a full 6-round burst (#439)", () => {
  const baseCrest = prefabById("fed.m.crest")!;
  // Keep `pd` as the defense turret so both manual fire and setShipDefense test the 6-round PDC burst.
  const crest = {
    ...baseCrest,
    mounts: baseCrest.mounts.filter(
      (m) =>
        m.id === "pd" ||
        (!m.component.startsWith("autocannon") &&
          !m.component.startsWith("laser")),
    ),
  };
  const { ctx } = fixture(crest);
  const rig = readShipArmament(ctx, shipId)!;
  const pdCmd = { ...cmd, mountId: "pd" };
  const readPdc = () => ownShipWeapons(ctx).find((w) => w.mountId === "pd")!;
  const ammoId = rig.installed("pd")!.weapon!.ammoType!;
  const ammo = rig.definitions.ammoTypes.find((a) => a.id === ammoId)!;
  const roundGrams = BigInt(Math.round(ammo.massKgPerRound * 1000));
  const mags = rig.mounts.filter((m) =>
    rig.installed(m.id)?.magazine?.ammoTypes.includes(ammo.id),
  );
  expect(mags.length).toBeGreaterThanOrEqual(1);
  // Drain every compatible magazine except the first (leave 5 rounds in mags[0]).
  for (let i = 0; i < mags.length; i++) {
    const cap = BigInt(
      Math.floor(1000 * rig.installed(mags[i].id)!.magazine!.capacityKg),
    );
    ctx.db.shipReserve.insert({
      key: `${shipId}/${mags[i].id}`,
      spentGrams: i === 0 ? cap - 5n * roundGrams : cap,
    });
  }
  const key = `${shipId}/${mags[0].id}`;
  const magCap = BigInt(
    Math.floor(1000 * rig.installed(mags[0].id)!.magazine!.capacityKg),
  );

  // 1. Depleted single magazine with 5 rounds left (< 6-round burst): clear reload refusal.
  expect(readPdc()).toMatchObject({
    roundsPerShot: 6,
    ammoLeft: 5,
  });
  expect(() => fire(ctx, { ...pdCmd, operationId: "pdc-5" })).toThrow(
    /Reloading: 5 of 6 rounds/,
  );
  expect(() => setShipDefense(ctx, { shipId, enabled: true })).toThrow(
    /Reloading: 5 of 6 rounds/,
  );

  // 2. Empty (0 rounds): says so.
  ctx.db.shipReserve.key.update({ key, spentGrams: magCap });
  expect(readPdc()).toMatchObject({ ammoLeft: 0 });
  expect(() => fire(ctx, { ...pdCmd, operationId: "pdc-0" })).toThrow(
    /^No 20 mm point defence rounds left$/,
  );

  // 3. Reloaded (>= 6 rounds in one feed): fires full 6-round burst.
  ctx.db.shipReserve.key.update({
    key,
    spentGrams: magCap - 6n * roundGrams,
  });
  expect(readPdc()).toMatchObject({ ammoLeft: 6 });
  fire(ctx, { ...pdCmd, operationId: "pdc-6" });
  expect(readPdc()).toMatchObject({ ammoLeft: 0 });
});

test("fragmented PDC reserves across two magazines warn instead of claiming magazine unavailable (#439)", () => {
  const crest = prefabById("fed.m.crest")!;
  const magProto = crest.mounts.find((m) =>
    m.component.startsWith("magazine."),
  )!;
  const twoMagDoc = {
    ...crest,
    mounts: [
      ...crest.mounts,
      {
        id: "mag-b",
        component: magProto.component,
        attach: "interior" as const,
        at: [0, 0] as [number, number],
      },
    ],
  };
  const { ctx } = fixture(twoMagDoc);
  const rig = readShipArmament(ctx, shipId)!;
  const pdCmd = { ...cmd, mountId: "pd" };
  const readPdc = () => ownShipWeapons(ctx).find((w) => w.mountId === "pd")!;
  const ammoId = rig.installed("pd")!.weapon!.ammoType!;
  const ammo = rig.definitions.ammoTypes.find((a) => a.id === ammoId)!;
  const roundGrams = BigInt(Math.round(ammo.massKgPerRound * 1000));
  const mags = rig.mounts.filter((m) =>
    rig.installed(m.id)?.magazine?.ammoTypes.includes(ammo.id),
  );
  expect(mags.length).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < mags.length; i++) {
    const cap = BigInt(
      Math.floor(1000 * rig.installed(mags[i].id)!.magazine!.capacityKg),
    );
    ctx.db.shipReserve.insert({
      key: `${shipId}/${mags[i].id}`,
      spentGrams: i < 2 ? cap - 3n * roundGrams : cap,
    });
  }
  // 3 + 3 = 6 pooled rounds, but neither magazine holds 6 in one feed.
  expect(readPdc()).toMatchObject({
    roundsPerShot: 6,
    ammoLeft: 6,
  });
  expect(() => fire(ctx, { ...pdCmd, operationId: "pdc-split" })).toThrow(
    /Reloading: 3 of 6 rounds/,
  );
  // Topping up one magazine to 6 rounds clears the warning and lets the burst fire.
  const firstCap = BigInt(
    Math.floor(1000 * rig.installed(mags[0].id)!.magazine!.capacityKg),
  );
  ctx.db.shipReserve.key.update({
    key: `${shipId}/${mags[0].id}`,
    spentGrams: firstCap - 6n * roundGrams,
  });
  expect(readPdc()).toMatchObject({ ammoLeft: 9 });
  fire(ctx, { ...pdCmd, operationId: "pdc-topup" });
  expect(readPdc()).toMatchObject({ ammoLeft: 3 });
});

test("wreck fire breaks only an exposed fitting without restarting combat or awarding a kill", () => {
  const { ctx, db } = platformFixture();
  const reactor = prefabById("fed.s.sentinel")!.mounts.find((m) =>
    m.component.startsWith("reactor."),
  )!;
  const core = {
    id: shipId + "|mount:" + reactor.id,
    shipId,
    objectId: "mount:" + reactor.id,
    hp: 0,
    state: "destroyed",
  };
  db.shipComponentDamage.insert(core);
  const hit = applyShipStrike(
    ctx,
    "near",
    shipId,
    [0, 0],
    1e6,
    "kinetic",
    "wreck",
  );
  expect(hit).toMatchObject({ wreck: true, damage: expect.any(Number) });
  const lost = db.shipComponentDamage.by_ship.filter(shipId);
  expect(lost).toHaveLength(2);
  expect(lost[1].hp).toBe(0);
  expect(db.shipDefense.count()).toBe(0n);
  expect(
    [...db.lifecycleEvent.iter()].some((e: any) => e.objectId === shipId),
  ).toBe(false);
});

test("an aimed hit passes the rim to the selected Sentinel turret, leaving the plates and the other three intact", () => {
  const { ctx, db, guns, events, tick } = platformFixture();
  db.shipVoxelDamage = rows("id");
  db.shipWound = rows("shipId");
  const plan = prefabById("fed.s.sentinel")!;
  const turret = prefabShipObjects(plan, defaultPrefabComponentCatalog()).find(
    (o) => o.id === "mount:turret-e",
  )!;
  const at = partPoint(plan, turret);
  const hit = applyShipStrike(
    ctx,
    "near",
    shipId,
    [at[0], -4],
    1e6,
    "kinetic",
    "turret",
    [0, -1],
    at,
  );
  expect(hit).toMatchObject({ aimed: true });
  expect(db.shipVoxelDamage.count()).toBe(0n);
  expect(db.shipComponentDamage.by_ship.filter(shipId)).toMatchObject([
    { objectId: turret.id, hp: 0, state: "detached" },
  ]);
  expect(db.shipWound.shipId.find(shipId).wounds).toBe("|turret-e");
  tick();
  expect([...events.values()].some((e) => e.mountId === "turret-e")).toBe(
    false,
  );
  expect(guns).toHaveLength(4);
});

test("tearing away the plate beside a Sentinel mount takes its gun with it", () => {
  const { ctx, db } = platformFixture();
  db.shipVoxelDamage = rows("id");
  db.shipWound = rows("shipId");
  db.ship = rows("id");
  const doc = prefabById("fed.s.sentinel")!;
  const gun = prefabShipObjects(doc, defaultPrefabComponentCatalog()).find(
    (o) => o.id === "mount:turret-n",
  )!;
  const [x, y] = partPoint(doc, gun);
  const at: [number, number] = [x + (gun.max[1] - gun.min[1]) / 2 + 0.3, y];
  for (let i = 0; i < 4; i++) {
    const hit = applyShipStrike(
      ctx,
      "near",
      shipId,
      at,
      ARMOUR_HP.hull,
      "kinetic",
      "plate-" + i,
      [1, 0],
      at,
    );
    expect(hit).toMatchObject({ structural: ARMOUR_HP.hull });
    if (i < 3)
      expect(
        db.shipComponentDamage.id.find(shipId + "|" + gun.id),
      ).toBeUndefined();
  }
  expect(db.shipVoxelDamage.count()).toBe(4n);
  expect(db.shipComponentDamage.id.find(shipId + "|" + gun.id)).toMatchObject({
    hp: 0,
    state: "detached",
  });
});

test("computer loss makes the captain report unloaded guns until power returns", () => {
  const { ctx, power } = fixture();
  expect(gunsLoaded(ctx, shipId)).toBe(true);
  power.corePowered = false;
  expect(gunsLoaded(ctx, shipId)).toBe(false);
  power.corePowered = true;
  expect(gunsLoaded(ctx, shipId)).toBe(true);
});

test.each([false, true])(
  "computer loss disarms automatic defence through restart (standby %s)",
  (standby) => {
    const { ctx, power, advance, events } = fixture();
    setShipDefense(ctx, { shipId, enabled: true });
    if (standby) ctx.db.input.characterId.find = () => undefined;
    power.corePowered = false;
    advance();
    stepShipDefense(ctx);
    expect(ownShipDefense(ctx)[0]).toMatchObject({
      enabled: false,
      status: "Power offline",
    });
    expect(ctx.db.shipDefense.shipId.find(shipId)).toMatchObject({
      pilotId: "",
      connection: "",
      heading: 0,
    });
    power.corePowered = true;
    advance();
    stepShipDefense(ctx);
    expect(ownShipDefense(ctx)[0].enabled).toBe(false);
    expect(events.size).toBe(0);
  },
);

test("computer loss hides a ready missile lock immediately and drops it on the next step", () => {
  const { ctx, power, advance } = lockFixture();
  setMissileLock(ctx, designation);
  advance(800000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  power.corePowered = false;
  expect(ownMissileLock(ctx)).toEqual([]);
  advance();
  stepMissileLocks(ctx);
  power.corePowered = true;
  expect(ownMissileLock(ctx)).toEqual([]);
});

test.each([-1, 1])(
  "a turret strikes along its world bearing and spares the mirrored drone (side %s)",
  (side) => {
    const { ctx } = fixture();
    const source = ctx.db.contacts[0];
    source.heading = Math.PI / 6;
    const arc = readShipArmament(ctx, shipId)!.arcs.find(
      (a) => a.mount === cmd.mountId,
    )!;
    const [x, y] = shipToWorld(source, mountOrigin(document, arc));
    ctx.db.salvageContainer = rows("id");
    const drones = (ctx.db.shipSalvageDrone = rows("salvageId"));
    for (const dir of [-1, 1])
      drones.insert({
        salvageId: String(dir),
        shipId: "salvager",
        systemId: source.systemId,
        fromX: x,
        fromY: y,
        targetX: x + dir * 50,
        targetY: y,
        arriveMicros: 0n,
        departMicros: 2000000n,
      });
    fireShipMountAt(ctx, {
      ...cmd,
      localHeading: (-side * Math.PI) / 2 - source.heading,
    });
    expect([...drones.values.keys()]).toEqual([String(-side)]);
    expect(ownShipShots(ctx)[0].hit).toBe(true);
  },
);

test("a captain with ammunition needs a powered, undisrupted weapon", () => {
  const { ctx, power, advance } = fixture();
  const supply = JSON.parse(power.supplyJson);
  for (const id of ["turret", "guns-a", "guns-b"]) supply["mount:" + id] = 0;
  power.supplyJson = JSON.stringify(supply);
  expect(gunsLoaded(ctx, shipId)).toBe(false);
  supply["mount:turret"] = 1;
  power.supplyJson = JSON.stringify(supply);
  ctx.db.shipDisruption.insert({
    key: shipId + "|turret",
    untilMicros: ctx.timestamp.microsSinceUnixEpoch + 200000n,
  });
  expect(gunsLoaded(ctx, shipId)).toBe(false);
  advance();
  expect(gunsLoaded(ctx, shipId)).toBe(true);
});

test.each(["power", "EMP"])(
  "scanner loss (%s) stops identification and automatic defence",
  (failure) => {
    const { ctx, power, advance } = fixture();
    const sees = () => scannersSee(ctx, ctx.db.contacts[0], { x: 0, y: 80 });
    expect(sees()).toBe(true);
    if (failure === "power")
      power.supplyJson = JSON.stringify({
        ...runtime.supply,
        "mount:sensor": 0,
      });
    else
      ctx.db.shipDisruption.insert({
        key: shipId + "|sensor",
        untilMicros: ctx.timestamp.microsSinceUnixEpoch + 200000n,
      });
    expect(sees()).toBe(false);
    expect(() => setShipDefense(ctx, { shipId, enabled: true })).toThrow(
      /scanner/,
    );
    expect(gunsLoaded(ctx, shipId)).toBe(false);
    power.supplyJson = JSON.stringify(runtime.supply);
    advance();
    expect(sees()).toBe(true);
    expect(gunsLoaded(ctx, shipId)).toBe(true);
  },
);
test("a disrupted scanner drops a live seeker lock", () => {
  const { ctx, advance } = lockFixture();
  setMissileLock(ctx, designation);
  advance(800000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  ctx.db.shipDisruption.insert({
    key: shipId + "|sensor",
    untilMicros: ctx.timestamp.microsSinceUnixEpoch + 1000000n,
  });
  advance();
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)).toEqual([]);
});
