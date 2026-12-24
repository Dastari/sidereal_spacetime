import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { prefabById } from "@sidereal/content/prefabs";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
} from "@sidereal/sim/construction-collision";
import { prefabConstructionObstacles } from "@sidereal/sim/prefab-deck-objects";
import {
  decomposeScuFootprintToCenterFixtures,
  hShapeScuFootprint,
  placeScuFootprint,
  rectScuFootprint,
  scuEnclosingSizeM,
  scuSnappedCenterM,
} from "@sidereal/sim/scu-footprints";
import { FED_WREN_PIN } from "./prefab-ship-pins";

vi.mock("spacetimedb/server", () => ({
  SenderError: class extends Error {},
  table: () => ({}),
  Range: class {
    constructor(
      public from: any,
      public to: any,
    ) {}
  },
  t: new Proxy(
    {},
    {
      get: () => () => ({
        primaryKey() {
          return this;
        },
        unique() {
          return this;
        },
        default() {
          return this;
        },
      }),
    },
  ),
}));
vi.mock("./auth", () => ({
  requireGame: (ctx: any) => {
    if (!ctx.testAuthenticated) throw Error("unauthenticated");
    return { kind: ctx.testKind ?? "oidc" };
  },
}));

import {
  setGrant,
  saveDraft,
  savePrefabDraft,
  publishBlueprint,
} from "./construction";
import { applyShipDraftOperation } from "./ship-draft-ops";

function mockTable(indexes: Record<string, string> = {}, primary = "id") {
  const rows: any[] = [];
  const result: any = {
    rows,
    count: () => BigInt(rows.length),
    iter: () => rows.values(),
    insert: (r: any) => {
      if (rows.some((x) => x[primary] === r[primary]))
        throw Error("duplicate primary key");
      rows.push(r);
      return r;
    },
  };
  result[primary] = {
    find: (id: string) => rows.find((r) => r[primary] === id),
    update: (r: any) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) throw Error("missing");
      rows[i] = r;
    },
  };
  for (const [name, column] of Object.entries(indexes)) {
    result[name] = {
      filter: (v: any) =>
        rows.filter((r) =>
          v?.to ? r[column] <= v.to.value : String(r[column]) === String(v),
        ),
      find: (v: any) => rows.find((r) => String(r[column]) === String(v)),
    };
  }
  return result;
}

function makeTwoDeckPrefab() {
  const base = blankShipPrefab(
    "test.s.world-scu-ops",
    "World SCU Ops",
    "S",
    "federation",
  );
  const tiles = [];
  for (let x = 0; x < 12; x++)
    for (let y = 0; y < 8; y++)
      tiles.push({
        x,
        y,
        shape: "square" as const,
        rot: 0 as const,
        reflected: false,
      });
  base.volumes[0].tiles = tiles;
  base.rooms = [
    {
      id: "bridge",
      label: "BRIDGE",
      type: "bridge",
      deck: 0,
      rect: [6, 0, 12, 8],
    },
  ];
  const upperTiles = [];
  for (let x = 2; x < 10; x++)
    for (let y = 1; y < 7; y++)
      upperTiles.push({
        x,
        y,
        shape: "square" as const,
        rot: 0 as const,
        reflected: false,
      });
  return {
    ...base,
    decks: [
      { index: 0, name: "Main deck" },
      { index: 1, name: "Upper deck" },
    ],
    volumes: [
      ...base.volumes,
      {
        id: "hull-d1",
        kind: "hull" as const,
        height: "deck" as const,
        deck: 1,
        tiles: upperTiles,
        spine: false,
        logo: false,
      },
    ],
    rooms: [
      ...base.rooms,
      {
        id: "quarters-d1",
        label: "QUARTERS",
        type: "quarters" as const,
        deck: 1,
        rect: [2, 1, 10, 7] as [number, number, number, number],
      },
    ],
  };
}

