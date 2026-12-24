import { expect, test, vi } from "vitest";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { setItemPresentationSource } from "@sidereal/content/item-presentation";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { drawGroundLoot } from "./ground-loot";
import { drawCompartment } from "./inventory-slots";
import { itemCard } from "./item-details";
import { ITEM_RARITY_PALETTES, itemRarity, rarityLabel } from "./item-frame";
import { kitFixture } from "./kit/test-fixture";
import { alpha } from "./kit/display/text";
import { drawSlot, SLOT_ACCEPT } from "./slot-grid";
import { palette } from "./toolkit";

const HELMET = "wardrobe-legend-moonmoth-helmet";
const box = { x: 10, y: 10, w: 60, h: 60 };
const frame = (rarity: keyof typeof ITEM_RARITY_PALETTES) =>
  alpha(ITEM_RARITY_PALETTES[rarity].edge, 0.85);
/** Colours of every line drawn, in order. */
function strokes(draw: (ui: ReturnType<typeof kitFixture>["ui"]) => void) {
  vi.stubGlobal("Image", class {});
  const { ui, paint } = kitFixture(900, 600);
  const seen: string[] = [];
  const stroke = ui.ctx.stroke.bind(ui.ctx);
  ui.ctx.stroke = (() => {
    seen.push(String(ui.ctx.strokeStyle));
    stroke();
  }) as typeof ui.ctx.stroke;
  ui.draw = () => draw(ui);
  paint();
  vi.unstubAllGlobals();
  return { ui, seen };
}

test("only a Unique has a quality of its own; any other model has that of its item", () => {
  const unique = INVENTORY_DEFINITIONS.map((d) => d.id).filter(
    (id) => itemRarity(id) !== "common",
  );
  const sets = Object.entries(ARSENAL_PARTS).filter(([part]) =>
    unique.includes("wardrobe-" + part.replaceAll(".", "-")),
  );
  // 16 themed sets, and the one piece of each of the ten factions.
  expect(new Set(sets.map(([, { set }]) => set)).size).toBe(26);
  for (const [part, { quality }] of sets)
    expect(itemRarity("wardrobe-" + part.replaceAll(".", "-"))).toBe(quality);
  expect(unique.filter((id) => !/^(wardrobe|legend|unique)-/.test(id))).toEqual(
    [],
  );
  expect(
    unique.filter((id) => id.startsWith("unique-")).length,
  ).toBeGreaterThan(0);
  // The military sets are ordinary models.
  for (const id of [
    "wardrobe-legend-longwatch-helmet",
    "wardrobe-armor-chest-cordon-security",
    "wardrobe-armor-helmet-bulwark-covert",
    "iron-ingot",
    "carbine",
  ])
    expect(itemRarity(id)).toBe("common");
  expect(itemRarity("legend-br71-treeline")).toBe("epic");
  expect(itemRarity("unique-aegis-tenon")).toBe("epic");
  expect(rarityLabel("alloy-sheet", ", ")).toBe("");
  expect(rarityLabel(HELMET, ", ")).toBe(", Legendary");

  setItemPresentationSource({
    roll: ({ id }) =>
      id === "mine"
        ? { quality: "rare", itemLevel: 9, points: {}, makerName: "" }
        : undefined,
    item: () => undefined,
    weapon: () => undefined,
  });
  expect(itemRarity("carbine", "mine")).toBe("rare");
  expect(rarityLabel("carbine", ", ", "mine")).toBe(", Rare");
  expect(itemRarity("carbine", "other")).toBe("common");
  setItemPresentationSource(null);
});

test("a slot frames its item in the rarity colour", () => {
  const drawn = (style: Parameters<typeof drawSlot>[2]) =>
    strokes((ui) => drawSlot(ui, box, style)).seen;
  expect(drawn({ rarity: "epic" }).at(-1)).toBe(frame("epic"));
  // A common item looks as the kit draws any item.
  expect(drawn({ rarity: "common" })).toEqual(drawn({}));
  // Selection and drop feedback stay readable over it.
  expect(drawn({ rarity: "legendary", selected: true }).at(-1)).toBe(
    palette.blue,
  );
  expect([
    ...new Set(drawn({ rarity: "legendary", feedback: "accept" })),
  ]).toEqual([SLOT_ACCEPT]);
  expect(drawn({ rarity: "legendary", empty: true })).toEqual(
    drawn({ empty: true }),
  );
});

test("a rack bay shows the rarity of its item, not of one the search hides", () => {
  const slot = { sizeClass: "any", width: 3, height: 3 } as const;
  const stock = { id: "a", definitionId: HELMET } as never;
  const bay = (dim: boolean) =>
    strokes((ui) =>
      drawCompartment(ui, { ...box, w: 200, h: 100 }, 0, "any", "Occupied", {
        slot: slot as never,
        stock,
        dim,
      }),
    ).seen;
  expect(bay(false)).toContain(frame("legendary"));
  expect(bay(true)).not.toContain(frame("legendary"));
});

test("a ground label carries the colour and says the rarity", () => {
  const { ui, seen } = strokes((ui) =>
    drawGroundLoot(
      ui,
      [
        { id: "g", definitionId: HELMET, x: 400, y: 300, reachable: true },
      ] as never,
      () => {},
      false,
    ),
  );
  expect(seen).toContain(frame("legendary"));
  expect(ui.hits.find((h) => h.id === "ground-pickup-g")?.label).toMatch(
    /, Legendary: pick up$/,
  );
});

test("the item card names the rarity, and leaves no gap for a common item", () => {
  const texts = (id: string) => {
    const { ui } = kitFixture(900, 600);
    const seen: string[] = [];
    const fill = ui.ctx.fillText.bind(ui.ctx);
    ui.ctx.fillText = ((text: string, x: number, y: number) => {
      seen.push(text);
      fill(text, x, y);
    }) as typeof ui.ctx.fillText;
    const card = itemCard(ui, inventoryDefinition(id), 344, { icon: () => {} });
    card.draw({ x: 0, y: 0, w: 344, h: card.height });
    return seen;
  };
  expect(texts(HELMET)).toContain("Legendary");
  expect(texts("alloy-sheet")).not.toContain("Common");
});
