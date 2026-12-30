import { expect, it } from "vitest";
import { shipMiningTips } from "./mining";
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
  expect(minedFind({ kind: "ore_chunk", oreRock: "field:1" })).toEqual({
    find: "ore",
    oreRock: "field:1",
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

it("names every ore of a massive rock, and the one of a rock that breaks", () => {
  const vein = {
      ...{ veinAppearance: "iron", remainingUnits: 90, totalUnits: 100 },
      ...{ primaryMaterialId: "iron-ore" },
      ...{ hasFind: false, findKind: "", findClaimed: false },
    },
    rock = { systemId: "s", x: 90, y: 0, height: 0, seed: 1 },
    tips = shipMiningTips({
      ship: { id: "a", x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
      lasers: [{ mountId: "m", at: [0, 0], rangeM: 90, rateKgPerS: 1 }],
      rocks: [
        { ...rock, id: "massive", radius: 60 },
        { ...rock, id: "small", radius: 8 },
      ],
      veins: ["massive", "small"].map((rockId) => ({ ...vein, rockId })),
      beams: [],
      shapes: [{ rockId: "massive", minerals: "iron,crystal,ice" }],
    });
  expect(tips.map(({ name, note }) => [name, note])).toEqual([
    ["Massive asteroid", "Iron, Crystal, Ice (90 of 100 kg)"],
    ["Asteroid", "Iron ore · G1 (90 of 100 kg)"],
  ]);
  // Out of the scanner one sees which ore comes first, and can cut it.
  const [far] = shipMiningTips({
    ship: { id: "a", x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    lasers: [{ mountId: "m", at: [0, 0], rangeM: 90, rateKgPerS: 1 }],
    rocks: [{ ...rock, id: "small", radius: 8 }],
    veins: [
      {
        ...{ ...vein, rockId: "small", known: false },
        ...{ remainingUnits: 0, totalUnits: 0 },
      },
    ],
    beams: [],
  });
  expect(far!.note).toBe("Iron ore (amount not scanned)");
  expect(far!.offers).toHaveLength(1);
});

it("offers a rock below the ship where it is drawn, and counts the way down", () => {
  const [tip] = shipMiningTips({
    ship: { id: "a", x: 0, y: 0, heading: 0, vx: 0, vy: 0, omega: 0 },
    lasers: [{ mountId: "m", at: [0, 0], rangeM: 90, rateKgPerS: 1 }],
    rocks: [{ id: "low", x: 30, y: 0, height: -40, radius: 10 }],
    veins: [
      {
        ...{ rockId: "low", veinAppearance: "iron", remainingUnits: 9 },
        ...{ primaryMaterialId: "iron-ore", totalUnits: 9 },
        ...{ hasFind: false, findKind: "", findClaimed: false },
      },
    ],
    beams: [],
  });
  expect(tip!.box.slice(2)).toEqual([-40, 40, 10, -38]);
  expect(tip!.offers[0]!.distanceM).toBe(40);
});
