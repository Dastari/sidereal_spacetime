import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));

import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { fireShipLogic, visibleShipLogic } from "./ship-logic";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import {
  CREW_WARDROBE_KITS,
  crewWardrobeItem,
} from "@sidereal/content/crew-wardrobe";
import {
  compartmentAtmosphereId,
  cycleShipVent,
  invalidateShipVoxelBreaches,
  isCharacterInVacuumInterior,
  isCompartmentSealed,
  ownShipAtmosphere,
  stepShipAtmospheres,
} from "./compartment-pressure";
import { applyShipVoxelDamage, repairShipVoxel } from "./ship-voxel-damage";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { metresToVoxel } from "@sidereal/sim/ship-voxel-damage";
import { stepDamage } from "./combat-damage";
import { evaSetHelmetSeal } from "./eva";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  characterVitals: "characterId",
  evaBody: "characterId",
  evaSuit: "characterId",
  constructionLocation: "characterId",
  constructionPassengerVisit: "characterId",
  shipLogicState: "key",
  shipLogicTimer: "key",
  shipSystemsState: "shipId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipComponentDamage: "id",
  shipVoxelRepairReceipt: "operationId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
};
const FIELD: Record<string, string> = {
  by_anchor: "anchorShipId",
  by_instance: "instanceId",
  by_owner: "owner",
  by_grantee: "granteeOwner",
  by_ship: "shipId",
  by_character: "characterId",
  by_container: "containerId",
  by_actor: "actorId",
};

const OWNER = "11".repeat(32);
const CREW = "22".repeat(32);
const STRANGER = "33".repeat(32);

