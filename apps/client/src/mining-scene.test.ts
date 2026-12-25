import { expect, it } from "vitest";
import { minedFind, miningForScene } from "./mining-scene";

it("gives the picture the beam of a mount and what is left of its rock", () => {
  const beam = {
    mountKey: "a:drill",
    shipId: "a",
    mountId: "drill",
    rockId: "r",
    materialId: "iron-ore",
    rockX: 10,
    rockY: 20,
  };
  const input = {
    ownShip: { id: "a", x: 100, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    ownLasers: [
      {
        mountId: "drill",
        at: [0, 0] as [number, number],
        rangeM: 90,
        rateKgPerS: 1,
      },
    ],
    ships: [],
    veins: [{ rockId: "r", remainingUnits: 5, totalUnits: 20 }],
  };
  expect(
    miningForScene({
      ...input,
      beams: [beam, { ...beam, mountKey: "b:x", shipId: "b" }],
    }),
  ).toEqual({
    beams: [
      {
        id: "mining-beam:a:drill",
        shipId: "a",
        mountId: "drill",
        rockId: "r",
        rock: { x: 10, y: 20 },
        from: { x: 100, y: 0 },
      },
    ],
    rocks: [{ id: "r", left: 5, total: 20 }],
  });
});

it("tells ore and crates from salvage, and an opened crate from a sealed one", () => {
  expect(minedFind({ kind: "ore_chunk", revision: 3n })).toEqual({
    find: "ore",
  });
  expect(minedFind({ kind: "loot_crate", revision: 1n })).toEqual({
    find: "crate",
    open: false,
  });
  expect(minedFind({ kind: "loot_crate", revision: 2n })).toEqual({
    find: "crate",
    open: true,
  });
  expect(minedFind({ kind: "scrap", revision: 2n })).toEqual({});
});
