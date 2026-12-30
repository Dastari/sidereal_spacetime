import { expect, test, vi } from "vitest";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
import WREN_R8 from "./fixtures/fed-s-wren-r8.prefab.json";
import { Identity } from "spacetimedb";
import { consumeFlightDamage } from "./construction-flight-availability";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
const access = vi.hoisted(() => ({ crew: new Set<string>() }));
vi.mock("./construction-passenger-access", () => ({
  acceptedPassengerAccess: (_ctx: unknown, id: string) => ({
    readInterior: access.crew.has(id),
  }),
}));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  prefabFlightModel,
  prefabPlacedObjectId,
  PREFAB_FLIGHT_DEFINITION,
} from "@sidereal/sim/prefab-flight";
import {
  snapshotPin,
  registerComponentCatalogSnapshot,
} from "@sidereal/sim/component-catalogs";
import { SHIP_ROLES } from "@sidereal/sim/passenger-admission";
import { CURRENT_SHIP_PINS } from "./prefab-ship-pins";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  compilePrefabShipSystems,
  shipComponentCatalogFor,
} from "@sidereal/sim/prefab-ship-systems";
import { compileFlightDefinition } from "@sidereal/sim/flight-definition";
import { lifecycleTestTables } from "./lifecycle-test-tables";
import { stepShipSystems } from "./ship-systems";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { savePowerMeter, shownLowPingCharge } from "./shown-figures";
import { placedShips } from "./ship-place";
import { wakeShipPower } from "./ship-rest";
import {
  installPrefabPower,
  railChargeFundedJ,
  replaceInstalledPowerDevice,
  stepShipPower,
  currentShipPower,
  prefabPowerReady,
  prefabPowerStatus,
  ownShipPower,
  ownShipPowerDevices,
  ownShipInstruments,
  ownShipPropellant,
  legacyQueuedPowerDamageLoss,
} from "./ship-power";
import { recordFlightConsumption } from "./construction-flight-consumption";
import {
  devicesOf,
  pendingPulses,
  saveFuel,
  settleShip,
  tanksOf,
} from "./ship-running";
import {
  ownShipSwitches,
  setShipDeviceEnabled,
  setShipEngineEnabled,
  startReactorByHand,
} from "./ship-switches";
import { compileDirtyFlights } from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
const OWNER = Identity.fromString("1".repeat(64)),
  GUEST = Identity.fromString("2".repeat(64)),
  STRANGER = Identity.fromString("3".repeat(64));
const CATALOG = defaultPrefabComponentCatalog();
function fixture(prefab: any = prefabById("fed.s.wren")!) {
  let uuid = 0;
  const tables: Record<string, any> = { ...lifecycleTestTables() };
  const pk: Record<string, string> = {
    shipPowerClock: "id",
    viewMark: "id",
    shipSystemsClock: "id",
    shipPowerDevice: "id",
    shipRepairBay: "deviceId",
    shipVoxelDamage: "id",
    shipOperatorOperation: "operationId",
    shipDeviceSwitch: "deviceId",
    shipReactorStart: "deviceId",
    constructionLocation: "characterId",
    constructionDeck: "id",
    characterVitals: "characterId",
    worldAdmission: "characterId",
    authSession: "owner",
    shipPropellant: "id",
    shipRun: "id",
    shipPlumes: "id",
    shipFuelMeter: "id",
    shipPowerMeter: "id",
    shipPingCharge: "id",
    shipBurnerMeter: "id",
    shieldSector: "key",
    shieldImpact: "key",
    shipDisruption: "key",
    shipWeaponCharge: "key",
    shipRailCharge: "key",
    shipWeaponCycle: "key",
    shipFireGroupState: "key",
    constructionInstance: "id",
    ship: "id",
    character: "id",
    shipComponentDamage: "id",
    constructionFlightFitting: "id",
    constructionFlightReceipt: "id",
    constructionFlightDamageEvent: "id",
    input: "characterId",
    shipTransit: "shipId",
    constructionPassengerVisit: "characterId",
    constructionPassengerGrant: "id",
    characterTalent: "key",
    characterSkill: "key",
  };
  const columns: Record<string, string> = {
    by_system: "systemId",
    by_ship: "shipId",
    by_character: "characterId",
    by_owner: "owner",
    by_grantee: "granteeOwner",
    by_instance: "instanceId",
  };
  const db: any = new Proxy(
    {},
    {
      get: (_, name: string) => {
        if (tables[name]) return tables[name];
        const rows: any[] = [];
        const primary = pk[name] ?? "shipId";
        const same = (a: any, b: any) => (a?.isEqual ? a.isEqual(b) : a === b);
        return (tables[name] = new Proxy(
          {
            rows,
            iter: () => rows.values(),
            count: () => BigInt(rows.length),
            insert: (r: any) => {
              if (rows.some((v) => same(v[primary], r[primary])))
                throw Error("duplicate " + name);
              rows.push({ ...r });
              return r;
            },
          },
          {
            get: (t, index: string) => {
              if (index in t) return (t as any)[index];
              const field = columns[index] ?? index;
              return {
                find: (id: any) => rows.find((r) => same(r[field], id)),
                filter: (id: any) =>
                  rows
                    .filter(
                      (r) =>
                        index === "by_revision" ||
                        index === "by_created" ||
                        same(r[field], id),
                    )
                    .sort((a, b) =>
                      index === "by_revision"
                        ? Number(a.revision - b.revision)
                        : index === "by_created"
                          ? Number(a.createdMicros - b.createdMicros)
                          : 0,
                    ),
                update: (r: any) => {
                  const i = rows.findIndex((v) => same(v[primary], r[primary]));
                  if (i < 0) throw Error("missing " + name);
                  rows[i] = { ...r };
                  return r;
                },
                delete: (id: any) => {
                  const i = rows.findIndex((r) => same(r[field], id));
                  if (i < 0) return false;
                  rows.splice(i, 1);
                  return true;
                },
              };
            },
          },
        ));
      },
    },
  );
  const ctx: any = {
    db,
    sender: OWNER,
    databaseIdentity: OWNER,
    timestamp: { microsSinceUnixEpoch: 10_000_000n },
    newUuidV4: () => ({ toString: () => `power-${++uuid}` }),
  };
  db.ship.insert({ id: "ship", owner: OWNER });
  db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: SHARED_SYSTEM_SEED.systemId,
    serverTick: 0n,
  });
  db.constructionInstance.insert({
    id: "ship",
    owner: OWNER,
    revision: 1n,
    blueprintSha256: `${prefab.id}:${prefab.revision}`,
    createdMicros: 1n,
    idMapJson: "{}",
    documentJson: JSON.stringify(prefabConstructionDocument(prefab, CATALOG)),
  });
  db.character.insert({
    id: "pilot",
    owner: OWNER,
    shipId: "ship",
    localX: 0,
    localY: 0,
  });
  const compile = () => {
    markShipSystemsDirty(ctx, "ship", "damage");
    stepShipSystems(ctx);
  };
  const tick = () => {
    ctx.timestamp = {
      microsSinceUnixEpoch: ctx.timestamp.microsSinceUnixEpoch + 50_000n,
    };
    stepShipPower(ctx);
  };
  const damage = (mountId: string, performance: number) => {
    const id = `ship|mount:${mountId}`,
      old = db.shipComponentDamage.id.find(id),
      row = { id, shipId: "ship", objectId: `mount:${mountId}`, performance };
    if (old) db.shipComponentDamage.id.update(row);
    else db.shipComponentDamage.insert(row);
    compile();
  };
  const device = (mountId: string): any =>
    devicesOf(db, "ship").find((r) => r.mountId === `mount:${mountId}`);
  /** Set what a device stores: its own row counts again once the figures are settled. */
  const charge = (mountId: string, energyJ: number) => {
    settleShip(db, "ship");
    db.shipPowerDevice.id.update({ ...device(mountId), energyJ });
  };
  const flying = new Proxy(db, {
    get: (all, name: string) =>
      name === "constructionFlightCompiled"
        ? { shipId: { find: () => ({ status: "ready" }) } }
        : all[name],
  });
  /** Its engines just did this. */
  const fire = (
    burn: { id: string; newtonSeconds: number },
    reverseBurn?: ReadonlySet<string>,
  ) =>
    recordFlightConsumption(
      { db: flying } as never,
      ctx.timestamp.microsSinceUnixEpoch / 50_000n,
      [{ bodyId: "ship", actuators: [burn], reverseBurn }],
    );
  const fuel = () => tanksOf(db, "ship").map((tank) => tank.remainingL);
  return { ctx, db, compile, tick, damage, device, charge, fire, fuel };
}
test("trusted new issue charges once, black starts for one tick, compile/refit/restart preserve device UUID and joules", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  const issued = { ...f.device("battery") };
  expect(issued.energyJ).toBe(72_000_000);
  expect(f.device("reactor").running).toBe(false);
  f.tick();
  expect(f.device("reactor").running).toBe(true);
  expect(currentShipPower(f.ctx, "ship")!.generationW).toBe(0);
  f.tick();
  expect(currentShipPower(f.ctx, "ship")!.generationW).toBeGreaterThan(0);
  const retained = { ...f.device("battery") };
  f.compile();
  expect(f.device("battery")).toEqual(retained);
  dbRecompile(f);
  expect(f.device("battery")).toEqual(retained);
  const instance = f.db.constructionInstance.id.find("ship");
  f.db.constructionInstance.id.update({ ...instance, revision: 2n });
  installPrefabPower(f.ctx, "ship");
  expect(f.device("battery")).toEqual(retained);
  expect(f.device("battery").id).toBe(issued.id);
});
function dbRecompile(f: ReturnType<typeof fixture>) {
  f.db.shipPowerState.shipId.delete("ship");
  f.compile();
}
test("removed battery retires UUID; replacement UUID starts empty on compilation and cannot inherit charge", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  const old = { ...f.device("battery") };
  const instance = f.db.constructionInstance.id.find("ship"),
    doc = JSON.parse(instance.documentJson);
  doc.prefab.document.mounts = doc.prefab.document.mounts.filter(
    (m: any) => m.id !== "battery",
  );
  f.db.constructionInstance.id.update({
    ...instance,
    revision: 2n,
    blueprintSha256: "removed",
    documentJson: JSON.stringify(doc),
  });
  f.compile();
  f.tick();
  expect(f.db.shipPowerDevice.id.find(old.id)).toBeUndefined();
  doc.prefab.document.mounts.push({
    ...prefabById("fed.s.wren")!.mounts.find((m) => m.id === "battery")!,
  });
  f.db.constructionInstance.id.update({
    ...instance,
    revision: 3n,
    blueprintSha256: "replacement",
    documentJson: JSON.stringify(doc),
  });
  f.compile();
  f.tick();
  const next = f.device("battery");
  expect(next.id).not.toBe(old.id);
  expect(next.energyJ).toBeLessThanOrEqual(8_000); // actual generated charge this one step, never inherited 72 MJ
  f.db.shipPowerState.shipId.delete("ship");
  f.db.shipPowerDevice.id.delete(next.id);
  f.compile();
  // Rebuilding a missing installed row is empty; permanent marker forbids another issue.
  f.damage("reactor", 0);
  f.tick();
  expect(f.device("battery").energyJ).toBe(0);
});
test("durable one-time legacy compatibility, damaged/stopped legacy and new issue remain distinct", () => {
  const f = fixture();
  f.compile();
  f.tick();
  expect(f.device("reactor").running).toBe(true);
  expect(f.db.shipPowerInstallation.shipId.find("ship").policy).toBe(
    "legacy-running",
  );
  const retained = { ...f.device("battery") };
  expect(retained.energyJ).toBeLessThanOrEqual(8000);
  f.db.shipPowerState.shipId.delete("ship");
  f.damage("reactor", 0);
  f.tick();
  expect(f.device("reactor").running).toBe(false);
  f.damage("reactor", 1);
  f.charge("battery", 0);
  f.tick();
  expect(f.device("reactor").running).toBe(false); // marker cannot repeatedly regrant a running reactor
  const damaged = fixture();
  damaged.damage("reactor", 0.5);
  damaged.tick();
  expect(damaged.device("reactor").running).toBe(false);
  const newlyCreated = fixture();
  newlyCreated.db.constructionInstance.id.update({
    ...newlyCreated.db.constructionInstance.id.find("ship"),
    createdMicros: 20_000_000n,
  });
  newlyCreated.compile();
  newlyCreated.tick();
  expect(newlyCreated.device("reactor").running).toBe(false);
});
test("same tick solves once, restart preserves J without charging, destroyed store dissipates J", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const before = { ...f.device("battery") };
  stepShipPower({ ...f.ctx });
  expect(f.device("battery")).toEqual(before);
  f.db.shipPowerState.shipId.delete("ship");
  f.damage("battery", 0);
  f.tick();
  expect(f.device("battery").energyJ).toBe(0);
  const networks = JSON.parse(currentShipPower(f.ctx, "ship")!.networksJson);
  expect(networks.reduce((n: number, r: any) => n + r.dissipatedJ, 0)).toBe(
    before.energyJ,
  );
});
test("committed solve tolerates bounded enqueue timestamp inversion; stale, impossible future and inconsistent clock rows fail closed", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const row = { ...f.db.shipPowerState.shipId.find("ship") };
  const clock = { ...f.db.shipPowerClock.id.find(0) };
  const devices = f.db.shipPowerDevice.rows.map((r: any) => ({ ...r }));
  const at = (micros: bigint) => ({
    ...f.ctx,
    timestamp: { microsSinceUnixEpoch: micros },
  });
  // Both timestamps are within the same fixed tick.
  f.db.shipPowerState.shipId.update({
    ...row,
    solvedMicros: row.solvedMicros + 20n,
  });
  expect(prefabPowerReady(at(row.solvedMicros + 8n), "ship")).toBe(true);
  // Command enqueue is 12 us before the boundary; the committed solve is on it.
  f.db.shipPowerState.shipId.update(row);
  expect(prefabPowerReady(at(row.solvedMicros - 12n), "ship")).toBe(true);
  expect(prefabPowerReady(at(row.solvedMicros - 300_001n), "ship")).toBe(false);
  expect(prefabPowerReady(at(row.solvedMicros + 100_001n), "ship")).toBe(false);
  expect(prefabPowerStatus(at(row.solvedMicros + 100_001n), "ship")).toBe(
    "stale-power",
  );
  expect(prefabPowerReady(at(row.solvedMicros + 100_000n), "ship")).toBe(true);
  expect(prefabPowerStatus(at(row.solvedMicros + 100_000n), "ship")).toBe(
    "ready",
  );
  // Neither an impossible solve timestamp nor a clock older than its row is accepted.
  f.db.shipPowerState.shipId.update({
    ...row,
    solvedMicros: row.solvedMicros + 50_000n,
  });
  expect(prefabPowerReady(at(row.solvedMicros), "ship")).toBe(false);
  f.db.shipPowerState.shipId.update(row);
  const step = { ...f.db.worldStep.id.find(0) };
  f.db.worldStep.id.update({ ...step, last: step.last - 50_000n });
  expect(f.db.shipPowerClock.id.find(0)).toEqual(clock);
  expect(prefabPowerReady(at(row.solvedMicros), "ship")).toBe(false);
  f.db.shipPowerClock.id.delete(0);
  expect(prefabPowerReady(at(row.solvedMicros), "ship")).toBe(false);
  expect(f.db.shipPowerDevice.rows).toEqual(devices);
});
test("dirty/stale/revision mismatch fails closed immediately, destroyed core stops control and clears old input", () => {
  const f = fixture();
  f.compile();
  f.tick();
  expect(prefabPowerReady(f.ctx, "ship")).toBe(true);
  markShipSystemsDirty(f.ctx, "ship", "damage");
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  expect(prefabPowerStatus(f.ctx, "ship")).toBe("unpowered");
  f.compile();
  f.ctx.timestamp = {
    microsSinceUnixEpoch: f.ctx.timestamp.microsSinceUnixEpoch + 100_001n,
  };
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  expect(prefabPowerStatus(f.ctx, "ship")).toBe("stale-power");
  f.tick();
  f.db.input.insert({
    characterId: "pilot",
    throttle: 1,
    turn: 1,
    dx: 1,
    dy: 1,
    sprint: true,
  });
  f.damage("core", 0);
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  expect(prefabPowerStatus(f.ctx, "ship")).toBe("unpowered");
  f.tick();
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  expect(prefabPowerStatus(f.ctx, "ship")).toBe("unpowered");
  expect(f.db.input.characterId.find("pilot")).toMatchObject({
    throttle: 0,
    turn: 0,
    dx: 1,
    dy: 1,
    sprint: true,
  });
});
test("owner/current admitted crew only; revocation, unaccepted passengers and strangers see no runtime rows", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  settle(f);
  expect(ownShipPower(f.ctx)).toHaveLength(1);
  expect(ownShipPower(f.ctx)[0]!.signalThermal).toBeGreaterThan(0);
  expect(ownShipPower(f.ctx)[0]!.signalEm).toBeGreaterThan(0);
  expect(ownShipPowerDevices(f.ctx).length).toBeGreaterThan(0);
  f.db.character.insert({ id: "guest", owner: GUEST, shipId: "ship" });
  f.db.constructionPassengerGrant.insert({ id: "pass", rights: 0 });
  f.db.constructionPassengerVisit.insert({
    grantId: "pass",
    characterId: "guest",
    shipId: "ship",
  });
  const guest = { ...f.ctx, sender: GUEST };
  expect(ownShipPower(guest)).toEqual([]);
  access.crew.add("guest");
  expect(ownShipPower(guest)).toHaveLength(1);
  expect(ownShipPower(guest)[0]).toMatchObject({
    signalThermal: -1,
    signalEm: -1,
  });
  expect(ownShipInstruments(guest)).toEqual([]);
  expect(ownShipPropellant(guest)).toEqual([]);
  f.db.constructionPassengerGrant.id.update({
    id: "pass",
    rights: SHIP_ROLES.Pilot,
  });
  expect(ownShipPower(guest)[0]).toMatchObject({
    demandW: ownShipPower(f.ctx)[0]!.demandW,
    signalThermal: -1,
    shortJson: "",
  });
  expect(
    ownShipPowerDevices(guest).some((row) =>
      row.definition.includes("/battery."),
    ),
  ).toBe(true);
  expect(ownShipInstruments(guest)).toEqual([]);
  f.db.constructionPassengerGrant.id.update({ id: "pass", rights: 0 });
  expect(ownShipPower(guest)[0]?.demandW).toBe(-1);
  f.db.shipInventoryGrant.insert({
    shipId: "ship",
    granteeOwner: GUEST,
    granteeId: "guest",
    capability: "inventory.transfer",
    revoked: false,
  });
  expect(ownShipPropellant(guest)).toEqual(ownShipPropellant(f.ctx));
  expect(ownShipPower(guest)).toEqual(ownShipPower(f.ctx));
  const aboard = ownShipInstruments(guest);
  expect(aboard.length).toBeGreaterThan(0);
  expect(aboard).toEqual(ownShipInstruments(f.ctx));
  expect(aboard.some((row) => row.airLps! > 0)).toBe(true);
  access.crew.delete("guest");
  expect(ownShipPower(guest)).toEqual([]);
  expect(ownShipPowerDevices(guest)).toEqual([]);
  expect(ownShipInstruments(guest)).toEqual([]);
  expect(ownShipInstruments({ ...f.ctx, sender: STRANGER })).toEqual([]);
  expect(ownShipPower({ ...f.ctx, sender: STRANGER })).toEqual([]);
});
function installFlight(
  f: ReturnType<typeof fixture>,
  model: ReturnType<typeof prefabFlightModel>,
  availability = 1,
) {
  f.db.constructionFlightBinding.insert({
    shipId: "ship",
    definitionId: PREFAB_FLIGHT_DEFINITION,
  });
  for (const fit of model.fittings)
    f.db.constructionFlightFitting.insert({
      id: fit.sourceId,
      shipId: "ship",
      placedObjectId: prefabPlacedObjectId("ship", fit.sourceId),
      sourceDeviceId: fit.sourceId,
      definitionId: fit.definitionId,
      definitionRevision: fit.definitionRevision,
      kind: fit.role,
      installed: true,
      powered: true,
      availability,
      revision: 1n,
    });
}
test("flight reads allocated fraction independently of physical fitting damage, dirty compile zeros thrust and core", () => {
  const f = fixture(),
    model = prefabFlightModel(prefabById("fed.s.wren")!, CATALOG);
  installFlight(f, model, 0.8);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const before = compileFlightDefinition(
    readConstructionFlightInput(f.ctx, "ship"),
  );
  expect(before.status).toBe("ready");
  if (before.status !== "ready") throw Error(before.reason);
  const row = currentShipPower(f.ctx, "ship")!,
    supply = JSON.parse(row.supplyJson);
  supply["mount:main-c"] = 0.25;
  f.db.shipPowerState.shipId.update({
    ...row,
    supplyJson: JSON.stringify(supply),
  });
  const allocated = compileFlightDefinition(
    readConstructionFlightInput(f.ctx, "ship"),
  );
  if (allocated.status !== "ready") throw Error(allocated.reason);
  const drive = allocated.actuators.find((a) =>
    a.id.startsWith("mount-main-c"),
  )!;
  expect(drive.availability).toBeCloseTo(0.2);
  markShipSystemsDirty(f.ctx, "ship", "damage");
  const dirty = compileFlightDefinition(
    readConstructionFlightInput(f.ctx, "ship"),
  );
  if (dirty.status !== "ready") throw Error(dirty.reason);
  expect(dirty.actuators.every((a) => a.availability === 0)).toBe(true);
  expect(dirty.computers.every((c) => !c.powered)).toBe(true);
});

