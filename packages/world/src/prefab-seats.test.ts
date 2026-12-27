import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: any) => {
    if (!ctx.game) throw Error("Game admission required");
  },
}));
vi.mock("./input-control", () => ({
  consumeInputControl: (ctx: any) => ctx.control,
}));
vi.mock("./combat", () => ({ clearAim: () => {} }));
vi.mock("./construction", () => ({
  requireGrant: () => {
    throw Error("Access required");
  },
}));
vi.mock("./construction-passenger-access", () => ({
  acceptedPassengerAccess: () => ({ readInterior: false }),
}));
vi.mock("./game-ship-access-authority", () => ({
  GAME_OWNED_TEMPLATE_NAMESPACE: "trusted",
  ownedGameShipAccess: (ctx: any) => ({
    readInterior: ctx.access,
    useObjects: ctx.access,
  }),
}));
vi.mock("./construction-flight-dirty", () => ({
  commitFlightCharacter: (_ctx: any, row: any, update: any) => update(row),
}));
vi.mock("./construction-doors", () => ({
  constructionCollision: (ctx: any) => ctx.frame,
}));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabWalkFrame,
} from "@sidereal/sim/prefab-construction";
import {
  prefabBedSeats,
  prefabSofaSeats,
  qualifyPrefabBed,
} from "@sidereal/sim/prefab-seats";
import {
  constructionInteractionView,
  interactWithConstructionObject,
  releaseConstructionSeat,
  ownConstructionSeat,
} from "./construction-interactions";
import { shipSeatsOf } from "./seat-reach";

