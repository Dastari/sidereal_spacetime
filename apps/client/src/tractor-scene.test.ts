import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { prefabById } from "@sidereal/content/prefabs";
import type { DbConnection } from "@sidereal/net";
import { worldToShip } from "@sidereal/sim/eva";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { expect, test } from "vitest";
import {
  pilesForScene,
  salvageDronesForScene,
  shipSalvageBeams,
} from "./salvage";
import { serverSeconds } from "./station-docking";
import { pullPathOf, tractorForScene, tractorNotice } from "./tractor-scene";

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
test("a load is where the server's way says, and its projector shows what it does", () => {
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

test("the ship shows the authorized crossing and drops any legacy transfer past a lock", () => {
  const crossing = [p(0, 9, 1, 0), p(0, 7, 1, 1), p(0, 5, 1, 1.4)];
  const handoff = [...crossing, p(0, 4, 1, 2.8), p(0, 4, 1, 4)];
  const old = [...handoff, p(0, 0, 1, 5), p(3, 0, 0, 6)];
  expect(pullPathOf(way("inside", crossing))?.points).toEqual(crossing);
  expect(pullPathOf(way("inside", old))?.points).toEqual(handoff);
});

test("direct pulls use only the reported projector, never a second tether or the centre of the hull", () => {
  const rows = db([
    pile("load:crate:1"),
    pile("unknown", { pulledMount: "gone" }),
    pile("line", { pulledMount: "line:airlock" }),
    pile("orphan", { pulledMount: "line:gone" }),
  ]);
  const piles = pilesForScene(rows, own, projectors, (id) =>
    id === "line:airlock" ? [7, -1] : undefined,
  );
  expect(shipSalvageBeams(piles).map((t) => t.targetId)).toEqual(["line"]);
  expect(tractorForScene(rows, piles, own, projectors)?.loads).toMatchObject([
    {
      id: "load:crate:1",
      mountId: mount,
      direct: { x: 700, y: 0, seconds: 4 },
    },
  ]);
  expect(tractorForScene(rows, piles, own, [])).toBeUndefined();
});

test("the drone keeps the same slot after its load leaves the space view, with no invented cargo or interior points", () => {
  const flight = {
    salvageId: "wreck",
    shipId: "ship",
    mountId: "bay",
    slot: 1,
  };
  const points = [p(0, 5, 1.65, 1), p(0, 7, 1.65, 2), p(0, 9, 1.65, 3)];
  for (const phase of [
    "approach",
    "hold",
    "inside",
    "exit_hold",
    "exit",
    "return_bay",
  ]) {
    const carrying = ["approach", "hold", "inside"].includes(phase);
    const row = {
      ...flight,
      routeStartMicros: now,
      routePath: JSON.stringify({
        ...flight,
        phase,
        kind: "drone",
        carrying,
        points,
      }),
    };
    const [drone] = salvageDronesForScene(
      db([], { visibleShipSalvageDrones: [row] }),
      own,
      [],
    );
    expect(drone).toMatchObject({
      ...flight,
      route: { phase, carrying, points },
    });
  }
});

test("an empty return can never recreate a carried load", () => {
  expect(
    pullPathOf(way("return_bay", [p(10, 7, 4, 0)], "drone")),
  ).toBeUndefined();
  expect(pullPathOf(way("inside", [], "drone"))).toBeUndefined();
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

test("the fitted bay follows its assigned opening as the ship turns", () => {
  const bay = {
    mountId: "drones",
    at: [0, -8] as [number, number],
    slots: 4,
    rangeM: 3500,
    loadItems: 1,
    anchorZM: 2.9375,
    bayH: 4.4875,
    liftOffsets: [
      [0, -0.8],
      [0, 0.8],
    ] as [number, number][],
  };
  for (let slot = 0; slot < 4; slot++) {
    const flight = {
      salvageId: "wreck",
      shipId: own.id,
      mountId: bay.mountId,
      slot,
    };
    const [drone] = salvageDronesForScene(
      db([], { visibleShipSalvageDrones: [flight] }),
      own,
      [bay],
    );
    const [x, y] = worldToShip(own, [drone!.bayX, drone!.bayY]);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(slot % 2 ? -7.2 : -8.8);
    expect(drone!.launch?.bay).toBe(bay.bayH);
    expect(drone!.launch!.cruise).toBeGreaterThanOrEqual(bay.anchorZM + 3);
  }
  expect(bay.at).toEqual([0, -8]);
});

test("only local incoming freight prepares a cargo model, with no remote or item placements", () => {
  const rows = db([
    pile("load:crate:own", {
      sourceName: CARGO_CONTAINER_SPECS["cargo-crate-small"].displayName,
    }),
    pile("load:crate:other", {
      sourceName: CARGO_CONTAINER_SPECS["cargo-crate-large"].displayName,
      pulledBy: "other",
    }),
    pile("load:item:loose", {
      sourceName: CARGO_CONTAINER_SPECS["cargo-crate-medium"].displayName,
    }),
  ]);
  const piles = pilesForScene(rows, own, projectors);
  expect(tractorForScene(rows, piles, own, projectors)?.incoming).toEqual([
    "cargo-crate-small",
  ]);
  expect(tractorForScene(rows, piles, undefined, [])?.incoming).toBeUndefined();
});