test("same-socket same-component replacement retires actual installed UUID and starts empty", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const battery = { ...f.device("battery") };
  expect(battery.energyJ).toBeGreaterThan(1_000_000);
  replaceInstalledPowerDevice(f.ctx, "ship", "mount:battery", battery.id);
  expect(f.db.shipPowerDevice.id.find(battery.id)).toBeUndefined();
  const replacement = f.device("battery");
  expect(replacement.id).not.toBe(battery.id);
  expect(replacement.energyJ).toBe(0);
  expect(currentShipPower(f.ctx, "ship")).toBeUndefined();
  expect(() =>
    replaceInstalledPowerDevice(f.ctx, "ship", "mount:battery", battery.id),
  ).toThrow("revision mismatch");
});

test("retained device repin clamps joules to new capacity without refilling and uses immutable snapshot", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  const old = { ...f.device("battery") };
  const definition = shipComponentCatalogFor(CATALOG.revision).components.find(
    (d) => d.id === "battery.sm",
  )!;
  const snapshot = {
    base: 4,
    components: [
      {
        ...definition,
        revision: definition.revision + 1,
        power: { ...definition.power, storageKwh: 1 },
      },
    ],
    removed: [],
  };
  const pin = snapshotPin(snapshot);
  registerComponentCatalogSnapshot(pin.pin, pin.canonical);
  const instance = f.db.constructionInstance.id.find("ship"),
    doc = JSON.parse(instance.documentJson);
  doc.prefab.catalog = pin.pin;
  f.db.constructionInstance.id.update({
    ...instance,
    revision: 2n,
    blueprintSha256: "repin",
    documentJson: JSON.stringify(doc),
  });
  installPrefabPower(f.ctx, "ship");
  expect(f.device("battery").id).toBe(old.id);
  expect(f.device("battery").energyJ).toBe(3_600_000);
  expect(f.device("battery").definition).toContain(pin.pin);
  f.charge("battery", 12345);
  installPrefabPower(f.ctx, "ship");
  expect(f.device("battery").energyJ).toBe(12345);
  expect(old.definition).not.toContain(pin.pin);
});