function fixture() {
  let serial = 0;
  const alice = Identity.fromString("1".repeat(64));
  const db: any = {
    constructionPilotSeat: mockTable({ by_owner: "owner" }),
    character: mockTable({ by_owner: "owner" }),
    constructionGrant: mockTable({
      by_principal: "principal",
      by_expiry: "nextCheckMicros",
    }),
    constructionDraft: mockTable({ by_workspace: "workspaceId" }),
    constructionBlueprint: mockTable({
      by_workspace: "workspaceId",
      by_draft: "draftId",
    }),
    constructionReceipt: mockTable({ by_principal: "principal" }),
    contentDefinitionHead: mockTable(
      { by_kind: "kind", definitionKey: "definitionKey" },
      "definitionKey",
    ),
    contentDefinition: mockTable(
      { by_key: "definitionKey", definitionRef: "definitionRef" },
      "definitionRef",
    ),
    componentCatalogSnapshot: mockTable({ pin: "pin" }, "pin"),
  };
  const a: any = {
    db,
    sender: alice,
    testAuthenticated: true,
    senderAuth: {
      jwt: {
        fullPayload: {
          realm_access: { roles: ["sidereal-construction-admin"] },
        },
      },
    },
    timestamp: { microsSinceUnixEpoch: 10n },
    newUuidV4: () => ({ toString: () => `server-${++serial}` }),
  };
  const grant = (principal = alice, capability = "draft.write") =>
    setGrant(a, {
      principal: principal.toHexString(),
      workspaceId: "ws-ship",
      capability,
      expiresMicros: 1000n,
      revoked: false,
      expectedRevision: 0n,
      operationId: `grant-${principal.toHexString().slice(0, 4)}-${capability}`,
    });
  return { db, alice, a, grant };
}

