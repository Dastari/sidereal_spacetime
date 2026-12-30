import { objectActions } from "@sidereal/sim/object-actions";
import { salvageTips } from "./salvage";
import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { prefabById } from "@sidereal/content/prefabs";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import {
  carriedTip,
  carryCommand,
  crateLanding,
  liftCrateOffers,
  liftGoodsOffers,
  stationCrateTips,
} from "./crew-carry";

import { projectedTips, readObjectTip } from "./object-tip";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { crateCentre } from "@sidereal/sim/station-cargo";

test("point at a station crate to lift it from a grid or private storage", () => {
  const plan = KEYSTONE_PLAN,
    bay = plan.cargoBays![0]!;
  for (const place of ["landing", "store"]) {
    const store = place === "store",
      [x, y] = store ? bay.store.rect : bay.landing;
    const row = {
      stationId: "port",
      containerId: "box",
      label: "Goods",
      sizeClass: "cargo-crate-small",
      bayId: bay.id,
      place,
    };
    const db = {
      ownStationCargo: { iter: () => [row] },
      visibleStationCargo: {
        containerId: { find: () => ({ slotX: x, slotY: y, slotTurns: 0 }) },
      },
    } as unknown as DbConnection["db"];
    const deck = store
      ? plan.rooms.find((r) => r.id === bay.store.room)!.deck
      : stationDockDeck(plan);
    const [cx, cy] = crateCentre({
      x,
      y,
      sizeClass: row.sizeClass,
      quarterTurns: 0,
    });
    const at = { x: cx, y: cy },
      near = stationCrateTips(db, plan, "port", deck, at);
    const [hit] = projectedTips(
      { near, at, actor: { pose: "standing" } },
      "pointer",
    );
    expect(hit?.id).toBe("cargo:box");
    const tip = readObjectTip({
      near,
      at,
      object: () => undefined,
      actor: { pose: "standing" },
      mode: "pointer",
      pointer: hit!.id,
      facing: 0,
    });
    expect(tip?.by).toBe("pointer");
    expect(tip?.rows[0]?.id).toBe("lift");
    expect(tip?.object.offers[0]?.run).toMatchObject({
      action: "lift",
      id: "box",
    });
  }
});

const wren = prefabById("fed.s.wren-plan")!,
  toShip = prefabToShipMetres(wren);
const crate = (id: string, x: number, y: number, baseZm = 0) => ({
  ...{ id, shipId: "ship-1", deckId: "deck-0", sizeClass: "cargo-crate-small" },
  ...{ x, y, baseZm, quarterTurns: 0, revision: 1n },
});
const deck = (crates: ReturnType<typeof crate>[]) => {
  const tables: Record<string, unknown[]> = {
    ownConstructionInstances: [
      {
        id: "ship-1",
        documentJson: JSON.stringify(
          prefabConstructionDocument(wren, defaultPrefabComponentCatalog()),
        ),
      },
    ],
    ownConstructionDecks: [
      { id: "deck-0", instanceId: "ship-1", elevation: 0, ceiling: 3 },
    ],
    ownShipCargoContainers: crates,
  };
  return new Proxy(
    {},
    {
      get: (_, key: string) => ({
        iter: () => (tables[key] ?? [])[Symbol.iterator](),
      }),
    },
  ) as DbConnection["db"];
};
const load = {
  ...{ characterId: "me", kind: "crate", look: "cargo-crate-small" },
  ...{ quantity: 1, arms: 2, startedMicros: 1n, massKg: 40, pace: 0.8 },
  subjectId: "held",
};
const here = { shipId: "ship-1", deckId: "deck-0" };