test("legacy cleanup preserves independent fitting damage and only removes proven combat power derating", () => {
  const f = fixture();
  f.db.constructionFlightFitting.insert({
    id: "independent",
    shipId: "ship",
    sourceDeviceId: "mount-main-c",
    installed: true,
    powered: true,
    availability: 0.5,
    revision: 2n,
  });
  f.db.constructionFlightFitting.insert({
    id: "known",
    shipId: "ship",
    sourceDeviceId: "mount-main-s",
    installed: true,
    powered: true,
    availability: 0,
    revision: 2n,
  });
  f.db.constructionFlightFitting.insert({
    id: "unproven",
    shipId: "ship",
    sourceDeviceId: "mount-main-p",
    installed: true,
    powered: true,
    availability: 0,
    revision: 2n,
  });
  f.db.constructionFlightReceipt.insert({
    id: JSON.stringify(["server-flight-damage", "combat-damage:known:1"]),
    requestJson: JSON.stringify({
      event: JSON.stringify({
        id: "combat-damage:known:1",
        shipId: "ship",
        fittingId: "known",
        expectedFittingRevision: "1",
        lossFraction: 1,
        sourceEventId: "combat-damage:ship:1",
      }),
      result: "applied",
    }),
  });
  f.damage("reactor", 0);
  f.tick();
  expect(
    f.db.constructionFlightFitting.id.find("independent").availability,
  ).toBe(0.5);
  expect(f.db.constructionFlightFitting.id.find("known").availability).toBe(1);
  expect(f.db.constructionFlightFitting.id.find("unproven").availability).toBe(
    0,
  );
  expect(f.device("reactor").running).toBe(false);
});
test("legacy queue beyond eight drains across initialization without reapplying power damage or healing independent damage", () => {
  const f = fixture();
  f.db.constructionFlightBinding.insert({
    shipId: "ship",
    instanceId: "ship",
    owner: OWNER,
    revision: 1n,
  });
  for (let i = 0; i < 14; i++) {
    const id = `queued-${i}`;
    f.db.constructionFlightFitting.insert({
      id,
      shipId: "ship",
      sourceDeviceId: "mount-main-c",
      installed: true,
      powered: true,
      kind: "actuator",
      availability: i === 10 ? 0.5 : 1,
      revision: 1n,
    });
    f.db.constructionFlightDamageEvent.insert({
      id: `combat-damage:${id}:1`,
      shipId: "ship",
      fittingId: id,
      expectedFittingRevision: 1n,
      sourceEventId: "combat-damage:ship:1",
      createdMicros: 1n,
      lossFraction: 1,
    });
  }
  f.damage("reactor", 0);
  const hash = f.db.shipSystemsState.shipId.find("ship").inputHash;
  const consume = () =>
    consumeFlightDamage(f.ctx, (event, fitting) =>
      legacyQueuedPowerDamageLoss(f.ctx, event, fitting),
    );
  expect(consume()).toBe(8);
  expect(f.db.constructionFlightFitting.id.find("queued-0").availability).toBe(
    0,
  );
  f.tick(); // applied old factors are removed by the one-time cleanup
  expect(f.db.constructionFlightBinding.shipId.find("ship").revision).toBe(10n);
  expect(f.db.constructionFlightFitting.id.find("queued-0")).toMatchObject({
    availability: 1,
    revision: 3n,
  });
  expect(f.db.constructionFlightDamageEvent.rows).toHaveLength(6);
  expect(consume()).toBe(6); // remaining old factors are removed before application
  f.tick();
  for (let i = 0; i < 14; i++)
    expect(
      f.db.constructionFlightFitting.id.find(`queued-${i}`).availability,
    ).toBe(i === 10 ? 0.5 : 1);
  const receipt = JSON.parse(
    f.db.constructionFlightReceipt.id.find(
      JSON.stringify(["server-flight-damage", "combat-damage:queued-9:1"]),
    ).requestJson,
  );
  expect(JSON.parse(receipt.event).lossFraction).toBe(1);
  expect(receipt).toMatchObject({ result: "applied", appliedLossFraction: 0 });
  expect(f.db.constructionFlightFitting.id.find("queued-9").revision).toBe(2n);
  expect(f.db.shipSystemsState.shipId.find("ship").inputHash).toBe(hash);
  const cutoff = f.db.shipPowerClock.id.find(0).legacyCutoffMicros;
  for (const [id, createdMicros, sourceEventId] of [
    ["post-cutoff", cutoff + 1n, "combat-damage:ship:1"],
    ["independent", 1n, "collision:ship:1"],
  ] as const) {
    f.db.constructionFlightFitting.insert({
      id,
      shipId: "ship",
      sourceDeviceId: "mount-main-c",
      installed: true,
      powered: true,
      kind: "actuator",
      availability: 0.5,
      revision: 1n,
    });
    f.db.constructionFlightDamageEvent.insert({
      id: `combat-damage:${id}:1`,
      shipId: "ship",
      fittingId: id,
      expectedFittingRevision: 1n,
      sourceEventId,
      createdMicros,
      lossFraction: 1,
    });
  }
  expect(consume()).toBe(2);
  f.tick();
  expect(
    f.db.constructionFlightFitting.id.find("post-cutoff").availability,
  ).toBe(0);
  expect(
    f.db.constructionFlightFitting.id.find("independent").availability,
  ).toBe(0);
});
test("post-cutoff damage already applied while legacy initialization is pending is never grandfathered", () => {
  const f = fixture();
  f.db.shipPowerClock.insert({
    id: 0,
    legacyCutoffMicros: 5_000_000n,
    lastTick: 100n,
    admissionValid: true,
  });
  f.db.shipPowerInstallation.insert({
    shipId: "ship",
    initializedMicros: 5_000_000n,
    policy: "legacy-pending",
    lastSolvedTick: 0n,
  });
  f.db.constructionFlightBinding.insert({
    shipId: "ship",
    instanceId: "ship",
    owner: OWNER,
    revision: 1n,
  });
  f.db.constructionFlightFitting.insert({
    id: "after",
    shipId: "ship",
    sourceDeviceId: "mount-main-c",
    installed: true,
    powered: true,
    kind: "actuator",
    availability: 1,
    revision: 1n,
  });
  f.db.constructionFlightDamageEvent.insert({
    id: "combat-damage:after:1",
    shipId: "ship",
    fittingId: "after",
    expectedFittingRevision: 1n,
    sourceEventId: "combat-damage:ship:1",
    createdMicros: 6_000_000n,
    lossFraction: 1,
  });
  f.damage("reactor", 0);
  expect(
    consumeFlightDamage(f.ctx, (event, fitting) =>
      legacyQueuedPowerDamageLoss(f.ctx, event, fitting),
    ),
  ).toBe(1);
  f.tick();
  expect(f.db.constructionFlightFitting.id.find("after")).toMatchObject({
    availability: 0,
    revision: 2n,
  });
});
test.each(["destroyed", "disconnected"] as const)(
  "real compiled Wren fuel source %s stops running generation; finite battery and black start remain conserved",
  (reason) => {
    const f = fixture();
    installPrefabPower(f.ctx, "ship");
    f.compile();
    f.tick();
    f.tick();
    expect(f.device("reactor").running).toBe(true);
    expect(currentShipPower(f.ctx, "ship")!.generationW).toBeGreaterThan(0);
    f.charge("battery", 10_000);
    const fuelMounts = prefabById("fed.s.wren")!
      .mounts.filter(
        (m) =>
          shipComponentCatalogFor(CATALOG.revision).components.find(
            (d) => d.id === m.component,
          )!.fluids.fuelCapacityL > 0,
      )
      .map((m) => m.id);
    expect(fuelMounts.length).toBeGreaterThan(0);
    if (reason === "destroyed") {
      for (const mount of fuelMounts) f.damage(mount, 0);
    } else {
      const instance = f.db.constructionInstance.id.find("ship");
      const source = JSON.parse(instance.documentJson);
      source.prefab.document.mounts = source.prefab.document.mounts.filter(
        (m: any) => !fuelMounts.includes(m.id),
      );
      f.db.constructionInstance.id.update({
        ...instance,
        revision: instance.revision + 1n,
        blueprintSha256: instance.blueprintSha256 + ":no-fuel",
        documentJson: JSON.stringify(source),
      });
      f.compile();
    }
    const reactorUuid = f.device("reactor").id;
    f.tick();
    const supplied = currentShipPower(f.ctx, "ship")!;
    expect(supplied).toMatchObject({ generationW: 0, corePowered: true });
    expect(f.device("reactor")).toMatchObject({
      id: reactorUuid,
      running: false,
    });
    expect(f.device("battery").energyJ).toBeLessThan(10_000);
    expect(f.device("battery").energyJ).toBeGreaterThan(0);
    expect(JSON.parse(supplied.supplyJson)["mount:reactor"]).toBe(0);
    for (const network of JSON.parse(supplied.networksJson)) {
      expect(network.generationJ).toBe(0);
      expect(network.startupJ).toBe(0);
      expect(network.chargeJ).toBe(0);
      expect(network.beforeJ - network.afterJ).toBeCloseTo(
        network.loadJ + network.dissipatedJ,
        6,
      );
    }
    for (let i = 0; i < 10; i++) f.tick();
    expect(f.device("battery").energyJ).toBe(0);
    expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
    if (reason === "destroyed") {
      for (const mount of fuelMounts) f.damage(mount, 1);
      f.tick();
      expect(f.device("reactor").running).toBe(false);
      expect(currentShipPower(f.ctx, "ship")!.generationW).toBe(0);
      f.charge("battery", 500);
      f.tick();
      expect(f.device("reactor").running).toBe(true);
      expect(currentShipPower(f.ctx, "ship")!.generationW).toBe(0);
      expect(
        JSON.parse(currentShipPower(f.ctx, "ship")!.networksJson).reduce(
          (n: number, r: any) => n + r.startupJ,
          0,
        ),
      ).toBe(
        shipComponentCatalogFor(CATALOG.revision).components.find(
          (d) =>
            d.id ===
            prefabById("fed.s.wren")!.mounts.find((m) => m.id === "reactor")!
              .component,
        )!.power.idleKw *
          1000 *
          0.05,
      );
      expect(
        JSON.parse(currentShipPower(f.ctx, "ship")!.networksJson).every(
          (r: any) => r.chargeJ === 0,
        ),
      ).toBe(true);
      f.tick();
      expect(currentShipPower(f.ctx, "ship")!.generationW).toBeGreaterThan(0);
    }
  },
);
test("drafts are ignored; every one of 60 admitted ships solves at 20 Hz; corrupt overflow closes whole island without throwing", () => {
  const f = fixture();
  const source = f.db.constructionInstance.id.find("ship");
  for (let i = 0; i < 300; i++)
    f.db.constructionInstance.insert({
      ...source,
      id: `draft-${i}`,
      documentJson: "not a prefab",
    });
  f.compile();
  f.tick();
  expect(currentShipPower(f.ctx, "ship")).toBeDefined();
  for (let i = 0; i < 59; i++) {
    const id = `active-${i}`;
    f.db.ship.insert({ id, owner: OWNER });
    f.db.shipWorldMotion.insert({
      shipId: id,
      systemId: SHARED_SYSTEM_SEED.systemId,
      serverTick: 0n,
    });
    f.db.constructionInstance.insert({ ...source, id });
    markShipSystemsDirty(f.ctx, id, "install");
  }
  for (let i = 0; i < 30; i++) stepShipSystems(f.ctx);
  f.tick();
  expect(f.db.shipPowerState.rows).toHaveLength(60);
  const timings: number[] = [];
  for (let i = 0; i < 20; i++) {
    const started = performance.now();
    f.tick();
    timings.push(performance.now() - started);
    expect(
      f.db.shipPowerState.rows.every(
        (r: any) =>
          currentShipPower(f.ctx, r.shipId)?.tick ===
          f.ctx.timestamp.microsSinceUnixEpoch / 50_000n,
      ),
    ).toBe(true);
  }
  if (process.env.SIDEREAL_POWER_TIMING)
    console.log(
      JSON.stringify({
        powerAdapterTiming: {
          admittedShips: 60,
          ticks: timings.length,
          averageMs: timings.reduce((a, b) => a + b, 0) / timings.length,
          maximumMs: Math.max(...timings),
          scope:
            "isolated in-memory world adapter; not a database server benchmark",
        },
      }),
    );
  const energies = f.db.shipCharge.rows.map((r: any) => ({ ...r }));
  expect(energies).toHaveLength(60);
  f.db.input.insert({
    characterId: "pilot",
    throttle: 1,
    turn: 1,
    dx: 1,
    dy: 1,
    sprint: true,
  });
  for (let i = 0; i < 197; i++)
    f.db.shipWorldMotion.insert({
      shipId: `corrupt-extra-${i}`,
      systemId: SHARED_SYSTEM_SEED.systemId,
    });
  expect(() => f.tick()).not.toThrow();
  expect(currentShipPower(f.ctx, "ship")).toBeUndefined();
  expect(f.db.input.characterId.find("pilot")).toMatchObject({
    throttle: 0,
    turn: 0,
    dx: 1,
    dy: 1,
    sprint: true,
  });
  expect(f.db.shipCharge.rows).toEqual(energies);
});
test("retained r8 without a battery stays operational once; a newly admitted draft gets empty/stopped devices", () => {
  const f = fixture(WREN_R8);
  f.compile();
  f.tick();
  expect(f.device("battery")).toBeUndefined();
  expect(f.device("reactor").running).toBe(true);
  expect(prefabPowerReady(f.ctx, "ship")).toBe(true);
  f.damage("reactor", 0);
  f.tick();
  f.damage("reactor", 1);
  f.tick();
  expect(f.device("reactor").running).toBe(false);
  const draft = fixture();
  draft.db.shipWorldMotion.shipId.delete("ship");
  draft.compile();
  draft.tick();
  expect(draft.db.shipPowerDevice.rows).toHaveLength(0);
  // The draft itself predates runtime activation; only its admission is new.
  draft.db.shipWorldMotion.insert({
    shipId: "ship",
    systemId: SHARED_SYSTEM_SEED.systemId,
    serverTick: draft.ctx.timestamp.microsSinceUnixEpoch / 50_000n,
  });
  draft.tick();
  expect(draft.device("battery").energyJ).toBe(0);
  expect(draft.device("reactor").running).toBe(false);
  expect(prefabPowerReady(draft.ctx, "ship")).toBe(false);
});