function store(key = "id", indices: Record<string, string> = {}) {
  const rows: any[] = [];
  const table: any = {
    rows,
    iter: () => rows.values(),
    insert: (r: any) => {
      if (rows.some((o) => o[key] === r[key])) throw Error("unique");
      rows.push(r);
      return r;
    },
  };
  table[key] = {
    find: (v: any) => rows.find((r) => r[key] === v),
    update: (r: any) => {
      const i = rows.findIndex((o) => o[key] === r[key]);
      if (i < 0) throw Error("missing");
      rows[i] = r;
    },
    delete: (v: any) => {
      const i = rows.findIndex((o) => o[key] === v);
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, field] of Object.entries(indices))
    table[name] = {
      filter: (v: any) => rows.filter((r) => r[field] === v),
      find: (v: any) => rows.find((r) => r[field] === v),
    };
  return table;
}
function fixture(prefabId = "fed.s.wren", medical = false) {
  const doc = prefabById(prefabId)!;
  const catalog = defaultPrefabComponentCatalog();
  const frame = {
    ...prefabWalkFrame(doc, catalog),
    shipId: "ship",
    deckId: "deck",
  };
  const bed = prefabBedSeats(doc, catalog).find(
    (b) =>
      qualifyPrefabBed(frame, b) &&
      (!medical || b.assetId.endsWith("medical-bed")),
  )!;
  const owner = Identity.fromString("a".repeat(64));
  const db: any = {
    character: store("id", { by_owner: "owner" }),
    constructionLocation: store("characterId", { by_instance: "instanceId" }),
    constructionInstance: store(),
    constructionDeck: store(),
    constructionInteractionBinding: store("objectId", {
      by_instance: "instanceId",
      by_recovery: "recoveryRequested",
      placedObjectId: "placedObjectId",
    }),
    interactionObject: store("id", { by_ship: "shipId" }),
    couchSeat: store("characterId", { objectId: "objectId" }),
    inventoryItem: store("id", { by_character: "characterId" }),
    input: store("characterId"),
    station: store("id", { shipId: "shipId" }),
    interactionReceipt: store("id", { by_character: "characterId" }),
    interactionObjectPin: store("objectId"),
    contentDefinitionHead: store("definitionKey"),
    contentDefinition: store("definitionRef"),
    constructionGrant: store("id", { by_principal: "principal" }),
  };
  db.character.insert({
    id: "actor",
    owner,
    shipId: "ship",
    connected: true,
    localX: bed.approachX,
    localY: bed.approachY,
    sprinting: true,
  });
  db.constructionLocation.insert({
    characterId: "actor",
    instanceId: "ship",
    deckId: "deck",
  });
  db.constructionInstance.insert({
    id: "ship",
    owner,
    workspaceId: "trusted",
    spawnDeckId: "deck",
    revision: 1n,
    documentJson: JSON.stringify(prefabConstructionDocument(doc, catalog)),
    idMapJson: '{"objects":[]}',
  });
  db.constructionDeck.insert({ id: "deck", instanceId: "ship", elevation: 0 });
  db.input.insert({
    characterId: "actor",
    dx: 1,
    dy: 1,
    throttle: 1,
    turn: 1,
    sprint: true,
  });
  let ids = 0;
  const ctx: any = {
    db,
    sender: owner,
    frame,
    game: true,
    control: true,
    access: true,
    timestamp: { microsSinceUnixEpoch: 1n },
    newUuidV4: () => `uuid-${++ids}`,
  };
  const args = {
    objectId: `ship:seat:${bed.placementId}`,
    action: "sit",
    expectedRevision: 1n,
    operationId: "sit-1",
  };
  const transact = (request = args) => {
    const snapshot = Object.values(db).map((t: any) => [...t.rows]);
    try {
      return interactWithConstructionObject(ctx, request);
    } catch (e) {
      Object.values(db).forEach((t: any, i) =>
        t.rows.splice(0, t.rows.length, ...snapshot[i]),
      );
      throw e;
    }
  };
  return { ctx, db, bed, args, transact };
}
test("a pack and a belt stay on in bed, and can be put on there", () => {
  for (const medical of [false, true]) {
    const f = fixture(medical ? "fed.m.crest" : "fed.s.wren", medical);
    for (const slot of ["back", "belt"])
      f.db.inventoryItem.insert({
        id: slot,
        characterId: "actor",
        equipmentSlot: slot,
      });
    expect(
      constructionInteractionView(f.ctx).find((r) => r.id === f.args.objectId)
        ?.enabled,
    ).toBe(true);
    f.transact();
    f.transact();
    expect(f.db.couchSeat.rows).toHaveLength(1);
  }
});
test("a seat out of reach is refused in words, not as a fault of the server", () => {
  const f = fixture();
  f.db.character.rows[0].localX += 40;
  expect(() => f.transact()).toThrow(
    expect.objectContaining({
      name: "SenderError",
      message: "Move closer to the object",
    }),
  );
});
test("who asks to stand always gets up, whatever became of the bed", () => {
  for (const spoil of [
    (f: ReturnType<typeof fixture>) => {
      f.db.constructionInstance.rows[0].revision = 2n;
    },
    (f: ReturnType<typeof fixture>) => {
      f.db.constructionInstance.rows[0].documentJson = "{}";
    },
    (f: ReturnType<typeof fixture>) => {
      f.ctx.frame = { ...f.ctx.frame, floors: [] };
    },
  ]) {
    const f = fixture();
    f.transact();
    spoil(f);
    // The client still learns that it sits, or it could not ask.
    expect(ownConstructionSeat(f.ctx)).toHaveLength(1);
    f.transact({ ...f.args, action: "stand", operationId: "stand-1" });
    expect(f.db.couchSeat.rows).toHaveLength(0);
    expect(f.db.constructionInteractionBinding.rows[0].recoveryRequested).toBe(
      false,
    );
  }
});
test("several people share a sofa, and each has a place of their own", () => {
  const f = fixture("fed.m.crest");
  const doc = prefabById("fed.m.crest")!;
  const places = prefabSofaSeats(doc, defaultPrefabComponentCatalog());
  expect(places).toHaveLength(3);
  places.forEach((place, i) => {
    const owner = Identity.fromString(String(i + 1).repeat(64)),
      id = "sitter" + i;
    f.db.character.insert({
      ...f.db.character.rows[0],
      id,
      owner,
      localX: place.approachX,
      localY: place.approachY,
    });
    f.db.constructionLocation.insert({
      characterId: id,
      instanceId: "ship",
      deckId: "deck",
    });
    f.ctx.sender = owner;
    const sit = (n: number) =>
      f.transact({
        ...f.args,
        objectId: `ship:seat:${places[n].placementId}`,
        operationId: `sofa-${i}-${n}`,
        expectedRevision:
          f.db.interactionObject.id.find(`ship:seat:${places[n].placementId}`)
            ?.revision ?? 1n,
      });
    if (i) expect(() => sit(i - 1)).toThrow("Seat occupied");
    expect(sit(i)).toBe(true);
    expect(f.db.character.id.find(id)).toMatchObject({
      localX: place.seatX,
      localY: place.seatY,
    });
  });
  expect(f.db.couchSeat.rows).toHaveLength(3);
  for (const i of [1, 0, 2]) {
    expect(releaseConstructionSeat(f.ctx, "sitter" + i, "stand").released).toBe(
      true,
    );
    expect(f.db.character.id.find("sitter" + i)).toMatchObject({
      localX: places[i].approachX,
      localY: places[i].approachY,
    });
  }
});
test("two sit on the edge of a bed, and nobody lies in it meanwhile; the other way round too", () => {
  const f = fixture();
  const edges = [1, 2].map((n) => `${f.args.objectId}:edge-${n}`);
  const lies = f.bed.lie!,
    // Beside each half of the bed, and one who waits further along.
    places = [-0.31, 0.31, 1.2].map((by) => ({
      localX: f.bed.approachX - Math.sin(lies.facing) * by,
      localY: f.bed.approachY + Math.cos(lies.facing) * by,
    }));
  const people = ["one", "two", "three"].map((id, i) => {
    const owner = Identity.fromString(String(i + 1).repeat(64));
    f.db.character.insert({
      ...f.db.character.rows[0],
      id,
      owner,
      ...places[i],
    });
    f.db.constructionLocation.insert({
      characterId: id,
      instanceId: "ship",
      deckId: "deck",
    });
    return { id, owner };
  });
  // The fixture's own person is not in the way.
  f.db.constructionLocation.rows.shift();
  let operation = 0;
  const take = (who: number, objectId: string) => {
    f.ctx.sender = people[who].owner;
    return f.transact({
      ...f.args,
      objectId,
      operationId: `edge-${++operation}`,
      expectedRevision:
        f.db.interactionObject.id.find(objectId)?.revision ?? 1n,
    });
  };
  const seen = (who: number, id: string) => {
    f.ctx.sender = people[who].owner;
    return constructionInteractionView(f.ctx).find((row) => row.id === id);
  };
  expect(seen(0, edges[0])).toMatchObject({ reachable: true, occupied: false });
  expect(take(0, edges[0])).toBe(true);
  expect(take(1, edges[1])).toBe(true);
  expect(seen(2, f.args.objectId)?.occupied).toBe(true);
  expect(() => take(2, f.args.objectId)).toThrow("Seat occupied");
  // One gets up: the bed is still half in use.
  expect(releaseConstructionSeat(f.ctx, "one", "stand").released).toBe(true);
  expect(() => take(2, f.args.objectId)).toThrow("Seat occupied");
  expect(releaseConstructionSeat(f.ctx, "two", "disconnect").released).toBe(
    true,
  );
  // They make room, one lies down, and they come back.
  for (const { id } of people.slice(0, 2))
    f.db.character.id.find(id).localY += 2;
  expect(take(2, f.args.objectId)).toBe(true);
  for (const { id } of people.slice(0, 2))
    f.db.character.id.find(id).localY -= 2;
  for (const [who, edge] of edges.entries()) {
    expect(seen(who, edge)).toMatchObject({
      occupied: true,
      seatedByYou: false,
    });
    expect(() => take(who, edge)).toThrow("Seat occupied");
  }
  expect(f.db.couchSeat.rows).toHaveLength(1);
});
test("warm seat geometry still reflects document replacements", () => {
  const f = fixture();
  const bed = () =>
    constructionInteractionView(f.ctx).find(
      (row) => row.id === f.args.objectId,
    );
  expect(bed()?.enabled).toBe(true);
  const instance = f.db.constructionInstance.rows[0];
  const original = instance.documentJson;
  instance.documentJson = "{}";
  expect(bed()).toBeUndefined();
  instance.documentJson = original;
  expect(bed()?.enabled).toBe(true);
});

