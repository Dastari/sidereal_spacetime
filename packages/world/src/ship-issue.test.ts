import { expect, test, vi } from "vitest";
import { issuePrefabShip } from "./ship-issue";
import { SHIP_OPERATOR } from "./ship-operator";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./combat", () => ({ clearAim: vi.fn() }));
vi.mock("./combat-damage", () => ({ isDead: () => false }));
const spawn = vi.hoisted(() => vi.fn());
vi.mock("./ship-assign", () => ({
  requireSpawner: () => ({ spawn }),
}));
const args = {
  operationId: "issue-ship-test",
  characterId: "pilot",
  expectedShipId: "old",
  expectedInstanceRevision: 1n,
  prefabId: "rj.m.marauder",
  expectedCatalogRevision: "catalog",
  expectedBlueprintSha256: "hash",
};
const sender = { toHexString: () => SHIP_OPERATOR };
const owner = { isEqual: (v: unknown) => v === owner };
const source = { owner, id: "old", revision: 1n, blueprintSha256: "source" };
const access = {
  owner,
  instanceId: "old",
  deckId: "deck",
  characterId: "pilot",
  lifecycle: "active",
  instanceRevision: 1n,
  templateSha256: "source",
};
const row = (value: unknown) => ({ find: () => value });
function fixture() {
  const actor = { id: "pilot", shipId: "old", connected: false, owner };
  const db = {
    character: { id: row(actor) },
    constructionInstance: { id: row(source) },
    ship: { id: row(source) },
    gameShipAccess: { shipId: row(access) },
    constructionLocation: { characterId: row(access) },
    worldAdmission: {
      characterId: row({ owner, shipId: "old", systemId: "system" }),
    },
    shipWorldMotion: { shipId: row({ systemId: "system" }) },
    retiredIdentity: { source: row(null) },
    shipOperatorOperation: { operationId: row(null), insert: vi.fn() },
    couchSeat: { characterId: row(null) },
    constructionTraversal: { characterId: row(null) },
    constructionStairWalk: { characterId: row(null) },
    constructionPassengerVisit: { characterId: row(null) },
    constructionReviewOrigin: { characterId: row(null) },
    evaBody: { characterId: row(null) },
    evaAirlockCycle: { characterId: row(null) },
    inputControl: { characterId: row(null) },
    station: { shipId: row(null) },
    constructionPilotSeat: { characterId: row({}) },
  };
  return {
    db,
    actor,
    run: (principal = sender) =>
      issuePrefabShip(
        {
          sender: principal,
          db,
          timestamp: { microsSinceUnixEpoch: 42n },
        } as unknown as Parameters<typeof issuePrefabShip>[0],
        args,
      ),
  };
}
test("deployment identity is required before resolving an actor", () => {
  expect(() => fixture().run({ toHexString: () => "player" })).toThrow(
    "Deployment operator",
  );
});
test("issuance refuses stale, cross-character and occupied source ships before spawning", () => {
  const { db, actor, run } = fixture();
  expect(() => run()).toThrow("offline and standing");
  actor.connected = true;
  db.constructionPilotSeat.characterId = row(null);
  expect(() => run()).toThrow("offline and standing");
  actor.connected = false;
  db.constructionInstance.id = row({ ...source, revision: 2n });
  expect(() => run()).toThrow("admission changed");
  db.constructionInstance.id = row(source);
  db.gameShipAccess.shipId = row({ ...access, characterId: "other" });
  expect(() => run()).toThrow("admission changed");
});

test("issues at a reserved berth once, retaining the old grant across replay", () => {
  const { db, actor, run } = fixture();
  db.constructionPilotSeat.characterId = row(null);
  spawn.mockImplementationOnce(() => {
    const grant = {
      ...access,
      instanceId: "new",
      deckId: "new-deck",
      templateSha256: "hash",
    };
    db.gameShipAccess.shipId.find = vi.fn((...ids: string[]) =>
      ids[0] === "old" ? access : grant,
    );
    db.constructionInstance.id = row({
      ...source,
      id: "new",
      blueprintSha256: "hash",
    });
    db.constructionLocation.characterId = row(grant);
    db.worldAdmission.characterId = row({ shipId: "new" });
    actor.shipId = "new";
    return { shipId: "new", deckId: "new-deck" };
  });
  run();
  expect(spawn).toHaveBeenCalledWith(expect.anything(), actor, {
    name: "",
    boardActor: true,
    pose: { kind: "berth" },
  });
  const receipt = db.shipOperatorOperation.insert.mock.calls[0][0];
  expect(JSON.parse(receipt.summaryJson)).toMatchObject({
    characterId: "pilot",
    sourceShipId: "old",
    shipId: "new",
  });
  db.shipOperatorOperation.operationId = row(receipt);
  run();
  expect(spawn).toHaveBeenCalledTimes(1);
  expect(db.shipOperatorOperation.insert).toHaveBeenCalledTimes(1);
  db.shipOperatorOperation.operationId = row({
    ...receipt,
    request: "different",
  });
  expect(() => run()).toThrow("different ship maintenance request");
});
