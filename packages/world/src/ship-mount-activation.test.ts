import {
  ownShipRearm,
  ownRearmStation,
  rearmShip,
  setShipAmmoTest,
} from "./ship-rearm";
import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compilePrefabShipSystems,
  type PersistedMountSlotInput,
} from "@sidereal/sim/prefab-ship-systems";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  activateShipMount,
  ownShipWeapons,
  setShipFireMode,
  visibleShipBarrels,
  readShipArmament,
  fireLockedMissile,
  setMissileLock,
  ownMissileLock,
  stepMissileLocks,
  fireShipMountAt,
  setShipDefense,
  stepShipDefense,
  ownShipDefense,
  visibleShipMountActivations,
  visibleShipMountTraces,
} from "./ship-mount-activation";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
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
vi.mock("./shared-world-views", () => ({
  visibleBodyMotion: (ctx: any) => ctx.db.bodies ?? [],
  visibleShipMotion: (ctx: any) => ctx.contacts ?? ctx.db.contacts ?? [],
}));

const shipId = "wren";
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
    [index]: { find: (key: string) => values.get(key), update: insert },
    by_due: {
      filter: () =>
        [...values.values()].filter((r) => r.dueMicros < 0xffffffffffffffffn),
    },
    by_ship: {
      filter: (id: string) =>
        [...values.values()].filter((r) => r.shipId === id),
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
  const ctx: any = {
    sender: "owner",
    pilot: actor.id,
    contacts: [],
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
    connectionId: { toHexString: () => "socket" },
    db: {
      shipDefense: rows("shipId"),
      shipMissileLock: rows("shipId"),
      shipWeaponCycle: rows("key"),
      shipWeaponCharge: rows("key"),
      shipReserve: rows("key"),
      shipAmmoTest: rows("shipId"),
      shipAmmoSpent: rows("key"),
      shipMountTrace: rows("key"),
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
      station: { shipId: { find: () => seat } },
      evaBody: { characterId: { find: () => undefined } },
      stationVisitorAdmission: { characterId: { find: () => undefined } },
      constructionFlightBinding: { shipId: { find: () => ({ shipId }) } },
      constructionInstance: {
        id: {
          find: (id: string) => ({
            id,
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
      shipSystemsState: { shipId: { find: () => system } },
      shipSystemsDirty: rows("shipId"),
      shipPowerState: { shipId: { find: () => power } },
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
  function advance(micros = 400_000n) {
    ctx.timestamp.microsSinceUnixEpoch += micros;
    power.solvedMicros += micros;
    power.tick = power.solvedMicros / 50_000n;
  }
  return { ctx, actor, seat, power, events, advance };
}

test("powered Wren accepts all three roof mounts independently and bounds replay history", () => {
  const { ctx, events, advance } = fixture();
  for (const mountId of ["turret", "guns-a", "guns-b"])
    activateShipMount(ctx, { ...cmd, mountId });
  expect(events.size).toBe(3);
  expect(() =>
    activateShipMount(ctx, { ...cmd, operationId: "early" }),
  ).toThrow(/cooling/);
  advance();
  activateShipMount(ctx, { ...cmd, operationId: "second" });
  advance();
  activateShipMount(ctx, cmd);
  expect(events.get("wren/turret").sequence).toBe(2n);
  for (let i = 3; i <= 22; i++) {
    activateShipMount(ctx, { ...cmd, operationId: String(i) });
    advance();
  }
  expect(events.get("wren/turret").recentRequests).toHaveLength(16);
  expect(events.get("wren/turret").sequence).toBe(22n);
});

test("owner alone cannot activate a mount, including after pilot authority is lost", () => {
  const { ctx, actor, seat, events } = fixture();
  expect(() => activateShipMount(ctx, { ...cmd, shipId: "other" })).toThrow(
    /pilot/,
  );
  seat.occupantId = "stranger";
  expect(() => activateShipMount(ctx, cmd)).toThrow(/pilot/);
  seat.occupantId = actor.id;
  ctx.pilot = "revoked";
  expect(() => activateShipMount(ctx, cmd)).toThrow(/pilot/);
  expect(() => fireShipMountAt(ctx, { ...cmd, localHeading: 0 })).toThrow(
    /pilot/,
  );
  ctx.pilot = actor.id;
  ctx.db.evaBody.characterId.find = () => ({});
  expect(() => activateShipMount(ctx, cmd)).toThrow(/pilot/);
  expect(events.size).toBe(0);
});

test("invalid ID, non-weapon, missing and unsocketed mounts fail closed", () => {
  const { ctx, events } = fixture();
  expect(() => activateShipMount(ctx, { ...cmd, operationId: "" })).toThrow(
    /Invalid/,
  );
  expect(() => activateShipMount(ctx, { ...cmd, mountId: "sensor" })).toThrow(
    /Incompatible/,
  );
  expect(() => activateShipMount(ctx, { ...cmd, mountId: "missing" })).toThrow(
    /Unknown/,
  );
  ctx.db.shipMountSlot.by_ship.filter = () => [
    {
      mountId: "turret",
      socketedItemId: "",
      componentDefinitionId: "",
    },
  ];
  expect(() => activateShipMount(ctx, cmd)).toThrow(/Incompatible/);
  expect(events.size).toBe(0);
});

test("fresh power, compiled availability and per-placement supply are required", () => {
  const { ctx, power, events } = fixture();
  ctx.timestamp.microsSinceUnixEpoch += 100_001n;
  expect(() => activateShipMount(ctx, cmd)).toThrow(/unavailable/);
  ctx.timestamp.microsSinceUnixEpoch = power.solvedMicros;
  power.corePowered = false;
  expect(() => activateShipMount(ctx, cmd)).toThrow(/unavailable/);
  power.corePowered = true;
  power.supplyJson = JSON.stringify({ ...runtime.supply, "mount:turret": 0 });
  expect(() => activateShipMount(ctx, cmd)).toThrow(/unavailable/);
  power.supplyJson = JSON.stringify(runtime.supply);
  ctx.db.shipSystemsDirty.shipId.find = () => ({});
  expect(() => activateShipMount(ctx, cmd)).toThrow(/unavailable/);
  expect(events.size).toBe(0);
});

test("only the occupied helm and discovered ship observers receive public effects, without receipts", () => {
  const { ctx } = fixture();
  activateShipMount(ctx, cmd);
  const expected = [
    {
      key: "wren/turret",
      shipId,
      mountId: cmd.mountId,
      sequence: 1n,
      activatedMicros: 1_000_000n,
    },
  ];
  expect(visibleShipMountActivations(ctx)).toEqual(expected);
  ctx.contacts = [{ shipId }];
  expect(visibleShipMountActivations(ctx)).toEqual(expected);
  ctx.sender = "observer";
  expect(visibleShipMountActivations(ctx)).toEqual(expected);
  ctx.contacts = [{ shipId: "other" }];
  expect(visibleShipMountActivations(ctx)).toEqual([]);
});

test("replays and cooldowns cannot drain reserves twice", () => {
  const { ctx } = fixture();
  activateShipMount(ctx, cmd);
  const [first] = ownShipDefense(ctx);
  expect(first.shotsLeft).toBeGreaterThan(0);
  activateShipMount(ctx, cmd);
  expect(() =>
    activateShipMount(ctx, { ...cmd, operationId: "retry" }),
  ).toThrow(/cooling/);
  expect(ownShipDefense(ctx)).toEqual([first]);
  const [row] = ctx.db.shipReserve.values.values();
  row.spentGrams = 999999999n;
  expect(() => activateShipMount(ctx, { ...cmd, mountId: "guns-b" })).toThrow(
    /Magazine/,
  );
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
  expect(visibleShipMountTraces(ctx)).toEqual([
    expect.objectContaining({
      localHeading: Math.PI / 2,
      distanceM: 400,
      hit: false,
    }),
  ]);
  setShipDefense(ctx, { shipId, enabled: true });
  advance();
  activateShipMount(ctx, cmd);
  expect(ownShipDefense(ctx)[0].enabled).toBe(true);
  expect(events.get("wren/turret").sequence).toBe(1n);
  fireShipMountAt(ctx, { ...cmd, operationId: "other", localHeading: Math.PI });
  expect(events.get("wren/turret").sequence).toBe(2n);
  fireShipMountAt(ctx, { ...cmd, mountId: "guns-a", localHeading: -0.2 });
  expect(
    ctx.db.shipMountTrace.key.find("wren/guns-a").localHeading,
  ).toBeCloseTo(-0.2);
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
  const [trace] = visibleShipMountTraces(ctx);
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

test("Marauder spends eight missiles per salvo and observes its twelve-second cooldown", () => {
  const { ctx, advance, events } = fixture(prefabById("rj.m.marauder")!);
  const salvo = { ...cmd, mountId: "missiles", localHeading: 0.05 };
  const source = { shipId, x: 0, y: 0, heading: 0, systemId: "home" };
  ctx.db.contacts = [source, { ...source, shipId: "target", x: -10, y: 100 }];
  fireShipMountAt(ctx, salvo);
  expect(ownShipDefense(ctx)[0].shotsLeft).toBe(1);
  expect(ownShipDefense(ctx)[0].lastDamage).toBeGreaterThan(0);
  expect(ctx.db.shipReserve.key.find("wren/ammo").spentGrams).toBe(360000n);
  expect(ctx.db.shipReserve.key.find("wren/mag")).toBeUndefined();
  const next = { ...salvo, operationId: "second" };
  advance(11_999_999n);
  fireShipMountAt(ctx, salvo);
  expect(() => fireShipMountAt(ctx, next)).toThrow(/cooling/);
  advance(1n);
  ctx.db.contacts = [];
  fireShipMountAt(ctx, next);
  expect(ownShipDefense(ctx)[0].shotsLeft).toBe(0);
  expect(visibleShipMountTraces(ctx)[0]).toMatchObject({
    distanceM: 400,
    hit: false,
  });
  advance(12_000_000n);
  expect(() =>
    fireShipMountAt(ctx, { ...salvo, operationId: "third" }),
  ).toThrow(/Magazine/);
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
  const [trace] = visibleShipMountTraces(ctx);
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

function serviceFixture() {
  const f = fixture(prefabById("rj.m.marauder")!);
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
  db.characterWallet.insert({
    characterId: f.actor.id,
    owner,
    revision: 1n,
    credits: 1000n,
  });
  db.stores = new Map<string, number>([
    ["ship-ammo-missile-std", 3],
    ["ship-ammo-rail-slug", 9],
  ]);
  const motion = { x: 80, y: 0, vx: 0, vy: 0, systemId: "test-system" };
  const hosted = {
    stationId: "host",
    name: "Market",
    dockingRadiusM: 80,
    x: 0,
    y: 0,
    lifecycle: "active",
  };
  db.shipWorldMotion = { shipId: { find: () => motion } };
  db.stationInstance = { by_system: { filter: () => [hosted] } };
  const reload = {
    shipId,
    source: "cargo",
    bank: "missiles",
    stationId: "",
    expectedPrice: 0,
    operationId: "reload-ship",
  };
  const shot = { ...cmd, mountId: "missiles", localHeading: 0.02 };
  return { ...f, db, motion, hosted, reload, shot };
}

test("missile reload consumes only matching units up to capacity and keeps fractional salvos", () => {
  const { ctx, db, reload, shot, advance } = serviceFixture();
  fireShipMountAt(ctx, shot);
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilesLeft: 1,
    missileSpares: 3,
    missilePrice: 400,
  });
  rearmShip(ctx, reload);
  rearmShip(ctx, reload);
  expect(db.shipReserve.key.find("wren/ammo").spentGrams).toBe(225000n);
  expect(db.stores.get("ship-ammo-rail-slug")).toBe(9);
  expect(() => rearmShip(ctx, { ...reload, operationId: "empty" })).toThrow(
    /compatible/,
  );
  db.stores.set("ship-ammo-missile-std", 12);
  rearmShip(ctx, { ...reload, operationId: "partial" });
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilesLeft: 2,
    missileSpares: 7,
    missilePrice: 0,
  });
  expect(() => rearmShip(ctx, { ...reload, operationId: "full" })).toThrow(
    /full/,
  );
  expect(() => fireShipMountAt(ctx, { ...shot, operationId: "rapid" })).toThrow(
    /cooling/,
  );
  advance(12000000n);
  fireShipMountAt(ctx, { ...shot, operationId: "fresh" });
  expect(() => rearmShip(ctx, { ...reload, bank: "guns" })).toThrow(/reused/);
  ctx.pilot = "other";
  expect(() => rearmShip(ctx, { ...reload, operationId: "lost" })).toThrow(
    /control/,
  );
});

test("hosted station rechecks motion, active radius, quote and wallet before debit", () => {
  const { ctx, db, reload, shot, motion, hosted } = serviceFixture();
  fireShipMountAt(ctx, shot);
  const buy = {
    ...reload,
    source: "station",
    stationId: "host",
    expectedPrice: 400,
  };
  expect(ownRearmStation(ctx)[0].stationId).toBe("host");
  motion.x = 81;
  expect(() => rearmShip(ctx, buy)).toThrow(/radius/);
  motion.x = 40;
  motion.vx = 2;
  expect(ownRearmStation(ctx)).toEqual([]);
  expect(() => rearmShip(ctx, buy)).toThrow(/radius/);
  motion.vx = 0;
  hosted.lifecycle = "closed";
  expect(() => rearmShip(ctx, buy)).toThrow(/radius/);
  hosted.lifecycle = "active";
  expect(() => rearmShip(ctx, { ...buy, expectedPrice: 1 })).toThrow(/quote/);
  const wallet = db.characterWallet.characterId.find("pilot");
  wallet.credits = 399n;
  expect(() => rearmShip(ctx, buy)).toThrow(/credits/);
  wallet.credits = 400n;
  rearmShip(ctx, buy);
  rearmShip(ctx, buy);
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilesLeft: 2,
    credits: 0n,
    missilePrice: 0,
    missileSpares: 3,
  });
});

test("test ammunition is opt-in and scoped to the authorized pilot. Real spending survives toggles", () => {
  const { ctx, db, shot, advance } = serviceFixture();
  const toggle = { shipId, enabled: true, operationId: "test-fire" };
  expect(() => setShipAmmoTest(ctx, toggle)).toThrow(/access/);
  db.shipAmmoTest.insert({ shipId, characterId: "pilot", enabled: false });
  fireShipMountAt(ctx, shot);
  setShipAmmoTest(ctx, toggle);
  advance(12000000n);
  fireShipMountAt(ctx, { ...shot, operationId: "free-shot" });
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilesLeft: 1,
    unlimited: true,
  });
  db.shipAmmoTest.insert({ shipId, characterId: "other", enabled: true });
  advance(12000000n);
  fireShipMountAt(ctx, { ...shot, operationId: "spent-shot" });
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilesLeft: 0,
    canTest: false,
    unlimited: false,
  });
});

