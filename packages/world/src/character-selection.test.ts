import { describe, expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));

import { STARTER_KIT_DEFINITION_IDS } from "@sidereal/content/definition-references";
import { SHIP_OPERATOR } from "./ship-operator";
import { ensureCanonicalSystem } from "./shared-world";
import "./prefab-ship-spawners";
import { prefabShipSpawner } from "./ship-assign";
import { onboardNewCharacter, setStarterPrefab } from "./ship-policy";
import { ownAppearance, setCharacterAppearance } from "./appearance";
import {
  activeCharacterFor,
  activeCharacterListFor,
  isActiveCharacter,
  MAX_CHARACTERS_PER_ACCOUNT,
} from "./active-character";
import { createCrewCharacter } from "./character-creation";
import { ownActiveCharacter, selectCharacter } from "./character-selection";
import { inventoryItemsView, inventoryStateView } from "./inventory";
import { combatView } from "./combat";
import { requireAlive, vitalsView } from "./combat-damage";
import { ownLocation } from "./construction-instances";
import { ownGameShipAccess } from "./game-ship-access-authority";
import { claimInputControl, recordInput } from "./input-control";

type Row = Record<string, any>;
type ActorRow = { id: string; [key: string]: any };
let fixtureSequence = 0;

const PRIMARY: Record<string, string> = {
  activeCharacterSession: "owner",
  characterSelectionReceipt: "key",
  characterAppearance: "characterId",
  characterCreationReceipt: "characterId",
  characterUniformIssue: "characterId",
  characterVitals: "characterId",
  combatAction: "characterId",
  combatAim: "characterId",
  combatImpact: "characterId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
  personalStarterReceipt: "owner",
  characterWallet: "characterId",
  shipSystemsState: "shipId",
  shipSystemsDirty: "shipId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
  shipIssue: "shipId",
  shipPlace: "shipId",
  shipCell: "shipId",
  spaceContacts: "observerId",
  shipPowerLevel: "shipId",
  shipBurnerShown: "shipId",
  shipFuelShown: "shipId",
  shipTanksShown: "shipId",
  shipJetsShown: "shipId",
  shipEnginesShown: "shipId",
  shipRunning: "shipId",
  shipCharge: "shipId",
  shipRunningOrder: "shipId",
  scannerSight: "observerId",
  bodyWorldMotion: "bodyId",
  worldAdmission: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightStation: "stationId",
  constructionLocation: "characterId",
  input: "characterId",
  inputControl: "characterId",
  inputControlCursor: "connectionId",
  connectionPresence: "connectionId",
  authSession: "connectionId",
  retiredIdentity: "source",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  constructionPilotSeat: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  legacyBodyAlias: "legacyBodyId",
  constructionStairWalk: "characterId",
  constructionStairReservation: "stairId",
  constructionTraversal: "characterId",
  constructionTraversalReservation: "linkId",
  couchSeat: "characterId",
  constructionPassengerVisit: "characterId",
  constructionFlightReview: "characterId",
  constructionReviewOrigin: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  evaBody: "characterId",
  evaSuit: "characterId",
  evaAirlockCycle: "characterId",
  tractorBeamLink: "characterId",
  tractorBeamMotion: "characterId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  combatActionPin: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
  station: "id",
};

const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_system: "systemId",
  by_ship: "shipId",
  by_root: "rootContainerId",
  by_deck: "deckId",
  by_instance: "instanceId",
  by_character: "characterId",
  by_principal: "principal",
  by_operation: "operationId",
  by_connection: "connectionId",
};

