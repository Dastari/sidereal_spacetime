import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./prefab-ship-authority", () => ({ installPrefabShip: vi.fn() }));
const stepPlatformDefense = vi.hoisted(() => vi.fn());
vi.mock("./ship-mount-activation", () => ({
  readShipArmament: () => ({ arcs: [] }),
  stepPlatformDefense,
}));
vi.mock("./faction-relations", () => ({
  enemyShip: (_: any, __: string, id: string) => id === "at-war",
}));
const restoreHull = vi.hoisted(() => vi.fn(() => ({ components: 12 })));
vi.mock("./ship-rearm", () => ({ restoreHull }));
import { restoreSentinel, stepDefensePlatforms } from "./defense-platform";
import { SHIP_OPERATOR } from "./ship-operator";

function table(primary: string, rows: any[]) {
  const map = new Map(rows.map((r) => [r[primary], r]));
  const save = (r: any) => map.set(r[primary], r);
  return {
    map,
    insert: save,
    iter: () => map.values(),
    [primary]: { find: (k: string) => map.get(k), update: save },
    by_system: { filter: () => [...map.values()] },
  } as any;
}
/** The deployed platform at the time of the report. */
const drifted = {
  shipId: "station",
  systemId: "space",
  x: 600231,
  y: 554967,
  vx: 0.5,
  vy: -20.7,
  heading: 0.47,
  omega: -2.87,
  serverTick: 1n,
  cellX: 1500n,
  cellY: 1387n,
};
function rig(others: any[] = [], receipt = true) {
  const docked = {
    by_ship_a: { filter: () => [] as any[] },
    by_ship_b: { filter: () => [] },
  };
  const db = {
    defensePlatform: table("id", [
      {
        id: "sentinel",
        shipId: "station",
        factionId: "federation",
        nextScanMicros: 0n,
      },
    ]),
    defensePlatformBerth: table("shipId", []),
    shipDefense: table("shipId", []),
    shipPieceShed: { by_ship: { filter: () => [] } },
    shipWorldMotion: table("shipId", [drifted, ...others]),
    systemBody: table("id", []),
    bodyWorldMotion: table("bodyId", []),
    shipDockingLink: docked,
    shipOperatorOperation: table(
      "operationId",
      receipt
        ? [
            {
              operationId: "sentinel-fed-range-374-01",
              kind: "install-sentinel",
              summaryJson:
                '{"shipId":"station","systemId":"space","x":850,"y":0}',
            },
          ]
        : [],
    ),
  };
  const ctx: any = {
    db,
    sender: { toHexString: () => SHIP_OPERATOR },
    timestamp: { microsSinceUnixEpoch: 50_000_000n },
  };
  return { ctx, db, docked };
}

test("an older installation recovers its berth from the receipt without moving", () => {
  const { ctx, db } = rig();
  stepDefensePlatforms(ctx);
  expect(db.defensePlatformBerth.map.get("station")).toEqual({
    shipId: "station",
    x: 850,
    y: 0,
    heading: 0,
  });
  expect(db.shipWorldMotion.map.get("station")).toBe(drifted);
});
test("without a receipt it holds the pose it has", () => {
  const { ctx, db } = rig([], false);
  stepDefensePlatforms(ctx);
  expect(db.defensePlatformBerth.map.get("station")).toMatchObject({
    x: drifted.x,
    y: drifted.y,
  });
});
test("it shoots back at whoever hit it, for a while, and leaves the others alone", () => {
  const { ctx, db } = rig();
  db.shipDefense.insert({
    shipId: "station",
    attacker: "hauler",
    untilMicros: 60_000_000n,
  });
  const hostile = (id: string) => {
    stepDefensePlatforms(ctx);
    return stepPlatformDefense.mock.lastCall![2](id);
  };
  expect(["hauler", "passer", "at-war"].map(hostile)).toEqual([
    true,
    false,
    true,
  ]);
  ctx.timestamp.microsSinceUnixEpoch = 61_000_000n;
  expect(hostile("hauler")).toBe(false);
});
test("operator restore repairs and returns it to rest once", () => {
  const { ctx, db } = rig();
  const args = { operationId: "restore-0001" };
  restoreSentinel(ctx, args);
  expect(db.shipWorldMotion.map.get("station")).toMatchObject({
    x: 850,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    cellX: 2n,
    cellY: 0n,
  });
  restoreSentinel(ctx, args);
  expect(restoreHull).toHaveBeenCalledTimes(1);
  ctx.sender = { toHexString: () => "player" };
  expect(() => restoreSentinel(ctx, { operationId: "restore-0002" })).toThrow(
    "operator required",
  );
});
test("restore refuses an occupied berth or a docked ship before repairing", () => {
  restoreHull.mockClear();
  const busy = rig([{ ...drifted, shipId: "visitor", x: 900, y: 0 }]);
  expect(() =>
    restoreSentinel(busy.ctx, { operationId: "restore-0003" }),
  ).toThrow("No safe platform berth");
  const linked = rig();
  linked.docked.by_ship_a.filter = () => [{ state: "docked" }];
  expect(() =>
    restoreSentinel(linked.ctx, { operationId: "restore-0004" }),
  ).toThrow("Undock");
  expect(restoreHull).not.toHaveBeenCalled();
});

test("a scratch waits for quiet after the latest hull hit and a clear berth", () => {
  const { ctx } = rig();
  restoreHull.mockClear();
  const db = ctx.db;
  db.shipComponentDamage = {
    by_ship: { filter: () => [{ hp: 30, updatedMicros: 1n }] },
  };
  db.shipVoxelDamage = {
    by_ship: { filter: () => [{ updatedMicros: 100_000_000n }] },
  };
  db.character = table("id", []);
  db.evaBody = table("id", []);
  ctx.timestamp.microsSinceUnixEpoch = 1_850_000_000n;
  stepDefensePlatforms(ctx);
  expect(restoreHull).not.toHaveBeenCalled();
  ctx.timestamp.microsSinceUnixEpoch = 1_901_000_000n;
  db.evaBody.insert({ id: "suit", systemId: "space", x: 850, y: 0 });
  stepDefensePlatforms(ctx);
  expect(restoreHull).not.toHaveBeenCalled();
  db.evaBody.map.clear();
  stepDefensePlatforms(ctx);
  expect(restoreHull).toHaveBeenCalledTimes(1);
});
