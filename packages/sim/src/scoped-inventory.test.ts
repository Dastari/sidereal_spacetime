import { describe, expect, it } from "vitest";
import {
  planScopedCargoEquip,
  planScopedInventoryTransfer,
  type ScopedEquipPlan,
  type ScopedEquipRequest,
  type ScopedInventoryState,
  type ScopedTransferRequest,
  type InventoryActorAccess,
  type ScopedContainer,
  type ScopedTransferPlan,
  type ScopedInventoryErrorCode,
  SCOPED_INVENTORY_LIMITS,
} from "./scoped-inventory";
import type { GridDefinition } from "./inventory";
const definitions: GridDefinition[] = [
  { id: "kit", width: 1, height: 1, massKg: 2 },
  { id: "bag", width: 2, height: 2, massKg: 1, equipSlot: "back" },
  { id: "small-bag", width: 2, height: 2, massKg: 1, equipSlot: "back" },
  { id: "heavy-bag", width: 3, height: 3, massKg: 25, equipSlot: "back" },
  { id: "gun", width: 2, height: 1, massKg: 3, equipSlot: "hand" },
  { id: "suit", width: 2, height: 3, massKg: 4, equipSlot: "uniform" },
  { id: "uniform-alt", width: 2, height: 2, massKg: 1, equipSlot: "uniform" },
  { id: "helmet", width: 2, height: 2, massKg: 1.5, equipSlot: "helmet" },
  { id: "canister", width: 2, height: 2, massKg: 1 },
];
function container(id: string): ScopedContainer {
  return {
    id,
    parentItemId: "",
    kind: "grid",
    width: 4,
    height: 4,
    maxMassKg: 20,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    revision: 1n,
    lifecycle: "active",
    scope: { kind: "character", characterId: "alice" },
  };
}
function fixture() {
  const state: ScopedInventoryState = {
    character: {
      characterId: "alice",
      pocketsId: "pockets",
      revision: 1n,
      carryLimitKg: 20,
    },
    receipts: [],
    items: [
      {
        id: "item",
        definitionId: "kit",
        containerId: "pockets",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        revision: 1n,
      },
    ],
    containers: [
      container("pockets"),
      {
        ...container("cargo"),
        scope: {
          kind: "instance",
          instanceId: "ship-a",
          deckId: "lower",
          placedObjectId: "crate-a",
          instanceRevision: 1n,
          accessPointM: [1, 0, 1],
        },
      },
    ],
  };
  const request: ScopedTransferRequest = {
    operationId: "move-a",
    itemId: "item",
    expectedItemRevision: 1n,
    sourceContainerId: "pockets",
    expectedSourceRevision: 1n,
    destinationContainerId: "cargo",
    expectedDestinationRevision: 1n,
    expectedCharacterRevision: 1n,
    x: 0,
    y: 0,
    rotated: false,
  };
  const access: InventoryActorAccess = {
    actorId: "alice",
    admitted: true,
    connected: true,
    supportedStanding: true,
    instanceId: "ship-a",
    deckId: "lower",
    instanceRevision: 1n,
    interactionPointM: [0, 0, 1],
    nowMicros: 10n,
    grants: [
      {
        actorId: "alice",
        instanceId: "ship-a",
        capability: "inventory.transfer",
        expiresMicros: 1000n,
        revoked: false,
      },
    ],
    geometry: {
      instanceRevision: 1n,
      frame: {
        shipId: "ship-a",
        deckId: "lower",
        fingerprint: "trusted-frame",
        elevationM: 0,
        floors: [
          [
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
          ],
        ],
        segments: [],
        obstacles: [],
      },
    },
  };
  return { state, request, access };
}
const encode = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v));
function plan(f: ReturnType<typeof fixture>) {
  return planScopedInventoryTransfer(
    f.state,
    f.request,
    f.access,
    definitions,
    { water: 1 },
  );
}
function passed(result: ReturnType<typeof plan>): ScopedTransferPlan {
  expect(result.ok).toBe(true);
  if (!result.ok) throw Error(result.error.code);
  return result;
}
function rejected(
  f: ReturnType<typeof fixture>,
  code: ScopedInventoryErrorCode,
) {
  const before = encode(f.state);
  expect(plan(f)).toMatchObject({ ok: false, error: { code } });
  expect(encode(f.state)).toBe(before);
}
/** Mimics ONE atomic database transaction; never used to accept client plans. */
function commit(
  state: ScopedInventoryState,
  p: ScopedTransferPlan,
): ScopedInventoryState {
  if (p.replay) return state;
  return {
    ...state,
    items: state.items.map(
      (i) => p.itemUpdates.find((u) => u.id === i.id) ?? i,
    ),
    containers: state.containers.map(
      (c) => p.containerUpdates.find((u) => u.id === c.id) ?? c,
    ),
    character: p.characterUpdate ?? state.character,
    receipts: [...state.receipts, p.receipt],
  };
}
describe("instance-scoped atomic inventory plan", () => {
  it.each([1, 4])(
    "weighs both halves at the pinned mass when the default is %i kg",
    (massKg) => {
      const { state, request, access } = fixture();
      const pinned = {
        id: "iron-ingot",
        width: 1,
        height: 1,
        massKg: 2,
        maxStack: 10,
      };
      const original = {
        ...state.items[0]!,
        definitionId: pinned.id,
        grade: 2,
        quantity: 8,
      };
      state.items = [original];
      state.newItemId = "split";
      state.containers = state.containers.map((c) =>
        c.id === "cargo" ? { ...c, maxMassKg: 7 } : c,
      );
      const implicit = { ...pinned, massKg };
      const resolve = ({ id }: { id: string }) =>
        id === original.id ? pinned : implicit;
      const move = () =>
        planScopedInventoryTransfer(state, request, access, resolve, {});
      const result = passed(move());
      expect(result.itemUpdates).toMatchObject([
        { id: original.id, grade: 2, quantity: 5 },
      ]);
      expect(result.itemInserts).toMatchObject([
        { id: "split", containerId: "cargo", grade: 2, quantity: 3 },
      ]);
      state.receipts = [result.receipt];
      expect(move()).toMatchObject({
        ok: true,
        replay: true,
        itemUpdates: [],
        containerUpdates: [],
      });
    },
  );
  it("moves an existing UUID and bumps both containers and actor revision without mutating the input", () => {
    const f = fixture(),
      before = encode(f.state),
      p = passed(plan(f));
    expect(p.itemUpdates[0]).toMatchObject({
      id: "item",
      containerId: "cargo",
      revision: 2n,
    });
    expect(p.containerUpdates.map((c) => [c.id, c.revision])).toEqual([
      ["pockets", 2n],
      ["cargo", 2n],
    ]);
    expect(p.characterUpdate?.revision).toBe(2n);
    expect(encode(f.state)).toBe(before);
    expect(p.movedItemIds).toEqual(["item"]);
  });
  it("retries return the original receipt without writes, but changed payloads cannot reuse an operation", () => {
    const f = fixture(),
      p = passed(plan(f));
    f.state = commit(f.state, p);
    const replay = passed(plan(f));
    expect(replay.replay).toBe(true);
    expect(replay.itemUpdates).toEqual([]);
    expect(replay.containerUpdates).toEqual([]);
    f.request = { ...f.request, x: 1 };
    rejected(f, "replay-conflict");
  });
  it("rechecks access before replay after grant expiry or deck change", () => {
    const f = fixture();
    f.state = commit(f.state, passed(plan(f)));
    f.access = { ...f.access, nowMicros: 1000n };
    rejected(f, "grant-denied");
    f.access = { ...f.access, nowMicros: 10n, deckId: "upper" };
    rejected(f, "wrong-deck");
  });
  it.each([
    "expectedItemRevision",
    "expectedSourceRevision",
    "expectedDestinationRevision",
    "expectedCharacterRevision",
  ] as const)("rejects a stale %s atomically", (field) => {
    const f = fixture();
    f.request = { ...f.request, [field]: 2n };
    rejected(f, "revision-conflict");
  });
  it("two stale withdrawals cannot consume one item or the same free capacity twice", () => {
    const f = fixture();
    f.state.items = [{ ...f.state.items[0], containerId: "cargo" }];
    f.request = {
      ...f.request,
      sourceContainerId: "cargo",
      destinationContainerId: "pockets",
    };
    const stale = { ...f.request, operationId: "concurrent" };
    f.state = commit(f.state, passed(plan(f)));
    f.request = stale;
    rejected(f, "revision-conflict");
    expect(f.state.items).toHaveLength(1);
    expect(f.state.items[0].containerId).toBe("pockets");
  });
  it.each([false, true])(
    "rejects unavailable admission with connected=%s",
    (connected) => {
      const f = fixture();
      f.access = { ...f.access, connected, admitted: false };
      rejected(f, "not-admitted");
    },
  );
  it("rejects seated or unsupported traversal poses", () => {
    const f = fixture();
    f.access.supportedStanding = false;
    rejected(f, "unsupported-pose");
  });
  it("does not turn ownership or a foreign grant into instance/deck access", () => {
    const f = fixture();
    f.access.grants = [];
    rejected(f, "grant-denied");
    f.access.grants = [
      {
        actorId: "bob",
        instanceId: "ship-a",
        capability: "inventory.transfer",
        expiresMicros: 1000n,
        revoked: false,
      },
    ];
    rejected(f, "grant-denied");
    f.access.instanceId = "ship-b";
    rejected(f, "wrong-instance");
  });
  it("requires current instance geometry and full 3D reach to the access point", () => {
    const f = fixture();
    f.access.geometry!.instanceRevision = 2n;
    rejected(f, "geometry-stale");
    f.access.geometry!.instanceRevision = 1n;
    f.access.interactionPointM = [0, 0, -2];
    rejected(f, "out-of-reach");
  });
  it("closed structural walls and intervening furniture block access; opening/removal restores it", () => {
    const f = fixture();
    f.access.geometry!.frame.segments = [
      { id: "door", a: [0.5, -1], b: [0.5, 1], halfWidthM: 0.05 },
    ];
    rejected(f, "line-of-sight");
    f.access.geometry!.frame.segments = [];
    f.access.geometry!.frame.obstacles = [
      {
        id: "bed",
        definitionId: "bed",
        vertices: [
          [0.4, -1],
          [0.6, -1],
          [0.6, 1],
          [0.4, 1],
        ],
      },
    ];
    rejected(f, "line-of-sight");
    f.access.geometry!.frame.obstacles = [];
    passed(plan(f));
  });
  it("liquid and removed containers reject solid transfers", () => {
    const f = fixture();
    f.state.containers = [
      f.state.containers[0],
      { ...f.state.containers[1], kind: "liquid" },
    ];
    rejected(f, "liquid-container");
    f.state.containers = [
      f.state.containers[0],
      { ...f.state.containers[1], kind: "grid", lifecycle: "removed" },
    ];
    rejected(f, "removed-container");
  });
  it("full grids, mass limits and invalid rotations leave item/revisions/receipts untouched", () => {
    for (const scenario of ["full", "mass", "outside"]) {
      const f = fixture();
      if (scenario === "full")
        f.state.items = [
          ...f.state.items,
          { ...f.state.items[0], id: "blocker", containerId: "cargo" },
        ];
      if (scenario === "mass")
        f.state.containers = [
          f.state.containers[0],
          { ...f.state.containers[1], maxMassKg: 1 },
        ];
      if (scenario === "outside") f.request = { ...f.request, x: 4 };
      rejected(f, "inventory-invalid");
    }
  });
  it("reuses carried weight validation when taking a world item", () => {
    const f = fixture();
    f.state.items = [{ ...f.state.items[0], containerId: "cargo" }];
    f.state.character.carryLimitKg = 1;
    f.request = {
      ...f.request,
      sourceContainerId: "cargo",
      destinationContainerId: "pockets",
    };
    rejected(f, "inventory-invalid");
  });
  it("nested bag transfers preserve descendant UUIDs and revise nested access plus both ancestors", () => {
    const f = fixture();
    f.state.items = [
      { ...f.state.items[0], id: "bag", definitionId: "bag" },
      { ...f.state.items[0], containerId: "bag-grid" },
    ];
    f.state.containers = [
      ...f.state.containers,
      { ...container("bag-grid"), parentItemId: "bag", scope: undefined },
    ];
    f.request = { ...f.request, itemId: "bag" };
    const p = passed(plan(f));
    expect(p.movedItemIds).toEqual(["bag", "item"]);
    expect(p.movedContainerIds).toEqual(["bag-grid"]);
    expect(p.containerUpdates.map((c) => c.id)).toEqual([
      "pockets",
      "cargo",
      "bag-grid",
    ]);
    const next = commit(f.state, p);
    expect(next.items.find((i) => i.id === "item")!.containerId).toBe(
      "bag-grid",
    );
    f.request = { ...f.request, destinationContainerId: "bag-grid" };
    rejected(f, "inventory-invalid");
  });
  it("same-container reposition advances that revision once", () => {
    const f = fixture();
    f.request = { ...f.request, destinationContainerId: "pockets", x: 1 };
    const p = passed(plan(f));
    expect(p.containerUpdates.map((c) => c.id)).toEqual(["pockets"]);
  });
  it("stows an owned equipped weapon without creating a replacement UUID", () => {
    const f = fixture();
    f.state.items = [
      {
        ...f.state.items[0],
        definitionId: "gun",
        containerId: "",
        equipmentSlot: "hand",
        equippedByCharacterId: "alice",
      },
    ];
    const p = passed(plan(f));
    expect(p.itemUpdates[0]).toMatchObject({
      id: "item",
      containerId: "cargo",
      equipmentSlot: "",
    });
    f.state.items = [{ ...f.state.items[0], equippedByCharacterId: "bob" }];
    rejected(f, "wrong-owner");
  });
  it("rejects malformed definitions and excessive complete working sets instead of truncating", () => {
    const f = fixture();
    const result = planScopedInventoryTransfer(
      f.state,
      f.request,
      f.access,
      [{ ...definitions[0], massKg: NaN }],
      { water: 1 },
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid-state" },
    });
    f.state.items = Array.from(
      { length: SCOPED_INVENTORY_LIMITS.items + 1 },
      (_, i) => ({
        ...f.state.items[0],
        id: String(i),
      }),
    );
    rejected(f, "budget");
  });
});