function fixture() {
  const tables = new Map<string, Row[]>();
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
      : String(v);
  const db: any = new Proxy({} as Record<string, any>, {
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
                if (at < 0) throw Error("Missing row:" + name);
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

  let sequence = 1 + ++fixtureSequence * 100000;
  const raw = {
    db,
    sender: Identity.fromString("21".repeat(32)),
    connectionId: { toHexString: () => "aa".repeat(16) },
    live: true,
    timestamp: { microsSinceUnixEpoch: 500_000_000n },
    newUuidV4: () => ({
      toString: () =>
        `77777777-7777-4777-8777-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const ctx = raw as any;
  const as = (hex: string, connHex = "aa".repeat(16)) => {
    raw.sender = Identity.fromString(hex);
    raw.connectionId = { toHexString: () => connHex };
    if (!db.connectionPresence.connectionId.find(connHex)) {
      db.connectionPresence.insert({
        connectionId: connHex,
        owner: raw.sender,
      });
    } else {
      db.connectionPresence.connectionId.update({
        connectionId: connHex,
        owner: raw.sender,
      });
    }
    if (!db.authSession.connectionId.find(connHex)) {
      db.authSession.insert({
        connectionId: connHex,
        owner: raw.sender,
        kind: "development",
        game: true,
        expiresMicros: 9_999_999_999_999n,
      });
    } else {
      db.authSession.connectionId.update({
        connectionId: connHex,
        owner: raw.sender,
        kind: "development",
        game: true,
        expiresMicros: 9_999_999_999_999n,
      });
    }
    return raw.sender;
  };
  const snapshot = () =>
    JSON.stringify(
      [...tables]
        .filter(([, rows]) => rows.length)
        .sort(([a], [b]) => a.localeCompare(b)),
      (_, v) =>
        typeof v === "bigint"
          ? v.toString()
          : v && typeof v.toHexString === "function"
            ? v.toHexString()
            : v,
    );
  ensureCanonicalSystem(db as never);
  return { ctx, raw, db, tables, as, snapshot };
}

const OWNER_A = "21".repeat(32);
const OWNER_B = "22".repeat(32);

const LOOK_A = {
  bodyStyle: "flight-suit",
  bodyType: "female",
  armor: "pilot",
  helmet: "pilot",
  suit: "#334455",
  accent: "#d97b29",
};

const LOOK_B = {
  bodyStyle: "flight-suit",
  bodyType: "male",
  armor: "heavy",
  helmet: "recon",
  suit: "#112233",
  accent: "#44aa88",
};

function configureStarterWren(f: ReturnType<typeof fixture>) {
  const wren = prefabShipSpawner("fed.s.wren-plan")!;
  f.as(SHIP_OPERATOR);
  setStarterPrefab(f.ctx, {
    operationId: "policy-wren-294",
    prefabId: wren.prefabId,
    expectedCatalogRevision: wren.catalogRevision,
    allowLegacy: false,
  });
}

describe("multi-character selection and cross-character isolation (#294)", () => {
  test("legacy single-character account without activeCharacterSession seamlessly resolves across helpers and views", () => {
    const f = fixture();
    configureStarterWren(f);
    f.as(OWNER_A);

    const legacyId = onboardNewCharacter(f.ctx, "Legacy Pilot");
    expect(f.db.activeCharacterSession.rows).toHaveLength(0);

    // Single-source-of-truth helpers resolve sole legacy character without any migration row.
    expect(activeCharacterFor(f.db, f.raw.sender)?.id).toBe(legacyId);
    expect(activeCharacterListFor(f.db, f.raw.sender).map((c) => c.id)).toEqual(
      [legacyId],
    );
    expect(isActiveCharacter(f.db, f.raw.sender, legacyId)).toBe(true);
    expect(isActiveCharacter(f.db, f.raw.sender, "other-id")).toBe(false);

    // ownActiveCharacter reports revision 0n for seamless legacy compatibility.
    expect(ownActiveCharacter(f.ctx)).toEqual([
      { characterId: legacyId, revision: 0n, updatedMicros: 0n },
    ]);

    // Gameplay views work seamlessly for the legacy single character.
    const legacyState = inventoryStateView(f.ctx);
    expect(legacyState).toHaveLength(1);
    expect(legacyState[0]?.kitGranted).toBe(true);
    expect(
      f.db.inventoryContainer.id.find(legacyState[0]!.pocketsId)?.characterId,
    ).toBe(legacyId);
    expect(inventoryItemsView(f.ctx).length).toBeGreaterThan(0);
    expect(vitalsView(f.ctx)[0]?.characterId).toBe(legacyId);
    expect(combatView(f.ctx)[0]?.characterId).toBe(legacyId);
    expect(ownLocation(f.ctx)[0]?.characterId).toBe(legacyId);
    expect(ownGameShipAccess(f.ctx)[0]?.characterId).toBe(legacyId);

    // Appearance edits target the legacy character cleanly.
    setCharacterAppearance(f.ctx, {
      appearanceJson: JSON.stringify(LOOK_A),
      expectedRevision: 0n,
      operationId: "legacy-look-1",
    });
    expect(ownAppearance(f.ctx)[0]).toMatchObject({
      characterId: legacyId,
      revision: 1n,
    });

    // Fail-closed when >1 characters exist with NO activeCharacterSession row.
    f.db.character.insert({
      id: "unselected-second-char",
      owner: f.raw.sender,
      name: "Unselected Twin",
      shipId: "",
      localX: 0,
      localY: 0,
      connected: false,
      sprinting: false,
    });
    expect(activeCharacterFor(f.db, f.raw.sender)).toBeUndefined();
    expect(ownActiveCharacter(f.ctx)).toEqual([]);
    expect(inventoryItemsView(f.ctx)).toEqual([]);
    expect(vitalsView(f.ctx)).toEqual([]);

    // Explicit selectCharacter from revision 0n resolves ambiguity cleanly.
    selectCharacter(f.ctx, {
      characterId: legacyId,
      expectedRevision: 0n,
      operationId: "explicit-select-legacy",
    });
    expect(activeCharacterFor(f.db, f.raw.sender)?.id).toBe(legacyId);
    expect(ownActiveCharacter(f.ctx)[0]).toMatchObject({
      characterId: legacyId,
      revision: 1n,
    });
  });

  test("creating multiple characters with starter Wren gives each an independent UUID, ship, kit, and appearance with strict view isolation", () => {
    const f = fixture();
    configureStarterWren(f);
    f.as(OWNER_A);

    createCrewCharacter(f.ctx, {
      name: "Captain Nova",
      appearanceJson: JSON.stringify(LOOK_A),
      operationId: "create-a",
    });
    const charA = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;
    expect(charA.name).toBe("Captain Nova");
    expect(charA.shipId).not.toBe("");
    expect(charA.connected).toBe(true);
    expect(ownActiveCharacter(f.ctx)[0]).toMatchObject({
      characterId: charA.id,
      revision: 1n,
    });
    const itemsA = inventoryItemsView(f.ctx);
    expect(itemsA).toHaveLength(STARTER_KIT_DEFINITION_IDS.length);
    const shipAId = charA.shipId;

    // Move A and tweak A's vitals so we can prove zero cross-character leak later.
    f.db.character.id.update({ ...charA, localX: 2.25, localY: -1.5 });
    f.db.characterVitals.insert({
      characterId: charA.id,
      health: 65,
      maxHealth: 100,
      state: "active",
      downedUntilMicros: 0n,
      hitSequence: 2n,
      lastHitDamage: 35,
    });

    // Create Character B on the same account.
    createCrewCharacter(f.ctx, {
      name: "Engineer Orion",
      appearanceJson: JSON.stringify(LOOK_B),
      operationId: "create-b",
    });

    const roster = [...f.db.character.by_owner.filter(f.raw.sender)];
    expect(roster).toHaveLength(2);
    const charAUpdated = f.db.character.id.find(charA.id)!;
    const charB = roster.find((c) => c.id !== charA.id)!;

    // Distinct UUIDs, distinct starter ships, A cleanly disconnected, B active.
    expect(charB.id).not.toBe(charA.id);
    expect(charB.shipId).not.toBe("");
    expect(charB.shipId).not.toBe(shipAId);
    expect(charAUpdated.connected).toBe(false);
    expect(charAUpdated.shipId).toBe(shipAId);
    expect(charAUpdated.localX).toBe(2.25);
    expect(charAUpdated.localY).toBe(-1.5);
    expect(charB.connected).toBe(true);
    // Only the first free ship of an account gives its material away (#988).
    expect([...f.db.shipIssue.iter()].map((r: any) => r.shipId)).toEqual([
      charB.shipId,
    ]);

    expect(ownActiveCharacter(f.ctx)[0]).toMatchObject({
      characterId: charB.id,
      revision: 2n,
    });

    // Roster appearance view returns BOTH characters' distinct appearances for selection previews.
    const appearances = ownAppearance(f.ctx);
    expect(appearances).toHaveLength(2);
    expect(
      JSON.parse(
        appearances.find((a) => a.characterId === charA.id)!.appearanceJson,
      ).helmet,
    ).toBe("pilot");
    expect(
      JSON.parse(
        appearances.find((a) => a.characterId === charB.id)!.appearanceJson,
      ).helmet,
    ).toBe("recon");

    // Strict cross-character isolation while B is active: ZERO leak of A's items, vitals, location, or ship access.
    const itemsB = inventoryItemsView(f.ctx);
    expect(itemsB).toHaveLength(STARTER_KIT_DEFINITION_IDS.length);
    const itemAIds = new Set(itemsA.map((i) => i.id));
    expect(itemsB.every((i) => !itemAIds.has(i.id))).toBe(true);
    const stateB = inventoryStateView(f.ctx);
    expect(stateB).toHaveLength(1);
    expect(
      f.db.inventoryContainer.id.find(stateB[0]!.pocketsId)?.characterId,
    ).toBe(charB.id);
    expect(vitalsView(f.ctx)[0]).toMatchObject({
      characterId: charB.id,
      health: 100,
    });
    expect(combatView(f.ctx)[0]?.characterId).toBe(charB.id);
    expect(ownLocation(f.ctx)[0]).toMatchObject({
      characterId: charB.id,
      instanceId: charB.shipId,
    });
    expect(ownGameShipAccess(f.ctx)[0]).toMatchObject({
      characterId: charB.id,
      shipId: charB.shipId,
    });

    // Switch back to A -> all gameplay views flip cleanly back to A!
    selectCharacter(f.ctx, {
      characterId: charA.id,
      expectedRevision: 2n,
      operationId: "switch-to-a-1",
    });
    expect(ownActiveCharacter(f.ctx)[0]).toMatchObject({
      characterId: charA.id,
      revision: 3n,
    });
    expect(f.db.character.id.find(charA.id)?.connected).toBe(true);
    expect(f.db.character.id.find(charB.id)?.connected).toBe(false);
    expect(f.db.character.id.find(charA.id)).toMatchObject({
      localX: 2.25,
      localY: -1.5,
      shipId: shipAId,
    });
    expect(
      inventoryItemsView(f.ctx)
        .map((i) => i.id)
        .sort(),
    ).toEqual(itemsA.map((i) => i.id).sort());
    expect(vitalsView(f.ctx)[0]).toMatchObject({
      characterId: charA.id,
      health: 65,
    });
    expect(ownLocation(f.ctx)[0]).toMatchObject({
      characterId: charA.id,
      instanceId: shipAId,
    });
    expect(ownGameShipAccess(f.ctx)[0]).toMatchObject({
      characterId: charA.id,
      shipId: shipAId,
    });
  });

  test("selectCharacter enforces CAS revision, ownership, idempotency, safety guards, and clean detachment", () => {
    const f = fixture();
    configureStarterWren(f);

    f.as(OWNER_B, "bb".repeat(16));
    createCrewCharacter(f.ctx, {
      name: "Foreign Pilot",
      appearanceJson: "{}",
      operationId: "foreign-create-1",
    });
    const foreignChar = activeCharacterFor(f.db, f.raw.sender)!;

    f.as(OWNER_A, "aa".repeat(16));
    createCrewCharacter(f.ctx, {
      name: "Alpha",
      appearanceJson: JSON.stringify(LOOK_A),
      operationId: "alpha-1",
    });
    const charA = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;
    createCrewCharacter(f.ctx, {
      name: "Bravo",
      appearanceJson: JSON.stringify(LOOK_B),
      operationId: "bravo-1",
    });
    const charB = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;
    expect(ownActiveCharacter(f.ctx)[0]?.revision).toBe(2n);

    // 1. Stale revision rejected with zero mutations.
    const beforeErrors = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 1n,
        operationId: "stale-rev",
      }),
    ).toThrow(/revision conflict/i);
    expect(f.snapshot()).toBe(beforeErrors);

    // 2. Non-owned character rejected with zero mutations.
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: foreignChar.id,
        expectedRevision: 2n,
        operationId: "steal-foreign",
      }),
    ).toThrow(/Character not found/);
    expect(f.snapshot()).toBe(beforeErrors);

    // 3. Safety guards refuse switching while seated in pilot seat, station, traversing, stair-walking, or stunned.
    // Pilot seat guard
    f.db.constructionPilotSeat.insert({
      characterId: charB.id,
      owner: f.raw.sender,
      stationId: "seat-1",
      shipId: charB.shipId,
      deckId: "deck-1",
      revision: 1n,
      recoveryRequested: false,
    });
    const whilePilotSeated = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 2n,
        operationId: "blocked-pilot-seat",
      }),
    ).toThrow(/Leave seat or traversal/);
    expect(f.snapshot()).toBe(whilePilotSeated);
    f.db.constructionPilotSeat.characterId.delete(charB.id);

    // Station occupant guard
    const stationRow = f.db.station.shipId.find(charB.shipId)!;
    f.db.station.id.update({ ...stationRow, occupantId: charB.id });
    const whileStation = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 2n,
        operationId: "blocked-station",
      }),
    ).toThrow(/Leave seat or traversal/);
    expect(f.snapshot()).toBe(whileStation);
    f.db.station.id.update({ ...stationRow, occupantId: undefined });

    // Traversal guard
    f.db.constructionTraversal.insert({
      characterId: charB.id,
      owner: f.raw.sender,
      id: "trav-1",
    });
    const whileTrav = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 2n,
        operationId: "blocked-traversal",
      }),
    ).toThrow(/Leave seat or traversal/);
    expect(f.snapshot()).toBe(whileTrav);
    f.db.constructionTraversal.characterId.delete(charB.id);

    // Stair walk guard
    f.db.constructionStairWalk.insert({
      characterId: charB.id,
      owner: f.raw.sender,
      id: "stair-1",
    });
    const whileStair = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 2n,
        operationId: "blocked-stair",
      }),
    ).toThrow(/Leave seat or traversal/);
    expect(f.snapshot()).toBe(whileStair);
    f.db.constructionStairWalk.characterId.delete(charB.id);

    // Combat stun guard (also blocks createCrewCharacter when active character is stunned!)
    f.db.combatAction.insert({
      characterId: charB.id,
      stunnedUntilMicros: f.raw.timestamp.microsSinceUnixEpoch + 5_000_000n,
    });
    const whileStunned = f.snapshot();
    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charA.id,
        expectedRevision: 2n,
        operationId: "blocked-stun",
      }),
    ).toThrow(/stunned/i);
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Charlie",
        appearanceJson: "{}",
        operationId: "blocked-create-stun",
      }),
    ).toThrow(/stunned/i);
    expect(f.snapshot()).toBe(whileStunned);
    f.db.combatAction.characterId.delete(charB.id);

    // 4. Clean detachment: set input, combatAim, couchSeat, tractorBeamLink, sprinting, and inputControl on B.
    claimInputControl(f.ctx);
    expect(recordInput(f.ctx, charB.id, 10n)).toBe(true);
    const inputB = f.db.input.characterId.find(charB.id)!;
    f.db.input.characterId.update({
      ...inputB,
      dx: 1,
      dy: -0.5,
      throttle: 0.4,
      turn: 0.2,
      sprint: true,
    });
    f.db.character.id.update({
      ...f.db.character.id.find(charB.id)!,
      sprinting: true,
    });
    f.db.combatAim.insert({
      characterId: charB.id,
      active: true,
      angle: 1.25,
    });
    f.db.couchSeat.insert({
      characterId: charB.id,
      objectId: "couch-1",
    });
    f.db.tractorBeamLink.insert({
      characterId: charB.id,
      owner: f.raw.sender,
      active: true,
    });
    f.db.tractorBeamMotion.insert({
      characterId: charB.id,
      vx: 1,
      vy: 2,
      vz: 0,
      lastStepMicros: 1n,
    });

    // Execute switch B -> A!
    selectCharacter(f.ctx, {
      characterId: charA.id,
      expectedRevision: 2n,
      operationId: "clean-switch-a",
    });

    // Verify B is completely detached and disconnected.
    expect(f.db.character.id.find(charB.id)).toMatchObject({
      connected: false,
      sprinting: false,
    });
    expect(f.db.input.characterId.find(charB.id)).toMatchObject({
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
    });
    expect(f.db.combatAim.characterId.find(charB.id)?.active).toBe(false);
    expect(f.db.couchSeat.characterId.find(charB.id)).toBeUndefined();
    expect(f.db.tractorBeamLink.characterId.find(charB.id)).toBeUndefined();
    expect(f.db.tractorBeamMotion.characterId.find(charB.id)).toBeUndefined();
    expect(f.db.inputControl.characterId.find(charB.id)).toBeUndefined();

    // Same WebSocket connection can immediately claim input control for A without reconnect,
    // preserving monotonic sequence floor (>= 10n)!
    const leaseA = claimInputControl(f.ctx);
    expect(leaseA.characterId).toBe(charA.id);
    expect(leaseA.sequence).toBe(10n);
    expect(recordInput(f.ctx, charA.id, 10n)).toBe(false);
    expect(recordInput(f.ctx, charA.id, 11n)).toBe(true);

    // 5. Idempotency: exact replay is a strict no-op; conflicting replay throws.
    const afterSwitch = f.snapshot();
    selectCharacter(f.ctx, {
      characterId: charA.id,
      expectedRevision: 2n,
      operationId: "clean-switch-a",
    });
    expect(f.snapshot()).toBe(afterSwitch);

    expect(() =>
      selectCharacter(f.ctx, {
        characterId: charB.id,
        expectedRevision: 2n,
        operationId: "clean-switch-a",
      }),
    ).toThrow(/Operation ID reused with a different request/);
    expect(f.snapshot()).toBe(afterSwitch);
  });

  test("switching away from a dead character to an alive character is allowed and requireAlive checks only the active character", () => {
    const f = fixture();
    f.as(OWNER_A);

    createCrewCharacter(f.ctx, {
      name: "Fallen Scout",
      appearanceJson: "{}",
      operationId: "dead-a",
    });
    const charA = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;
    createCrewCharacter(f.ctx, {
      name: "Living Medic",
      appearanceJson: "{}",
      operationId: "alive-b",
    });
    const charB = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;

    // Switch to A and mark A dead.
    selectCharacter(f.ctx, {
      characterId: charA.id,
      expectedRevision: 2n,
      operationId: "to-a",
    });
    f.db.characterVitals.insert({
      characterId: charA.id,
      health: 0,
      maxHealth: 100,
      state: "dead",
      downedUntilMicros: 999_000_000n,
      hitSequence: 1n,
      lastHitDamage: 100,
    });
    expect(() => requireAlive(f.ctx)).toThrow(/You are dead/);

    // Switching away from dead A to alive B MUST succeed!
    selectCharacter(f.ctx, {
      characterId: charB.id,
      expectedRevision: 3n,
      operationId: "escape-dead-to-b",
    });
    expect(activeCharacterFor(f.db, f.raw.sender)?.id).toBe(charB.id);
    // Alive B is NOT blocked by dead A!
    expect(() => requireAlive(f.ctx)).not.toThrow();
  });

  test("characterSelectionReceipt prunes rolling history past 256 operations without locking out accounts", () => {
    const f = fixture();
    f.as(OWNER_A);

    createCrewCharacter(f.ctx, {
      name: "Slot One",
      appearanceJson: "{}",
      operationId: "slot-1",
    });
    const charA = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;
    createCrewCharacter(f.ctx, {
      name: "Slot Two",
      appearanceJson: "{}",
      operationId: "slot-2",
    });
    const charB = activeCharacterFor<ActorRow>(f.db, f.raw.sender)!;

    let rev = 2n;
    for (let i = 0; i < 265; i++) {
      f.raw.timestamp.microsSinceUnixEpoch += 1000n;
      selectCharacter(f.ctx, {
        characterId: i % 2 === 0 ? charA.id : charB.id,
        expectedRevision: rev,
        operationId: `prune-switch-${i}`,
      });
      rev += 1n;
    }

    expect(
      [...f.db.characterSelectionReceipt.by_owner.filter(f.raw.sender)].length,
    ).toBe(256);
    expect(ownActiveCharacter(f.ctx)[0]?.revision).toBe(rev);
    expect(MAX_CHARACTERS_PER_ACCOUNT).toBe(4);
  });
});