test("a crate goes down on the free cells before the body, and the command sends what was shown", async () => {
  const [x, y] = toShip([4, -1.5]),
    [ax, ay] = toShip([5, -1.5]),
    body = { x, y, facing: Math.atan2(ax - x, ay - y) };
  const free = crateLanding(deck([]), load, here, body, 0)!;
  expect(free.refusal).toBeUndefined();
  expect(Math.hypot(free.centreM[0] - x, free.centreM[1] - y)).toBeGreaterThan(
    0.6,
  );

  // Somebody else's crate stands there half: it goes beside that one.
  const { x: cx, y: cy } = free.row,
    beside = crateLanding(
      deck([crate("other", cx, cy + 0.5)]),
      load,
      here,
      body,
      0,
    )!;
  expect(beside.refusal).toBeUndefined();
  expect([beside.row.x, beside.row.y]).not.toEqual([cx, cy]);

  // On another crate there is room, and up to the ceiling there is none: the hint says why.
  const high = cargoContainerSpec("cargo-crate-small")!.heightM,
    piles = (levels: number) =>
      deck(
        Array.from({ length: 9 * levels }, (_, i) =>
          crate(
            `c${i}`,
            cx + (i % 3) - 1,
            cy + (Math.floor(i / 3) % 3) - 1,
            high * Math.floor(i / 9),
          ),
        ),
      );
  expect(crateLanding(piles(1), load, here, body, 0)!.refusal).toBeUndefined();
  const full = crateLanding(piles(2), load, here, body, 0)!;
  expect(full.refusal).toBeTruthy();
  const tip = carriedTip({ load, body, landing: full, near: [] });
  expect(tip.offers[0]).toMatchObject({
    id: "put-down",
    refusal: full.refusal,
  });
  expect(tip.note).toContain("running drops it");

  const putLoadDown = vi.fn(async () => {});
  await carryCommand(
    { reducers: { putLoadDown } } as unknown as DbConnection,
    { action: "down" },
    body,
    beside,
  );
  expect(putLoadDown).toHaveBeenCalledWith({
    ...{ x: beside.row.x, y: beside.row.y, containerId: "" },
    quarterTurns: beside.row.quarterTurns,
  });
});

test("only what two arms can hold is offered, and what is too heavy says so", () => {
  const offers = (sizeClass: string) =>
    liftCrateOffers({ id: "a", label: "", sizeClass }, 1).length;
  expect(offers("cargo-crate-small")).toBe(1);
  expect(offers("cargo-crate-large")).toBe(0);
  const lightCrate = liftCrateOffers(
    { id: "a", label: "Small crate", sizeClass: "cargo-crate-small" },
    1,
    { contentsMassKg: 40 },
  )[0];
  expect(lightCrate?.refusal).toBeUndefined();
  const heavyCrate = liftCrateOffers(
    { id: "a", label: "Small crate", sizeClass: "cargo-crate-small" },
    1,
    { contentsMassKg: 140 },
  )[0];
  expect(heavyCrate?.refusal).toMatch(/Too heavy to carry/);
  const stackedCrate = liftCrateOffers(
    { id: "a", label: "Small crate", sizeClass: "cargo-crate-small" },
    1,
    { contentsMassKg: 0, stackedAbove: true },
  )[0];
  expect(stackedCrate?.refusal).toMatch(/Take cargo on top first/);
  const goods = (quantity: number) =>
    liftGoodsOffers(
      { id: "g", definitionId: "part.rcs.sm", quantity, reachable: true },
      1,
    )[0];
  expect(goods(1)?.refusal).toBeUndefined();
  expect(goods(50)?.refusal).toMatch(/crane|drone|beam/);
});

test("the same load offers release outside and directions on a station", () => {
  const input = { load, body: { x: 110, y: 47, facing: 0 }, near: [] };
  const space = carriedTip({ ...input, space: true });
  expect(space.offers).toMatchObject([
    {
      label: "Let go",
      object: "Small Cargo Crate",
      spoken: "Let go of small cargo crate",
    },
  ]);
  const [floating] = salvageTips({
    ship: { x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    body: input.body,
    piles: [
      {
        ...input.body,
        id: "load:crate:1",
        containerId: "held",
        sourceName: "Small crate",
      },
    ],
  });
  for (const tip of [space, floating!])
    expect(
      objectActions(tip.offers, { pose: "space", dead: false })[0],
    ).toMatchObject({ allowed: true, key: "E" });
  const station = carriedTip({ ...input, station: KEYSTONE_PLAN });
  expect(station.note).toMatch(/cargo grid/i);
  expect(station.note).not.toContain("running");
});