it("two granted actors serialize deposits on the shared container without sharing carried inventory", () => {
  const a = fixture(),
    initial = structuredClone(a.state);
  a.state = commit(a.state, passed(plan(a)));
  const b = fixture();
  b.access.actorId = "bob";
  b.access.grants = [{ ...b.access.grants[0], actorId: "bob" }];
  b.state = {
    character: {
      ...initial.character,
      characterId: "bob",
      pocketsId: "bob-pockets",
    },
    receipts: [],
    containers: [
      {
        ...container("bob-pockets"),
        scope: { kind: "character", characterId: "bob" },
      },
      a.state.containers.find((c) => c.id === "cargo")!,
    ],
    items: [
      a.state.items[0],
      { ...initial.items[0], id: "bob-item", containerId: "bob-pockets" },
    ],
  };
  b.request = {
    ...b.request,
    operationId: "bob-deposit",
    itemId: "bob-item",
    sourceContainerId: "bob-pockets",
  };
  rejected(b, "revision-conflict");
  b.request.expectedDestinationRevision = 2n;
  rejected(b, "inventory-invalid");
  b.request.x = 1;
  const next = passed(plan(b));
  expect(next.containerUpdates.find((c) => c.id === "cargo")!.revision).toBe(
    3n,
  );
  expect(next.itemUpdates[0]).toMatchObject({
    id: "bob-item",
    containerId: "cargo",
  });
  expect(next.characterUpdate?.characterId).toBe("bob");
  expect(a.state.character.characterId).toBe("alice");
  expect(a.state.items[0].id).toBe("item");
});

