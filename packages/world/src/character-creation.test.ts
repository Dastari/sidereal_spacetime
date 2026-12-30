import { ownBackground, chooseBackground } from "./character-background";
import { ownFactions } from "./faction-relations";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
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

import { SHIP_OPERATOR } from "./ship-operator";
import { ensureCanonicalSystem } from "./shared-world";
import "./prefab-ship-spawners";
import { prefabShipSpawner, prefabShipSpawners } from "./ship-assign";
import { onboardNewCharacter, setStarterPrefab } from "./ship-policy";
import { ownAppearance, setCharacterAppearance } from "./appearance";
import { MAX_CHARACTERS_PER_ACCOUNT } from "./active-character";
import { createCrewCharacter } from "./character-creation";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { worldToStation } from "@sidereal/sim/station-docking";
import { berthRoute, gateFor, nearestAlong } from "@sidereal/sim/station-lanes";
import { inPassage } from "./pirate-passage";
import { RESERVED_GEAR_SCHEMES } from "@sidereal/content/gear-schemes";

type Row = Record<string, any>;
let fixtureSequence = 0;

const PRIMARY: Record<string, string> = {
  characterBackground: "characterId",
  characterProgress: "characterId",
  characterTalent: "key",
  factionStance: "key",
  stationPlanHost: "stationId",
  stationBerthState: "key",
  stationState: "stationId",
  stationPower: "stationId",
  activeCharacterSession: "owner",
  characterSelectionReceipt: "key",
  characterAppearance: "characterId",
  characterWallet: "characterId",
  characterCreationReceipt: "characterId",
  characterUniformIssue: "characterId",
  combatAction: "characterId",
  combatAim: "characterId",
  tractorBeamLink: "characterId",
  tractorBeamMotion: "characterId",
  inputControl: "characterId",
  inputControlCursor: "connectionId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
  personalStarterReceipt: "owner",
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
  couchSeat: "characterId",
  constructionPassengerVisit: "characterId",
  constructionFlightReview: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  combatActionPin: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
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
};

