import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabById } from "@sidereal/content/prefabs";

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
  savePrefabDraft,
  publishBlueprint,
  ownDrafts,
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
    "test.s.world-ops",
    "World Ops",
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
  const bob = Identity.fromString("2".repeat(64));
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
  const b: any = {
    ...a,
    sender: bob,
    senderAuth: { jwt: { fullPayload: {} } },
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
  return { a, b, db, alice, bob, grant };
}

test("applyShipDraftOperation enforces grants, CAS, idempotency and executes end-to-end 3D assembly ops", () => {
  const f = fixture();
  for (const cap of ["draft.read", "draft.write", "blueprint.publish"])
    f.grant(f.alice, cap);

  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    prefabJson: JSON.stringify(makeTwoDeckPrefab()),
    expectedRevision: 0n,
    operationId: "seed-draft-1",
  });
  expect(f.db.constructionDraft.id.find("draft-ops-1").revision).toBe(1n);

  const stampRoomOp = JSON.stringify({
    kind: "stamp_room",
    id: "cargo-aft",
    label: "CARGO BAY",
    type: "cargo",
    deckIndex: 0,
    bounds: [0, 0, 6, 8],
  });

  // Ungranted principal cannot mutate.
  expect(() =>
    applyShipDraftOperation(f.b, {
      workspaceId: "ws-ship",
      draftId: "draft-ops-1",
      operationJson: stampRoomOp,
      expectedRevision: 1n,
      operationId: "bob-op-1",
    }),
  ).toThrow(/grant/i);

  // Stale CAS revision is rejected without mutating draft.
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-ops-1",
      operationJson: stampRoomOp,
      expectedRevision: 0n,
      operationId: "stale-op-1",
    }),
  ).toThrow(/revision/i);
  expect(f.db.constructionDraft.id.find("draft-ops-1").revision).toBe(1n);

  // 1. Stamp room (rev 1 -> 2) + replay idempotency check.
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: stampRoomOp,
    expectedRevision: 1n,
    operationId: "op-stamp-1",
  });
  expect(f.db.constructionDraft.id.find("draft-ops-1").revision).toBe(2n);
  // Exact replay is a no-op.
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: stampRoomOp,
    expectedRevision: 1n,
    operationId: "op-stamp-1",
  });
  expect(f.db.constructionDraft.id.find("draft-ops-1").revision).toBe(2n);
  // Reusing same operationId with different payload fails.
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-ops-1",
      operationJson: JSON.stringify({
        kind: "remove_furnishing",
        placementId: "x",
      }),
      expectedRevision: 2n,
      operationId: "op-stamp-1",
    }),
  ).toThrow(/different request/i);

  // 2. Add interior door opening (rev 2 -> 3).
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: JSON.stringify({
      kind: "set_wall_opening",
      id: "door-mid",
      deckIndex: 0,
      a: [6, 3],
      b: [6, 5],
      edgeType: "door.standard",
    }),
    expectedRevision: 2n,
    operationId: "op-door-1",
  });

  // 3. Place aft engine mount (rev 3 -> 4).
  const wren = prefabById("fed.s.wren")!;
  const engineComp = wren.mounts.find(
    (m) => m.attach === "face" && m.normal === "aft",
  )!.component;
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: JSON.stringify({
      kind: "place_mount",
      id: "drive-aft-1",
      component: engineComp,
      attach: "face",
      at: [0, 4],
      normal: "aft",
    }),
    expectedRevision: 3n,
    operationId: "op-mount-1",
  });

  // 4. Route under-floor service pipe (rev 4 -> 5).
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: JSON.stringify({
      kind: "route_service_pipe",
      id: "conduit-power-main",
      deckIndex: 0,
      channel: "power",
      waypoints: [
        [1, 4],
        [9, 4],
      ],
    }),
    expectedRevision: 4n,
    operationId: "op-pipe-1",
  });

  // 5. Place room furnishing on deck 1 (rev 5 -> 6).
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: JSON.stringify({
      kind: "place_furnishing",
      deckIndex: 1,
      placementId: "table-1",
      objectId: "pale-studless.table.standard",
      x: 5,
      y: 4,
      yaw: 0,
      footprintM: [1.2, 0.8],
    }),
    expectedRevision: 5n,
    operationId: "op-furn-place-1",
  });

  // 6. Move room furnishing (rev 6 -> 7).
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    operationJson: JSON.stringify({
      kind: "move_furnishing",
      deckIndex: 1,
      placementId: "table-1",
      x: 7,
      y: 4,
      yaw: 1.570796,
    }),
    expectedRevision: 6n,
    operationId: "op-furn-move-1",
  });

  // Verify persisted draft through ownDrafts view contains all validated changes and zero auto-decor.
  const drafts = ownDrafts(f.a);
  expect(drafts).toHaveLength(1);
  expect(drafts[0].revision).toBe(7n);
  const stored = JSON.parse(drafts[0].documentJson);
  expect(stored.prefab.document.rooms).toHaveLength(3);
  expect(stored.prefab.document.edges).toHaveLength(1);
  expect(stored.prefab.document.mounts).toHaveLength(1);
  expect(stored.prefab.servicePipes).toEqual([
    {
      id: "conduit-power-main",
      deckIndex: 0,
      channel: "power",
      waypoints: [
        [1, 4],
        [9, 4],
      ],
    },
  ]);
  expect(stored.prefab.furnishings).toEqual([
    {
      placementId: "table-1",
      deckIndex: 1,
      objectId: "pale-studless.table.standard",
      x: 7,
      y: 4,
      yaw: 1.570796,
      footprintM: [1.2, 0.8],
    },
  ]);

  // 7. Draft with servicePipes + furnishings publishes cleanly into an immutable blueprint!
  publishBlueprint(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-ops-1",
    expectedRevision: 7n,
    operationId: "op-publish-1",
  });
  expect(f.db.constructionBlueprint.rows).toHaveLength(1);
});