test("used places cost the list no further look at the plan of the ship (#616)", () => {
  const f = fixture("fed.m.crest");
  const list = () => constructionInteractionView(f.ctx);
  const before = list();
  for (const { id, placementId } of before) {
    const placedObjectId = `ship:deck:${placementId}`;
    f.db.interactionObject.insert({
      id,
      shipId: "ship",
      placementId: placedObjectId,
      revision: 1n,
      enabled: true,
    });
    f.db.constructionInteractionBinding.insert({
      objectId: id,
      placedObjectId,
      instanceId: "ship",
      deckId: "deck",
      sourceId: placementId,
      instanceRevision: 1n,
      recoveryRequested: false,
      recoveryReason: "",
    });
  }
  const plans = vi.spyOn(f.db.constructionInstance.id, "find");
  const parsed = vi.spyOn(JSON, "parse");
  const used = list();
  const [plansRead, documentsParsed] = [
    plans.mock.calls.length,
    parsed.mock.calls.filter(([text]) => String(text).length > 10_000).length,
  ];
  parsed.mockRestore();
  expect(before.length).toBeGreaterThan(5);
  expect(used).toEqual(before);
  expect(documentsParsed).toBe(0);
  expect(plansRead).toBeLessThan(before.length);
});

test("bed descriptors are read-only; first sit uses existing exclusive seat, clears input and safe exit", () => {
  const f = fixture();
  const rows = constructionInteractionView(f.ctx);
  expect(rows.find((r) => r.id === f.args.objectId)).toMatchObject({
    kind: "seat",
    revision: 1n,
    reachable: true,
  });
  expect(f.db.interactionObject.rows).toHaveLength(0);
  expect(f.transact()).toBe(true);
  expect(f.db.couchSeat.characterId.find("actor").objectId).toBe(
    f.args.objectId,
  );
  expect(f.db.station.rows).toHaveLength(0);
  expect(f.db.character.id.find("actor")).toMatchObject({
    localX: f.bed.seatX,
    localY: f.bed.seatY,
    sprinting: false,
  });
  expect(f.db.input.characterId.find("actor")).toMatchObject({
    dx: 0,
    dy: 0,
    throttle: 0,
    turn: 0,
    sprint: false,
  });
  expect(f.transact()).toBe(true); // exact retry
  expect(f.db.interactionReceipt.rows).toHaveLength(1);
  expect(releaseConstructionSeat(f.ctx, "actor", "stand")).toEqual({
    handled: true,
    released: true,
  });
  expect(f.db.couchSeat.rows).toHaveLength(0);
  expect(f.db.character.id.find("actor")).toMatchObject({
    localX: f.bed.approachX,
    localY: f.bed.approachY,
  });
});
test("unadmitted, out-of-reach, stale and unsupported first use leaves no seat or registration", () => {
  for (const invalidate of [
    (f: ReturnType<typeof fixture>) => {
      f.ctx.game = false;
    },
    (f: ReturnType<typeof fixture>) => {
      f.ctx.access = false;
    },
    (f: ReturnType<typeof fixture>) => {
      f.ctx.control = false;
    },
    (f: ReturnType<typeof fixture>) => {
      f.db.character.rows[0] = { ...f.db.character.rows[0], localY: 999 };
    },
    (f: ReturnType<typeof fixture>) => {
      f.args.expectedRevision = 99n;
    },
    (f: ReturnType<typeof fixture>) => {
      f.ctx.frame = { ...f.ctx.frame, floors: [] };
    },
    (f: ReturnType<typeof fixture>) => {
      f.db.constructionDeck.rows[0] = {
        ...f.db.constructionDeck.rows[0],
        elevation: 3,
      };
    },
  ]) {
    const f = fixture();
    invalidate(f);
    expect(() => f.transact()).toThrow();
    expect(f.db.interactionObject.rows).toHaveLength(0);
    expect(f.db.constructionInteractionBinding.rows).toHaveLength(0);
    expect(f.db.couchSeat.rows).toHaveLength(0);
  }
});
test("forged object stays unavailable and occupied bed rejects a second character", () => {
  const f = fixture();
  expect(
    f.transact({ ...f.args, objectId: "foreign:seat:prefab:mount:bunk" }),
  ).toBe(false);
  f.transact();
  const second = Identity.fromString("b".repeat(64));
  f.db.character.insert({
    ...f.db.character.rows[0],
    id: "second",
    owner: second,
    localX: f.bed.approachX,
    localY: f.bed.approachY,
  });
  f.db.constructionLocation.insert({
    characterId: "second",
    instanceId: "ship",
    deckId: "deck",
  });
  f.ctx.sender = second;
  expect(() =>
    f.transact({ ...f.args, expectedRevision: 2n, operationId: "sit-2" }),
  ).toThrow();
  expect(f.db.couchSeat.rows).toHaveLength(1);
});