function makeFixture() {
  invalidateShipVoxelBreaches();
  const tables = new Map<string, Row[]>();
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
      : String(v);

  const db = new Proxy({} as Record<string, any>, {
    get(target, name: string) {
      if (target[name]) return target[name];
      const rows: Row[] = [];
      tables.set(name, rows);
      const pk = PRIMARY[name] ?? "id";
      target[name] = new Proxy(
        {
          rows,
          iter: () => rows.values(),
          count: () => BigInt(rows.length),
          delete: (row: Row) => {
            const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
            if (at < 0) return false;
            rows.splice(at, 1);
            return true;
          },
          insert: (row: Row) => {
            if (rows.some((r) => key(r[pk]) === key(row[pk])))
              throw Error("Duplicate row:" + name);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error(`Missing row in ${name}`);
                rows[at] = { ...row };
              },
              delete: (value: unknown) => {
                const at = rows.findIndex((r) => key(r[column]) === key(value));
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      );
      return target[name];
    },
  });

  const raw = {
    db,
    sender: Identity.fromString(OWNER),
    live: true,
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
  };
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  const advanceMicros = (delta: bigint) => {
    raw.timestamp.microsSinceUnixEpoch += delta;
  };

  const shipId = "ship-alpha";
  const otherShipId = "ship-beta";
  db.ship.insert({
    id: shipId,
    owner: Identity.fromString(OWNER),
    name: "Alpha",
    revision: 1n,
  });
  db.ship.insert({
    id: otherShipId,
    owner: Identity.fromString(STRANGER),
    name: "Beta",
    revision: 1n,
  });

  db.character.insert({
    id: "char-owner",
    owner: Identity.fromString(OWNER),
    name: "Owner",
    shipId,
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.character.insert({
    id: "char-crew",
    owner: Identity.fromString(CREW),
    name: "Crew",
    shipId,
    localX: 0.5,
    localY: 0,
    connected: true,
    sprinting: false,
  });
  db.character.insert({
    id: "char-stranger",
    owner: Identity.fromString(STRANGER),
    name: "Stranger",
    shipId: otherShipId,
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });

  void db.prefabCompartmentAtmosphere;
  void db.compartmentVentReceipt;
  void db.shipInventoryGrant;
  void db.evaBody;
  void db.evaSuit;
  void db.inventoryItem;
  void db.characterVitals;
  void db.shipComponentDamage;

  return { ctx: raw as any, db, raw, as, advanceMicros, shipId, otherShipId };
}

describe("prefab compartment atmosphere pressure (#187)", () => {
  it("enforces owner/crew ACL, CAS revision, idempotency, and scoped ownShipAtmosphere view", () => {
    const f = makeFixture();

    // Stranger cannot cycle Alpha's vent and sees no Alpha compartments
    f.as(STRANGER);
    expect(() =>
      cycleShipVent(f.ctx, {
        shipId: f.shipId,
        compartmentId: "main",
        vented: true,
        expectedRevision: 0n,
        operationId: "stranger-vent",
      }),
    ).toThrow("Ship compartment access denied");

    // Owner cycles vent open on "main"
    f.as(OWNER);
    cycleShipVent(f.ctx, {
      shipId: f.shipId,
      compartmentId: "main",
      vented: true,
      expectedRevision: 0n,
      operationId: "vent-open-1",
    });

    // Idempotent replay
    cycleShipVent(f.ctx, {
      shipId: f.shipId,
      compartmentId: "main",
      vented: true,
      expectedRevision: 0n,
      operationId: "vent-open-1",
    });

    const row = f.db.prefabCompartmentAtmosphere.id.find(
      compartmentAtmosphereId(f.shipId, "main"),
    );
    expect(row).toMatchObject({
      shipId: f.shipId,
      compartmentId: "main",
      vented: true,
      pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
      revision: 1n,
    });

    // Reusing operationId with different payload fails
    expect(() =>
      cycleShipVent(f.ctx, {
        shipId: f.shipId,
        compartmentId: "main",
        vented: false,
        expectedRevision: 1n,
        operationId: "vent-open-1",
      }),
    ).toThrow("Operation ID reused");

    // Stale CAS revision fails
    expect(() =>
      cycleShipVent(f.ctx, {
        shipId: f.shipId,
        compartmentId: "main",
        vented: false,
        expectedRevision: 0n,
        operationId: "vent-stale",
      }),
    ).toThrow("Compartment atmosphere revision conflict");

    // View scoping: owner sees Alpha, crew occupying Alpha sees Alpha, stranger on Beta sees nothing for Alpha
    expect(ownShipAtmosphere(f.ctx)).toHaveLength(1);
    f.as(CREW);
    expect(ownShipAtmosphere(f.ctx)).toHaveLength(1);
    f.as(STRANGER);
    expect(ownShipAtmosphere(f.ctx)).toEqual([]);

    // Crew with active shipInventoryGrant can close the vent
    f.db.shipInventoryGrant.insert({
      id: `${f.shipId}:char-crew:inventory.transfer`,
      shipId: f.shipId,
      owner: Identity.fromString(OWNER),
      granteeId: "char-crew",
      granteeOwner: Identity.fromString(CREW),
      capability: "inventory.transfer",
      expiresMicros: f.raw.timestamp.microsSinceUnixEpoch + 60_000_000n,
      revoked: false,
      revision: 1n,
    });
    f.as(CREW);
    cycleShipVent(f.ctx, {
      shipId: f.shipId,
      compartmentId: "main",
      vented: false,
      expectedRevision: 1n,
      operationId: "crew-seal-1",
    });
    expect(
      f.db.prefabCompartmentAtmosphere.id.find(
        compartmentAtmosphereId(f.shipId, "main"),
      ),
    ).toMatchObject({
      vented: false,
      revision: 2n,
    });
  });

  it("depressurizes smoothly via stepShipAtmospheres, exposes unsealed crew in stepDamage, and protects sealed EVA suits", () => {
    const f = makeFixture();
    f.as(OWNER);

    // Equip Crew with a full sealed EVA suit; leave Owner unsuited
    for (const defId of CREW_WARDROBE_KITS["eva-suit"]!) {
      const piece = crewWardrobeItem(defId)!;
      f.db.inventoryItem.insert({
        id: `crew-${piece.slot}`,
        characterId: "char-crew",
        definitionId: defId,
        containerId: "",
        equipmentSlot: piece.slot,
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
    }
    f.db.evaSuit.insert({
      characterId: "char-crew",
      owner: Identity.fromString(CREW),
      mode: "hold",
      facing: 0,
      facingActive: false,
      omega: 0,
      massKg: 100,
      oxygenLitres: 100,
      powerJ: 180_000,
      propellantKg: 10,
      helmetSealed: true,
      sealIntegrity: 1,
      maglockRequested: true,
      lastExposureMicros: 0n,
      revision: 1n,
    });

    // Initially nominal -> neither character is in vacuum interior
    expect(isCharacterInVacuumInterior(f.ctx, "char-owner")).toBe(false);
    expect(isCharacterInVacuumInterior(f.ctx, "char-crew")).toBe(false);

    // Open vent on "main"
    cycleShipVent(f.ctx, {
      shipId: f.shipId,
      compartmentId: "main",
      vented: true,
      expectedRevision: 0n,
      operationId: "vent-dekomp",
    });

    // Advance 4.5s -> depressurizes smoothly to 0 kPa without bumping CAS revision
    f.advanceMicros(4_500_000n);
    stepShipAtmospheres(f.ctx);
    const atm = f.db.prefabCompartmentAtmosphere.id.find(
      compartmentAtmosphereId(f.shipId, "main"),
    );
    expect(atm.pressureKpa).toBe(0);
    expect(atm.revision).toBe(1n); // passive tick never conflicts with CAS!
    expect(isCharacterInVacuumInterior(f.ctx, "char-owner")).toBe(true);
    expect(isCharacterInVacuumInterior(f.ctx, "char-crew")).toBe(true);

    // Run bounded 4 Hz damage steps -> unsuited Owner takes vacuum damage; suited Crew stays untouched
    for (let i = 0; i < 4; i++) {
      f.advanceMicros(250_000n);
      stepDamage(f.ctx);
    }
    const deadline =
      f.db.evaSuit.characterId.find("char-owner").lastExposureMicros;
    expect(deadline).toBe(f.ctx.timestamp.microsSinceUnixEpoch + 4_250_000n);
    f.advanceMicros(4_249_999n);
    stepDamage(f.ctx);
    expect(
      f.db.characterVitals.characterId.find("char-owner")?.health ?? 100,
    ).toBe(100);
    f.advanceMicros(1n);
    stepDamage(f.ctx);
    const ownerVitals = f.db.characterVitals.characterId.find("char-owner");
    const crewVitals = f.db.characterVitals.characterId.find("char-crew");
    expect(ownerVitals).toBeDefined();
    expect(ownerVitals.health).toBeLessThan(ownerVitals.maxHealth);
    expect(crewVitals).toBeUndefined();

    // Close vent (using unchanged CAS revision 1n) and repressurize back to breathable pressure
    cycleShipVent(f.ctx, {
      shipId: f.shipId,
      compartmentId: "main",
      vented: false,
      expectedRevision: 1n,
      operationId: "vent-repress",
    });
    f.advanceMicros(5_000_000n);
    stepShipAtmospheres(f.ctx);
    const restored = f.db.prefabCompartmentAtmosphere.id.find(
      compartmentAtmosphereId(f.shipId, "main"),
    );
    expect(restored.pressureKpa).toBeGreaterThanOrEqual(
      COMPARTMENT_PRESSURE.breathableThresholdKpa,
    );
    expect(isCharacterInVacuumInterior(f.ctx, "char-owner")).toBe(false);
    stepDamage(f.ctx);
    expect(f.db.evaSuit.characterId.find("char-owner").lastExposureMicros).toBe(
      0n,
    );
  });
});

describe("a breach with the visor open (#475)", () => {
  function breach() {
    const f = makeFixture();
    f.db.character.id.delete("char-crew"); // Only the wearer is aboard.
    f.as(OWNER);
    const wear = (set: string, slots: string[]) => {
      for (const slot of slots)
        f.db.inventoryItem.insert({
          id: `owner-${slot}`,
          characterId: "char-owner",
          definitionId: `crew-${set}-${slot}`,
          containerId: "",
          equipmentSlot: slot,
          x: 0,
          y: 0,
          rotated: false,
          quantity: 1,
        });
    };
    const suit = () => f.db.evaSuit.characterId.find("char-owner");
    const visor = (sealed: boolean, operationId: string) =>
      evaSetHelmetSeal(f.ctx, {
        sealed,
        expectedRevision: suit()?.revision ?? 0n,
        operationId,
      });
    let revision = 0n;
    const vent = (vented: boolean) => {
      cycleShipVent(f.ctx, {
        shipId: f.shipId,
        compartmentId: "main",
        vented,
        expectedRevision: revision++,
        operationId: `vent-${revision}`,
      });
    };
    /** Runs the two authority steps in the order of the world step. */
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 4; i++) {
        f.advanceMicros(250_000n);
        stepShipAtmospheres(f.ctx);
        stepDamage(f.ctx);
      }
    };
    const health = () =>
      f.db.characterVitals.characterId.find("char-owner")?.health ?? 100;
    return { ...f, wear, suit, visor, vent, run, health };
  }
  const FULL = ["helmet", "chest", "legs", "gloves", "boots", "back"];

  it("a full marine set takes no damage, refuses to open, and stays shut when air returns", () => {
    const f = breach();
    f.wear("marine", FULL);
    f.visor(false, "open");
    const open = f.suit();
    f.run(1);
    expect(f.suit()).toBe(open);
    expect(open.helmetSealed).toBe(false);

    f.vent(true);
    f.run(20);
    expect(f.suit()).toMatchObject({
      helmetSealed: true,
      lastExposureMicros: 0n,
    });
    expect(f.health()).toBe(100);
    // Written once for the whole breach.
    const closed = f.suit();
    f.run(2);
    expect(f.suit()).toBe(closed);
    expect(() => f.visor(false, "refused")).toThrow("The visor stays shut");

    f.vent(false);
    f.run(20);
    expect(isCharacterInVacuumInterior(f.ctx, "char-owner")).toBe(false);
    expect(f.suit().helmetSealed).toBe(true);
    f.visor(false, "open-again");
    f.run(1);
    expect(f.suit().helmetSealed).toBe(false);
  });

  it("closes without a pack, and the breath reserve still ends in damage", () => {
    const f = breach();
    f.wear("marine", FULL.slice(0, 5));
    f.visor(false, "open");
    f.vent(true);
    f.run(4);
    expect(f.suit().helmetSealed).toBe(true);
    expect(f.suit().lastExposureMicros).toBeGreaterThan(0n);
    f.run(3);
    expect(f.health()).toBeLessThan(100);
  });

  it("a hard hat has no visor to close", () => {
    const f = breach();
    f.wear("salvage", FULL);
    f.visor(false, "open");
    f.vent(true);
    f.run(4);
    expect(f.suit().helmetSealed).toBe(false);
  });
});

describe("powered hull airlock", () => {
  function openWren() {
    const { db, ctx, shipId, advanceMicros } = makeFixture();
    const wren = prefabById("fed.s.wren")!;
    db.constructionInstance.insert({
      owner: ctx.sender,
      id: shipId,
      revision: 1n,
      documentJson: JSON.stringify({
        prefab: {
          document: wren,
          catalog: defaultPrefabComponentCatalog().revision,
        },
      }),
    });
    // Exterior observer receives only the hatch indication, never power details.
    db.evaBody.insert({ characterId: "char-owner", anchorShipId: shipId });
    db.shipPowerInstallation.insert({ shipId });
    const compiled = { shipId, instanceRevision: 1n, inputHash: "wren" };
    db.shipSystemsState.insert(compiled);
    db.shipPowerClock.insert({ id: 0, admissionValid: true, lastTick: 0n });
    db.shipPowerState.insert({ ...compiled });
    const hatch = () =>
      visibleShipLogic(ctx).find((row) => row.deviceId === "door-outer");
    const pressure = () =>
      ownShipAtmosphere(ctx).find((row) => row.compartmentId === "hold")!;
    function solve(corePowered = true, supply = 1) {
      const solvedMicros = ctx.timestamp.microsSinceUnixEpoch;
      const tick = solvedMicros / 50_000n;
      db.shipPowerClock.id.update({
        id: 0,
        admissionValid: true,
        lastTick: tick,
      });
      db.shipPowerState.shipId.update({
        ...compiled,
        tick,
        solvedMicros,
        corePowered,
        supplyJson: JSON.stringify({ "mount:airlock": supply }),
      });
    }
    solve();
    const cycle = () =>
      fireShipLogic(ctx, shipId, { kind: "press", device: "btn-lock-in" });
    cycle();
    expect(hatch()).toMatchObject({ open: false, light: "off" });
    advanceMicros(3_100_000n);
    solve();
    fireShipLogic(ctx, shipId, { kind: "timer", device: "lock" });
    expect(hatch()).toMatchObject({ open: true, light: "field" });
    expect(db.prefabCompartmentAtmosphere.rows).toHaveLength(1);
    return { ctx, shipId, advanceMicros, hatch, pressure, solve, cycle };
  }

  it.each([
    [false, 1],
    [true, 0.5],
    [true, 0],
  ] as const)(
    "loses the field on core %s, local supply %s and recovers without changing door or CAS",
    (core, supply) => {
      const { ctx, advanceMicros, hatch, pressure, solve } = openWren();
      advanceMicros(10_000_000n);
      solve();
      stepShipAtmospheres(ctx);
      expect(pressure().pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
      advanceMicros(50_000n);
      solve(core, supply);
      stepShipAtmospheres(ctx);
      expect(hatch()).toMatchObject({ open: true, light: "off" });
      expect(pressure().pressureKpa).toBeCloseTo(100.05);
      advanceMicros(2_000_000n);
      solve(core, supply);
      stepShipAtmospheres(ctx);
      expect(pressure()).toMatchObject({ breathable: false, revision: 0n });
      advanceMicros(1_000_000n);
      solve();
      stepShipAtmospheres(ctx);
      expect(hatch()).toMatchObject({ open: true, light: "field" });
      expect(pressure()).toMatchObject({
        breathable: true,
        revision: 0n,
        pressureKpa: 65.05,
      });
    },
  );

  it("keeps air and writes nothing when a world step comes late (#758)", () => {
    const { ctx, advanceMicros, pressure, solve } = openWren();
    advanceMicros(50_000n);
    stepShipAtmospheres(ctx);
    const { rows } = ctx.db.prefabCompartmentAtmosphere,
      [settled] = rows;
    expect(settled).toMatchObject({ powered: true });
    // The last solve is 0.4 s old, then on time again.
    advanceMicros(400_000n);
    stepShipAtmospheres(ctx);
    expect(rows[0]).toBe(settled);
    solve();
    advanceMicros(50_000n);
    stepShipAtmospheres(ctx);
    expect(rows[0]).toBe(settled);
    expect(pressure().pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    // A solve without power still lets the air out, also on a late step.
    solve(false);
    advanceMicros(400_000n);
    stepShipAtmospheres(ctx);
    expect(rows[0].powered).toBe(false);
    expect(rows[0].pressureKpa).toBeLessThan(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("allows deliberate venting through a separate valve and drops the indicator on closure", () => {
    const { ctx, shipId, advanceMicros, hatch, pressure, solve, cycle } =
      openWren();
    cycleShipVent(ctx, {
      shipId,
      compartmentId: "hold",
      vented: true,
      expectedRevision: 0n,
      operationId: "manual-valve",
    });
    advanceMicros(2_000_000n);
    solve();
    stepShipAtmospheres(ctx);
    expect(hatch()).toMatchObject({ open: true, light: "field" });
    expect(pressure()).toMatchObject({
      breathable: false,
      vented: true,
      revision: 1n,
    });
    cycle();
    expect(hatch()).toMatchObject({ open: false, light: "off" });
    expect(pressure()).toMatchObject({ vented: true, revision: 1n });
  });
});

describe("room-to-room air flow (#892)", () => {
  let nextPrefabRev = 100n;
  const doorStateJson = (open: boolean) =>
    JSON.stringify({
      kind: "door",
      open,
      locked: false,
      pendingClose: false,
      pendingLock: false,
      retryMicros: 0,
    });

  function makePrefabShip(prefabId: string) {
    const f = makeFixture();
    const doc = prefabById(prefabId)!;
    const rev = nextPrefabRev++;
    f.db.constructionInstance.insert({
      owner: f.ctx.sender,
      id: f.shipId,
      revision: rev,
      documentJson: JSON.stringify({
        prefab: {
          document: doc,
          catalog: defaultPrefabComponentCatalog().revision,
        },
      }),
    });
    f.db.shipPowerInstallation.insert({ shipId: f.shipId });
    const compiled = {
      shipId: f.shipId,
      instanceRevision: rev,
      inputHash: `${prefabId}-${rev}`,
    };
    f.db.shipSystemsState.insert(compiled);
    f.db.shipPowerClock.insert({ id: 0, admissionValid: true, lastTick: 0n });
    f.db.shipPowerState.insert({ ...compiled });
    const solve = (corePowered = true, supply: Record<string, number> = {}) => {
      const solvedMicros = f.ctx.timestamp.microsSinceUnixEpoch;
      const tick = solvedMicros / 50_000n;
      f.db.shipPowerClock.id.update({
        id: 0,
        admissionValid: true,
        lastTick: tick,
      });
      f.db.shipPowerState.shipId.update({
        ...compiled,
        tick,
        solvedMicros,
        corePowered,
        supplyJson: JSON.stringify(supply),
      });
    };
    solve(true, {});
    const setLogicDoor = (deviceId: string, open: boolean) => {
      const key = `${f.shipId}/${deviceId}`;
      const row = {
        key,
        shipId: f.shipId,
        deviceId,
        kind: "door",
        instanceRevision: rev,
        stateJson: doorStateJson(open),
        updatedMicros: f.ctx.timestamp.microsSinceUnixEpoch,
      };
      if (f.db.shipLogicState.key.find(key))
        f.db.shipLogicState.key.update(row);
      else f.db.shipLogicState.insert(row);
    };
    const [ox, oy] = prefabOrigin(doc);
    for (const cid of ["char-owner", "char-crew"]) {
      const c = f.db.character.id.find(cid);
      if (c) {
        f.db.character.id.update({
          ...c,
          localX: 999 - oy,
          localY: 999 - ox,
        });
        f.db.constructionLocation.insert({
          characterId: cid,
          instanceId: f.shipId,
          deckId: `${f.shipId}:deck-0`,
        });
      }
    }
    const room = (id: string) =>
      ownShipAtmosphere(f.ctx).find((r) => r.compartmentId === id)!;
    return { ...f, doc, rev, solve, setLogicDoor, room };
  }

  it("evens out pressure across an open interior door and keeps closed rooms isolated", () => {
    const { ctx, db, shipId, advanceMicros, solve, setLogicDoor, room } =
      makePrefabShip("fed.s.wren");
    // Close `door-inner` first (Wren starts with inner airlock door open), then vent `hold` to vacuum.
    setLogicDoor("door-inner", false);
    cycleShipVent(ctx, {
      shipId,
      compartmentId: "hold",
      vented: true,
      expectedRevision: 0n,
      operationId: "vent-hold",
    });
    advanceMicros(4_500_000n);
    solve(false);
    stepShipAtmospheres(ctx);
    expect(room("hold").pressureKpa).toBe(0);
    expect(room("hall").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("bridge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Close vent (unpowered so we observe pure equalization), then open inner door `door-inner`.
    cycleShipVent(ctx, {
      shipId,
      compartmentId: "hold",
      vented: false,
      expectedRevision: 1n,
      operationId: "seal-hold",
    });
    setLogicDoor("door-inner", true);

    advanceMicros(500_000n);
    stepShipAtmospheres(ctx);
    // Air flows smoothly from hall into hold; bridge stays untouched behind its closed door.
    expect(room("hold").pressureKpa).toBeGreaterThan(20);
    expect(room("hold").pressureKpa).toBeLessThan(room("hall").pressureKpa);
    expect(room("hall").pressureKpa).toBeLessThan(
      COMPARTMENT_PRESSURE.nominalKpa,
    );
    expect(room("bridge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Let them finish equalizing; once settled, further steps perform zero writes.
    advanceMicros(5_000_000n);
    stepShipAtmospheres(ctx);
    expect(room("hold").pressureKpa).toBe(room("hall").pressureKpa);
    expect(room("hold").pressureKpa).toBeCloseTo(
      COMPARTMENT_PRESSURE.nominalKpa / 2,
      1,
    );
    const snapshot = db.prefabCompartmentAtmosphere.rows.map((r: Row) => r);
    advanceMicros(2_000_000n);
    stepShipAtmospheres(ctx);
    expect(db.prefabCompartmentAtmosphere.rows).toEqual(snapshot);
    db.prefabCompartmentAtmosphere.rows.forEach((r: Row, i: number) =>
      expect(r).toBe(snapshot[i]),
    );

    // Restoring power repressurizes both connected rooms back to nominal.
    solve(true);
    advanceMicros(4_000_000n);
    stepShipAtmospheres(ctx);
    expect(room("hold").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("hall").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("empties connected rooms when an unshielded outer lock and inner door are open, while closed doors hold", () => {
    const { ctx, db, doc, shipId, advanceMicros, solve, setLogicDoor, room } =
      makePrefabShip("fed.s.wren");
    // Open outer hatch (without airlock field supply) and open inner door `d-hold`.
    setLogicDoor("door-outer", true);
    setLogicDoor("door-inner", true);
    db.prefabCompartmentAtmosphere.insert({
      id: compartmentAtmosphereId(shipId, "hold"),
      shipId,
      compartmentId: "hold",
      pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
      vented: false,
      powered: true,
      revision: 0n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });

    expect(isCompartmentSealed(ctx, shipId, "hold")).toBe(false);
    expect(isCompartmentSealed(ctx, shipId, "hall")).toBe(false);
    expect(isCompartmentSealed(ctx, shipId, "bridge")).toBe(true);

    // Powered ship still empties hold + hall through the open unshielded airlock.
    for (let i = 0; i < 20; i++) {
      advanceMicros(1_000_000n);
      solve(true, {});
      stepShipAtmospheres(ctx);
    }
    expect(room("hold").pressureKpa).toBe(0);
    expect(room("hall").pressureKpa).toBe(0);
    expect(room("bridge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("bunks").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Existing `ownShipAtmosphere` view reflects unsafe rooms (`hold`, `hall`) and keeps `bridge` safe.
    const readings = ownShipAtmosphere(ctx);
    expect(readings.find((r) => r.compartmentId === "hold")).toMatchObject({
      breathable: false,
      exposureSeverity: "vacuum",
    });
    expect(readings.find((r) => r.compartmentId === "hall")).toMatchObject({
      breathable: false,
      exposureSeverity: "vacuum",
    });
    expect(readings.find((r) => r.compartmentId === "bridge")).toMatchObject({
      breathable: true,
      exposureSeverity: "none",
    });

    // Once emptied, steady ticks write nothing.
    const emptySnapshot = db.prefabCompartmentAtmosphere.rows.map(
      (r: Row) => r,
    );
    advanceMicros(1_000_000n);
    solve(true, {});
    stepShipAtmospheres(ctx);
    db.prefabCompartmentAtmosphere.rows.forEach((r: Row, i: number) =>
      expect(r).toBe(emptySnapshot[i]),
    );

    // Walking near automatic door `d-bridge` slides it open and pulls air from `bridge` into `hall`.
    const [ox, oy] = prefabOrigin(doc);
    db.character.id.update({
      ...db.character.id.find("char-owner"),
      localX: -(3 - oy),
      localY: 8 - ox,
    });
    expect(isCompartmentSealed(ctx, shipId, "bridge")).toBe(false);
    advanceMicros(1_000_000n);
    solve(true, {});
    stepShipAtmospheres(ctx);
    expect(room("bridge").pressureKpa).toBeLessThan(
      COMPARTMENT_PRESSURE.nominalKpa,
    );

    // Stepping away closes the automatic door, and shutting `door-inner` seals `hall` so life support restores both.
    db.character.id.update({
      ...db.character.id.find("char-owner"),
      localX: 999 - oy,
      localY: 999 - ox,
    });
    setLogicDoor("door-inner", false);
    expect(isCompartmentSealed(ctx, shipId, "hall")).toBe(true);
    expect(isCompartmentSealed(ctx, shipId, "bridge")).toBe(true);
    advanceMicros(5_000_000n);
    solve(true, {});
    stepShipAtmospheres(ctx);
    expect(room("hold").pressureKpa).toBe(0);
    expect(room("hall").pressureKpa).toBeGreaterThanOrEqual(
      COMPARTMENT_PRESSURE.breathableThresholdKpa,
    );
    expect(room("bridge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("keeps 1 lost hull cell breathable on a powered ship, empties on 16 cells, and saves closed rooms (#892)", () => {
    const { ctx, db, doc, shipId, advanceMicros, solve, room } = makePrefabShip(
      "fed.m.wayfarer-plan",
    );
    // On Wayfarer, `commons`, `galley`, and `lounge` are joined by open edges; `bridge` is behind a closed door.
    const [ox, oy] = prefabOrigin(doc);
    // Exterior hull wall of `lounge` [15..21, 1..8]: top edge y=8 in plan -> ship-local x = -(8 - oy), y = 18 - ox.
    const breachX = -(8 - oy);
    const breachY = 18 - ox;
    const breachZ = 1.2;

    // 1 lost hull cell (6 cm): life support holds at breathable nominal pressure with zero writes.
    const smallHit = applyShipVoxelDamage(ctx, shipId, {
      deckIndex: 0,
      x: breachX,
      y: breachY,
      z: breachZ,
      radiusM: 0.03,
      damage: 1,
      maxCells: 1,
    });
    expect(smallHit.breachedCount).toBe(1);
    const smallSnapshot = db.prefabCompartmentAtmosphere.rows.map(
      (r: Row) => r,
    );
    for (let i = 0; i < 6; i++) {
      advanceMicros(1_000_000n);
      solve(true);
      stepShipAtmospheres(ctx);
    }
    expect(room("lounge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("lounge").breathable).toBe(true);
    expect(room("commons").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    db.prefabCompartmentAtmosphere.rows.forEach((r: Row, i: number) =>
      expect(r).toBe(smallSnapshot[i]),
    );

    // 16 lost hull cells (1.0 m breach): empties `lounge` and open-edge rooms, while closed `bridge` holds.
    for (let k = 1; k < 16; k++) {
      applyShipVoxelDamage(ctx, shipId, {
        deckIndex: 0,
        x: breachX,
        y: breachY + k * 0.0625,
        z: breachZ,
        radiusM: 0.03,
        damage: 1,
        maxCells: 1,
      });
    }
    expect(db.shipVoxelDamage.rows.length).toBeGreaterThanOrEqual(16);
    expect(isCompartmentSealed(ctx, shipId, "lounge")).toBe(false);
    expect(isCompartmentSealed(ctx, shipId, "commons")).toBe(false);
    expect(isCompartmentSealed(ctx, shipId, "galley")).toBe(false);
    expect(isCompartmentSealed(ctx, shipId, "bridge")).toBe(true);

    for (let i = 0; i < 25; i++) {
      advanceMicros(1_000_000n);
      solve(true);
      stepShipAtmospheres(ctx);
    }
    expect(room("lounge").pressureKpa).toBe(0);
    expect(room("commons").pressureKpa).toBe(0);
    expect(room("galley").pressureKpa).toBe(0);
    expect(room("bridge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Repair all breached hull voxels: rooms become sealed and life support restores them.
    const bag = "kit-bag";
    db.inventoryContainer.insert({
      ...{
        id: bag,
        characterId: "char-owner",
        parentItemId: "",
        carried: true,
      },
      ...{ kind: "grid", width: 8, height: 8, revision: 0n },
    });
    db.inventoryItem.insert({
      ...{ id: "kits", characterId: "char-owner", containerId: bag },
      ...{ definitionId: "patch-kit", quantity: 99, equipmentSlot: "" },
    });
    db.character.id.update({
      ...db.character.id.find("char-owner"),
      localX: breachX,
      localY: breachY + 0.5,
    });
    for (const damaged of [...db.shipVoxelDamage.rows]) {
      repairShipVoxel(ctx, {
        shipId,
        deckIndex: 0,
        vx: damaged.vx,
        vy: damaged.vy,
        vz: damaged.vz,
        amount: 1,
        expectedRevision: damaged.revision,
        operationId: `patch-${damaged.vx}-${damaged.vy}-${damaged.vz}`,
      });
    }
    expect(isCompartmentSealed(ctx, shipId, "lounge")).toBe(true);
    for (let i = 0; i < 3; i++) {
      advanceMicros(5_000_000n);
      solve(true);
      stepShipAtmospheres(ctx);
    }
    expect(room("lounge").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("commons").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    expect(room("galley").pressureKpa).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("caches voxel breaches across ticks so 10 ships with 2,000 damage rows each cost under 0.2 ms/step and write nothing once settled (#892)", () => {
    const f = makeFixture();
    const doc = prefabById("fed.s.wren")!;
    const catalog = defaultPrefabComponentCatalog();
    const docJson = JSON.stringify({
      prefab: { document: doc, catalog: catalog.revision },
    });
    const [ox, oy] = prefabOrigin(doc);
    // Exterior hull wall of `hold`: plan [5..8, 0..3] -> top edge y=0 in plan.
    const hullX = -(0 - oy);
    const hullY = 6.5 - ox;
    const shipCount = 10;
    const solvedMicros = f.ctx.timestamp.microsSinceUnixEpoch;
    const tick = solvedMicros / 50_000n;
    f.db.shipPowerClock.insert({ id: 0, admissionValid: true, lastTick: tick });
    for (let s = 0; s < shipCount; s++) {
      const sid = `bench-ship-${s}`;
      const rev = BigInt(100 + s);
      f.db.constructionInstance.insert({
        id: sid,
        owner: OWNER,
        documentJson: docJson,
        revision: rev,
      });
      f.db.shipPowerInstallation.insert({ shipId: sid });
      const compiled = {
        shipId: sid,
        instanceRevision: rev,
        inputHash: `bench-${s}-${rev}`,
      };
      f.db.shipSystemsState.insert(compiled);
      f.db.shipPowerState.insert({
        ...compiled,
        tick,
        solvedMicros,
        corePowered: true,
        supplyJson: "{}",
      });
      // Half the ships settled nominal with 1 breached hull cell, half settled empty (vented).
      const empty = s % 2 === 1;
      f.db.prefabCompartmentAtmosphere.insert({
        id: compartmentAtmosphereId(sid, "hold"),
        shipId: sid,
        compartmentId: "hold",
        pressureKpa: empty ? 0 : COMPARTMENT_PRESSURE.nominalKpa,
        vented: empty,
        powered: true,
        revision: 0n,
        updatedMicros: f.ctx.timestamp.microsSinceUnixEpoch,
      });
      if (empty) {
        f.db.shipLogicState.insert({
          key: `${sid}/door-inner`,
          shipId: sid,
          deviceId: "door-inner",
          kind: "door",
          instanceRevision: rev,
          stateJson: doorStateJson(false),
          updatedMicros: f.ctx.timestamp.microsSinceUnixEpoch,
        });
      }
      // 2,000 damage rows per ship (20,000 rows total); push directly to avoid mock insert O(N²).
      for (let k = 0; k < 2000; k++) {
        const vx = metresToVoxel(hullX);
        const vy = metresToVoxel(hullY) + (k % 16);
        const vz = metresToVoxel(1.2) + Math.floor(k / 16);
        f.db.shipVoxelDamage.rows.push({
          id: `${sid}:0:${vx}:${vy}:${vz}`,
          shipId: sid,
          deckIndex: 0,
          vx,
          vy,
          vz,
          integrity: k === 0 ? 0 : 0.5,
          revision: 1n,
          updatedMicros: f.ctx.timestamp.microsSinceUnixEpoch,
        });
      }
    }

    // Warm up per-ship breach cache on step 1.
    f.advanceMicros(50_000n);
    stepShipAtmospheres(f.ctx);

    let voxelFilterCalls = 0;
    const origFilter = f.db.shipVoxelDamage.by_ship.filter;
    f.db.shipVoxelDamage.by_ship.filter = (sid: string) => {
      voxelFilterCalls++;
      return origFilter(sid);
    };
    const snapshot = f.db.prefabCompartmentAtmosphere.rows.map((r: Row) => r);
    const iters = 100;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      f.advanceMicros(50_000n);
      stepShipAtmospheres(f.ctx);
    }
    const msPerStep = (performance.now() - t0) / iters;
    expect(voxelFilterCalls).toBe(0);
    // Compare against zero damage rows on the same 10 ships to verify added cost < 0.2 ms/step.
    f.db.shipVoxelDamage.rows.length = 0;
    const tBase = performance.now();
    for (let i = 0; i < iters; i++) {
      f.advanceMicros(50_000n);
      stepShipAtmospheres(f.ctx);
    }
    const baseMsPerStep = (performance.now() - tBase) / iters;
    expect(msPerStep - baseMsPerStep).toBeLessThan(0.2);
    f.db.prefabCompartmentAtmosphere.rows.forEach((r: Row, i: number) =>
      expect(r).toBe(snapshot[i]),
    );
  });

  it("does not charge idle time on the first step after a module publish for existing damaged ships (#892)", () => {
    const { ctx, db, doc, shipId, advanceMicros, solve, setLogicDoor, room } =
      makePrefabShip("fed.s.wren");
    const [ox, oy] = prefabOrigin(doc);
    // Simulate a live ship with an hour-old atmosphere row, an open inner door, and 16 old hull holes in `hold`.
    setLogicDoor("door-inner", true);
    const oldMicros = ctx.timestamp.microsSinceUnixEpoch;
    db.prefabCompartmentAtmosphere.insert({
      id: compartmentAtmosphereId(shipId, "hold"),
      shipId,
      compartmentId: "hold",
      pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
      vented: true,
      powered: true,
      revision: 0n,
      updatedMicros: oldMicros,
    });
    const hullX = -(0 - oy);
    const hullY = 6.5 - ox;
    for (let k = 0; k < 16; k++) {
      db.shipVoxelDamage.insert({
        id: `${shipId}:0:${metresToVoxel(hullX)}:${metresToVoxel(hullY) + k}:${metresToVoxel(1.2)}`,
        shipId,
        deckIndex: 0,
        vx: metresToVoxel(hullX),
        vy: metresToVoxel(hullY) + k,
        vz: metresToVoxel(1.2),
        integrity: 0,
        revision: 1n,
        updatedMicros: oldMicros,
      });
    }
    // 1 hour later, module is published (fresh memory state): first step must NOT charge idle time.
    invalidateShipVoxelBreaches();
    advanceMicros(3_600_000_000n);
    solve(true);
    stepShipAtmospheres(ctx);
    expect(room("hold").pressureKpa).toBeGreaterThan(99);
    expect(room("hall").pressureKpa).toBeGreaterThan(99);
    expect(room("hold").breathable).toBe(true);
  });
});