test("pre-upgrade spent mass can be restored with compatible stored missiles", () => {
  const { ctx, db, reload } = serviceFixture();
  db.shipReserve.insert({ key: "wren/ammo", spentGrams: 360000n });
  rearmShip(ctx, reload);
  expect(ownShipRearm(ctx)[0]).toMatchObject({
    missilePrice: 250,
    missileSpares: 0,
  });
});
// Physical scope validation and sidecar writes are exercised in ship-manifest.test.
vi.mock("./ship-manifest", () => ({
  shipStores: (db: any) =>
    [...db.stores].map(([definitionId, quantity]) => ({
      definitionId,
      quantity,
    })),
  consumeShipStores: (ctx: any, _id: string, item: string, n: number) =>
    ctx.db.stores.set(item, ctx.db.stores.get(item) - n),
}));

test("Marauder rotating guns debit different calibres and reload from the same magazine without crossing feeds", () => {
  const { ctx, db, reload } = serviceFixture();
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
  expect(ownShipRearm(ctx)[0]).toMatchObject({ gunPrice: 6, missilesLeft: 2 });
  db.stores.set("ship-ammo-flak-40mm", 1);
  rearmShip(ctx, { ...reload, bank: "guns" });
  expect(ownShipRearm(ctx)[0].gunPrice).toBe(2);
  expect(read("guns")?.ammoLeft).toBe(4999);
  db.stores.set("ship-ammo-ac-30mm", 1);
  rearmShip(ctx, { ...reload, bank: "guns", operationId: "ac" });
  expect(ownShipRearm(ctx)[0].gunPrice).toBe(0);
  expect(read("guns")?.ammoLeft).toBe(5000);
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
  f.ctx.db.contacts = [source, target];
  return { ...f, source, target };
}
test("seeker acquires over server time, follows target motion, and honours replay, cooldown and privacy", () => {
  const { ctx, target, advance, events } = lockFixture();
  setMissileLock(ctx, designation);
  expect(ownMissileLock(ctx)[0]).toMatchObject({
    targetShipId: target.shipId,
    ready: false,
    readyMicros: 1800000n,
  });
  expect(ownMissileLock({ ...ctx, sender: "other" })).toEqual([]);
  expect(() => fireLockedMissile(ctx, guided)).toThrow(/lock/);
  advance(600000n);
  stepMissileLocks(ctx);
  setMissileLock(ctx, designation);
  setMissileLock(ctx, { ...designation, operationId: "lock-again" });
  expect(ownMissileLock(ctx)[0].ready).toBe(false);
  advance(200000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  target.x += 17;
  expect(() =>
    fireLockedMissile(ctx, { ...guided, variant: "breaker" }),
  ).toThrow(/lock/);
  expect(() => fireLockedMissile(ctx, { ...guided, mountId: "guns" })).toThrow(
    /unavailable/,
  );
  fireLockedMissile(ctx, guided);
  fireLockedMissile(ctx, guided);
  expect(() =>
    fireLockedMissile(ctx, { ...guided, operationId: "again" }),
  ).toThrow(/cooling/);
  expect(events.size).toBe(1);
  expect(visibleShipMountTraces(ctx)[0]).toMatchObject({
    hit: true,
    sequence: 1n,
  });
  expect(visibleShipMountTraces(ctx)[0].localHeading).toBeLessThan(-0.1);
  expect(ownShipDefense(ctx)[0]).toMatchObject({ shotsLeft: 1 });
  expect(ownShipDefense(ctx)[0].lastDamage).toBeGreaterThan(0);
  advance(12000000n);
  stepMissileLocks(ctx);
  expect(ownMissileLock(ctx)[0].ready).toBe(true);
  advance(48000000n);
  expect(() =>
    fireLockedMissile(ctx, { ...guided, operationId: "late" }),
  ).toThrow(/lock/);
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
    expect(() => fireLockedMissile(ctx, guided), kind).toThrow();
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
  expect(() =>
    fireLockedMissile(ctx, { ...guided, variant: "breaker" }),
  ).toThrow(/lock/);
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
    expect(visibleShipBarrels(ctx)[0]).toMatchObject({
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
  expect(visibleShipBarrels(ctx)[0]).toMatchObject({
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
  expect(visibleShipBarrels(ctx)[0].barrelMask).toBe(1);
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
test("Crest laser spends a full pulse once, heats up, never consumes rounds, and denies uncharged shots", () => {
  const { ctx, advance } = fixture(prefabById("fed.m.crest")!);
  const laser = { ...cmd, mountId: "laser", localHeading: 0 };
  const read = () => ownShipWeapons(ctx).find((w) => w.mountId === "laser")!;
  expect(read()).toMatchObject({
    energyPerShotJ: 110000,
    heatPerShotJ: 77000,
    roundsPerShot: 0,
    ammoLeft: -1,
  });
  expect(() => fireShipMountAt(ctx, laser)).toThrow(/charging/);
  ctx.db.shipWeaponCharge.insert({
    key: "wren/laser",
    deviceId: "device",
    energyJ: 110000,
  });
  fireShipMountAt(ctx, laser);
  fireShipMountAt(ctx, laser);
  expect(read().heatJ).toBe(77000);
  expect(ctx.db.shipWeaponCharge.key.find("wren/laser").energyJ).toBe(0);
  advance(1400000n);
  expect(() =>
    fireShipMountAt(ctx, { ...laser, operationId: "other" }),
  ).toThrow(/charging/);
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
  expect(() => fireShipMountAt(ctx, guns)).toThrow(/Magazine/);
  expect(read().heatJ).toBe(0);
  expect(visibleShipBarrels(ctx)).toEqual([]);
  expect(read().ammoLeft).toBe(2);
  setShipFireMode(ctx, { ...guns, mode: "rotating", operationId: "rotate" });
  fireShipMountAt(ctx, guns);
  expect(read().ammoLeft).toBe(1);
});
