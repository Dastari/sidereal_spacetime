import { expect, test, vi } from "vitest";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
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

const HELMET = "wardrobe-legend-longwatch-helmet";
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

test("every arsenal piece has the rarity of its own quality", () => {
  for (const [part, { quality }] of Object.entries(ARSENAL_PARTS))
    expect([part, itemRarity("wardrobe-" + part.replaceAll(".", "-"))]).toEqual(
      [part, quality === "superior" ? "epic" : quality],
    );
  // The older crew wardrobe has no quality, so it claims none.
  const arsenal = new Set(
    Object.keys(ARSENAL_PARTS).map((p) => "wardrobe-" + p.replaceAll(".", "-")),
  );
  for (const { id } of INVENTORY_DEFINITIONS)
    if (id.startsWith("wardrobe-") && !arsenal.has(id))
      expect([id, itemRarity(id)]).toEqual([id, "common"]);
  // A Unique gun is always epic.
  expect(itemRarity("legend-br71-treeline")).toBe("epic");
  expect(itemRarity("alloy-sheet")).toBe("common");
  expect(rarityLabel("alloy-sheet", ", ")).toBe("");
  expect(rarityLabel(HELMET, ", ")).toBe(", Legendary");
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
