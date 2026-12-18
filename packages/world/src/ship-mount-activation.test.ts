import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabShipSystems } from "@sidereal/sim/prefab-ship-systems";
import { powerDevices, stepPower } from "@sidereal/sim/ship-power";
import {
  activateShipMount,
  visibleShipMountActivations,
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
vi.mock("./construction-pilot-authority", () => ({
  canRecordConstructionPilot: (ctx: any, id: string) => ctx.pilot === id,
}));
vi.mock("./shared-world-views", () => ({
  visibleShipMotion: (ctx: any) => ctx.contacts,
}));

const shipId = "wren";
const cmd = { shipId, mountId: "turret", operationId: "test-1" };
const document = prefabById("fed.s.wren")!;
const catalog = defaultPrefabComponentCatalog().revision;
const compiled = compilePrefabShipSystems(document, catalog);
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

function fixture() {
  const events = new Map<string, any>();
  const actor = { id: "pilot", connected: true, shipId };
  const seat = { operational: true, occupantId: actor.id };
  const system = { inputHash: compiled.inputHash, instanceRevision: 1n };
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
    db: {
      character: {
        by_owner: { filter: (id: string) => (id === "owner" ? [actor] : []) },
      },
      station: { shipId: { find: () => seat } },
      evaBody: { characterId: { find: () => undefined } },
      stationVisitorAdmission: { characterId: { find: () => undefined } },
      constructionFlightBinding: { shipId: { find: () => ({ shipId }) } },
      constructionInstance: {
        id: {
          find: () => ({
            id: shipId,
            revision: 1n,
            documentJson: JSON.stringify({ prefab: { document, catalog } }),
          }),
        },
      },
      shipMountSlot: {
        key: { find: () => undefined },
        by_ship: { filter: () => [] },
      },
      shipComponentDamage: { by_ship: { filter: () => [] } },
      shipSystemsState: { shipId: { find: () => system } },
      shipSystemsDirty: { shipId: { find: () => undefined } },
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
  function advance() {
    ctx.timestamp.microsSinceUnixEpoch += 400_000n;
    power.tick += 8n;
    power.solvedMicros += 400_000n;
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
  ctx.db.shipMountSlot.key.find = () => ({
    socketedItemId: "",
    componentDefinitionId: "",
  });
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