function fixture() {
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
                if (at < 0) throw Error("Missing row");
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
    sender: Identity.fromString("14".repeat(32)),
    live: true,
    timestamp: { microsSinceUnixEpoch: 123000000n },
    newUuidV4: () => ({
      toString: () =>
        `66666666-6666-4666-8666-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const ctx = raw as any;
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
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

const OWNER_A = "14".repeat(32);
const OWNER_B = "15".repeat(32);

const VALID_LOOK = {
  bodyStyle: "flight-suit",
  bodyType: "female",
  armor: "pilot",
  helmet: "pilot",
  suit: "#334455",
  accent: "#D97B29",
};

describe("createCrewCharacter authority (#217)", () => {
  test("atomically onboards a fresh account with default no-starter policy and appearance revision 1", () => {
    const f = fixture();
    f.as(OWNER_A);

    createCrewCharacter(f.ctx, {
      name: "  Nova Vance  ",
      appearanceJson: JSON.stringify(VALID_LOOK),
      operationId: "create-nova-1",
    });

    const characters = [...f.db.character.by_owner.filter(f.raw.sender)];
    expect(characters).toHaveLength(1);
    expect(characters[0]!.name).toBe("Nova Vance");
    expect(characters[0]!.shipId).toBe("");
    expect(characters[0]!.connected).toBe(true);
    expect(f.db.ship.rows).toHaveLength(0);
    // Personal kit is still server-authoritatively issued via onboardNewCharacter.
    expect(f.db.inventoryItem.rows.length).toBeGreaterThan(0);
    // 500 credits, with their record.
    const start = { characterId: characters[0]!.id, revision: 1n };
    expect(f.db.characterWallet.rows).toMatchObject([
      { ...start, credits: 500n },
    ]);
    expect(f.db.currencyChange.rows).toMatchObject([
      { delta: 500n, balance: 500n, reason: "new-character" },
    ]);

    const view = ownAppearance(f.ctx);
    expect(view).toHaveLength(1);
    expect(view[0]!.characterId).toBe(characters[0]!.id);
    expect(view[0]!.revision).toBe(1n);
    expect(JSON.parse(view[0]!.appearanceJson)).toEqual({
      accent: "#d97b29",
      armor: "pilot",
      bodyStyle: "flight-suit",
      bodyType: "female",
      helmet: "pilot",
      suit: "#334455",
    });
  });

  test("honors operator-configured starter prefab policy through onboardNewCharacter", () => {
    const f = fixture();
    const wren = prefabShipSpawner("fed.s.wren-plan")!;
    f.as(SHIP_OPERATOR);
    // No new captain gets a ship of an earlier plan (#509).
    for (const { prefabId, catalogRevision } of prefabShipSpawners())
      if (/^fed\.s\.wren$|-fleet$|^rj\.m\.marauder$/.test(prefabId))
        expect(() =>
          setStarterPrefab(f.ctx, {
            operationId: `policy-${prefabId}`,
            prefabId,
            expectedCatalogRevision: catalogRevision,
            allowLegacy: false,
          }),
        ).toThrow("earlier plan");
    setStarterPrefab(f.ctx, {
      operationId: "policy-wren",
      prefabId: wren.prefabId,
      expectedCatalogRevision: wren.catalogRevision,
      allowLegacy: false,
    });

    f.as(OWNER_A);
    createCrewCharacter(f.ctx, {
      name: "Captain Vega",
      appearanceJson: JSON.stringify({
        armor: "officer",
        helmet: "captain",
        suit: "#223344",
      }),
      operationId: "create-vega-1",
    });

    const actor = [...f.db.character.by_owner.filter(f.raw.sender)][0]!;
    expect(actor.name).toBe("Captain Vega");
    expect(actor.shipId).not.toBe("");
    expect(f.db.ship.rows).toHaveLength(1);
    const look = ownAppearance(f.ctx)[0]!;
    expect(look.revision).toBe(1n);
    expect(JSON.parse(look.appearanceJson)).toEqual({
      armor: "officer",
      helmet: "captain",
      suit: "#223344",
    });

    // Ships that wait without anybody aboard keep no new character from one of its own (owner, 2026-12-30).
    f.db.character.id.update({ ...actor, shipId: "some-station" });
    for (const name of ["Second", "Third"]) {
      createCrewCharacter(f.ctx, {
        name,
        appearanceJson: "{}",
        operationId: `create-${name}`,
      });
      const made = [...f.db.character.by_owner.filter(f.raw.sender)].find(
        (c) => c.name === name,
      )!;
      expect(f.db.gameShipAccess.shipId.find(made.shipId)?.characterId).toBe(
        made.id,
      );
      f.db.character.id.update({ ...made, shipId: "" });
    }
    expect(f.db.ship.rows).toHaveLength(3);
  });

  test("rejects invalid appearance, invalid name, or invalid operationId with zero state mutations", () => {
    const f = fixture();
    f.as(OWNER_A);
    const before = f.snapshot();

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: JSON.stringify({ helmet: "not-a-real-helmet" }),
        operationId: "create-bad-enum",
      }),
    ).toThrow(/Unknown appearance choice/);
    expect(f.snapshot()).toBe(before);

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: "{not-json",
        operationId: "create-bad-json",
      }),
    ).toThrow(/Invalid appearance JSON/);
    expect(f.snapshot()).toBe(before);

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: JSON.stringify({ suit: "red" }),
        operationId: "create-bad-color",
      }),
    ).toThrow(/Unsupported appearance field or color/);
    expect(f.snapshot()).toBe(before);

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: JSON.stringify(RESERVED_GEAR_SCHEMES[0]!.paint),
        operationId: "create-reserved-paint",
      }),
    ).toThrow(/belong to a faction/);
    expect(f.snapshot()).toBe(before);

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "X",
        appearanceJson: JSON.stringify(VALID_LOOK),
        operationId: "create-short-name",
      }),
    ).toThrow(/2 and 40 characters/);
    expect(f.snapshot()).toBe(before);

    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: JSON.stringify(VALID_LOOK),
        operationId: "bad op id with spaces",
      }),
    ).toThrow(/Invalid appearance operation ID/);
    expect(f.snapshot()).toBe(before);
  });

  test("idempotent replay is a strict no-op and never overwrites later appearance edits or character state", () => {
    const f = fixture();
    f.as(OWNER_A);

    createCrewCharacter(f.ctx, {
      name: "Nova",
      appearanceJson: JSON.stringify(VALID_LOOK),
      operationId: "create-op-1",
    });

    // Player subsequently edits appearance to revision 2 and disconnects.
    setCharacterAppearance(f.ctx, {
      appearanceJson: JSON.stringify({
        ...VALID_LOOK,
        helmet: "recon",
        suit: "#112233",
      }),
      expectedRevision: 1n,
      operationId: "edit-op-2",
    });
    const actor = [...f.db.character.by_owner.filter(f.raw.sender)][0]!;
    f.db.character.id.update({ ...actor, connected: false });
    const afterEdit = f.snapshot();

    // Replay with reordered keys and different hex case still matches canonically and mutates nothing.
    createCrewCharacter(f.ctx, {
      name: "  Nova  ",
      appearanceJson: JSON.stringify({
        accent: "#d97b29",
        suit: "#334455",
        helmet: "pilot",
        armor: "pilot",
        bodyType: "female",
        bodyStyle: "flight-suit",
      }),
      operationId: "create-op-1",
    });
    expect(f.snapshot()).toBe(afterEdit);
    expect(ownAppearance(f.ctx)[0]!.revision).toBe(2n);
    expect(JSON.parse(ownAppearance(f.ctx)[0]!.appearanceJson).helmet).toBe(
      "recon",
    );

    // Reusing the same operationId with a different name or look must fail without mutation.
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Different Name",
        appearanceJson: JSON.stringify(VALID_LOOK),
        operationId: "create-op-1",
      }),
    ).toThrow(/Operation ID reused with a different request/);
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Nova",
        appearanceJson: JSON.stringify({ ...VALID_LOOK, armor: "heavy" }),
        operationId: "create-op-1",
      }),
    ).toThrow(/Operation ID reused with a different request/);
    expect(f.snapshot()).toBe(afterEdit);
  });

  test("supports multi-character creation up to 4 slots without overwriting existing characters, appearances, or receipts", () => {
    const f = fixture();
    f.as(OWNER_A);

    // Concurrent entry via enterLab/onboardNewCharacter creates a character at appearance revision 0.
    const existingId = onboardNewCharacter(f.ctx, "Returning Pilot");
    const afterEnterLab = f.snapshot();

    // Even at revision 0, createCrewCharacter with duplicate name must refuse rather than overwrite appearance.
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Returning Pilot",
        appearanceJson: JSON.stringify(VALID_LOOK),
        operationId: "race-op-1",
      }),
    ).toThrow(/Account already has a character with that name/);
    expect(f.snapshot()).toBe(afterEnterLab);
    expect(ownAppearance(f.ctx)[0]!.revision).toBe(0n);

    // Even if that character later uses setCharacterAppearance with the exact same operationId,
    // createCrewCharacter must still distinguish creation receipts from edit receipts.
    setCharacterAppearance(f.ctx, {
      appearanceJson: JSON.stringify(VALID_LOOK),
      expectedRevision: 0n,
      operationId: "shared-op-id",
    });
    const afterManualEdit = f.snapshot();
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Returning Pilot",
        appearanceJson: JSON.stringify(VALID_LOOK),
        operationId: "shared-op-id",
      }),
    ).toThrow(/Account already has a character with that name/);
    expect(f.snapshot()).toBe(afterManualEdit);

    // Creating additional distinct characters up to MAX_CHARACTERS_PER_ACCOUNT (4) succeeds
    // and never mutates existing characters' UUIDs, appearances, or receipts.
    const secondLook = {
      ...VALID_LOOK,
      helmet: "recon",
      suit: "#112233",
    };
    createCrewCharacter(f.ctx, {
      name: "Second Crew",
      appearanceJson: JSON.stringify(secondLook),
      operationId: "a-create-2",
    });
    createCrewCharacter(f.ctx, {
      name: "Third Crew",
      appearanceJson: "{}",
      operationId: "a-create-3",
    });
    createCrewCharacter(f.ctx, {
      name: "Fourth Crew",
      appearanceJson: "{}",
      operationId: "a-create-4",
    });

    const roster = [...f.db.character.by_owner.filter(f.raw.sender)];
    expect(roster).toHaveLength(MAX_CHARACTERS_PER_ACCOUNT);
    expect(new Set(roster.map((c) => c.id)).size).toBe(
      MAX_CHARACTERS_PER_ACCOUNT,
    );
    // Original character UUID and appearance are untouched, and prior characters are disconnected.
    expect(roster[0]!.id).toBe(existingId);
    // Each place of the account pays one time, however often a request is sent again.
    expect(f.db.currencyChange.rows).toHaveLength(MAX_CHARACTERS_PER_ACCOUNT);
    expect(roster[0]!.connected).toBe(false);
    expect(roster[3]!.connected).toBe(true);
    expect(
      f.db.activeCharacterSession.owner.find(f.raw.sender)?.characterId,
    ).toBe(roster[3]!.id);
    const appearances = ownAppearance(f.ctx);
    expect(appearances).toHaveLength(MAX_CHARACTERS_PER_ACCOUNT);
    expect(
      appearances.find((a) => a.characterId === existingId)?.revision,
    ).toBe(1n);
    expect(
      JSON.parse(
        appearances.find((a) => a.characterId === roster[1]!.id)!
          .appearanceJson,
      ).helmet,
    ).toBe("recon");

    // 5th character is rejected with zero mutations.
    const atCap = f.snapshot();
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Fifth Crew",
        appearanceJson: "{}",
        operationId: "a-create-5",
      }),
    ).toThrow(/Maximum character slots reached/);
    expect(f.snapshot()).toBe(atCap);

    // Exact replay of an earlier slot's operationId still returns as a no-op even at cap!
    createCrewCharacter(f.ctx, {
      name: "Second Crew",
      appearanceJson: JSON.stringify(secondLook),
      operationId: "a-create-2",
    });
    expect(f.snapshot()).toBe(atCap);

    // Conflicting replay of an earlier slot's operationId fails cleanly.
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "Mutated Crew",
        appearanceJson: JSON.stringify(secondLook),
        operationId: "a-create-2",
      }),
    ).toThrow(/Operation ID reused with a different request/);
    expect(f.snapshot()).toBe(atCap);

    // Simulate identity transfer (character.owner moved, character.id preserved):
    // new owner retains appearance and cannot overwrite via duplicate name.
    const transferredOwner = Identity.fromString("16".repeat(32));
    const existingActor = f.db.character.id.find(existingId)!;
    f.db.character.id.update({ ...existingActor, owner: transferredOwner });
    f.as("16".repeat(32));
    expect(ownAppearance(f.ctx)[0]!.characterId).toBe(existingId);
    expect(ownAppearance(f.ctx)[0]!.revision).toBe(1n);
    expect(() =>
      createCrewCharacter(f.ctx, {
        name: "returning pilot",
        appearanceJson: "{}",
        operationId: "post-transfer-dup",
      }),
    ).toThrow(/Account already has a character with that name/);

    // Separate account OWNER_B still starts fresh independently.
    f.as(OWNER_B);
    createCrewCharacter(f.ctx, {
      name: "Second Crew",
      appearanceJson: "{}",
      operationId: "b-create-1",
    });
    expect([...f.db.character.by_owner.filter(f.raw.sender)]).toHaveLength(1);
  });
});

test.each([
  { stage: "public", policy: true, place: "keystone" },
  { stage: "testers", policy: true, place: "space" },
  { stage: "testers", policy: false, place: "later" },
  { stage: "", policy: true, place: "space" },
])(
  "a $place start (station $stage, policy $policy) commits the kit, point, goodwill and configured ship once",
  ({ stage, policy, place }) => {
    const f = fixture(),
      { db, ctx } = f;
    if (policy)
      db.shipPolicy.insert({
        id: "global",
        starterPrefabId: "fed.s.wren-plan",
        revision: 1n,
      });
    const absent = ownBackground(ctx);
    const port = {
      stationId: "keystone",
      planId: "keystone",
      planRevision: 3,
      revision: 837261n,
      stage,
      systemId: SHARED_SYSTEM_SEED.systemId,
      x: 5000,
      y: 5000,
      heading: 0,
    };
    if (stage) db.stationPlanHost.insert(port);
    const args = {
      name: "Test character",
      appearanceJson: "{}",
      operationId: "create-test",
    };
    const [preview] = ownBackground(ctx);
    expect(preview).toMatchObject({ place, starterShip: policy ? "Teal" : "" });
    expect(preview.prices.reduce((a, b) => a + b, 0)).toBe(1901);
    if (stage === "testers") {
      expect([preview]).toEqual(absent);
      expect(JSON.stringify(preview)).not.toMatch(/keystone|837261|testers/i);
    }
    const choice = {
      story: "raider",
      faction: "riftjack",
      perk: "strong-back",
      offer: preview.offer,
    };
    if (stage && policy) {
      db.stationPlanHost.stationId.update({
        ...port,
        stage: stage === "public" ? "testers" : "public",
      });
      const changed = f.snapshot();
      expect(() => createCrewCharacter(ctx, args, choice)).toThrow(/Review/);
      expect(f.snapshot()).toBe(changed);
      db.stationPlanHost.stationId.update(port);
    }
    const before = f.snapshot();
    for (const patch of [
      { offer: "old" },
      { story: "unknown" },
      { faction: "unknown" },
      { perk: "last-stand" },
    ]) {
      expect(() =>
        createCrewCharacter(ctx, args, { ...choice, ...patch }),
      ).toThrow();
      expect(f.snapshot()).toBe(before);
    }
    createCrewCharacter(ctx, args, choice);
    const saved = f.snapshot();
    createCrewCharacter(ctx, args, choice);
    expect(() =>
      createCrewCharacter(ctx, args, { ...choice, story: "medic" }),
    ).toThrow(/reused/);
    expect(f.snapshot()).toBe(saved);
    expect(db.ship.rows).toHaveLength(policy ? 1 : 0);
    expect(db.character.rows).toHaveLength(1);
    expect(Boolean(db.character.rows[0].shipId)).toBe(policy);
    expect(db.inventoryState.rows).toMatchObject([{ kitGranted: true }]);
    expect(db.characterWallet.rows).toMatchObject([{ credits: 500n }]);
    expect(db.characterTalent.rows).toMatchObject([{ node: "strong-back" }]);
    expect(db.characterProgress.rows).toMatchObject([
      { treeRevision: 1n, experience: 0n },
    ]);
    const relations = ownFactions(ctx);
    expect(relations).toHaveLength(6);
    for (const row of relations)
      expect(row).toMatchObject({
        theirs: row.id === "riftjack" ? 10 : 0,
        yours: 0,
        hostile: false,
      });
    expect(ownBackground(ctx)[0]).toMatchObject({
      story: "raider",
      faction: "riftjack",
    });
    f.as(OWNER_B);
    expect(ownBackground(ctx)[0]).toMatchObject({
      story: "",
      faction: "",
      characterId: "",
    });
  },
);

test("existing character can add biography once without changing any other row", () => {
  const f = fixture(),
    { db, ctx } = f;
  createCrewCharacter(ctx, {
    name: "Test character",
    operationId: "legacy-create",
    appearanceJson: JSON.stringify(VALID_LOOK),
  });
  const args = {
    characterId: db.character.rows[0].id,
    story: "raider",
    faction: "security",
    operationId: "legacy-story",
  };
  f.as(OWNER_B);
  expect(() => chooseBackground(ctx, args)).toThrow();
  f.as(OWNER_A);
  const before = f.snapshot();
  chooseBackground(ctx, args);
  chooseBackground(ctx, args);
  expect(() => chooseBackground(ctx, { ...args, story: "miner" })).toThrow();
  expect(db.characterBackground.rows).toMatchObject([args]);
  expect(
    JSON.parse(f.snapshot()).filter(
      ([key]: [string]) => key !== "characterBackground",
    ),
  ).toEqual(JSON.parse(before));
});

test("only an authorised, open port offers a new pilot a marked lane", () => {
  const f = fixture(),
    { db, ctx } = f;
  db.shipPolicy.insert({
    id: "global",
    starterPrefabId: "fed.s.wren-plan",
    revision: 1n,
  });
  const host = {
    stationId: "nelcynda",
    planId: "nelcynda",
    planRevision: 1,
    factionId: "riftjack",
    name: "Nelcynda",
    systemId: SHARED_SYSTEM_SEED.systemId,
    revision: 7n,
    x: 6800,
    y: 4200,
    heading: 0,
    stage: "testers",
  };
  const before = ownBackground(ctx);
  db.stationPlanHost.insert(host);
  expect(ownBackground(ctx)).toEqual(before);
  db.stationPlanHost.stationId.update({ ...host, stage: "public" });
  const [available] = ownBackground(ctx);
  expect(available.pirateOffer).toBeTruthy();
  expect(available.place).toBe("space");
  const args = {
    name: "Test crew",
    appearanceJson: "{}",
    operationId: "create-port",
  };
  const choice = {
    story: "medic",
    faction: "security",
    perk: "strong-back",
    offer: available.pirateOffer,
  };
  for (const id of ["P1", "P2"])
    db.stationBerthState.insert({ key: "nelcynda/" + id, closed: true });
  expect(ownBackground(ctx)[0].pirateOffer).toBe("");
  expect(() => createCrewCharacter(ctx, args, choice)).toThrow(/Review/);
  expect(db.character.rows).toHaveLength(0);
  db.stationBerthState.key.delete("nelcynda/P2");
  createCrewCharacter(ctx, args, choice);
  createCrewCharacter(ctx, args, choice);
  expect(db.ship.rows).toHaveLength(1);
  // Beside the outer end of a lane: a protected place that is in nobody's way in.
  const [woken] = db.shipWorldMotion.rows as Row[];
  expect(
    inPassage(NELCYNDA_PLAN, host, woken as { x: number; y: number }),
  ).toBe(true);
  // Docking control keeps 17 m for the largest ship here, 10 m for this one and 8 m between them.
  const [x, y] = worldToStation(host, [woken!.x, woken!.y]);
  for (const id of ["P1", "P2"]) {
    const { inbound } = berthRoute(NELCYNDA_PLAN, id)!;
    expect(nearestAlong(inbound, [x, y]).distance).toBeGreaterThan(35);
    const { at, dir, halfM } = gateFor(NELCYNDA_PLAN, id, {
      hull: [[0, 0]],
      outside: [],
    })!;
    for (const side of [1, -1]) {
      const beside = side * (halfM + 12 + 17);
      expect(
        Math.hypot(x - at[0] + dir[1] * beside, y - at[1] - dir[0] * beside),
      ).toBeGreaterThan(35);
    }
  }
  expect(ownBackground(ctx)[0]).toMatchObject({
    watchCheck: true,
    story: "medic",
    returnPort: "Nelcynda",
  });
  expect(db.characterQuest.rows.map((q: Row) => q.questId)).toEqual([
    "port-message",
  ]);
});
