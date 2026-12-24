import { test, expect, vi } from "vitest";
import {
  ownFactions,
  setDisposition,
  setFactionPolicy,
  enemyShip,
} from "./faction-relations";
import { SHIP_OPERATOR } from "./ship-operator";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
function setup() {
  const owner = {
    isEqual: (other: unknown) => other === owner,
    toHexString: () => "account",
  };
  const actor = { id: "player1", owner, connected: true, shipId: "active" };
  const stance = new Map<string, unknown>();
  const save = (r: { key: string }) => stance.set(r.key, r);
  const db = {
    character: {
      by_owner: {
        filter: (sender: unknown) => (sender === owner ? [actor] : []),
      },
      id: { find: (id: string) => (id === actor.id ? actor : undefined) },
    },
    factionStance: {
      key: {
        find: (key: string) => stance.get(key),
        delete: (key: string) => stance.delete(key),
        update: save,
      },
      insert: save,
    },
    defensePlatform: {
      id: { find: () => ({ factionId: "federation", shipId: "platform" }) },
      shipId: {
        find: (id: string) =>
          id === "platform" ? { factionId: "federation" } : null,
      },
    },
    shipWorldMotion: {
      shipId: { find: () => ({ x: 850, y: 0, systemId: "space" }) },
    },
    gameShipAccess: {
      shipId: {
        find: () => ({ characterId: actor.id, lifecycle: "active", owner }),
      },
    },
    worldAdmission: { characterId: { find: () => ({ shipId: "active" }) } },
    constructionLocation: {
      characterId: { find: () => ({ instanceId: "active" }) },
    },
    evaBody: { characterId: { find: () => null as unknown } },
  };
  const ctx = { db, sender: owner } as unknown as Parameters<
    typeof setDisposition
  >[0];
  const op = {
    ...ctx,
    sender: { toHexString: () => SHIP_OPERATOR },
  } as typeof ctx;
  return { ctx, op, actor, db };
}
const factionId = "federation";
test("only each side can set its own stance and either side can force war", () => {
  const { ctx, op, actor } = setup();
  const status = () => ownFactions(ctx).find((r) => r.id === factionId)!;
  expect(status()).toMatchObject({
    yours: 0,
    theirs: 0,
    hostile: false,
    beaconX: 850,
  });
  expect(ownFactions(op)).toEqual([]);
  const policy = { factionId, targetId: actor.id, standing: 90, atWar: true };
  expect(() => setFactionPolicy(ctx, policy)).toThrow(/operator/);
  setFactionPolicy(op, policy);
  setDisposition(ctx, { factionId, atWar: false });
  setDisposition(ctx, { factionId, standing: 100 });
  expect(status()).toMatchObject({
    yours: 100,
    theirs: 90,
    theirWar: true,
    hostile: true,
  });
  setFactionPolicy(op, { ...policy, atWar: false });
  expect(status().hostile).toBe(false);
  setDisposition(ctx, { factionId, atWar: true });
  setDisposition(ctx, { factionId, standing: 12 });
  expect(status()).toMatchObject({ yours: 12, yourWar: true, hostile: true });
  setDisposition(ctx, { factionId, atWar: false });
  expect(status().hostile).toBe(false);
});
test("standing threshold, explicit peace, bounds and safe alternative hulls", () => {
  const { ctx, op, actor, db } = setup();
  for (const standing of [-101, 101, 1.5, NaN])
    expect(() => setDisposition(ctx, { factionId, standing })).toThrow();
  expect(() =>
    setDisposition(ctx, { factionId: "bogus", standing: 4 }),
  ).toThrow();
  const target = () => enemyShip(ctx, factionId, "active");
  setDisposition(ctx, { factionId, standing: -74 });
  expect(target()).toBe(false);
  setDisposition(ctx, { factionId, standing: -75 });
  setDisposition(ctx, { factionId, atWar: false });
  expect(target()).toBe(true);
  setDisposition(ctx, { factionId, standing: 0 });
  setFactionPolicy(op, {
    factionId,
    targetId: actor.id,
    standing: -100,
    atWar: false,
  });
  expect(target()).toBe(true);
  expect(enemyShip(ctx, factionId, "parked")).toBe(false);
  expect(enemyShip(ctx, "riftjack", "active")).toBe(false);
  db.evaBody.characterId.find = () => ({});
  expect(target()).toBe(false);
  db.evaBody.characterId.find = () => null;
  actor.connected = false;
  expect(target()).toBe(false);
  expect(ownFactions(ctx)).toEqual([]);
  expect(() => setDisposition(ctx, { factionId, standing: 0 })).toThrow();
});
test("the Common Watch is neutral to everyone until somebody decides otherwise", () => {
  const { ctx } = setup();
  expect(ownFactions(ctx).find((r) => r.id === "security")).toMatchObject({
    name: "Common Watch",
    yours: 0,
    theirs: 0,
    hostile: false,
  });
  expect(enemyShip(ctx, "security", "active")).toBe(false);
  expect(enemyShip(ctx, "security", "platform")).toBe(false);
});
test("no player is told about the covert faction", () => {
  const { ctx } = setup();
  expect(ownFactions(ctx).map((r) => r.id)).not.toContain("covert");
  expect(() =>
    setDisposition(ctx, { factionId: "covert", standing: 10 }),
  ).toThrow();
});
test("inter-faction declarations are separate from character relationships", () => {
  const { op, ctx } = setup();
  setFactionPolicy(op, {
    factionId: "riftjack",
    targetId: "federation",
    standing: 0,
    atWar: true,
  });
  expect(enemyShip(ctx, "riftjack", "platform")).toBe(true);
  expect(enemyShip(ctx, "federation", "platform")).toBe(false);
  expect(ownFactions(ctx).every((r) => !r.hostile)).toBe(true);
});
