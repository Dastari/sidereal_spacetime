import { expect, it } from "vitest";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { hasOrigin, isOrigin, itemSources } from "./item-sources";
import { manufacturingCatalog } from "./manufacturing";
import { buildShipComponentCatalog } from "./ship-components-source";

it("knows where every item, ship part and material comes from", () => {
  const things = [
    ...INVENTORY_DEFINITIONS,
    ...buildShipComponentCatalog().components,
    ...[...manufacturingCatalog().values()].filter(
      (p) => !p.setAside && !p.id.includes(":"),
    ),
  ];
  // New and on this list? Give it a recipe in `manufacturing.ts`, or a reason in `item-sources.ts`.
  expect(things.filter((d) => !hasOrigin(d)).map(({ id }) => id)).toEqual([]);
});
it("does not take a shop, or a recipe that is set aside, for an origin", () => {
  expect(hasOrigin({ id: "something-new" })).toBe(false);
  expect(hasOrigin({ id: "duralumin" })).toBe(false);
  const shops = ["general"];
  expect(isOrigin({ kind: "shop", shops })).toBe(false);
  expect(isOrigin({ kind: "shop", shops, reason: "From Earth" })).toBe(true);
});
it("answers in the words of the chain", () => {
  expect(itemSources({ id: "metal-frame" })).toEqual([
    {
      ...{ kind: "made", facility: "advanced_alloy_forge", seconds: 8 },
      ...{ output: 10, inputs: { "iron-ingot": 8, "nickel-ingot": 2 } },
    },
    { kind: "shop", shops: ["hull-and-paint"] },
  ]);
  expect(itemSources({ id: "iron-ore" })).toEqual([
    { kind: "mined", from: "ferric asteroid" },
  ]);
  // Slag is left over by furnaces and refineries.
  expect(itemSources({ id: "slag" }).length).toBeGreaterThan(3);
  expect(itemSources({ id: "contraband-bilgefire" })).toEqual([
    { kind: "found", where: "Not told" },
  ]);
  // A part is the same thing in its crate.
  const reactor = itemSources({ id: "reactor.sm" });
  expect(reactor[0]!.kind).toBe("made");
  expect(itemSources({ id: "part.reactor.sm" })).toEqual(reactor);
});
it("records raw goods as mined without inventing shops and never sells crystals", () => {
  expect(itemSources({ id: "silica" })).toEqual([
    { kind: "mined", from: "rocky asteroid" },
  ]);
  expect(itemSources({ id: "carbonaceous-rock" })).toEqual([
    { kind: "mined", from: "carbonaceous asteroid" },
  ]);
  expect(itemSources({ id: "water-ice" })).toEqual([
    { kind: "mined", from: "comet core" },
  ]);
  expect(itemSources({ id: "phase-quartz" })).toEqual([
    { kind: "mined", from: "comet core" },
  ]);
  for (const id of [
    "plastics-feedstock",
    "carbon-powder",
    "reinforced-polymer",
    "phase-quartz-lattice",
    "pressure-vessel",
  ]) {
    const sources = itemSources({ id });
    expect(
      sources.some((s) => s.kind === "made"),
      id,
    ).toBe(true);
    expect(
      sources.some((s) => s.kind === "shop"),
      id,
    ).toBe(false);
  }
});
