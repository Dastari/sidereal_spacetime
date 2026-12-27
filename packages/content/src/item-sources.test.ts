import { KEEPSAKE_WEAPONS } from "./keepsake-weapons";
import { expect, it } from "vitest";
import { ARENA_PRIZES, ARENA_SIDES } from "./arena-prizes";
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
    // The outpost beside the ice field has more than it needs (#1441).
    { kind: "shop", shops: ["outpost-trader"] },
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
it("has a source in the game for every special military gun and every faction's Uniques", () => {
  const military = INVENTORY_DEFINITIONS.filter(
    (d) =>
      d.id.startsWith("legend-") &&
      !KEEPSAKE_WEAPONS.some((gun) => gun.id === d.id),
  );
  expect(ARENA_PRIZES[""]!.map((p) => p.definitionId).sort()).toEqual(
    military.map((d) => d.id).sort(),
  );
  for (const { id, name } of ARENA_SIDES.slice(1)) {
    const own = INVENTORY_DEFINITIONS.filter((d) =>
      new RegExp(`^(wardrobe-)?unique-${id}-`).test(d.id),
    );
    expect(own.length, name).toBeGreaterThanOrEqual(8);
    expect(ARENA_PRIZES[id]!.map((p) => p.definitionId).sort(), name).toEqual(
      own.map((d) => d.id).sort(),
    );
  }
  // Players only hear rumours of one faction, so its name is nowhere in the list.
  expect(ARENA_SIDES.map((s) => s.name)).not.toContain("Unknown");
  expect(itemSources({ id: "legend-hg30-drumfire" })).toEqual([
    { kind: "found", where: "Won from the drones in an arena" },
  ]);
});