it("world withdrawals by a second actor lose a stale race before any data is changed", () => {
  const a = fixture();
  a.state.items = [{ ...a.state.items[0], containerId: "cargo" }];
  a.request = {
    ...a.request,
    sourceContainerId: "cargo",
    destinationContainerId: "pockets",
  };
  a.state = commit(a.state, passed(plan(a)));
  const b = fixture();
  b.access.actorId = "bob";
  b.access.grants = [{ ...b.access.grants[0], actorId: "bob" }];
  b.state = {
    ...b.state,
    character: { ...b.state.character, characterId: "bob" },
    items: [],
    containers: [
      {
        ...container("pockets"),
        scope: { kind: "character", characterId: "bob" },
      },
      a.state.containers.find((c) => c.id === "cargo")!,
    ],
  };
  b.request = {
    ...b.request,
    sourceContainerId: "cargo",
    destinationContainerId: "pockets",
  };
  rejected(b, "revision-conflict");
  expect(a.state.items[0].id).toBe("item");
});

describe("planScopedCargoEquip (atomic crate-to-slot equip and swap)", () => {
  const equipCommit = (
    state: ScopedInventoryState,
    p: ScopedEquipPlan,
  ): ScopedInventoryState => {
    const items = new Map(state.items.map((i) => [i.id, i]));
    for (const u of p.itemUpdates) items.set(u.id, u);
    const containers = new Map(state.containers.map((c) => [c.id, c]));
    for (const u of p.containerUpdates) containers.set(u.id, u);
    return {
      character: p.characterUpdate ?? state.character,
      items: [...items.values()],
      containers: [...containers.values()],
      receipts: p.replay ? state.receipts : [...state.receipts, p.receipt],
    };
  };

  function equipFixture() {
    const base = fixture();
    // 2x2 pockets completely full, no backpack worn -> proves zero staging space needed.
    const pockets: ScopedContainer = {
      ...container("pockets"),
      width: 2,
      height: 2,
      maxMassKg: 10,
    };
    const crate: ScopedContainer = {
      ...container("cargo"),
      width: 6,
      height: 6,
      maxMassKg: 100,
      scope: {
        kind: "instance",
        instanceId: "ship-a",
        deckId: "lower",
        placedObjectId: "crate-1",
        instanceRevision: 1n,
        accessPointM: [1, 0, 1],
      },
    };
    const state: ScopedInventoryState = {
      character: {
        characterId: "alice",
        pocketsId: "pockets",
        revision: 1n,
        carryLimitKg: 32,
      },
      containers: [pockets, crate],
      items: [
        {
          id: "filler-1",
          definitionId: "kit",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "filler-2",
          definitionId: "kit",
          containerId: "pockets",
          equipmentSlot: "",
          x: 1,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "filler-3",
          definitionId: "kit",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 1,
          rotated: false,
          revision: 1n,
        },
        {
          id: "filler-4",
          definitionId: "kit",
          containerId: "pockets",
          equipmentSlot: "",
          x: 1,
          y: 1,
          rotated: false,
          revision: 1n,
        },
        {
          id: "eva-suit",
          definitionId: "suit",
          containerId: "cargo",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "alt-uniform",
          definitionId: "uniform-alt",
          containerId: "cargo",
          equipmentSlot: "",
          x: 2,
          y: 0,
          rotated: false,
          revision: 1n,
        },
      ],
      receipts: [],
    };
    const request: ScopedEquipRequest = {
      operationId: "equip-1",
      itemId: "eva-suit",
      expectedItemRevision: 1n,
      sourceContainerId: "cargo",
      expectedSourceRevision: 1n,
      expectedCharacterRevision: 1n,
    };
    return { state, request, access: base.access };
  }

  it("equips a 2x3 wearable directly from a crate into an empty slot even with 100% full 2x2 pockets and no backpack", () => {
    const f = equipFixture();
    const res = planScopedCargoEquip(
      f.state,
      f.request,
      f.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.replay).toBe(false);
    expect(res.equippedSlot).toBe("uniform");
    expect(res.equippedItemIds).toEqual(["eva-suit"]);
    expect(res.displacedToSourceItemIds).toEqual([]);
    expect(res.itemUpdates).toHaveLength(1);
    expect(res.itemUpdates[0]).toMatchObject({
      id: "eva-suit",
      containerId: "",
      equipmentSlot: "uniform",
      equippedByCharacterId: "alice",
      revision: 2n,
    });
    expect(res.characterUpdate?.revision).toBe(2n);

    // Exact replay is idempotent with zero writes; changed payload rejects replay-conflict.
    const nextState = equipCommit(f.state, res);
    const replay = planScopedCargoEquip(
      nextState,
      f.request,
      f.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.replay).toBe(true);
      expect(replay.itemUpdates).toEqual([]);
      expect(replay.containerUpdates).toEqual([]);
    }
    const conflict = planScopedCargoEquip(
      nextState,
      { ...f.request, itemId: "alt-uniform" },
      f.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(conflict).toMatchObject({
      ok: false,
      error: { code: "replay-conflict" },
    });

    // Swapping worn eva-suit with alt-uniform in the crate stows eva-suit back into the crate atomically.
    const swapRes = planScopedCargoEquip(
      nextState,
      {
        operationId: "equip-swap-uniform",
        itemId: "alt-uniform",
        expectedItemRevision: 1n,
        sourceContainerId: "cargo",
        expectedSourceRevision: 2n,
        expectedCharacterRevision: 2n,
      },
      f.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(swapRes.ok).toBe(true);
    if (!swapRes.ok) return;
    expect(swapRes.equippedItemIds).toEqual(["alt-uniform"]);
    expect(swapRes.displacedToSourceItemIds).toEqual(["eva-suit"]);
    expect(swapRes.clearHotbarItemIds).toEqual(["eva-suit"]);
    const stowed = swapRes.itemUpdates.find((i) => i.id === "eva-suit")!;
    expect(stowed.containerId).toBe("cargo");
    expect(stowed.equipmentSlot).toBe("");
    expect(stowed.equippedByCharacterId).toBeUndefined();
  });

  it("atomically swaps backpacks with nested items and liquid reservoirs without floor spills, and rejects impossible swaps cleanly", () => {
    const base = equipFixture();
    const oldGrid: ScopedContainer = {
      ...container("old-grid"),
      parentItemId: "old-pack",
      width: 4,
      height: 4,
      maxMassKg: 20,
      scope: undefined,
    };
    const newGrid: ScopedContainer = {
      ...container("new-grid"),
      parentItemId: "new-pack",
      width: 4,
      height: 4,
      maxMassKg: 20,
      scope: undefined,
    };
    const tinyGrid: ScopedContainer = {
      ...container("tiny-grid"),
      parentItemId: "tiny-pack",
      width: 1,
      height: 1,
      maxMassKg: 20,
      scope: undefined,
    };
    const reservoir: ScopedContainer = {
      ...container("reservoir"),
      parentItemId: "canister-1",
      kind: "liquid",
      width: 0,
      height: 0,
      maxMassKg: 4,
      capacityLitres: 5,
      amountLitres: 2,
      liquidType: "fuel",
      scope: undefined,
    };
    const state: ScopedInventoryState = {
      ...base.state,
      containers: [
        ...base.state.containers,
        oldGrid,
        newGrid,
        tinyGrid,
        reservoir,
      ],
      items: [
        {
          id: "old-pack",
          definitionId: "bag",
          containerId: "",
          equipmentSlot: "back",
          equippedByCharacterId: "alice",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "canister-1",
          definitionId: "canister",
          containerId: "old-grid",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "carried-kit",
          definitionId: "kit",
          containerId: "old-grid",
          equipmentSlot: "",
          x: 2,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "new-pack",
          definitionId: "bag",
          containerId: "cargo",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "existing-in-new",
          definitionId: "kit",
          containerId: "new-grid",
          equipmentSlot: "",
          x: 3,
          y: 3,
          rotated: false,
          revision: 1n,
        },
        {
          id: "tiny-pack",
          definitionId: "small-bag",
          containerId: "cargo",
          equipmentSlot: "",
          x: 3,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "heavy-pack",
          definitionId: "heavy-bag",
          containerId: "cargo",
          equipmentSlot: "",
          x: 0,
          y: 3,
          rotated: false,
          revision: 1n,
        },
      ],
    };

    // 1. Impossible swap into tiny-pack (contents don't fit 1x1 grid) rejects cleanly with zero spills.
    const impossible = planScopedCargoEquip(
      state,
      {
        operationId: "equip-tiny-fail",
        itemId: "tiny-pack",
        expectedItemRevision: 1n,
        sourceContainerId: "cargo",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      },
      base.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(impossible).toMatchObject({
      ok: false,
      error: { code: "inventory-invalid" },
    });

    // 2. Impossible swap into heavy-pack without child grid or exceeding carry limit rejects cleanly.
    const missingGrid = planScopedCargoEquip(
      state,
      {
        operationId: "equip-heavy-fail",
        itemId: "heavy-pack",
        expectedItemRevision: 1n,
        sourceContainerId: "cargo",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      },
      base.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(missingGrid).toMatchObject({
      ok: false,
      error: { code: "inventory-invalid" },
    });

    // 3. Valid atomic backpack swap transfers canister + reservoir + carried-kit into new-grid,
    // preserves existing-in-new, and puts emptied old-pack + old-grid into cargo!
    const ok = planScopedCargoEquip(
      state,
      {
        operationId: "equip-new-pack",
        itemId: "new-pack",
        expectedItemRevision: 1n,
        sourceContainerId: "cargo",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      },
      base.access,
      definitions,
      { fuel: 0.8 },
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.equippedSlot).toBe("back");
    expect(ok.equippedItemIds).toContain("new-pack");
    expect(ok.equippedItemIds).toContain("existing-in-new");
    expect(ok.equippedItemIds).toContain("canister-1");
    expect(ok.equippedItemIds).toContain("carried-kit");
    expect(ok.equippedContainerIds).toContain("new-grid");
    expect(ok.equippedContainerIds).toContain("reservoir");
    expect(ok.displacedToSourceItemIds).toEqual(["old-pack"]);
    expect(ok.displacedToSourceContainerIds).toEqual(["old-grid"]);
    expect(ok.itemUpdates.find((i) => i.id === "old-pack")).toMatchObject({
      containerId: "cargo",
      equipmentSlot: "",
    });
    expect(ok.itemUpdates.find((i) => i.id === "canister-1")).toMatchObject({
      containerId: "new-grid",
    });
  });

  it("enforces grants, reach, LOS, pose, stack/non-equippable, personal-root boundary and stale CAS", () => {
    const f = equipFixture();
    // Non-equippable item rejects.
    const kitInCrate: ScopedInventoryState = {
      ...f.state,
      items: [
        ...f.state.items,
        {
          id: "crate-kit",
          definitionId: "kit",
          containerId: "cargo",
          equipmentSlot: "",
          x: 4,
          y: 4,
          rotated: false,
          revision: 1n,
        },
        {
          id: "stacked-helmet",
          definitionId: "helmet",
          containerId: "cargo",
          equipmentSlot: "",
          x: 0,
          y: 3,
          rotated: false,
          quantity: 2,
          revision: 1n,
        },
      ],
    };
    expect(
      planScopedCargoEquip(
        kitInCrate,
        { ...f.request, itemId: "crate-kit" },
        f.access,
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "inventory-invalid" } });
    expect(
      planScopedCargoEquip(
        kitInCrate,
        { ...f.request, itemId: "stacked-helmet" },
        f.access,
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "inventory-invalid" } });

    // Personal carried container rejects wrong-owner (preserves personal equipInventoryItem).
    expect(
      planScopedCargoEquip(
        f.state,
        {
          ...f.request,
          itemId: "filler-1",
          sourceContainerId: "pockets",
        },
        f.access,
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "wrong-owner" } });

    // Missing grant, out of reach, seated pose, and stale revisions all reject cleanly.
    expect(
      planScopedCargoEquip(
        f.state,
        f.request,
        { ...f.access, grants: [] },
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "grant-denied" } });
    expect(
      planScopedCargoEquip(
        f.state,
        f.request,
        { ...f.access, interactionPointM: [5, 0, 0] },
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "out-of-reach" } });
    expect(
      planScopedCargoEquip(
        f.state,
        f.request,
        { ...f.access, supportedStanding: false },
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "unsupported-pose" } });
    expect(
      planScopedCargoEquip(
        f.state,
        { ...f.request, expectedCharacterRevision: 9n },
        f.access,
        definitions,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "revision-conflict" } });
  });

  it("enforces opt-in ContainerSlotPolicy across take, return, re-slot, and equip-swap", () => {
    const base = equipFixture();
    const cubbyPolicy = {
      schema: "sidereal.container-slot-policy.v1" as const,
      fixtureKind: "equipment-cubby",
      maxItemsPerSlot: 1 as const,
      maxQuantityPerSlot: 1 as const,
      allowedTags: ["weapon", "tool"],
      allowNestedStorage: false,
      allowReservoir: false,
      slots: [
        {
          slotId: "slot-0",
          x: 0,
          y: 0,
          width: 2,
          height: 2,
          allowedTags: ["size.compact"],
        },
        {
          slotId: "slot-1",
          x: 2,
          y: 0,
          width: 2,
          height: 2,
          allowedTags: ["size.compact"],
        },
      ],
    };
    const slotDefs = [
      ...definitions,
      {
        id: "compact-gun",
        width: 2,
        height: 2,
        massKg: 1.0,
        equipSlot: "hand",
        category: "weapon",
      },
      {
        id: "tiny-tool",
        width: 1,
        height: 1,
        massKg: 0.4,
        equipSlot: "hand",
        category: "tool",
      },
      {
        id: "long-gun",
        width: 4,
        height: 2,
        massKg: 4.0,
        equipSlot: "hand",
        category: "weapon",
      },
    ];
    const slottedState: ScopedInventoryState = {
      ...base.state,
      containers: base.state.containers.map((c) =>
        c.id === "cargo"
          ? { ...c, width: 4, height: 2, slotPolicy: cubbyPolicy }
          : c.id === "pockets"
            ? { ...c, width: 2, height: 2 }
            : c,
      ),
      items: [
        {
          id: "cubby-item-0",
          definitionId: "tiny-tool",
          containerId: "cargo",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "pockets-tool",
          definitionId: "tiny-tool",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "pockets-helmet",
          definitionId: "helmet",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        {
          id: "equipped-long-gun",
          definitionId: "long-gun",
          containerId: "",
          equipmentSlot: "hand",
          equippedByCharacterId: "alice",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
      ],
    };

    // Use a clean state without overlapping pockets items for transfer tests:
    const transferState: ScopedInventoryState = {
      ...slottedState,
      containers: slottedState.containers.map((c) =>
        c.id === "pockets" ? { ...c, width: 4, height: 2 } : c,
      ),
      items: [
        slottedState.items[0],
        { ...slottedState.items[1], x: 0, y: 0 },
        { ...slottedState.items[2], x: 1, y: 0 },
      ],
    };

    // 1. Incompatible helmet cannot be placed into empty slot-1 of handheld cubby.
    expect(
      planScopedInventoryTransfer(
        transferState,
        {
          operationId: "slotted-bad-def",
          itemId: "pockets-helmet",
          expectedItemRevision: 1n,
          sourceContainerId: "pockets",
          expectedSourceRevision: 1n,
          destinationContainerId: "cargo",
          expectedDestinationRevision: 1n,
          expectedCharacterRevision: 1n,
          x: 2,
          y: 0,
          rotated: false,
        },
        base.access,
        slotDefs,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "slot-incompatible" } });

    // 2. Second compatible 1x1 item cannot share occupied slot-0 (1 UUID per slot).
    expect(
      planScopedInventoryTransfer(
        transferState,
        {
          operationId: "slotted-occupied",
          itemId: "pockets-tool",
          expectedItemRevision: 1n,
          sourceContainerId: "pockets",
          expectedSourceRevision: 1n,
          destinationContainerId: "cargo",
          expectedDestinationRevision: 1n,
          expectedCharacterRevision: 1n,
          x: 1,
          y: 0,
          rotated: false,
        },
        base.access,
        slotDefs,
        { fuel: 0.8 },
      ),
    ).toMatchObject({ ok: false, error: { code: "slot-capacity" } });

    // 3. Compatible 1x1 item succeeds cleanly into empty slot-1 (x=2, y=0).
    const validReturn = planScopedInventoryTransfer(
      transferState,
      {
        operationId: "slotted-valid-return",
        itemId: "pockets-tool",
        expectedItemRevision: 1n,
        sourceContainerId: "pockets",
        expectedSourceRevision: 1n,
        destinationContainerId: "cargo",
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 2,
        y: 0,
        rotated: false,
      },
      base.access,
      slotDefs,
      { fuel: 0.8 },
    );
    expect(validReturn.ok).toBe(true);

    // 4. Equip-swap from cubby while holding incompatible long-gun with full pockets rejects cleanly.
    const fullPocketsSwapState: ScopedInventoryState = {
      ...slottedState,
      items: [
        slottedState.items[0],
        {
          id: "pockets-block",
          definitionId: "compact-gun",
          containerId: "pockets",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          revision: 1n,
        },
        slottedState.items[3], // equipped long-gun
      ],
    };
    const swapRejected = planScopedCargoEquip(
      fullPocketsSwapState,
      {
        operationId: "slotted-equip-swap-reject",
        itemId: "cubby-item-0",
        expectedItemRevision: 1n,
        sourceContainerId: "cargo",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      },
      base.access,
      slotDefs,
      { fuel: 0.8 },
    );
    expect(swapRejected).toMatchObject({
      ok: false,
      error: { code: "slot-incompatible" },
    });
  });
});