test("applyShipDraftOperation keeps furnishing extension fields off and supports centre-based SCU decompositions on 0.5 m grid", () => {
  const f = fixture();
  f.grant(f.alice, "draft.write");
  const doc = makeTwoDeckPrefab();
  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-scu",
    prefabJson: JSON.stringify(doc),
    expectedRevision: 0n,
    operationId: "seed-scu",
  });

  // 1. Extension fields (scuFootprint / quarterTurns) stay rejected on legacy centre-based ShipDraftFurnishing
  //    so centre-based renderers & physics never misinterpret mask min-corner as item centre.
  const hBench = hShapeScuFootprint(3, 3, {
    id: "bench.h.3x3",
    category: "furniture",
    scale: "1",
    snap: "full",
  });
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-scu",
      operationJson: JSON.stringify({
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "bad-ext",
        objectId: "bench.h.3x3",
        x: 3,
        y: 2,
        yaw: 0,
        scuFootprint: hBench,
      }),
      expectedRevision: 1n,
      operationId: "scu-reject-ext",
    }),
  ).toThrow(/unknown field scuFootprint/);

  // 2. Decompose H-bench into compatible centre-based fixture records on the 0.5 m grid and place atomically.
  const hParts = decomposeScuFootprintToCenterFixtures(
    placeScuFootprint(hBench, [3, 2], 0),
  );
  expect(hParts).toHaveLength(3);
  let rev = 1n;
  for (let i = 0; i < hParts.length; i++) {
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-scu",
      operationJson: JSON.stringify({
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: `bench-h-${i}`,
        objectId: "bench.h.3x3",
        x: hParts[i].centerM[0],
        y: hParts[i].centerM[1],
        yaw: hParts[i].yaw,
        footprintM: [hParts[i].footprintM[0], hParts[i].footprintM[1]],
      }),
      expectedRevision: rev,
      operationId: `scu-place-h-${i}`,
    });
    rev += 1n;
  }
  expect(f.db.constructionDraft.id.find("draft-scu").revision).toBe(4n);

  // 3. Nest a centre-based 0.25 SCU (0.5 m x 0.5 m) stool inside the H-bench's top alcove ([4..5, 4..5] -> centre [4.75, 4.75]).
  const stoolParts = decomposeScuFootprintToCenterFixtures(
    placeScuFootprint(
      rectScuFootprint(1, 1, {
        id: "stool.qtr",
        category: "furniture",
        scale: "0.25",
        snap: "quarter",
      }),
      [4.5, 4.5],
      0,
    ),
  );
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-scu",
    operationJson: JSON.stringify({
      kind: "place_furnishing",
      deckIndex: 1,
      placementId: "stool-nested",
      objectId: "stool.qtr",
      x: stoolParts[0].centerM[0],
      y: stoolParts[0].centerM[1],
      yaw: 0,
      footprintM: [stoolParts[0].footprintM[0], stoolParts[0].footprintM[1]],
    }),
    expectedRevision: 4n,
    operationId: "scu-place-stool",
  });
  expect(f.db.constructionDraft.id.find("draft-scu").revision).toBe(5n);

  // 4. Reject overlapping an arm of the H-bench (left leg covers [3..4, 2..5], centre [3.75, 4.75] hits it).
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-scu",
      operationJson: JSON.stringify({
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "hit-arm",
        objectId: "stool.qtr",
        x: 3.75,
        y: 4.75,
        yaw: 0,
        footprintM: [0.5, 0.5],
      }),
      expectedRevision: 5n,
      operationId: "scu-overlap",
    }),
  ).toThrow(/overlaps bench-h/);

  // 5. Replay idempotency on scu-place-stool keeps revision at 5.
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-scu",
    operationJson: JSON.stringify({
      kind: "place_furnishing",
      deckIndex: 1,
      placementId: "stool-nested",
      objectId: "stool.qtr",
      x: stoolParts[0].centerM[0],
      y: stoolParts[0].centerM[1],
      yaw: 0,
      footprintM: [stoolParts[0].footprintM[0], stoolParts[0].footprintM[1]],
    }),
    expectedRevision: 4n,
    operationId: "scu-place-stool",
  });
  expect(f.db.constructionDraft.id.find("draft-scu").revision).toBe(5n);
});

