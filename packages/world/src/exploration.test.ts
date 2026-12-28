import { test, expect, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { joinSharedSystem } from "./shared-world";
import { fixture, owner, other } from "./shared-world-test-fixture";
import { explorationPatches } from "@sidereal/sim/exploration";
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
  db.stationVisit = table("characterId");
  db.stationPlanHost = table("stationId");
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
test("a step without anything to survey does not ask who may look (#616)", () => {
  const { db, observe, writes } = setup();
  observe(500, 500);
  const before = writes(),
    asked = vi.spyOn(db.worldSystem.id, "find");
  observe(508, 500);
  expect([writes(), asked.mock.calls.length]).toEqual([before, 0]);
  observe(520, 500);
  expect(asked).toHaveBeenCalled();
  // A ship that lies still asks no more once its place is stored, however long.
  const rest = () => {
    for (let step = 0; step < 100; step++) observe(520.3, 500);
  };
  rest();
  asked.mockClear();
  rest();
  expect(asked).not.toHaveBeenCalled();
  observe(540, 500);
  expect(asked).toHaveBeenCalled();
});
test("somebody on a station looks from there, and asks nothing while it stands still (#2544)", () => {
  const { db, observe, writes } = setup();
  observe(500, 500);
  const station = { stationId: "port", systemId, x: 9_000, y: 500 };
  db.stationPlanHost.insert(station);
  db.stationVisit.insert({ characterId: "actor1", stationId: "port" });
  const cursor = () => db.explorationCursor.characterId.find("actor1");
  observe(500, 500);
  expect(cursor()).toMatchObject({ x: 9_000, y: 500 });
  const asked = vi.spyOn(db.worldSystem.id, "find"),
    before = writes();
  // Their ship flies on without them.
  for (let x = 500; x < 900; x += 20) observe(x, 500);
  expect([writes(), asked.mock.calls.length]).toEqual([before, 0]);
  db.stationPlanHost.insert({ ...station, x: 9_200 });
  observe(900, 500);
  expect(cursor()).toMatchObject({ x: 9_200 });
  // Back on their ship.
  db.stationVisit.characterId.delete("actor1");
  observe(900, 500);
  expect(cursor()).toMatchObject({ x: 900 });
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

test("a flight stores its place a few times a second and explores exactly what every step sees", () => {
  // Fast, in a curve, through several chunks: 20 s at 300 m/s.
  const path = Array.from({ length: 400 }, (_, i) => ({
    x: 1000 + 3000 * Math.sin(i / 200),
    y: 1000 + 3000 * (1 - Math.cos(i / 200)),
  }));
  const { db, observe } = setup();
  let stored = 0;
  const save = db.explorationCursor.characterId.update;
  db.explorationCursor.characterId.update = (row: never) => {
    stored++;
    save(row);
  };
  const wanted = new Map<string, Set<number>>();
  for (const { x, y } of path) {
    observe(x, y, 300);
    for (const { chunkX, chunkY, indices } of explorationPatches({ x, y })) {
      const key = `${chunkX}/${chunkY}`;
      wanted.set(key, wanted.get(key) ?? new Set());
      for (const index of indices) wanted.get(key)!.add(index);
    }
  }
  const explored = Object.fromEntries(
    [...db.explorationChunk.rows.values()]
      .filter((row: any) => row.level === 0)
      .map((row: any) => [`${row.chunkX}/${row.chunkY}`, row.exploredCount]),
  );
  expect(explored).toEqual(
    Object.fromEntries([...wanted].map(([key, cells]) => [key, cells.size])),
  );
  // At 300 m/s the 100 m distance bound triggers every 7 steps, after the first.
  expect(stored).toBe(57);
});