test("a Crest laser stays idle until held, then charges progressively with heat and safe overheat cutout", () => {
  const f = fixture(prefabById("fed.m.crest")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  const firingDemand = () => currentShipPower(f.ctx, "ship")!.demandW;
  f.tick();
  f.tick();
  // Idle laser does NOT pre-fill a hidden weapon buffer.
  expect(f.db.shipWeaponCharge.key.find("ship/laser")).toBeUndefined();
  const idleDemand = firingDemand();
  const laserDev = f.device("laser");
  const startMicros = f.ctx.timestamp.microsSinceUnixEpoch;
  f.db.shipRailCharge.insert({
    key: "ship/laser",
    shipId: "ship",
    mountId: "laser",
    component: "laser-cannon.md",
    sequence: 1n,
    localHeading: 0,
    startedMicros: startMicros,
    readyMicros: startMicros + 600_000n,
    active: true,
    pilotId: "pilot",
    expiresMicros: startMicros + 20_000_000n,
    dueMicros: startMicros + 200_000n,
    recentRequests: [],
    deviceId: laserDev.id,
    requiredJ: 110_000,
    fundedJ: 0,
    heatFactor: 1,
  });
  wakeShipPower(f.db, "ship");
  f.tick();
  // Progressive draw: 110 kJ / 0.6 s = 183.33 kW above idle.
  expect(firingDemand() - idleDemand).toBeCloseTo(110_000 / 0.6, -2);
  const funded1 = pendingPulses(f.db, "ship")?.get(laserDev.id) ?? 0;
  expect(funded1).toBeCloseTo(110_000 / 12, 0);
  // Same-tick replay solves nothing twice.
  stepShipPower(f.ctx);
  expect(pendingPulses(f.db, "ship")?.get(laserDev.id)).toBeCloseTo(funded1, 6);
  // Remaining 11 ticks complete the 600 ms charge.
  for (let i = 0; i < 11; i++) f.tick();
  const charged = f.db.shipRailCharge.key.find("ship/laser");
  expect(charged.active).toBe(true);
  expect(charged.fundedJ).toBeCloseTo(110_000, 1);
  // Once fully funded, energy draw returns to idle while hold heat continues climbing until safe cutout.
  f.tick();
  expect(firingDemand()).toBeCloseTo(idleDemand, 0);
  const heatAfterCharge = f.db.shipWeaponCycle.key.find("ship/laser").heatJ;
  expect(heatAfterCharge).toBeGreaterThan(40_000);
  f.tick();
  expect(f.db.shipWeaponCycle.key.find("ship/laser").heatJ).toBeGreaterThan(
    heatAfterCharge,
  );
  // Continue holding until safe overheat cutout cancels the charge without firing.
  for (let i = 0; i < 140; i++) f.tick();
  expect(f.db.shipRailCharge.key.find("ship/laser").active).toBe(false);
  expect(f.db.shipWeaponCycle.key.find("ship/laser").heatJ).toBeGreaterThan(
    400_000,
  );
});

test("all shielded plans keep the field up at full thrust with weak or stopped reactors", () => {
  let shielded = 0;
  for (const { prefabId } of CURRENT_SHIP_PINS) {
    const { input, report } = compilePrefabShipSystems(
      prefabById(prefabId)!,
      CATALOG.revision,
    );
    const plan = powerDevices(input, "combat");
    const shields = plan.filter((d) => d.recovery);
    if (!shields.length) continue;
    shielded++;
    for (const fraction of [0, 0.3])
      for (const empty of [true, false]) {
        const devices = plan.map((d) =>
          d.generationW
            ? {
                ...d,
                alive: fraction > 0,
                generationW: d.generationW * fraction,
              }
            : d,
        );
        const result = stepPower(
          devices,
          report.networks,
          devices.map((d) => ({
            id: d.id,
            uuid: d.id,
            energyJ: empty && d.reserve ? 0 : d.capacityJ,
            running: d.generationW > 0,
          })),
        );
        for (const d of shields) {
          expect(result.supply[d.id], prefabId + " " + d.id).toBe(1);
          expect(result.limitedW?.[d.id] ?? d.demandW).toBeGreaterThanOrEqual(
            d.idleW,
          );
        }
      }
  }
  expect(shielded).toBeGreaterThan(0);
});

test("the large ship's charging railgun drains the capacitor progressively with shield recovery, and never falls back to grid on empty bank", () => {
  const f = fixture(prefabById("fed.l.bastion-plan")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const shield = () => f.db.shieldSector.rows[0].rechargePerS;
  f.tick();
  const recovery = shield();
  expect(recovery).toBeGreaterThan(0);
  // Idle railguns draw zero capacitor energy; no passive shipWeaponCharge row is filled.
  expect(f.db.shipWeaponCharge.key.find("ship/rail-s")).toBeUndefined();

  // Start an active charge on rail-s: 2.4 MJ over 2.4 s = 1000 kW = 50 kJ / tick.
  const railDev = f.device("rail-s");
  const startMicros = f.ctx.timestamp.microsSinceUnixEpoch;
  f.db.shipRailCharge.insert({
    key: "ship/rail-s",
    shipId: "ship",
    mountId: "rail-s",
    component: "railgun.lg",
    sequence: 1n,
    localHeading: 0,
    startedMicros: startMicros,
    readyMicros: startMicros + 2_400_000n,
    active: true,
    pilotId: "pilot",
    expiresMicros: startMicros + 20_000_000n,
    dueMicros: startMicros + 200_000n,
    recentRequests: [],
    deviceId: railDev.id,
    requiredJ: 2_400_000,
    fundedJ: 0,
    heatFactor: 1,
  });
  wakeShipPower(f.db, "ship");
  const bankBefore = f.device("capacitor").energyJ;
  f.tick();
  const funded1 = pendingPulses(f.db, "ship")?.get(railDev.id) ?? 0;
  expect(funded1).toBeCloseTo(50_000, 0);
  // Capacitor paid for both rail-s (50 kJ) and recovering shields.
  expect(bankBefore - f.device("capacitor").energyJ).toBeGreaterThan(50_000);
  expect(shield()).toBeCloseTo(recovery);

  // Isolating the capacitor preserves both the stored energy and the 50 kJ
  // already paid into the railgun. There is no fallback to the grid.
  const progress = () =>
    railChargeFundedJ(
      f.db,
      "ship",
      f.db.shipRailCharge.key.find("ship/rail-s")!,
    );
  const cap = f.device("capacitor");
  f.db.shipDeviceSwitch.insert({
    deviceId: cap.id,
    shipId: "ship",
    enabled: false,
  });
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(f.device("capacitor").energyJ).toBe(cap.energyJ);
  expect(progress()).toBeCloseTo(50_000, 0);
  f.db.shipDeviceSwitch.deviceId.delete(cap.id);

  // Setting an empty bank settles pending pulses into the authoritative charge row.
  f.charge("capacitor", 0);
  expect(f.db.shipRailCharge.key.find("ship/rail-s")!.fundedJ).toBeCloseTo(
    50_000,
    0,
  );
  f.tick();
  expect(progress()).toBeCloseTo(50_000, 0);
  expect(shield()).toBeCloseTo(recovery);
  expect(f.db.shieldSector.rows[0].powered).toBe(true);
});

test("a fighting Bastion writes one exact charge row per step and at most two meter rows a second", () => {
  const f = fixture(prefabById("fed.l.bastion-plan")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  for (let i = 0; i < 10; i++) f.tick();
  const m = meter(f);
  for (let i = 0; i < 20; i++) f.tick();
  const { writes } = m.take();
  expect(writes["shipCharge.update"]).toBe(20);
  expect(writes["shipPowerMeter.update"]).toBeLessThanOrEqual(2);
  expect(writes["shipWeaponCharge.update"]).toBeUndefined();
  expect(writes["shipRun.update"]).toBeUndefined();
  const exact = currentShipPower(f.ctx, "ship")!;
  expect(exact.energyJ).toBeCloseTo(
    devicesOf(f.db, "ship").reduce((n, d) => n + d.energyJ, 0),
  );
  expect(exact.generationW).toBeLessThan(exact.demandW);
  const meterRow = f.db.shipPowerMeter.rows[0];
  expect(meterRow.generationW).toBeGreaterThan(meterRow.demandW);
});

test("a replacement laser cannot inherit the old installed device's active charge", () => {
  const f = fixture(prefabById("fed.m.crest")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const old = f.device("laser");
  const startMicros = f.ctx.timestamp.microsSinceUnixEpoch;
  f.db.shipRailCharge.insert({
    key: "ship/laser",
    shipId: "ship",
    mountId: "laser",
    component: "laser-cannon.md",
    sequence: 1n,
    localHeading: 0,
    startedMicros: startMicros,
    readyMicros: startMicros + 600_000n,
    active: true,
    pilotId: "pilot",
    expiresMicros: startMicros + 5_000_000n,
    dueMicros: startMicros + 200_000n,
    recentRequests: [],
    deviceId: old.id,
    requiredJ: 110_000,
    fundedJ: 0,
    heatFactor: 1,
  });
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(pendingPulses(f.db, "ship")?.get(old.id)).toBeGreaterThan(0);
  replaceInstalledPowerDevice(f.ctx, "ship", "mount:laser", old.id);
  expect(f.db.shipRailCharge.key.find("ship/laser").active).toBe(false);
  expect(f.db.shipRailCharge.key.find("ship/laser").fundedJ).toBe(0);
  f.compile();
  f.tick();
  expect(f.device("laser").id).not.toBe(old.id);
  expect(f.db.shipRailCharge.key.find("ship/laser").active).toBe(false);
});

test("supercruise isolates weapons and shields even during spool-up without fresh helm input", () => {
  const f = fixture(prefabById("fed.l.bastion")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const sectors = f.db.shieldSector.rows;
  const power = () => JSON.parse(currentShipPower(f.ctx, "ship")!.supplyJson);
  expect(sectors).toHaveLength(8);
  expect(power()["mount:flak"]).toBe(1);
  const transit = { shipId: "ship", speed: 0, reason: "" };
  f.db.shipTransit.insert(transit);
  f.tick();
  expect(sectors.every((s: any) => !s.powered && !s.rechargePerS)).toBe(true);
  for (const mount of ["flak", "pd", "missiles-p", "shield", "shieldgen"])
    expect(power()["mount:" + mount], mount).toBe(0);
  f.db.shipTransit.shipId.update({ ...transit, reason: "Arrived" });
  f.tick();
  expect(sectors.every((s: any) => s.powered)).toBe(true);
  expect(power()["mount:flak"]).toBe(1);
});

test("Bastion qualifies all eight sectors, pays for recovery and loses protection with the emitter", () => {
  const f = fixture(prefabById("fed.l.bastion")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const sectors = f.db.shieldSector.rows;
  expect(sectors).toHaveLength(8);
  // Cold start: 2400 HP at 60 HP/s through the fitted grid takes 40 seconds. Spread over the 1358 m²
  // of this hull, each side holds 209 of it (300 on the 942 m² of a Wayfarer).
  const full = (2400 / 1358) * 118;
  expect(sectors.every((s: any) => s.powered && s.chargeHp < 1)).toBe(true);
  for (let i = 0; i < 400; i++) f.tick();
  for (const s of sectors) expect(s.chargeHp / full).toBeCloseTo(0.5, 1);
  for (let i = 0; i < 405; i++) f.tick();
  expect(
    sectors.every((s: any) => s.powered && s.chargeHp === s.capacityHp),
  ).toBe(true);
  expect(sectors[0].capacityHp / full).toBeCloseTo(1, 2);
  const idle = currentShipPower(f.ctx, "ship")!.demandW;
  f.db.shieldSector.key.update({ ...sectors[0], chargeHp: 20 });
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(sectors[0].chargeHp).toBeCloseTo(20 + (full / 40) * 8 * 0.05, 1);
  expect(currentShipPower(f.ctx, "ship")!.demandW - idle).toBeCloseTo(198000);
  f.damage("shield", 0);
  f.tick();
  expect(sectors.some((s: any) => s.powered || s.chargeHp)).toBe(false);
});

test("Marauder meters delivered main impulse exactly once, other drives retain power on an empty tank", () => {
  const f = fixture(prefabById("rj.m.marauder")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const tank = () => tanksOf(f.db, "ship")[0]!;
  const initial = tank().remainingL;
  const draw = () => currentShipPower(f.ctx, "ship")!.demandW;
  const idle = draw();
  const burn = (mount: string) => {
    f.db.constructionFlightFitting.insert({
      id: mount,
      shipId: "ship",
      sourceDeviceId: "mount-" + mount,
    });
    f.fire({ id: mount, newtonSeconds: 50000 });
    f.tick();
  };
  burn("block");
  const blockDraw = draw() - idle;
  expect(tank().remainingL).toBeLessThan(initial);
  const remaining = tank().remainingL;
  f.tick();
  expect(tank().remainingL).toBe(remaining);
  burn("salvage-md");
  expect(draw() - idle).toBeGreaterThan(blockDraw);
  expect(tank().remainingL).toBe(remaining);
  settleShip(f.db, "ship");
  f.db.shipPropellant.id.update({ ...tank(), remainingL: 0 });
  f.tick();
  const supply = JSON.parse(currentShipPower(f.ctx, "ship")!.supplyJson);
  expect(supply["mount:block"]).toBe(0);
  expect(supply["mount:salvage-md"]).toBe(1);
  f.compile();
  f.tick();
  expect(tank().remainingL).toBe(0);
});

test.each([
  ["starboard", 336_000],
  ["port", 336_000],
  ["fore", 56_000],
  ["aft", 56_000],
] as const)(
  "Bastion RCS meters a half-load burn on the %s nozzle",
  (direction, rating) => {
    const f = fixture(prefabById("fed.l.bastion")!);
    installPrefabPower(f.ctx, "ship");
    f.compile();
    f.tick();
    f.tick();
    const tank = () => f.fuel()[0]!;
    const before = tank();
    f.db.constructionFlightFitting.insert({
      id: "jet",
      shipId: "ship",
      sourceDeviceId: `mount-rcs-bow-p#${direction}`,
    });
    f.fire({ id: "jet", newtonSeconds: rating * 0.5 * 0.05 });
    f.tick();
    expect(before - tank()).toBeCloseTo(0.5 * 0.04 * 0.05, 8);
  },
);

test("a saved Bastion with a stale propulsion report backfills installed ratings through the normal power and flight queues", () => {
  const doc = prefabById("fed.l.bastion")!;
  const f = fixture(doc);
  installFlight(f, prefabFlightModel(doc, CATALOG));
  const failed = f.db.constructionFlightFitting.id.find("mount-xl-p");
  f.db.constructionFlightFitting.id.update({ ...failed, availability: 0 });
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const input = () => readConstructionFlightInput(f.ctx, "ship");
  // Prior saves used the common engine ratings at the same hardware pin.
  compileDirtyFlights(f.db, () => {
    const old = input();
    return { ...old, parts: old.parts.map(({ thrustScale, ...part }) => part) };
  });
  const old = f.db.constructionFlightCompiled.shipId.find("ship");
  expect(old.status).toBe("ready");
  const saved = () => [
    f.db.constructionInstance.rows,
    f.db.constructionFlightBinding.rows,
    f.db.constructionFlightFitting.rows,
  ];
  const before = structuredClone(saved());
  const report = f.db.shipSystemsState.shipId.find("ship");
  // Bastion r4, ship-components-v1@4 before installation ratings entered the systems hash.
  const priorHash =
    "995db7a33eab929083abac8525bc8f04e982710153bfde24c46c2af444eb7456";
  expect(report.inputHash).not.toBe(priorHash);
  for (const table of [f.db.shipSystemsState, f.db.shipPowerState]) {
    table.shipId.update({ ...table.shipId.find("ship"), inputHash: priorHash });
  }
  f.tick();
  expect(currentShipPower(f.ctx, "ship")).toBeUndefined();
  // The first tick sees the stale report and cuts actuation. Next tick
  // updates the systems report, restores supply and queues flight again.
  expect(compileDirtyFlights(f.db, input).attempted).toBe(1);
  const pending = f.db.constructionFlightCompiled.shipId.find("ship");
  expect(JSON.parse(pending.envelopeJson).forward).toBe(0);
  expect(stepShipSystems(f.ctx).changed).toBe(1n);
  f.tick();
  expect(currentShipPower(f.ctx, "ship")!.inputHash).toBe(report.inputHash);
  expect(compileDirtyFlights(f.db, input)).toMatchObject({
    changed: 1,
    rejected: 0,
  });
  const current = f.db.constructionFlightCompiled.shipId.find("ship");
  expect(current.definitionHash).toBe(old.definitionHash);
  expect(current.inputHash).not.toBe(old.inputHash);
  expect(current.contributionsJson).toBe(old.contributionsJson);
  expect(JSON.parse(current.actuatorsJson)).toContainEqual(
    expect.objectContaining({
      id: failed.id,
      maxThrustN: 152000,
      availability: 0,
    }),
  );
  expect(JSON.parse(current.envelopeJson).reverse).toBeGreaterThan(
    4 * JSON.parse(old.envelopeJson).reverse,
  );
  expect(saved()).toEqual(before);
  f.tick();
  expect(compileDirtyFlights(f.db, input).attempted).toBe(0);
});

function physicalSwitchFixture(prefabId = "fed.s.wren") {
  const doc = prefabById(prefabId)!;
  const f = fixture(doc);
  const { db, ctx } = f;
  const rev = prefabId === "fed.l.bastion" ? 101n : 102n;
  const instance = db.constructionInstance.id.find("ship");
  db.constructionInstance.id.update({
    ...instance,
    revision: rev,
    workspaceId: "trusted-starter-templates",
    blueprintId: "trusted-prefab:" + prefabId,
    spawnDeckId: "deck-0",
  });
  db.authSession.insert({
    owner: OWNER,
    game: true,
    expiresMicros: 1_000_000_000n,
  });
  db.constructionDeck.insert({ id: "deck-0", instanceId: "ship" });
  const aboard = { characterId: "pilot", instanceId: "ship", deckId: "deck-0" };
  db.constructionLocation.insert(aboard);
  db.gameShipAccess.insert({
    ...aboard,
    owner: OWNER,
    shipId: "ship",
    instanceRevision: rev,
    templateSha256: instance.blueprintSha256,
    lifecycle: "active",
  });
  db.worldAdmission.insert({
    owner: OWNER,
    characterId: "pilot",
    shipId: "ship",
    systemId: SHARED_SYSTEM_SEED.systemId,
  });
  const stand = (localX: number, localY: number) =>
    db.character.id.update({
      ...db.character.id.find("pilot"),
      connected: true,
      localX,
      localY,
    });
  stand(0, -4.6);
  installFlight(f, prefabFlightModel(doc, CATALOG));
  installPrefabPower(ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const toggle = (mountId: string, enabled: boolean, expectedRevision = 0n) =>
    setShipDeviceEnabled(ctx, {
      shipId: "ship",
      deviceId: f.device(mountId).id,
      mountId,
      enabled,
      expectedRevision,
    });
  return { ...f, stand, toggle };
}
test("nearby owner shuts off a generator and must black-start it with real stored power", () => {
  const f = physicalSwitchFixture();
  const battery = f.device("battery").energyJ;
  f.toggle("reactor", false);
  expect(f.device("battery").energyJ).toBe(battery);
  expect(
    ownShipSwitches(f.ctx).find((s) => s.mountId === "reactor"),
  ).toMatchObject({ revision: 1n, enabled: false });
  expect(() => f.toggle("reactor", true)).toThrow("Switch state changed");
  f.tick();
  expect(f.device("reactor").running).toBe(false);
  expect(currentShipPower(f.ctx, "ship")!.generationW).toBe(0);
  expect(f.device("battery").energyJ).toBeLessThan(battery);
  f.toggle("reactor", true, 1n);
  f.tick();
  expect(f.device("reactor").running).toBe(true);
  expect(currentShipPower(f.ctx, "ship")!.generationW).toBe(0);
  f.tick();
  expect(currentShipPower(f.ctx, "ship")!.generationW).toBeGreaterThan(0);
});
test("a reactor with empty batteries starts by hand after four seconds beside it, and no other does (#1220)", () => {
  const f = physicalSwitchFixture();
  f.toggle("reactor", false);
  f.tick();
  f.charge("battery", 0);
  f.toggle("reactor", true, 1n);
  f.tick();
  expect(f.device("reactor").running).toBe(false);
  expect(currentShipPower(f.ctx, "ship")!.corePowered).toBe(false);
  const handle = (step: string) =>
      startReactorByHand(f.ctx, {
        shipId: "ship",
        mountId: "reactor",
        deviceId: f.device("reactor").id,
        step,
      }),
    wait = (ms: number) => {
      f.ctx.timestamp = {
        microsSinceUnixEpoch:
          f.ctx.timestamp.microsSinceUnixEpoch + BigInt(ms) * 1000n,
      };
    };
  expect(() => handle("finish")).toThrow("Hold on");
  handle("begin");
  wait(3900);
  expect(() => handle("finish")).toThrow("Hold on");
  wait(100);
  const { localX, localY } = f.db.character.id.find("pilot");
  f.stand(localX, localY + 40);
  expect(() => handle("finish")).toThrow("within reach");
  f.stand(localX, localY);
  handle("finish");
  f.tick();
  f.tick();
  expect(f.device("reactor").running).toBe(true);
  expect(currentShipPower(f.ctx, "ship")!.corePowered).toBe(true);
});
test("a computer patched by hand steers the ship again, a broken one does not (#422)", () => {
  const f = physicalSwitchFixture();
  const steers = () => {
    wakeShipPower(f.db, "ship");
    f.tick();
    return currentShipPower(f.ctx, "ship")!.corePowered;
  };
  f.damage("core", 0);
  expect(steers()).toBe(false);
  f.damage("core", 0.5);
  expect(steers()).toBe(true);
});
test("an empty helm lets guns and sensors rest, and a hit brings their load back at once (#1220)", () => {
  const f = physicalSwitchFixture("fed.l.bastion");
  const demand = () => currentShipPower(f.ctx, "ship")!.demandW;
  // The rail pulses finish filling before measuring standby.
  settle(f);
  const rest = demand();
  f.db.shipDefense.insert({
    shipId: "ship",
    untilMicros: f.ctx.timestamp.microsSinceUnixEpoch + 30_000_000n,
  });
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(demand()).toBeGreaterThan(rest * 1.2);
});
test("a berth feeds a dead ship: it fills the battery and starts the reactor (#1220)", () => {
  const f = physicalSwitchFixture();
  f.toggle("reactor", false);
  f.charge("battery", 0);
  f.tick();
  expect(currentShipPower(f.ctx, "ship")!.corePowered).toBe(false);
  f.db.stationBerthClaim.insert({ shipId: "ship", phase: "docked" });
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(currentShipPower(f.ctx, "ship")!.corePowered).toBe(true);
  const slow = f.device("battery").energyJ;
  expect(slow).toBeGreaterThan(0);
  f.toggle("reactor", true, 1n);
  f.tick();
  f.tick();
  expect(f.device("reactor").running).toBe(true);
  // Its own reactor fills it faster than the line from the station.
  const before = f.device("battery").energyJ;
  f.tick();
  expect(f.device("battery").energyJ - before).toBeGreaterThan(slow);
});
test("a drive isolator removes actual IFCS authority without consuming fuel or removing fittings", () => {
  const f = physicalSwitchFixture();
  const availability = () => {
    const d = compileFlightDefinition(
      readConstructionFlightInput(f.ctx, "ship"),
    );
    if (d.status !== "ready") throw Error(d.reason);
    return d.actuators.find((a) => a.id.startsWith("mount-main-c"))!
      .availability;
  };
  const fuel = f.fuel();
  expect(availability()).toBeGreaterThan(0);
  f.toggle("main-c", false);
  f.tick();
  expect(availability()).toBe(0);
  f.toggle("main-c", true, 1n);
  f.tick();
  expect(availability()).toBeGreaterThan(0);
  expect(f.fuel()).toEqual(fuel);
});
test("ship systems turns any engine off from anywhere aboard, and only for the owner or the pilot", () => {
  const f = physicalSwitchFixture();
  const set = (mountId: string, enabled: boolean, ctx = f.ctx) =>
    setShipEngineEnabled(ctx, { shipId: "ship", mountId, enabled });
  const plan = () => {
    f.tick();
    f.tick();
    compileDirtyFlights(f.db, () => readConstructionFlightInput(f.ctx, "ship"));
    const row = f.db.constructionFlightCompiled.shipId.find("ship");
    expect(row.status).toBe("ready");
    const actuators: { id: string; availability: number }[] = JSON.parse(
      row.actuatorsJson,
    );
    return {
      ...JSON.parse(row.envelopeJson),
      off: actuators.filter((a) => a.availability === 0).map((a) => a.id),
    };
  };
  // Out of reach of every panel.
  f.stand(0, -1);
  const all = plan(),
    demandW = currentShipPower(f.ctx, "ship")!.demandW;
  expect(all.off).toEqual([]);

  set("main-c", false);
  set("main-c", false);
  set("rcs-bow-p", false);
  const some = plan();
  expect(some.off.length).toBeGreaterThan(2);
  expect(
    some.off.every((id: string) => /^mount-(main-c|rcs-bow-p)/.test(id)),
  ).toBe(true);
  expect(some.forward).toBeGreaterThan(0);
  expect(some.forward).toBeLessThan(all.forward);
  expect(currentShipPower(f.ctx, "ship")!.demandW).toBeLessThan(demandW);
  // The same switch as the one on the panel.
  expect(
    ownShipSwitches(f.ctx).find((s) => s.mountId === "main-c"),
  ).toMatchObject({ enabled: false, revision: 1n });

  for (const id of ["reactor", "battery", "none"])
    expect(() => set(id, false)).toThrow("not on this ship");
  expect(() => set("main-c", true, { ...f.ctx, sender: GUEST })).toThrow();
  const pilot = f.db.character.id.find("pilot");
  f.db.character.id.update({ ...pilot, shipId: "other" });
  expect(() => set("main-c", true)).toThrow("not aboard");
  f.db.character.id.update(pilot);
  // Aboard, but neither its owner nor at the helm.
  const access = f.db.gameShipAccess.rows.pop();
  expect(() => set("main-c", true)).toThrow("Only the owner or the pilot");
  f.db.gameShipAccess.insert(access);

  for (const id of ["main-p", "main-s"]) set(id, false);
  expect(plan().forward).toBeLessThan(some.forward);
  for (const id of ["main-p", "main-c", "main-s", "rcs-bow-p"]) set(id, true);
  expect(plan()).toEqual(all);
});
test("switches check current owner, UUID, seating, health, range and partitions", () => {
  const f = physicalSwitchFixture();
  expect(ownShipSwitches({ ...f.ctx, sender: GUEST })).toEqual([]);
  // Whatever has power in it has a switch, and a radiator has none.
  const switched = ownShipSwitches(f.ctx).map((s) => s.mountId);
  expect(switched).toContain("battery");
  expect(
    prefabById("fed.s.wren")!
      .mounts.filter((m) => m.component.startsWith("radiator."))
      .filter((m) => switched.includes(m.id)),
  ).toEqual([]);
  expect(() =>
    setShipDeviceEnabled(f.ctx, {
      shipId: "ship",
      deviceId: f.device("main-c").id,
      mountId: "reactor",
      enabled: false,
      expectedRevision: 0n,
    }),
  ).toThrow();
  // On the other side of the engineering partition, 0.6 m from the case.
  f.stand(-1.25, -2.5);
  expect(() => f.toggle("reactor", false)).toThrow();
  f.stand(0, -1);
  expect(
    ownShipSwitches(f.ctx).find((s) => s.mountId === "reactor")?.reachable,
  ).toBe(false);
  expect(() => f.toggle("reactor", false)).toThrow();
  // On foot it goes from a step away, from a seat only at an arm's length (#864).
  const reachable = () =>
    ownShipSwitches(f.ctx).find((s) => s.mountId === "reactor")?.reachable;
  const at = Array.from({ length: 40 }, (_, i) => -4.6 - i * 0.05),
    seated = (y: number) => {
      f.stand(0, y);
      const onFoot = reachable();
      f.db.constructionPilotSeat.insert({ characterId: "pilot" });
      const fromSeat = reachable();
      f.db.constructionPilotSeat.characterId.delete("pilot");
      return [onFoot, fromSeat];
    };
  expect(seated(at[0]!)).toEqual([true, true]);
  const far = at.find((y) => seated(y)[0] && !seated(y)[1])!;
  f.stand(0, far);
  f.db.couchSeat.insert({ characterId: "pilot", objectId: "bench" });
  expect(() => f.toggle("reactor", false)).toThrow();
  f.db.couchSeat.characterId.delete("pilot");
  f.stand(0, -4.6);
  f.db.characterVitals.insert({
    characterId: "pilot",
    state: "dead",
    health: 0,
    maxHealth: 100,
  });
  expect(ownShipSwitches(f.ctx)).toEqual([]);
  expect(() => f.toggle("reactor", false)).toThrow();
  expect(f.db.shipDeviceSwitch.rows).toEqual([]);
});
test("the helm switches everything aboard, however far away", () => {
  const f = physicalSwitchFixture();
  f.stand(0, -1);
  expect(() => f.toggle("reactor", false)).toThrow(/within reach/);
  f.db.constructionPilotSeat.insert({ characterId: "pilot" });
  expect(ownShipSwitches(f.ctx).every((s) => s.atConsole)).toBe(true);
  f.toggle("reactor", false);
  f.tick();
  expect(f.device("reactor").running).toBe(false);
});
/** The reactors and drives whose own switch is in reach. */
const atHand = (ctx: Parameters<typeof ownShipSwitches>[0]) =>
  ownShipSwitches(ctx)
    .filter((s) => s.reachable && /reactor|drive/.test(s.mountId))
    .map((s) => s.mountId);
test("Bastion exposes each reactor independently within reach of its own casing", () => {
  const f = physicalSwitchFixture("fed.l.bastion");
  f.stand(0.22, -12.85);
  expect(atHand(f.ctx)).toEqual(["reactor"]);
  expect(() => f.toggle("reactor-2", false)).toThrow(/within reach/);
  f.stand(-0.6, -13.5);
  expect(atHand(f.ctx)).toEqual(["reactor-2"]);
  f.toggle("reactor-2", false);
  f.tick();
  expect(f.device("reactor-2").running).toBe(false);
  f.stand(0.22, -12.85);
  expect(
    ownShipSwitches(f.ctx).find((s) => s.mountId === "reactor-2"),
  ).toMatchObject({ reachable: false, enabled: false });
  expect(() => f.toggle("reactor-2", true, 1n)).toThrow(/within reach/);
  expect(f.device("reactor").running).toBe(true);
});
test("Bastion uses the casing edge rather than its distant centre and exposes the pod drive inside the hull", () => {
  const f = physicalSwitchFixture("fed.l.bastion");
  f.stand(2, -13.5);
  expect(atHand(f.ctx)).toEqual(["reactor"]);
  f.toggle("reactor", false);
  f.tick();
  expect(f.device("reactor").running).toBe(false);
  expect(f.device("reactor-2").running).toBe(true);
  f.stand(8, -11.25);
  expect(atHand(f.ctx)).toEqual(["pod-s-drive"]);
});

import { ownRepairBays, supplyRepairBay, setRepairBay } from "./repair-bay";
import { SHIP_OPERATOR } from "./ship-operator";
test("installed bay escrows parts, pauses on isolation, launches once and repairs only reserved targets", () => {
  const f = fixture(),
    { ctx, db } = f;
  db.character.id.update({ ...db.character.id.find("pilot"), connected: true });
  db.shipMountSlot.insert({
    shipId: "ship",
    mountId: "rad-a",
    frameKind: "roof.fixed.md",
    componentDefinitionId: "drone-bay.md",
    socketedItemId: "bay-1",
    deckId: "main",
  });
  installPrefabPower(ctx, "ship");
  f.compile();
  const device = f.device("rad-a");
  expect(device.definition).toContain("drone-bay.md");
  const args = { deviceId: device.id, operationId: "test-drone-1" };
  const op = {
    ...ctx,
    env: { SIDEREAL_TEST_REPAIR_STOCK: "1" },
    sender: Identity.fromString(SHIP_OPERATOR),
  };
  expect(() => supplyRepairBay(ctx, args)).toThrow(/operator/);
  supplyRepairBay(op, args);
  supplyRepairBay(op, args);
  expect(() =>
    supplyRepairBay(op, { ...args, operationId: "duplicate-load" }),
  ).toThrow(/remaining/);
  expect(ownRepairBays({ ...ctx, sender: GUEST })).toEqual([]);
  const report = () => ownRepairBays(ctx)[0];
  const drones = () => JSON.parse(report().dronesJson);
  const tick = (n: number) => {
    for (let i = 0; i < n; i++) f.tick();
  };
  tick(4);
  expect(report().enabled).toBe(false);
  expect(report().manufacturing).toBe("repair-drone");
  expect(drones()).toHaveLength(0);
  const midBatchRev = report().revision;
  expect(midBatchRev).toBeGreaterThan(1n);
  tick(3);
  // Bay revision bumps when stock changes, never every frame while crafting.
  expect(report().revision).toBe(midBatchRev);
  const before = report().remainingMs;
  db.shipDeviceSwitch.insert({
    deviceId: device.id,
    shipId: "ship",
    enabled: false,
  });
  tick(5);
  expect(report().remainingMs).toBe(before);
  db.shipDeviceSwitch.deviceId.delete(device.id);
  db.shipTransit.insert({ shipId: "ship", reason: "" });
  tick(5);
  db.shipTransit.shipId.delete("ship");
  expect(report().remainingMs).toBe(before);
  tick(2180);
  expect(drones()).toHaveLength(2);
  expect(report().patches).toBe(8);
  const revBeforePause = report().revision;
  const settings = {
    deviceId: device.id,
    enabled: false,
    expectedRevision: revBeforePause,
  };
  expect(() => setRepairBay({ ...ctx, sender: GUEST }, settings)).toThrow();
  setRepairBay(ctx, settings);
  expect(() => setRepairBay(ctx, { ...settings, enabled: true })).toThrow(
    /changed/,
  );
  const voxel = (vx: number) => ({
    shipId: "ship",
    id: "ship:0:" + vx + ":0:1",
    deckIndex: 0,
    vx,
    vy: 0,
    vz: 1,
    revision: 1n,
    updatedMicros: 1n,
    integrity: 0,
  });
  db.shipVoxelDamage.insert(voxel(3));
  db.shipVoxelDamage.insert(voxel(4));
  tick(12);
  expect(report().patches).toBe(8);
  setRepairBay(ctx, {
    ...settings,
    enabled: true,
    expectedRevision: revBeforePause + 1n,
  });
  tick(12);
  expect(report().patches).toBe(6);
  expect(drones().every((d: any) => d.carryingPatch)).toBe(true);
  // Replace a row at the same revision while welding. The old reservation must be refunded.
  db.shipVoxelDamage.id.update({ ...voxel(4), updatedMicros: 2n });
  tick(2);
  db.shipVoxelDamage.id.delete(voxel(4).id);
  tick(200);
  expect(db.shipVoxelDamage.rows).toHaveLength(0);
  expect(report().patches).toBe(7);
  expect(drones().every((d: any) => d.phase === "docked")).toBe(true);
  // An opted-in, stocked bay can restore the very computer that normally
  // assigns work, with no computer order or new input from the controller.
  const core = prefabById("fed.s.wren")!.mounts.find((m) => m.id === "core")!;
  const coreHit = {
    shipId: "ship",
    id: "ship|mount:core",
    objectId: "mount:core",
    componentId: core.component,
    hp: 0,
    maxHp: 80,
    state: "destroyed",
    performance: 0,
    revision: 1n,
    updatedMicros: 20n,
  };
  db.shipComponentDamage.insert(coreHit);
  f.compile();
  wakeShipPower(db, "ship");
  tick(1);
  expect(currentShipPower(ctx, "ship")?.corePowered).toBe(false);
  tick(300);
  expect(db.shipComponentDamage.id.find(coreHit.id)).toBeFalsy();
  expect(report().patches).toBe(6);
  // This fixture ticks power in isolation. Perform the next systems rebuild
  // that the world normally runs after repairMount invalidates the solve.
  f.compile();
  tick(2);
  expect(currentShipPower(ctx, "ship")?.corePowered).toBe(true);
  // A component repair restores just the matching fitting, including its revision barrier.
  db.constructionFlightBinding.insert({ shipId: "ship", revision: 8n });
  for (const mount of ["main-c", "main-p"])
    db.constructionFlightFitting.insert({
      id: mount,
      shipId: "ship",
      sourceDeviceId: "mount-" + mount + "#engine",
      kind: "actuator",
      revision: 1n,
      installed: true,
      availability: 0,
    });
  db.shipComponentDamage.insert({
    shipId: "ship",
    objectId: "mount:main-c",
    id: "ship|mount:main-c",
    hp: 0,
    maxHp: 180,
    performance: 0,
    componentId: "thrust-block.sm",
    revision: 1n,
    updatedMicros: 55n,
  });
  f.compile();
  tick(220);
  expect(db.shipComponentDamage.rows).toHaveLength(0);
  expect(db.constructionFlightFitting.id.find("main-c")).toMatchObject({
    availability: 1,
    revision: 2n,
  });
  expect(db.constructionFlightFitting.id.find("main-p").availability).toBe(0);
  // 180 missing health: two kits, one per started 120 (#422).
  expect(report().patches).toBe(4);
  replaceInstalledPowerDevice(ctx, "ship", "mount:rad-a", device.id);
  const replaced = ownRepairBays(ctx);
  expect(replaced).toHaveLength(1);
  expect(replaced[0].deviceId).not.toBe(device.id);
  expect(replaced[0]).toMatchObject({
    mountId: "mount:rad-a",
    revision: 0n,
    enabled: false,
    patches: 0,
    manufacturing: "",
    remainingMs: 0,
    dronesJson: "[]",
    stockJson: "{}",
    canTransfer: false,
  });
}, 20000);

test("a lit burner draws extra propellant and power per impulse, and braking bills every newton", () => {
  const f = fixture(prefabById("rj.m.marauder")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const tank = () => tanksOf(f.db, "ship")[0]!;
  const idle = currentShipPower(f.ctx, "ship")!.demandW;
  f.db.constructionFlightFitting.insert({
    id: "block",
    shipId: "ship",
    sourceDeviceId: "mount-block",
  });
  f.db.shipAfterburner.insert({ shipId: "ship", mode: "" });
  const burn = (next: string, newtonSeconds: number) => {
    f.db.shipAfterburner.shipId.update({ shipId: "ship", mode: next });
    const before = tank().remainingL;
    f.fire({ id: "block", newtonSeconds });
    f.tick();
    return {
      fuel: before - tank().remainingL,
      watts: currentShipPower(f.ctx, "ship")!.demandW - idle,
    };
  };
  // Compare at rated impulse. An oversized sample clips to different caps
  // for normal thrust, afterburner and the high-authority reverse burn.
  const drive = shipComponentCatalogFor(CATALOG.revision).components.find(
    (c) => c.id === "thrust-block.lg",
  )!;
  const rated = drive.propulsion!.thrustKn * 1000 * 0.05;
  const plain = burn("", rated);
  expect(plain.fuel).toBeGreaterThan(0);
  const lit = burn("burn", rated * 1.8);
  expect(lit.fuel / plain.fuel).toBeCloseTo(1.8 * 1.6, 8);
  expect(lit.watts).toBeGreaterThan(plain.watts);
  expect(burn("brake", rated * 3).fuel).toBeCloseTo(plain.fuel * 3, 9);
});

test("a reverse RCS burn charges the cluster and leaves idle mains alone", () => {
  const doc = prefabById("rj.m.marauder")!,
    f = fixture(doc);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const jet = doc.mounts.find((m) => m.component.startsWith("rcs"))!;
  const part = shipComponentCatalogFor(CATALOG.revision).components.find(
    (c) => c.id === jet.component,
  )!;
  const rated = part.propulsion!.thrustKn * 1000 * 0.05;
  f.db.constructionFlightFitting.insert({
    id: "jet",
    shipId: "ship",
    sourceDeviceId: "mount-" + jet.id + "#aft",
  });
  f.db.shipAfterburner.insert({ shipId: "ship", mode: "" });
  const burn = (lit: boolean) => {
    f.db.shipAfterburner.shipId.update({
      shipId: "ship",
      mode: lit ? "burn" : "",
    });
    const left = () => f.fuel().reduce((a, b) => a + b, 0);
    const before = left();
    f.fire(
      { id: "jet", newtonSeconds: rated * (lit ? 1.8 : 1) },
      lit ? new Set(["jet"]) : undefined,
    );
    f.tick();
    return {
      fuel: before - left(),
      watts: currentShipPower(f.ctx, "ship")!.demandW,
    };
  };
  const plain = burn(false),
    boosted = burn(true);
  expect(boosted.fuel / plain.fuel).toBeCloseTo(1.8 * 1.6, 6);
  expect(boosted.watts).toBeGreaterThan(plain.watts);
  expect(burn(false).fuel).toBeCloseTo(plain.fuel, 8);
});

test("Light Touch saves the pilot's manoeuvring jets a quarter, and not the main drive", () => {
  const f = fixture(prefabById("rj.m.marauder")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  const jet = prefabById("rj.m.marauder")!.mounts.find((m) =>
    m.component.startsWith("rcs"),
  )!;
  const main = prefabById("rj.m.marauder")!.mounts.find((m) =>
    m.component.startsWith("thrust-block"),
  )!;
  for (const m of [jet, main])
    f.db.constructionFlightFitting.insert({
      id: m.id,
      shipId: "ship",
      sourceDeviceId: "mount-" + m.id,
    });
  f.db.station.insert({ shipId: "ship", occupantId: "nobody" });
  f.db.characterTalent.insert({
    key: "k",
    characterId: "me",
    node: "light-touch",
  });
  const burn = (id: string, by: string) => {
    f.db.station.shipId.update({ shipId: "ship", occupantId: by });
    const left = () => f.fuel().reduce((sum, litres) => sum + litres, 0);
    const before = left();
    f.fire({ id, newtonSeconds: 20 });
    f.tick();
    return before - left();
  };
  expect(burn(jet.id, "nobody")).toBeGreaterThan(0);
  expect(burn(jet.id, "me") / burn(jet.id, "nobody")).toBeCloseTo(0.75, 6);
  expect(burn(main.id, "me") / burn(main.id, "nobody")).toBeCloseTo(1, 6);
});

/** Count row reads and writes the step makes, by table and operation. */
function meter(f: ReturnType<typeof fixture>) {
  const db = f.ctx.db;
  const counts = new Map<string, number>();
  const count = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  const wrap = (target: any, name: string): any =>
    new Proxy(target, {
      get: (t, key: string) => {
        const value = t[key];
        if (typeof value === "object" && value && key !== "rows")
          return wrap(value, name);
        if (typeof value !== "function") return value;
        return (...args: any[]) => {
          count(`${name}.${key}`);
          return value(...args);
        };
      },
    });
  f.ctx.db = new Proxy({} as any, {
    get: (_, name: string) => db[name] && wrap(db[name], name),
  });
  return {
    take() {
      const result = Object.fromEntries(counts);
      counts.clear();
      const writes = Object.entries(result).filter(([key]) =>
        /\.(insert|update|delete)$/.test(key),
      );
      return { reads: result, writes: Object.fromEntries(writes) };
    },
  };
}
test("the ping lamp reads only charge crossings, using the same rounded joules as the meter", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  const m = meter(f);
  const db = f.ctx.db;
  const view = Object.create(db, placedShips(db));
  const put = (energyJ: number) =>
    savePowerMeter(
      db,
      "ship",
      [],
      { energyJ, generationW: 1, demandW: 0 },
      1n,
      true,
      () => ({ thermal: 0, em: 0 }),
    );
  put(49_990);
  expect(shownLowPingCharge(view, "ship")).toBe(true);
  m.take();
  put(40_000);
  expect(m.take().writes).toEqual({ "shipPowerMeter.update": 1 });
  expect(shownLowPingCharge(view, "ship")).toBe(true);
  expect(m.take().reads["shipPowerMeter.find"]).toBeUndefined();
  put(49_999); // Four significant digits bring the meter to exactly 50,000.
  expect(shownLowPingCharge(view, "ship")).toBe(false);
  expect(m.take().writes["shipPingCharge.update"]).toBe(1);
  put(20_000);
  const [row] = f.db.shipPingCharge.rows;
  f.db.shipPingCharge.id.update({ ...row, costJ: 1, low: false });
  expect(shownLowPingCharge(view, "ship")).toBe(true);
  f.db.shipPingCharge.id.delete(row.id);
  expect(shownLowPingCharge(view, "ship")).toBe(true);
});
/** What stepWorld stores after the power step in the same transaction. */
function scheduleAt(f: ReturnType<typeof fixture>, micros: bigint) {
  f.ctx.timestamp = { microsSinceUnixEpoch: micros };
  stepShipPower(f.ctx);
  f.db.worldStep.rows.splice(0, 1, { id: 0, last: micros });
}
const at = (f: ReturnType<typeof fixture>, micros: bigint) => ({
  ...f.ctx,
  timestamp: { microsSinceUnixEpoch: micros },
});
function settle(f: ReturnType<typeof fixture>) {
  for (const row of [...f.db.shieldSector.rows])
    f.db.shieldSector.key.update({ ...row, chargeHp: row.capacityHp });
  // A large rail needs ten seconds for its first pulse, then the bank refills.
  const ticks = f.db.shipWeaponCharge.rows.length ? 340 : 60;
  for (let i = 0; i < ticks; i++) f.tick();
}

test.each(["fed.s.wren", "fed.l.bastion"])(
  "%s decodes its document once per tick and an idle fleet writes only the step clock",
  (prefab) => {
    const f = fixture(prefabById(prefab)!);
    const ships = ["ship"];
    const instance = f.db.constructionInstance.id.find("ship");
    for (let i = 1; i < 12; i++) {
      const id = `ship-${i}`;
      ships.push(id);
      f.db.ship.insert({ id, owner: OWNER });
      f.db.shipWorldMotion.insert({
        shipId: id,
        systemId: SHARED_SYSTEM_SEED.systemId,
        serverTick: 0n,
      });
      f.db.constructionInstance.insert({ ...instance, id });
    }
    for (const id of ships) {
      installPrefabPower(f.ctx, id);
      markShipSystemsDirty(f.ctx, id, "install");
    }
    for (let i = 0; i < 12; i++) stepShipSystems(f.ctx);
    f.tick();
    f.tick();
    settle(f);
    const markers = f.db.shipPowerInstallation.rows.map((r: any) => ({ ...r }));
    const m = meter(f);
    let totalInstanceFinds = 0;
    for (let i = 0; i < 20; i++) {
      f.tick();
      const { reads, writes } = m.take();
      // Staggered 10 s safety net may re-check at most 1–2 resting ships on a tick,
      // and writes nothing extra when the re-check is clean.
      const finds = reads["constructionInstance.find"] ?? 0;
      expect(finds).toBeLessThanOrEqual(2);
      totalInstanceFinds += finds;
      expect(reads["shipPowerState.iter"]).toBeUndefined();
      expect(writes).toEqual({ "worldStep.update": 1 });
    }
    expect(totalInstanceFinds).toBeLessThanOrEqual(4);
    expect(f.db.shipPowerInstallation.rows).toEqual(markers);
    // Skipped writes still report the last solve to every consumer.
    const now = f.ctx.timestamp.microsSinceUnixEpoch;
    for (const id of ships) {
      expect(f.db.shipPowerState.shipId.find(id).tick).toBeLessThan(
        now / 50_000n,
      );
      expect(currentShipPower(f.ctx, id)!.tick).toBe(now / 50_000n);
      expect(prefabPowerReady(f.ctx, id)).toBe(true);
    }
    // Everybody sees the last solve that changed something, the pilot too: the view of a pilot
    // would otherwise run at every step.
    const beside = ownShipPower(f.ctx)[0]!;
    expect(beside.tick).toBe(f.db.shipPowerState.shipId.find("ship").tick);
    f.db.constructionPilotSeat.insert({ characterId: "pilot", shipId: "ship" });
    expect(ownShipPower(f.ctx)[0]).toEqual(beside);
    f.db.constructionPilotSeat.characterId.delete("pilot");
    // Only the ship whose load changed writes again.
    const charge = f.db.shipCharge.shipId.find("ship");
    f.db.shipCharge.shipId.update({
      ...charge,
      energyJ: charge.energyJ.map(() => 1_000),
    });
    wakeShipPower(f.db, "ship");
    m.take();
    f.tick();
    // The totals and the charge, not the wide rows of the solve and the battery.
    expect(m.take().writes).toEqual({
      "worldStep.update": 1,
      "shipRun.update": 1,
      "shipCharge.update": 1,
    });
  },
);

test("an unchanged row expires exactly 100 ms after its last solve and recovers on the next step", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  settle(f);
  f.db.input.insert({ characterId: "pilot", throttle: 1, turn: 1 });
  const step = f.ctx.timestamp.microsSinceUnixEpoch + 87_000n;
  scheduleAt(f, step);
  expect(f.db.shipPowerState.shipId.find("ship").solvedMicros).toBeLessThan(
    step,
  );
  expect(currentShipPower(at(f, step + 100_000n), "ship")!.solvedMicros).toBe(
    step,
  );
  const stalled = at(f, step + 100_001n);
  expect(currentShipPower(stalled, "ship")).toBeUndefined();
  expect(prefabPowerReady(stalled, "ship")).toBe(false);
  expect(prefabPowerStatus(stalled, "ship")).toBe("stale-power");
  // A command that waited while this step committed reads newer state, not older (#230).
  expect(prefabPowerReady(at(f, step - 50_001n), "ship")).toBe(true);
  expect(prefabPowerReady(at(f, step - 300_000n), "ship")).toBe(true);
  expect(prefabPowerReady(at(f, step - 300_001n), "ship")).toBe(false);
  // A late step solves again. The stall itself never cleared the helm demand.
  scheduleAt(f, step + 400_000n);
  expect(prefabPowerStatus(f.ctx, "ship")).toBe("ready");
  expect(f.db.input.characterId.find("pilot")).toMatchObject({
    throttle: 1,
    turn: 1,
  });
});

test("a repeated step in one tick cannot extend the age of an unchanged solve", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  settle(f);
  const first = f.ctx.timestamp.microsSinceUnixEpoch + 51_000n;
  scheduleAt(f, first);
  const m = meter(f);
  scheduleAt(f, first + 40_000n);
  // The repeat keeps the first solve time once, for the whole fleet (#501).
  expect(m.take().writes).toMatchObject({ "shipPowerClock.update": 1 });
  scheduleAt(f, first + 45_000n);
  expect(m.take().writes["shipPowerState.update"]).toBeUndefined();
  expect(prefabPowerReady(at(f, first + 100_000n), "ship")).toBe(true);
  expect(prefabPowerReady(at(f, first + 100_001n), "ship")).toBe(false);
});

test("the shared clock never vouches for a ship that left the island, an overflow or a rewound step", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  settle(f);
  const solved = f.ctx.timestamp.microsSinceUnixEpoch / 50_000n;
  const motion = f.db.shipWorldMotion.shipId.find("ship");
  f.db.shipWorldMotion.shipId.delete("ship");
  f.tick();
  expect(currentShipPower(f.ctx, "ship")).toBeUndefined();
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  expect(f.db.shipPowerInstallation.shipId.find("ship").lastSolvedTick).toBe(
    solved,
  );
  f.db.shipWorldMotion.insert(motion);
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  f.tick();
  expect(prefabPowerReady(f.ctx, "ship")).toBe(true);
  const clock = { ...f.db.shipPowerClock.id.find(0) };
  const lastSolve = f.ctx.timestamp.microsSinceUnixEpoch;
  for (let i = 0; i < 256; i++)
    f.db.shipWorldMotion.insert({
      shipId: `extra-${i}`,
      systemId: SHARED_SYSTEM_SEED.systemId,
    });
  f.tick();
  f.tick();
  expect(f.db.shipPowerClock.id.find(0)).toEqual({
    ...clock,
    lastTick: lastSolve / 50_000n,
    solvedMicros: lastSolve,
    admissionValid: false,
  });
  expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  f.db.shipWorldMotion.rows.splice(1);
  f.tick();
  expect(prefabPowerReady(f.ctx, "ship")).toBe(true);
  const battery = { ...f.device("battery") };
  // Two steps back is as far as a waiting command may be behind. The stamp of the last
  // world step tells them apart: here the step itself ran on the earlier clock.
  for (const back of [100_000n, 400_000n]) {
    scheduleAt(f, f.ctx.timestamp.microsSinceUnixEpoch - back);
    expect(prefabPowerReady(f.ctx, "ship")).toBe(false);
  }
  expect(f.device("battery")).toEqual(battery);
});

test("resting ships do not consume the 60-ship power budget and >60 awake ships solve fairly (#361)", () => {
  const f = fixture();
  const source = f.db.constructionInstance.id.find("ship");
  f.compile();
  f.tick();
  // Admit 69 more ships (70 total > 60 active budget), compile them and let them solve fairly.
  const ids = ["ship"];
  for (let i = 0; i < 69; i++) {
    const id = `fleet-${i}`;
    ids.push(id);
    f.db.ship.insert({ id, owner: OWNER });
    f.db.shipWorldMotion.insert({
      shipId: id,
      systemId: SHARED_SYSTEM_SEED.systemId,
      serverTick: 0n,
    });
    f.db.constructionInstance.insert({ ...source, id });
    markShipSystemsDirty(f.ctx, id, "install");
  }
  for (let i = 0; i < 40; i++) stepShipSystems(f.ctx);
  // Two ticks are enough for all 70 awake ships to get solved under the 60/tick cap.
  f.tick();
  expect(f.db.shipPowerClock.id.find(0).admissionValid).toBe(true);
  f.tick();
  expect(f.db.shipPowerClock.id.find(0).admissionValid).toBe(true);
  expect(f.db.shipPowerState.rows).toHaveLength(70);
  for (const id of ids) expect(prefabPowerReady(f.ctx, id)).toBe(true);
});

test("dropping an unchanged solve keeps its tick, so a reinstall or recompile cannot solve twice", () => {
  const f = fixture();
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  settle(f);
  f.charge("battery", 1_000);
  const tick = f.ctx.timestamp.microsSinceUnixEpoch / 50_000n;
  const marker = () => f.db.shipPowerInstallation.shipId.find("ship");
  expect(marker().lastSolvedTick).toBeLessThan(tick);
  installPrefabPower(f.ctx, "ship");
  expect(marker().lastSolvedTick).toBe(tick);
  stepShipPower(f.ctx);
  expect(f.device("battery").energyJ).toBe(1_000);
  f.tick();
  expect(f.device("battery").energyJ).toBeGreaterThan(1_000);
  const energyJ = f.device("battery").energyJ;
  markShipSystemsDirty(f.ctx, "ship", "damage");
  stepShipPower(f.ctx);
  expect(marker().lastSolvedTick).toBe(tick + 1n);
  stepShipSystems(f.ctx);
  stepShipPower(f.ctx);
  expect(f.device("battery").energyJ).toBe(energyJ);
});

test("a pilot's cruise setting expires with the input or lease although the idle grid writes nothing", () => {
  const f = fixture(prefabById("fed.l.bastion")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  f.tick();
  settle(f);
  const combat = currentShipPower(f.ctx, "ship")!.supplyJson;
  const protectedBy = () => f.db.shieldSector.rows.every((s: any) => s.powered);
  const connectionId = "conn";
  f.db.character.id.update({
    ...f.db.character.id.find("pilot"),
    connected: true,
  });
  f.db.station.insert({
    shipId: "ship",
    operational: true,
    occupantId: "pilot",
  });
  f.db.shipWorldMotion.shipId.update({
    ...f.db.shipWorldMotion.shipId.find("ship"),
    heading: 0,
    vx: 0,
    vy: 0,
    omega: 0,
  });
  f.db.inputControl.rows.push({
    characterId: "pilot",
    owner: OWNER,
    connectionId,
    sequence: 1n,
  });
  f.db.connectionPresence.rows.push({ connectionId, owner: OWNER });
  const session = {
    connectionId,
    owner: OWNER,
    game: true,
    expiresMicros: 1n << 60n,
  };
  f.db.authSession.rows.push(session);
  const press = () =>
    f.db.input.rows.splice(0, 1, {
      characterId: "pilot",
      throttle: 1,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: true,
      updatedMicros: f.ctx.timestamp.microsSinceUnixEpoch,
    });
  press();
  f.tick();
  expect(protectedBy()).toBe(false);
  for (let i = 0; i < 4; i++) f.tick();
  expect(protectedBy()).toBe(false);
  f.tick(); // 300 ms after the last accepted input
  expect(protectedBy()).toBe(true);
  expect(currentShipPower(f.ctx, "ship")!.supplyJson).toBe(combat);
  press();
  f.tick();
  expect(protectedBy()).toBe(false);
  session.expiresMicros = 0n;
  f.tick();
  expect(protectedBy()).toBe(true);
});

test("only the firing RCS heats up, its own tank drains and a settled grid stops writing samples", () => {
  const f = fixture(prefabById("fed.l.bastion")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  const meters = () => ownShipInstruments(f.ctx);
  expect(meters().some((r) => r.heatPct !== undefined)).toBe(false);
  f.tick();
  settle(f);
  expect(meters().some((r) => r.heatPct === 0)).toBe(true);
  f.db.constructionFlightFitting.insert({
    id: "jet",
    shipId: "ship",
    sourceDeviceId: "mount-rcs-bow-p#fore",
  });
  const m = meter(f);
  for (let i = 0; i < 20; i++) {
    f.fire({ id: "jet", newtonSeconds: 56000 * 0.5 * 0.05 });
    f.tick();
  }
  expect(m.take().writes["shipInstruments.update"]).toBe(1);
  expect(
    meters()
      .filter((r) => r.heatPct)
      .map((r) => r.mountId),
  ).toEqual(["mount:rcs-bow-p"]);
  expect(meters().filter((r) => r.fuelMlS)).toHaveLength(1);
  const feeding = meters().find((r) => r.fuelMlS)!;
  expect(feeding.fuelMlS).toBeLessThan(0);
  // The first firing step belongs to the second before.
  expect(feeding.outletMlS).toBe(19);
  expect(feeding.outletMlS).toBe(-feeding.fuelMlS!);
  expect(meters().filter((r) => r.outletMlS)).toHaveLength(1);

  // Removing a litre by hand changes the tank, without running the pump.
  for (let i = 0; i < 20; i++) f.tick();
  const tanks = tanksOf(f.db, "ship");
  tanks.find((tank) => tank.id === feeding.id)!.remainingL -= 1;
  saveFuel(f.db, "ship", tanks);
  for (let i = 0; i < 20; i++) f.tick();
  expect(meters().find((r) => r.id === feeding.id)).toMatchObject({
    outletMlS: 0,
    fuelMlS: expect.any(Number),
  });
  expect(
    meters().find((r) => r.id === feeding.id)!.fuelMlS,
  ).toBeLessThanOrEqual(-1000);
  for (let i = 0; i < 100; i++) f.tick();
  expect(meters().some((r) => r.heatPct || r.fuelMlS)).toBe(false);
  m.take();
  for (let i = 0; i < 40; i++) f.tick();
  expect(m.take().writes["shipInstruments.update"]).toBeUndefined();
});

test("a short burst between two readings warms its thruster and shows on the pump that fed it", () => {
  const f = fixture(prefabById("fed.l.bastion")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.tick();
  settle(f);
  f.db.constructionFlightFitting.insert({
    id: "jet",
    shipId: "ship",
    sourceDeviceId: "mount-rcs-bow-p#fore",
  });
  const now = () => f.ctx.timestamp.microsSinceUnixEpoch / 50_000n;
  while (now() % 20n) f.tick();
  const m = meter(f);
  for (let step = 1; step <= 20; step++) {
    // Four steps in the middle: the step of the reading itself finds the thruster still.
    if (step > 5 && step < 10)
      f.fire({ id: "jet", newtonSeconds: 56000 * 0.05 });
    f.tick();
  }
  expect(m.take().writes["shipInstruments.update"]).toBe(1);
  const read = ownShipInstruments(f.ctx);
  const warm = read.filter((r) => r.heatPct);
  expect(warm.map((r) => r.mountId)).toEqual(["mount:rcs-bow-p"]);
  expect(warm[0]!.heatPct).toBe(1);
  const feeding = read.filter((r) => r.outletMlS);
  expect(feeding).toHaveLength(1);
  expect(feeding[0]!.outletMlS).toBe(-feeding[0]!.fuelMlS!);
});

test("only human flight draws reserve, stopping freezes it across a long park and shore service restores it", () => {
  const f = fixture(prefabById("fed.m.wayfarer-plan")!);
  installPrefabPower(f.ctx, "ship");
  f.compile();
  f.db.character.id.update({
    ...f.db.character.id.find("pilot"),
    connected: true,
  });
  f.db.station.insert({
    shipId: "ship",
    operational: true,
    occupantId: "pilot",
  });
  const speed = (vx: number) =>
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find("ship"),
      vx,
      vy: 0,
      heading: 0,
      omega: 0,
    });
  const oxygen = () =>
    ownShipInstruments(f.ctx).find((r) => r.oxygenHours !== undefined)!;
  speed(10);
  f.tick();
  settle(f);
  expect(oxygen()).toMatchObject({ oxygenHours: 48, oxygenDraw: 1 });
  const next = (sec: number) =>
    scheduleAt(
      f,
      f.ctx.timestamp.microsSinceUnixEpoch + BigInt(sec) * 1000000n,
    );
  next(30);
  expect(oxygen().oxygenHours).toBeCloseTo(48 - 33 / 3600, 3);
  f.db.shipAutopilot.insert({
    shipId: "ship",
    active: true,
    stage: "Cruising",
  });
  next(1);
  const held = oxygen().oxygenHours;
  next(90);
  expect(oxygen().oxygenHours).toBe(held);
  f.db.shipAutopilot.shipId.delete("ship");
  speed(0);
  next(1);
  const m = meter(f);
  next(28 * 86400);
  expect(m.take().writes["shipInstruments.update"]).toBeUndefined();
  expect(oxygen().oxygenHours).toBe(held);
  f.db.stationBerthClaim.insert({
    shipId: "ship",
    phase: "docked",
    stationId: "dock",
  });
  f.db.stationPlanHost.insert({ stationId: "dock" });
  next(1);
  expect(oxygen().oxygenHours).toBe(48);
});

test("two reactors off: a drained battery stops the recycler and circulation, the reserve is still measured", () => {
  const f = physicalSwitchFixture("fed.l.bastion-plan");
  f.db.constructionPilotSeat.insert({ characterId: "pilot" });
  settle(f);
  const plant = () =>
    ownShipInstruments(f.ctx).find((r) => r.airLps !== undefined)!;
  expect(plant().airLps).toBeGreaterThan(0);
  f.toggle("reactor-p", false);
  f.toggle("reactor-s", false);
  f.tick();
  expect(f.device("reactor-p").running).toBe(false);
  expect(f.device("reactor-s").running).toBe(false);
  expect(plant().airLps).toBeGreaterThan(0);
  f.charge("battery", 0);
  f.charge("capacitor", 0);
  wakeShipPower(f.db, "ship");
  f.tick();
  expect(currentShipPower(f.ctx, "ship")?.corePowered).toBe(false);
  expect(plant()).toMatchObject({
    oxygenHours: 288,
    airLps: 0,
    oxygenMade: 0,
    waterL: 48,
    motorC: 20,
  });
});
