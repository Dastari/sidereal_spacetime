import { expect, test, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import type { EmblemId, ShipThemeId } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import { Identity } from "spacetimedb";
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
  ownDrafts,
  ownBlueprints,
  expireGrants,
} from "./construction";
import { emptyLayout, SHAPE_REVISION } from "../../content/src/ship-layout";
import {
  CONSTRUCTION_SCHEMA,
  CONSTRUCTION_COMPILER,
} from "../../content/src/construction";
import {
  PINNED_FLOOR_KIT,
  FLOOR_KIT_HASH,
} from "../../sim/src/construction-transactions";
function table(indexes: Record<string, string> = {}, primary = "id") {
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
  for (const [name, column] of Object.entries(indexes))
    result[name] = {
      filter: (v: any) =>
        rows.filter((r) =>
          v?.to ? r[column] <= v.to.value : String(r[column]) === String(v),
        ),
      find: (v: any) => rows.find((r) => String(r[column]) === String(v)),
    };
  return result;
}
function fixture() {
  let serial = 0;
  const alice = Identity.fromString("1".repeat(64)),
    bob = Identity.fromString("2".repeat(64));
  const db: any = {
    constructionPilotSeat: table({ by_owner: "owner" }),
    character: table({ by_owner: "owner" }),
    constructionGrant: table({
      by_principal: "principal",
      by_expiry: "nextCheckMicros",
    }),
    constructionDraft: table({ by_workspace: "workspaceId" }),
    constructionBlueprint: table({
      by_workspace: "workspaceId",
      by_draft: "draftId",
    }),
    constructionReceipt: table({ by_principal: "principal" }),
    contentDefinitionHead: table(
      { by_kind: "kind", definitionKey: "definitionKey" },
      "definitionKey",
    ),
    contentDefinition: table(
      { by_key: "definitionKey", definitionRef: "definitionRef" },
      "definitionRef",
    ),
    componentCatalogSnapshot: table({ pin: "pin" }, "pin"),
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
      workspaceId: "w",
      capability,
      expiresMicros: 100n,
      revoked: false,
      expectedRevision: 0n,
      operationId:
        "grant-" + principal.toHexString().slice(0, 4) + "-" + capability,
    });
  return { a, b, db, alice, bob, grant };
}
function doc() {
  const layout = emptyLayout("design", "deck");
  layout.tiles = [
    {
      id: "floor",
      deckId: "deck",
      shape: "rectangle",
      revision: SHAPE_REVISION,
      vertices: [
        [0, 0],
        [64, 0],
        [64, 64],
        [0, 64],
      ],
      material: "deck",
    },
  ];
  return {
    schema: CONSTRUCTION_SCHEMA,
    compiler: CONSTRUCTION_COMPILER,
    layout,
    floorKit: {
      id: PINNED_FLOOR_KIT.id,
      revision: PINNED_FLOOR_KIT.revision,
      sha256: FLOOR_KIT_HASH,
    },
    floors: [
      {
        id: "floor",
        deckId: "deck",
        partId: "square-2m",
        origin: [0, 0, 0],
        quarterTurns: 0,
        reflected: false,
      },
    ],
  };
}
test("server draft admission fixes class across renamed updates and forged template publications", () => {
  const f = fixture();
  f.grant(f.alice, "draft.write");
  f.grant(f.alice, "draft.read");
  f.grant(f.alice, "blueprint.publish");
  const source = prefabById("fed.s.petrel-fleet")!;
  const bytes = (patch: Partial<typeof source>) =>
    JSON.stringify(
      prefabConstructionDocument(
        { ...source, ...patch },
        defaultPrefabComponentCatalog(),
      ),
    );
  const args = {
    workspaceId: "w",
    draftId: "custom-draft",
    documentJson: bytes({ id: "custom-small" }),
    expectedRevision: 0n,
    operationId: "size-first",
  };
  saveDraft(f.a, args);
  expect(() =>
    saveDraft(f.a, {
      ...args,
      documentJson: bytes({ id: "renamed-large", sizeClass: "L" }),
      expectedRevision: 1n,
      operationId: "size-change",
    }),
  ).toThrow(/fixed at creation/);
  expect(f.db.constructionDraft.rows[0].revision).toBe(1n);
  expect(() =>
    saveDraft(f.a, {
      ...args,
      draftId: "forged",
      documentJson: bytes({ sizeClass: "L" }),
      operationId: "size-forged",
    }),
  ).toThrow(/Registered template/);
  expect(() =>
    saveDraft(f.a, {
      ...args,
      draftId: "prefab.fed.s.petrel-fleet",
      documentJson: bytes({ id: "renamed", sizeClass: "L" }),
      operationId: "size-forged-name",
    }),
  ).toThrow(/Registered template/);
  // A legacy draft that predates the gate must also fail at publication.
  f.db.constructionDraft.rows[0].documentJson = bytes({ sizeClass: "L" });
  expect(() =>
    publishBlueprint(f.a, {
      workspaceId: "w",
      draftId: "custom-draft",
      expectedRevision: 1n,
      operationId: "size-forged-publish",
    }),
  ).toThrow(/Registered template/);
  expect(f.db.constructionBlueprint.rows).toHaveLength(0);
});
test("explicit provider admin grants authoring; ordinary players cannot self-grant", () => {
  const f = fixture();
  expect(() =>
    setGrant(f.b, {
      principal: f.bob.toHexString(),
      workspaceId: "w",
      capability: "grant.manage",
      expiresMicros: 100n,
      revoked: false,
      expectedRevision: 0n,
      operationId: "self",
    }),
  ).toThrow("grant");
  f.grant();
  expect(f.db.constructionGrant.rows).toHaveLength(1);
  f.a.testKind = "development";
  expect(() => f.grant(f.bob)).toThrow("grant");
});
test("save and publish remain separate, private, CAS checked and immutable", () => {
  const f = fixture();
  for (const cap of ["draft.read", "draft.write", "blueprint.publish"])
    f.grant(f.alice, cap);
  const args = {
    workspaceId: "w",
    draftId: "draft",
    documentJson: JSON.stringify(doc()),
    expectedRevision: 0n,
    operationId: "save",
  };
  saveDraft(f.a, args);
  saveDraft(f.a, args);
  expect(f.db.constructionDraft.rows[0].revision).toBe(1n);
  expect(ownDrafts(f.b)).toEqual([]);
  expect(() => saveDraft(f.b, args)).toThrow("grant");
  const pub = {
    workspaceId: "w",
    draftId: "draft",
    expectedRevision: 1n,
    operationId: "publish",
  };
  publishBlueprint(f.a, pub);
  publishBlueprint(f.a, pub);
  expect(f.db.constructionBlueprint.rows).toHaveLength(1);
  const original = JSON.stringify(ownBlueprints(f.a), (_, v) =>
    typeof v === "bigint" ? String(v) : v,
  );
  const changed = doc();
  changed.layout.name = "Changed later";
  saveDraft(f.a, {
    ...args,
    documentJson: JSON.stringify(changed),
    expectedRevision: 1n,
    operationId: "save2",
  });
  expect(
    JSON.stringify(ownBlueprints(f.a), (_, v) =>
      typeof v === "bigint" ? String(v) : v,
    ),
  ).toBe(original);
  expect(() => publishBlueprint(f.a, { ...pub, operationId: "stale" })).toThrow(
    "revision",
  );
  expect(ownBlueprints(f.b)).toEqual([]);
});
test("an incomplete valid-schema draft is recoverable but cannot publish as native structure", () => {
  const f = fixture();
  for (const cap of ["draft.read", "draft.write", "blueprint.publish"])
    f.grant(f.alice, cap);
  const d = doc();
  d.floors = [];
  saveDraft(f.a, {
    workspaceId: "w",
    draftId: "draft",
    documentJson: JSON.stringify(d),
    expectedRevision: 0n,
    operationId: "save",
  });
  expect(ownDrafts(f.a)).toHaveLength(1);
  expect(() =>
    publishBlueprint(f.a, {
      workspaceId: "w",
      draftId: "draft",
      expectedRevision: 1n,
      operationId: "pub",
    }),
  ).toThrow("binding");
  expect(f.db.constructionBlueprint.rows).toEqual([]);
});
test("expiry removes private projection and denies replay; expired grants leave expiry scan", () => {
  const f = fixture();
  for (const cap of ["draft.read", "draft.write"]) f.grant(f.alice, cap);
  const args = {
    workspaceId: "w",
    draftId: "draft",
    documentJson: JSON.stringify(doc()),
    expectedRevision: 0n,
    operationId: "save",
  };
  saveDraft(f.a, args);
  f.a.timestamp.microsSinceUnixEpoch = 100n;
  expect(() => saveDraft(f.a, args)).toThrow("grant");
  expireGrants(f.a);
  expect(ownDrafts(f.a)).toEqual([]);
  expect(
    f.db.constructionGrant.rows.every(
      (g: any) => g.revoked && g.revision === 2n && g.nextCheckMicros > 100n,
    ),
  ).toBe(true);
});

