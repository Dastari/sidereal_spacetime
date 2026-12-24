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

import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
} from "@sidereal/sim/prefab-construction";
import {
  PREFAB_FLIGHT_DEFINITION,
  prefabFlightModel,
} from "@sidereal/sim/prefab-flight";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import {
  classifyPilotIntentRejection,
  isPrefabPowerStale,
} from "./pilot-intent-guard";
import { prefabPowerReady } from "./ship-power";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";

const OWNER = Identity.fromString("11".repeat(32));
const OTHER = Identity.fromString("22".repeat(32));
const DB_ID = Identity.fromString("ff".repeat(32));
const CONN_ID = "aa".repeat(16);

const WREN = prefabById("fed.s.wren")!;
const CATALOG = defaultPrefabComponentCatalog();
const FLIGHT_MODEL = prefabFlightModel(WREN, CATALOG);
const POSE = prefabPilotPose(FLIGHT_MODEL.station!);
const WREN_DOC = JSON.stringify(prefabConstructionDocument(WREN, CATALOG));

function makeTable<T extends Record<string, any>>(
  pk: string,
  initial: T[] = [],
) {
  const rows = initial.map((r) => ({ ...r }));
  let writes = 0;
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
      : String(v);
  const index = (field: string) => ({
    find: (v: unknown) => rows.find((r) => key(r[field]) === key(v)),
    filter: (v: unknown) => rows.filter((r) => key(r[field]) === key(v)),
    update: (row: T) => {
      writes++;
      const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
      if (at < 0) throw Error(`Missing row in ${pk}`);
      rows[at] = { ...row };
    },
    delete: (v: unknown) => {
      writes++;
      const at = rows.findIndex((r) => key(r[field]) === key(v));
      if (at >= 0) rows.splice(at, 1);
    },
  });
  return {
    rows,
    writes: () => writes,
    insert: (row: T) => {
      writes++;
      rows.push({ ...row });
    },
    [pk]: index(pk),
    by_owner: index("owner"),
    by_ship: index("shipId"),
    by_instance: index("instanceId"),
    by_connection: index("connectionId"),
    by_recovery: index("recoveryRequested"),
  };
}

