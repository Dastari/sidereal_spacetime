import { test, expect, vi } from "vitest";
vi.mock("spacetimedb/server", async () => {
  const { t } = await import("spacetimedb");
  return { t, SenderError: class extends Error {} };
});
import { joinSharedSystem } from "./shared-world";
import { fixture, owner, other } from "./shared-world-test-fixture";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
import {
  stepExploration,
  ownExplorationChunks,
  setExplorationFocus,
} from "./exploration";

const systemId = SHARED_SYSTEM_SEED.systemId;
function setup() {
  const f = fixture();
  joinSharedSystem(f.ctx(), f.args());
  joinSharedSystem(f.ctx(2, other), f.args(2));
  const db = f.db;
  const ctx = f.ctx() as unknown as Parameters<typeof stepExploration>[0];
  let writes = 0;
  function table(field: string) {
    const rows = new Map<string, Record<string, string>>();
    function save(row: Record<string, string>) {
      rows.set(row[field], row);
      writes++;
    }
    return {
      rows,
      insert: save,
      [field]: {
        find: (id: string) => rows.get(id),
        update: save,
        delete: (id: string) => rows.delete(id),
      },
      by_page: {
        filter: (page: string) =>
          Array.from(rows.values()).filter((r) => r.page === page),
      },
    };
  }
  db.explorationChunk = table("key");
  db.explorationCursor = table("characterId");
  db.explorationFocus = table("characterId");
  db.explorationAnchor = table("characterId");
  db.evaBody = table("characterId");
  const actor = db.character.id.find("actor1");
  const observe = (x: number, y: number, vx = 0) => {
    db.shipWorldMotion.shipId.update({
      ...db.shipWorldMotion.shipId.find("ship1"),
      x,
      y,
      vx,
    });
    stepExploration(
      {
        ...ctx,
        timestamp: {
          microsSinceUnixEpoch: BigInt(++tick * 50000),
        } as typeof ctx.timestamp,
      },
      actor,
    );
  };
  let tick = 0;
  return { db, ctx, actor, observe, writes: () => writes };
}
test("only accepted observers gain history and repeated observations do no work", () => {
  const { db, ctx, observe, writes } = setup();
  observe(-0.1, -0.1);
  const chunks = ownExplorationChunks(ctx);
  expect(chunks.filter((r) => r.level === 0)).toHaveLength(4);
  expect(chunks.filter((r) => r.level === 1)).toHaveLength(4);
  expect(chunks.every((c) => c.payload.length <= 512 && !("page" in c))).toBe(
    true,
  );
  const first = writes();
  observe(-0.1, -0.1);
  expect(writes()).toBe(first);
  expect(ownExplorationChunks({ ...ctx, sender: other })).toEqual([]);
  db.worldAdmission.characterId.delete("actor1");
  expect(ownExplorationChunks(ctx)).toEqual([]);
  observe(100000, 200);
  expect(writes()).toBe(first);
});
test("EVA explores its actual position, a page request reveals only existing memory", () => {
  const { db, ctx, observe } = setup();
  observe(1000, 1000);
  db.evaBody.insert({ characterId: "actor1", systemId, x: 1000000, y: 1000 });
  observe(1000, 1000);
  const details = () =>
    ownExplorationChunks(ctx)
      .filter((c) => c.level === 0)
      .map((c) => c.chunkX);
  expect(details()).toEqual([156]);
  const before = db.explorationChunk.rows.size;
  const args = { systemId, chunkX: 0, chunkY: 0, active: true };
  setExplorationFocus(ctx, args);
  expect(details().sort()).toEqual([0, 156]);
  expect(() =>
    setExplorationFocus(ctx, { ...args, systemId: "foreign" }),
  ).toThrow();
  expect(() => setExplorationFocus(ctx, { ...args, chunkX: 1e7 })).toThrow();
  setExplorationFocus(ctx, { ...args, active: false });
  expect(details()).toEqual([156]);
  setExplorationFocus(ctx, args);
  db.authSession.connectionId.delete("c1");
  expect(details()).toEqual([156]);
  expect(db.explorationChunk.rows.size).toBe(before);
});
test("travel sweeps the high-speed segment but does not reveal an arbitrary teleport", () => {
  const { ctx, observe } = setup();
  observe(1000, 1000);
  observe(2500, 1000, 30000);
  const count = () =>
    ownExplorationChunks(ctx).find((r) => r.level === 0)!.exploredCount;
  expect(count()).toBeGreaterThan(170);
  const old = count();
  observe(5300, 1000, 0);
  expect(count() - old).toBeLessThan(90);
});
