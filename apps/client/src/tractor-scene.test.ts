import { prefabById } from "@sidereal/content/prefabs";
import { setEconomyFactors } from "@sidereal/content/economy-factors";
import type { DbConnection } from "@sidereal/net";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { afterEach, expect, test } from "vitest";
import { pilesForScene, salvageDronesForScene } from "./salvage";
import { serverSeconds } from "./station-docking";
import { tractorForScene, tractorNotice } from "./tractor-scene";

const doc = prefabById("fed.l.bastion-plan")!,
  projectors = salvageProjectors(doc),
  mount = projectors[0]!.mountId,
  door = doc.mounts.find(({ component }) => /cargo.*door/.test(component))!.id,
  own = {
    ...{ id: "ship", x: 500, y: -80, vx: 0, vy: 0, heading: 0.7, omega: 0 },
    shipId: "ship",
  },
  now = 9_000_000_000n;
const pile = (id: string, more: object = {}) => ({
  ...{ id, kind: "loot_crate", revision: 1n, shipId: "", x: 700, y: 0 },
  ...{ theme: "federation", debris: "", oreRock: "", looseKg: 0 },
  ...{ pullPath: "", pullStartMicros: 0n, pullNotice: "" },
  ...{ pulledBy: "ship", pulledMount: mount, pullSeconds: 4 },
  ...more,
});
const p = (x: number, y: number, h: number, s: number) => ({ x, y, h, s });
const way = (phase: string, points: object[], kind = "beam") => ({
  pullPath: JSON.stringify({
    ...{ shipId: "ship", mountId: mount, kind, doorId: door, phase, points },
  }),
  // Two seconds ago.
  pullStartMicros: now - 2_000_000n,
});
function db(piles: object[], more: Record<string, object[]> = {}) {
  const table = (rows: object[] = []) => ({
    iter: () => rows.values(),
    id: { find: (id: string) => rows.find((r) => (r as any).id === id) },
    shipId: {
      find: (id: string) => rows.find((r) => (r as any).shipId === id),
    },
  });
  const tables: Record<string, object[]> = {
    visibleSalvageContainers: piles,
    visibleShipDescriptions: [
      {
        ...{ shipId: "ship", appearanceRevision: BigInt(doc.revision) },
        publishedExteriorAssetId: `prefab:${doc.id}`,
      },
    ],
    ...more,
  };
  return new Proxy(
    {},
    { get: (_, name) => table(tables[String(name)]) },
  ) as DbConnection["db"];
}
const on = () =>
  setEconomyFactors({ "setting:salvage-route:enabled": { price: 2 } });
afterEach(() => setEconomyFactors({}));

test("while loads go straight in, the picture has nothing new in it", () => {
  const rows = db([pile("wreck")]),
    piles = pilesForScene(rows, own, projectors);
  expect(piles[0]!.pull).toMatchObject({ seconds: 4 });
  expect(tractorForScene(rows, piles, own, projectors)).toBeUndefined();
});

test("a load is where the server's way says, and its projector shows what it does", () => {
  on();
  serverSeconds([now]);
  const approach = way("approach", [p(0, 40, 0, 0), p(20, 40, 1.2, 4)]),
    rows = db([
      pile("wreck", approach),
      pile("load:crate:1", { pulledBy: "" }),
    ]),
    piles = pilesForScene(rows, own, projectors),
    [x, y] = worldToShip(own, [piles[0]!.x, piles[0]!.y]);
  expect(piles[0]!.pull).toBeUndefined();
  expect(x).toBeCloseTo(10, 0);
  expect(y).toBeCloseTo(40, 0);
  const scene = tractorForScene(
    rows,
    piles,
    own,
    projectors,
    (id) => id === mount,
  )!;
  expect(scene.heads[0]).toMatchObject({ lamp: "working", marked: true });
  expect(scene.loads).toHaveLength(1);
  expect(scene.loads[0]!.door!.wide).toBeGreaterThan(2);
  expect((Date.now() - scene.loads[0]!.startedMs) / 1000).toBeCloseTo(2, 0);
  const lamp = (more: Record<string, object[]>) =>
    tractorForScene(db([], more), [], own, projectors)!.heads[0]!.lamp;
  expect(lamp({})).toBe("ready");
  expect(lamp({ ownShipPower: [{ shipId: "ship", corePowered: false }] })).toBe(
    "off",
  );
  const objectId = "mount:" + mount;
  expect(
    lamp({ ownShipComponentDamage: [{ shipId: "ship", objectId, hp: 0 }] }),
  ).toBe("off");
});

test("who is not told where the crate stands does not see the load go into one", () => {
  const end = [p(0, 9, 1, 0), p(0, 7, 1, 1), p(0, 5, 1, 1.4)],
    all = [...end, p(0, 1, 1, 2.8), p(0, 1, 0, 3.6)],
    stored = (points: object[]) => {
      const row = pile("wreck", way("inside", points));
      return tractorForScene(db([row]), [row], own, [])!.loads[0]!.stored;
    };
  expect(stored(end)).toBe(false);
  expect(stored(all)).toBe(true);
});

test("a drone goes the way of its load", () => {
  const flight = { salvageId: "wreck", shipId: "ship", mountId: "bay" },
    led = (more: object) =>
      salvageDronesForScene(
        db([pile("wreck", more)], { visibleShipSalvageDrones: [flight] }),
        ...([own, []] as const),
      )[0]!.led;
  expect(led({})).toBeUndefined();
  expect(led(way("approach", [p(0, 40, 0, 0)], "drone"))).toBe(true);
});

test("of several loads that wait, the one that needs somebody speaks", () => {
  const hold = way("hold", [p(0, 9, 1, 0)]),
    says = (...notices: string[]) =>
      tractorNotice(
        db(
          notices.map((pullNotice, i) =>
            pile("w" + i, { ...hold, pullNotice }),
          ),
        ),
        "ship",
      );
  expect(says("Waiting for the previous load.")).toBeUndefined();
  // Only when it takes much longer than a round of the door: something keeps the door from shutting.
  const long = { pullStartMicros: hold.pullStartMicros! - 30_000_000n };
  expect(
    tractorNotice(
      db([
        pile("w", {
          ...hold,
          ...long,
          pullNotice: "Waiting for the previous load.",
        }),
      ]),
      "ship",
    ),
  ).toMatchObject({ title: "Waiting for the previous load", tone: "warning" });
  expect(says("Cycling the cargo door.")).toMatchObject({ tone: "news" });
  expect(
    says("Waiting for the previous load.", "Seal suits or leave the hold."),
  ).toMatchObject({ title: "Seal suits or leave the hold", tone: "warning" });
});