function makeFixture(nowMicros = 1_000_000n) {
  const shipId = "ship-wren";
  const charId = "char-alpha";
  const stationId = "station-helm";
  const solvedMicros = 1_000_000n;
  const solvedTick = solvedMicros / 50_000n;
  const inputHash = "hash-v1";

  const tables = {
    character: makeTable("id", [
      {
        id: charId,
        owner: OWNER,
        connected: true,
        shipId,
        localX: POSE.position[0],
        localY: POSE.position[1],
        sprinting: false,
      },
    ]),
    constructionLocation: makeTable("characterId", [
      { characterId: charId, instanceId: shipId, deckId: PREFAB_DECK_ID },
    ]),
    constructionInstance: makeTable("id", [
      {
        id: shipId,
        owner: OWNER,
        workspaceId: GAME_OWNED_TEMPLATE_NAMESPACE,
        blueprintId: "trusted-prefab:fed.s.wren@1",
        blueprintSha256: "sha-wren",
        revision: 3n,
        documentJson: WREN_DOC,
      },
    ]),
    constructionDeck: makeTable("id", [
      { id: PREFAB_DECK_ID, instanceId: shipId, elevation: 0 },
    ]),
    gameShipAccess: makeTable("shipId", [
      {
        shipId,
        characterId: charId,
        owner: OWNER,
        instanceId: shipId,
        deckId: PREFAB_DECK_ID,
        blueprintId: "trusted-prefab:fed.s.wren@1",
        templateSha256: "sha-wren",
        instanceRevision: 3n,
        revision: 1n,
        lifecycle: "active",
      },
    ]),
    ship: makeTable("id", [{ id: shipId, owner: OWNER }]),
    shipWorldMotion: makeTable("shipId", [{ shipId, systemId: "sys-1" }]),
    worldAdmission: makeTable("characterId", [
      { characterId: charId, owner: OWNER, shipId, systemId: "sys-1" },
    ]),
    station: makeTable("id", [
      {
        id: stationId,
        shipId,
        occupantId: charId as string | undefined,
        operational: true,
        localX: FLIGHT_MODEL.station![0],
        localY: FLIGHT_MODEL.station![1],
      },
    ]),
    constructionFlightStation: makeTable("stationId", [
      {
        stationId,
        shipId,
        deckId: PREFAB_DECK_ID,
        seatPlacedObjectId: "seat-1",
      },
    ]),
    constructionFlightBinding: makeTable("shipId", [
      {
        shipId,
        instanceId: shipId,
        deckId: PREFAB_DECK_ID,
        stationId,
        instanceRevision: 3n,
        revision: 5n,
        definitionId: PREFAB_FLIGHT_DEFINITION,
        lifecycle: "active",
      },
    ]),
    constructionPilotSeat: makeTable("characterId", [
      {
        characterId: charId,
        owner: OWNER,
        stationId,
        shipId,
        deckId: PREFAB_DECK_ID,
        instanceRevision: 3n,
        revision: 1n,
        recoveryRequested: false,
        recoveryReason: "",
      },
    ]),
    couchSeat: makeTable("characterId"),
    constructionStairWalk: makeTable("characterId"),
    constructionTraversal: makeTable("characterId"),
    constructionGrant: makeTable("id"),
    inputControl: makeTable("characterId", [
      {
        characterId: charId,
        owner: OWNER,
        connectionId: CONN_ID,
        sequence: 1n,
      },
    ]),
    input: makeTable("characterId", [
      {
        characterId: charId,
        sequence: 1n,
        throttle: 0,
        turn: 0,
        dx: 0,
        dy: 0,
        sprint: false,
        updatedMicros: solvedMicros,
      },
    ]),
    connectionPresence: makeTable("connectionId", [
      { connectionId: CONN_ID, owner: OWNER },
    ]),
    authSession: makeTable("connectionId", [
      {
        connectionId: CONN_ID,
        owner: OWNER,
        game: true,
        expiresMicros: 9_000_000n,
      },
    ]),
    retiredIdentity: makeTable("source"),
    shipPowerState: makeTable("shipId", [
      {
        shipId,
        instanceRevision: 3n,
        inputHash,
        tick: solvedTick,
        solvedMicros,
        corePowered: true,
      },
    ]),
    shipSystemsState: makeTable("shipId", [
      { shipId, instanceRevision: 3n, inputHash },
    ]),
    shipSystemsDirty: makeTable("shipId"),
    shipPowerClock: makeTable("id", [
      { id: 0, lastTick: solvedTick, admissionValid: true },
    ]),
  };

  const ctx = {
    sender: OWNER,
    databaseIdentity: DB_ID,
    connectionId: { toHexString: () => CONN_ID },
    timestamp: { microsSinceUnixEpoch: nowMicros },
    db: tables,
  } as any;

  const totalWrites = () =>
    Object.values(tables).reduce((sum, t) => sum + t.writes(), 0);

  return { ctx, tables, shipId, charId, solvedMicros, totalWrites };
}