test("persisted SCU ROOM_PROPS enforce envelopes, compile into walking collision, and keep legacy pinned drafts unchanged", () => {
  const f = fixture();
  f.grant(f.alice, "draft.write");
  f.grant(f.alice, "draft.read");
  f.grant(f.alice, "blueprint.publish");

  // 1. Legacy pinned Wren draft saves & publishes with its exact pinned SHA-256 and zero furnishings.
  const wren = prefabById("fed.s.wren")!;
  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-wren-legacy",
    prefabJson: JSON.stringify(wren),
    expectedRevision: 0n,
    operationId: "seed-wren-legacy",
  });
  const wrenDraftRow = f.db.constructionDraft.id.find("draft-wren-legacy");
  expect(wrenDraftRow.sha256).toBe(FED_WREN_PIN.blueprintSha256);
  expect(
    JSON.parse(wrenDraftRow.documentJson).prefab.furnishings,
  ).toBeUndefined();
  publishBlueprint(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-wren-legacy",
    expectedRevision: 1n,
    operationId: "pub-wren-legacy",
  });
  expect(
    f.db.constructionBlueprint.rows.find(
      (b: any) => b.draftId === "draft-wren-legacy",
    ).sha256,
  ).toBe(FED_WREN_PIN.blueprintSha256);

  // 2. Multi-deck ship draft with SCU-snapped ROOM_PROPS on deck 1: reject undersized decor.* spoofs,
  //    accept ¼ SCU (`decor.tool-case`) and enclosing SCU (`decor.workbench`), and verify collision.
  const doc = makeTwoDeckPrefab();
  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-room-props",
    prefabJson: JSON.stringify(doc),
    expectedRevision: 0n,
    operationId: "seed-room-props",
  });

  // Spoofed undersized decor.workbench footprint MUST be rejected by applyShipDraftOperation.
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-room-props",
      operationJson: JSON.stringify({
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "spoof-bench",
        objectId: "decor.workbench",
        x: 5,
        y: 3.5,
        yaw: 0,
        footprintM: [0.5, 0.5],
      }),
      expectedRevision: 1n,
      operationId: "reject-spoof-bench",
    }),
  ).toThrow(/smaller than design decor\.workbench envelope/);

  // Valid ¼ SCU snapped decor.workbench ([1.75, 0.75] -> [2, 1]) and ¼ SCU decor.tool-case ([0.5, 0.5]).
  const benchSize = scuEnclosingSizeM([1.75, 0.75]);
  const benchPos = scuSnappedCenterM([5.0, 3.5], benchSize, 0);
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-room-props",
    operationJson: JSON.stringify({
      kind: "place_furnishing",
      deckIndex: 1,
      placementId: "bench-1",
      objectId: "decor.workbench",
      x: benchPos[0],
      y: benchPos[1],
      yaw: 0,
      footprintM: benchSize,
    }),
    expectedRevision: 1n,
    operationId: "place-bench-1",
  });
  const casePos = scuSnappedCenterM([7.25, 3.25], [0.5, 0.5], 0);
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-room-props",
    operationJson: JSON.stringify({
      kind: "place_furnishing",
      deckIndex: 1,
      placementId: "case-1",
      objectId: "decor.tool-case",
      x: casePos[0],
      y: casePos[1],
      yaw: 0,
    }),
    expectedRevision: 2n,
    operationId: "place-case-1",
  });

  // Direct saveDraft with a tampered undersized decor.workbench footprint is also rejected.
  const persistedDoc = JSON.parse(
    f.db.constructionDraft.id.find("draft-room-props").documentJson,
  );
  const tamperedDoc = JSON.parse(JSON.stringify(persistedDoc));
  tamperedDoc.prefab.furnishings.find(
    (item: any) => item.placementId === "bench-1",
  ).footprintM = [0.5, 0.5];
  expect(() =>
    saveDraft(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-room-props",
      documentJson: JSON.stringify(tamperedDoc),
      expectedRevision: 3n,
      operationId: "reject-tampered-save",
    }),
  ).toThrow(/smaller than design decor\.workbench envelope/);

  // Publish and confirm deck-1 walking collision blocks the workbench & leaves adjacent floor walkable.
  publishBlueprint(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-room-props",
    expectedRevision: 3n,
    operationId: "pub-room-props",
  });
  const bp = f.db.constructionBlueprint.rows.find(
    (b: any) => b.draftId === "draft-room-props",
  );
  const bpDoc = JSON.parse(bp.canonical);
  const deck1Id = bpDoc.layout.decks.find((d: any) => d.order === 1).id;
  const obstacles = prefabConstructionObstacles(bpDoc, {}, deck1Id)!;
  expect(obstacles.some((o) => o.id === "prefab-furnishing:bench-1")).toBe(
    true,
  );
  expect(obstacles.some((o) => o.id === "prefab-furnishing:case-1")).toBe(true);
  const frame = resolveDeckCollision(
    compileDeckCollision(bpDoc.layout, deck1Id, {
      shipId: bpDoc.layout.id,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
      obstacles,
    }),
    [],
  );
  // Origin of 12x8 deck-0 ship is (6, 4); plan (px, py) -> ship (-(py-4), px-6).
  const toShip = (px: number, py: number): [number, number] => [
    -(py - 4),
    px - 6,
  ];
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: toShip(benchPos[0], benchPos[1]),
      },
      0.3,
    ),
  ).toBe(false);
  expect(
    canOccupyDeck(
      frame,
      {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: toShip(benchPos[0], benchPos[1] + 2.0),
      },
      0.3,
    ),
  ).toBe(true);
});