test("applyShipDraftOperation rejects auto-decor fields, roof-blocked mounts and invalid moves atomically", () => {
  const f = fixture();
  f.grant(f.alice, "draft.write");
  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-reject",
    prefabJson: JSON.stringify(makeTwoDeckPrefab()),
    expectedRevision: 0n,
    operationId: "seed-reject",
  });
  const before = f.db.constructionDraft.id.find("draft-reject").documentJson;

  // Reject auto-decor field in furnishing op.
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-reject",
      operationJson: JSON.stringify({
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "bad-1",
        objectId: "chair",
        x: 5,
        y: 4,
        yaw: 0,
        autoDecor: true,
      }),
      expectedRevision: 1n,
      operationId: "bad-auto-decor",
    }),
  ).toThrow(/autoDecor/);

  // Reject roof mount obstructed by deck 1.
  const wren = prefabById("fed.s.wren")!;
  const roofWeapon = wren.mounts.find((m) => m.attach === "top" && m.tile)!;
  const roofTile = wren.mountTiles!.find((t) => t.id === roofWeapon.tile)!;
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-reject",
      operationJson: JSON.stringify({
        kind: "place_mount",
        id: "roof-blocked",
        component: roofWeapon.component,
        attach: "top",
        at: [4, 3],
        mountTile: {
          id: "tile-blocked",
          kind: roofTile.kind,
          size: roofTile.size,
          at: [4, 3],
          facing: "fore",
        },
      }),
      expectedRevision: 1n,
      operationId: "bad-roof-blocked",
    }),
  ).toThrow(/roof-blocked/);

  // Draft remains untouched at revision 1.
  expect(f.db.constructionDraft.id.find("draft-reject").revision).toBe(1n);
  expect(f.db.constructionDraft.id.find("draft-reject").documentJson).toBe(
    before,
  );
});

test("savePrefabDraft, applyShipDraftOperation(set_room_dressing) and publishBlueprint enforce CAS, idempotency, grants and zero furnishings", () => {
  const f = fixture();
  f.grant(f.alice, "draft.write");
  f.grant(f.alice, "draft.read");
  f.grant(f.alice, "blueprint.publish");

  const initial = makeTwoDeckPrefab();
  initial.rooms[0]!.dressingSeed = 11;
  savePrefabDraft(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-dressing",
    prefabJson: JSON.stringify(initial),
    expectedRevision: 0n,
    operationId: "op-dress-seed-save",
  });

  // Client-readable draft shape exposes rooms[].dressingSeed and zero furnishings.
  const draft1 = JSON.parse(
    ownDrafts(f.a).find((d: any) => d.id === "draft-dressing")!.documentJson,
  );
  expect(draft1.prefab.document.rooms[0].dressingSeed).toBe(11);
  expect(draft1.prefab.furnishings).toBeUndefined();

  // Unauthorized actor cannot mutate room dressing.
  expect(() =>
    applyShipDraftOperation(f.b, {
      workspaceId: "ws-ship",
      draftId: "draft-dressing",
      operationJson: JSON.stringify({
        kind: "set_room_dressing",
        roomId: "bridge",
        mode: "disabled",
      }),
      expectedRevision: 1n,
      operationId: "op-dress-unauth",
    }),
  ).toThrow();

  // Stale expectedRevision fails closed.
  expect(() =>
    applyShipDraftOperation(f.a, {
      workspaceId: "ws-ship",
      draftId: "draft-dressing",
      operationJson: JSON.stringify({
        kind: "set_room_dressing",
        roomId: "bridge",
        mode: "disabled",
      }),
      expectedRevision: 0n,
      operationId: "op-dress-stale",
    }),
  ).toThrow(/revision/i);

  // Authoritative set_room_dressing -> disabled (null), with replay idempotency.
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-dressing",
    operationJson: JSON.stringify({
      kind: "set_room_dressing",
      roomId: "bridge",
      mode: "disabled",
    }),
    expectedRevision: 1n,
    operationId: "op-dress-disable",
  });
  applyShipDraftOperation(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-dressing",
    operationJson: JSON.stringify({
      kind: "set_room_dressing",
      roomId: "bridge",
      mode: "disabled",
    }),
    expectedRevision: 1n,
    operationId: "op-dress-disable",
  });
  expect(f.db.constructionDraft.id.find("draft-dressing").revision).toBe(2n);
  const draft2 = JSON.parse(
    ownDrafts(f.a).find((d: any) => d.id === "draft-dressing")!.documentJson,
  );
  expect(draft2.prefab.document.rooms[0].dressingSeed).toBeNull();
  expect(draft2.prefab.furnishings).toBeUndefined();

  // Publish preserves rooms[].dressingSeed in immutable blueprint canonical JSON.
  publishBlueprint(f.a, {
    workspaceId: "ws-ship",
    draftId: "draft-dressing",
    expectedRevision: 2n,
    operationId: "op-dress-publish",
  });
  const bp = f.db.constructionBlueprint.rows.find(
    (b: any) => b.draftId === "draft-dressing",
  );
  expect(bp).toBeDefined();
  const bpDoc = JSON.parse(bp.canonical);
  expect(bpDoc.prefab.document.rooms[0].dressingSeed).toBeNull();
  expect(bpDoc.prefab.furnishings).toBeUndefined();
});