describe("pilot-intent-guard (#230)", () => {
  it("classifies induced >100 ms stale power for a seated, leased, authorized pilot without writing state", () => {
    const f = makeFixture(1_100_001n); // 100.001 ms past solvedMicros
    expect(isPrefabPowerStale(f.ctx, f.shipId)).toBe(true);
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe("stale-power");
    expect(f.totalWrites()).toBe(0);
  });

  it("does not classify fresh power (<= 100 ms) as stale-power", () => {
    const f = makeFixture(1_100_000n); // exact 100.000 ms boundary -> still fresh
    expect(isPrefabPowerStale(f.ctx, f.shipId)).toBe(false);
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
      "occupy-station",
    );
  });

  it("distinguishes a fresh damage rebuild only while the pilot still holds authority", () => {
    const f = makeFixture(1_050_000n);
    const row = { shipId: f.shipId, revision: 1000000n, reason: "damage" };
    f.tables.shipSystemsDirty.rows.push(row);
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe("damage-update");
    row.revision = 500000n;
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
      "occupy-station",
    );
    row.revision = 1000000n;
    f.tables.inputControl.rows.length = 0;
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
      "occupy-station",
    );
    expect(f.totalWrites()).toBe(0);
  });

  it("returns occupy-station when corePowered is false or shipSystemsDirty is present", () => {
    const unpowered = makeFixture(1_200_000n);
    unpowered.tables.shipPowerState.rows[0]!.corePowered = false;
    expect(classifyPilotIntentRejection(unpowered.ctx, unpowered.charId)).toBe(
      "occupy-station",
    );

    const dirty = makeFixture(1_200_000n);
    dirty.tables.shipSystemsDirty.rows.push({ shipId: dirty.shipId });
    expect(classifyPilotIntentRejection(dirty.ctx, dirty.charId)).toBe(
      "occupy-station",
    );
  });

  it("returns occupy-station when actor is unseated, pending recovery, unleased, or unauthorized even if power is stale", () => {
    const unseated = makeFixture(1_200_000n);
    unseated.tables.station.rows[0]!.occupantId = undefined;
    expect(classifyPilotIntentRejection(unseated.ctx, unseated.charId)).toBe(
      "occupy-station",
    );

    const recovering = makeFixture(1_200_000n);
    recovering.tables.constructionPilotSeat.rows[0]!.recoveryRequested = true;
    expect(
      classifyPilotIntentRejection(recovering.ctx, recovering.charId),
    ).toBe("occupy-station");

    const wrongOwner = makeFixture(1_200_000n);
    wrongOwner.ctx.sender = OTHER;
    expect(
      classifyPilotIntentRejection(wrongOwner.ctx, wrongOwner.charId),
    ).toBe("occupy-station");

    const lostLease = makeFixture(1_200_000n);
    lostLease.tables.inputControl.rows.length = 0;
    expect(classifyPilotIntentRejection(lostLease.ctx, lostLease.charId)).toBe(
      "occupy-station",
    );
  });

  it("rejects missing clock, invalid clock admission, and future solves as occupy-station", () => {
    const missingClock = makeFixture(1_200_000n);
    missingClock.tables.shipPowerClock.rows.length = 0;
    expect(isPrefabPowerStale(missingClock.ctx, missingClock.shipId)).toBe(
      false,
    );
    expect(
      classifyPilotIntentRejection(missingClock.ctx, missingClock.charId),
    ).toBe("occupy-station");

    const invalidAdmission = makeFixture(1_200_000n);
    invalidAdmission.tables.shipPowerClock.rows[0]!.admissionValid = false;
    expect(
      isPrefabPowerStale(invalidAdmission.ctx, invalidAdmission.shipId),
    ).toBe(false);
    expect(
      classifyPilotIntentRejection(
        invalidAdmission.ctx,
        invalidAdmission.charId,
      ),
    ).toBe("occupy-station");

    // Solve tick ahead of shipPowerClock.lastTick (future relative to clock).
    const futureClockTick = makeFixture(1_000_000n);
    futureClockTick.tables.shipPowerClock.rows[0]!.lastTick =
      futureClockTick.tables.shipPowerState.rows[0]!.tick - 1n;
    expect(
      isPrefabPowerStale(futureClockTick.ctx, futureClockTick.shipId),
    ).toBe(false);
    expect(
      classifyPilotIntentRejection(futureClockTick.ctx, futureClockTick.charId),
    ).toBe("occupy-station");

    // Solve timestamp more than 50 ms in the future relative to ctx.timestamp.
    const futureTimestamp = makeFixture(949_999n);
    expect(
      isPrefabPowerStale(futureTimestamp.ctx, futureTimestamp.shipId),
    ).toBe(false);
    expect(
      classifyPilotIntentRejection(futureTimestamp.ctx, futureTimestamp.charId),
    ).toBe("occupy-station");
  });

  // The world step stamps its own start. A command that was already waiting then runs
  // afterwards with an earlier timestamp and reads state newer than itself.
  it("accepts a command that waited behind a world step, and names one whose input expired", () => {
    const waited = (micros: bigint, step = 1_000_000n) => {
      const f = makeFixture(1_000_000n - micros);
      (f.ctx.db as any).worldStep = makeTable("id", [{ id: 0, last: step }]);
      return f;
    };
    for (const micros of [50_001n, 85_000n, 207_000n, 300_000n])
      expect(
        prefabPowerReady(waited(micros).ctx, "ship-wren"),
        `${micros}`,
      ).toBe(true);

    const late = waited(300_001n);
    expect(prefabPowerReady(late.ctx, late.shipId)).toBe(false);
    expect(classifyPilotIntentRejection(late.ctx, late.charId)).toBe(
      "late-command",
    );
    // Seat, access, lease and power still come first.
    const refused = [
      (f: typeof late) => (f.tables.station.rows[0]!.occupantId = undefined),
      (f: typeof late) => (f.tables.inputControl.rows.length = 0),
      (f: typeof late) => (f.ctx.sender = OTHER),
      (f: typeof late) =>
        (f.tables.shipPowerState.rows[0]!.corePowered = false),
      (f: typeof late) =>
        f.tables.shipSystemsDirty.rows.push({ shipId: f.shipId }),
    ];
    for (const spoil of refused) {
      const f = waited(300_001n);
      spoil(f);
      expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
        "occupy-station",
      );
    }
    const unpowered = waited(85_000n);
    unpowered.tables.shipPowerState.rows[0]!.corePowered = false;
    expect(prefabPowerReady(unpowered.ctx, unpowered.shipId)).toBe(false);
    // After the clock was set back, the last step lies before the solve: no evidence.
    const rewound = waited(85_000n, 915_000n);
    expect(prefabPowerReady(rewound.ctx, rewound.shipId)).toBe(false);
    expect(classifyPilotIntentRejection(rewound.ctx, rewound.charId)).toBe(
      "occupy-station",
    );
    expect(late.totalWrites()).toBe(0);
  });

  // An idle ship's solve changes nothing, so its row keeps an older tick than the
  // shared clock. Its age is that of the last fleet step, never that of the row.
  it("ages an unchanged power row from the exact last fleet step", () => {
    const at = (nowMicros: bigint, stepMicros: bigint) => {
      const f = makeFixture(nowMicros);
      f.tables.shipPowerClock.rows[0]!.lastTick = stepMicros / 50_000n;
      (f.ctx.db as any).worldStep = makeTable("id", [
        { id: 0, last: stepMicros },
      ]);
      return f;
    };
    const step = 5_037_000n;
    const live = at(step + 100_000n, step);
    expect(prefabPowerReady(live.ctx, live.shipId)).toBe(true);
    expect(isPrefabPowerStale(live.ctx, live.shipId)).toBe(false);

    const expired = at(step + 100_001n, step);
    expect(prefabPowerReady(expired.ctx, expired.shipId)).toBe(false);
    expect(classifyPilotIntentRejection(expired.ctx, expired.charId)).toBe(
      "stale-power",
    );
    // An expired lease outranks the transient: the client must not retry it.
    expired.tables.authSession.rows[0]!.expiresMicros = step;
    expect(classifyPilotIntentRejection(expired.ctx, expired.charId)).toBe(
      "occupy-station",
    );

    // Without the exact step time the tick boundary is used. It can only expire earlier.
    const unknown = at(step + 63_001n, step);
    unknown.ctx.db.worldStep.rows.length = 0;
    expect(prefabPowerReady(unknown.ctx, unknown.shipId)).toBe(false);
    for (const f of [live, expired, unknown]) expect(f.totalWrites()).toBe(0);
  });

  it("classifies empty or sub-step fuel on a powered ship as no-fuel instead of occupy-station (#596)", () => {
    const f = makeFixture(1_050_000n);
    const db = f.ctx.db as any;
    db.constructionFlightCompiled = makeTable("shipId", [
      { shipId: f.shipId, status: "rejected" },
    ]);
    const powerRow = f.tables.shipPowerState.rows[0] as any;
    powerRow.supplyJson = JSON.stringify({ "mount:main-s": 0.56 });
    powerRow.brownout = false;
    db.shipPropellant = makeTable("id", [
      { id: "tank-1", shipId: f.shipId, remainingL: 0.02, capacityL: 100 },
    ]);
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe("no-fuel");

    // Completely empty tank also reports no-fuel.
    db.shipPropellant.rows[0].remainingL = 0;
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe("no-fuel");

    // Full fuel tank with a rejected flight does NOT misreport no-fuel.
    db.shipPropellant.rows[0].remainingL = 50;
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
      "occupy-station",
    );

    // Brownout is a power problem, not no-fuel.
    db.shipPropellant.rows[0].remainingL = 0;
    powerRow.brownout = true;
    expect(classifyPilotIntentRejection(f.ctx, f.charId)).toBe(
      "occupy-station",
    );
    expect(f.totalWrites()).toBe(0);
  });
});