test("current source revision and access are rechecked; obstructed disconnect exit retains occupancy until support returns", () => {
  const f = fixture();
  f.transact();
  const original = f.db.constructionInstance.rows[0];
  f.db.constructionInstance.rows[0] = { ...original, revision: 2n };
  expect(
    constructionInteractionView(f.ctx).some((r) => r.id === f.args.objectId),
  ).toBe(false);
  expect(() =>
    f.transact({
      ...f.args,
      expectedRevision: 2n,
      operationId: "changed-source",
    }),
  ).toThrow();
  expect(f.db.couchSeat.rows).toHaveLength(1);
  f.db.constructionInstance.rows[0] = original;
  const frame = f.ctx.frame;
  f.ctx.frame = { ...frame, floors: [] };
  const before = { ...f.db.character.rows[0] };
  expect(releaseConstructionSeat(f.ctx, "actor", "disconnect")).toEqual({
    handled: true,
    released: false,
  });
  expect(f.db.character.rows[0]).toEqual(before);
  expect(f.db.couchSeat.rows).toHaveLength(1);
  expect(f.db.constructionInteractionBinding.rows[0].recoveryRequested).toBe(
    true,
  );
  f.ctx.frame = frame;
  expect(releaseConstructionSeat(f.ctx, "actor", "disconnect")).toEqual({
    handled: true,
    released: true,
  });
  f.ctx.access = false;
  expect(constructionInteractionView(f.ctx)).toEqual([]);
  expect(() =>
    f.transact({
      ...f.args,
      expectedRevision: 3n,
      operationId: "access-revoked",
    }),
  ).toThrow();
  expect(f.db.couchSeat.rows).toHaveLength(0);
});

test("twenty ships in use at the same time keep their places at hand", () => {
  const documentJson = JSON.stringify(
      prefabConstructionDocument(
        prefabById("fed.s.wren")!,
        defaultPrefabComponentCatalog(),
      ),
    ),
    ships = Array.from({ length: 20 }, (_, i) => ({
      id: `s${i}`,
      documentJson,
    })),
    seats = () => ships.map((ship) => shipSeatsOf({ db: {} }, ship));
  const first = seats();
  expect(first[0]!.length).toBeGreaterThan(0);
  for (const [i, places] of seats().entries()) expect(places).toBe(first[i]);
});