test("savePrefabDraft validates single- and multi-deck grammar drafts on the server and locks size class", () => {
  const f = fixture();
  for (const cap of ["draft.read", "draft.write", "blueprint.publish"])
    f.grant(f.alice, cap);
  const wren = structuredClone(prefabById("fed.s.wren")!);
  const hull0 = wren.volumes.find((v) => v.kind === "hull" && v.deck === 0)!;
  const twoDeck = {
    ...wren,
    id: "custom.s.twodeck",
    name: "Two Deck Custom",
    mounts: wren.mounts.filter((m) => m.attach !== "top"),
    mountTiles: [],
    skylights: [],
    decks: [
      { index: 0, name: "Main deck" },
      { index: 1, name: "Upper deck" },
    ],
    volumes: [
      ...wren.volumes,
      {
        ...structuredClone(hull0),
        id: "hull-d2",
        deck: 1,
        spine: false,
        logo: false,
      },
    ],
    rooms: [
      ...wren.rooms,
      ...wren.rooms.map((r) => ({
        ...structuredClone(r),
        id: `${r.id}-d2`,
        deck: 1,
        type: r.type === "bridge" ? ("quarters" as const) : r.type,
      })),
    ],
    edges: [
      ...wren.edges,
      ...wren.edges
        .filter((e) => e.type !== "canopy")
        .map((e) => ({ ...structuredClone(e), id: `${e.id}-d2`, deck: 1 })),
    ],
  };

  savePrefabDraft(f.a, {
    workspaceId: "w",
    draftId: "ship-multi",
    prefabJson: JSON.stringify(twoDeck),
    expectedRevision: 0n,
    operationId: "save-multi-1",
  });
  expect(ownDrafts(f.a)).toHaveLength(1);
  const savedDoc = JSON.parse(ownDrafts(f.a)[0].documentJson);
  expect(savedDoc.layout.decks).toHaveLength(2);
  expect(savedDoc.layout.decks[1].elevation).toBe(88);

  // Idempotent replay succeeds without bumping revision.
  savePrefabDraft(f.a, {
    workspaceId: "w",
    draftId: "ship-multi",
    prefabJson: JSON.stringify(twoDeck),
    expectedRevision: 0n,
    operationId: "save-multi-1",
  });
  expect(ownDrafts(f.a)[0].revision).toBe(1n);

  // Invalid floating upper deck is rejected before committing.
  const floating = structuredClone(twoDeck);
  floating.volumes[floating.volumes.length - 1].tiles = floating.volumes[
    floating.volumes.length - 1
  ].tiles.map((t) => ({ ...t, x: t.x + 20 }));
  expect(() =>
    savePrefabDraft(f.a, {
      workspaceId: "w",
      draftId: "ship-multi",
      prefabJson: JSON.stringify(floating),
      expectedRevision: 1n,
      operationId: "save-floating",
    }),
  ).toThrow(/deck\.unsupported|size\.extent/);

  // Size class cannot be widened on an existing draft.
  expect(() =>
    savePrefabDraft(f.a, {
      workspaceId: "w",
      draftId: "ship-multi",
      prefabJson: JSON.stringify({ ...twoDeck, sizeClass: "L" }),
      expectedRevision: 1n,
      operationId: "widen-class",
    }),
  ).toThrow(/fixed at creation/);

  // Valid multi-deck draft publishes canonically.
  publishBlueprint(f.a, {
    workspaceId: "w",
    draftId: "ship-multi",
    expectedRevision: 1n,
    operationId: "pub-multi",
  });
  expect(ownBlueprints(f.a)).toHaveLength(1);
});

test("only an administrator can save a ship with the Common Watch's paint or emblem", () => {
  const f = fixture();
  f.grant(f.alice);
  f.grant(f.bob);
  const wren = prefabById("fed.s.wren")!;
  const save = (
    ctx: typeof f.a,
    draftId: string,
    theme: ShipThemeId,
    emblem: EmblemId,
  ) =>
    savePrefabDraft(ctx, {
      workspaceId: "w",
      draftId,
      prefabJson: JSON.stringify({
        ...wren,
        id: "custom.s.mine",
        theme,
        markings: { ...wren.markings, emblem },
      }),
      expectedRevision: 0n,
      operationId: "save-" + draftId,
    });
  for (const [theme, emblem] of [
    ["security", "none"],
    ["riftjack", "lamp"],
  ] as const)
    expect(() => save(f.b, "watch", theme, emblem)).toThrow(
      /belongs to a faction/,
    );
  expect(f.db.constructionDraft.rows).toEqual([]);
  save(f.b, "mine", "riftjack", "gear");
  save(f.a, "watch", "security", "lamp");
  expect(f.db.constructionDraft.rows).toHaveLength(2);
});
