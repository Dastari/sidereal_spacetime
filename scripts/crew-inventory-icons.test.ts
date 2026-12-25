import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { ARSENAL_CATALOGUES } from "@sidereal/content/crew-arsenal";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { gunIconUrl, gunItem } from "@sidereal/content/gun-items";
import itemIcons from "../packages/content/src/item-icons.catalog.json";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import {
  FIRST_GEAR_ICONS,
  GEAR_ICON_SHEETS,
} from "../packages/canvas-ui/src/gear-icon-sheets";
import { STARTER_EQUIPMENT } from "@sidereal/content/definition-references";
import {
  gearPicture,
  inventoryIconUrl,
} from "../packages/canvas-ui/src/inventory";
import { schemeColours } from "../packages/render/src/crew/appearance";
import { wornItemPalette } from "../packages/render/src/crew/worn-item-view";
import { groundItemMeshUrl } from "../packages/render/src/ground-items";
import firstPictures from "../packages/canvas-ui/src/first-item-pictures.json";
import { firstItemPictures } from "./first-item-pictures";
import {
  gearIconPlan,
  gearIconSource,
} from "./art_library/crew-inventory-icon-source";
import { every } from "@sidereal/content/test-every";

const REBUILD = "run: node scripts/art_library/crew-inventory-icons.mjs";
const runtime = (url: string) =>
  new URL("../assets/runtime" + url.slice("/assets".length), import.meta.url);

it("draws every gear icon from the model that is worn today, in every catalogue", () =>
  every(
    [undefined, ...ARSENAL_CATALOGUES.map((c) => c.revision)],
    async (revision) => {
      const icons = GEAR_ICON_SHEETS.find((s) => s.catalogue === revision)!;
      const rebuild = REBUILD + (revision ? ` --catalogue ${revision}` : "");
      expect(icons.cells, rebuild).toEqual(gearIconPlan(revision).cells);
      const source = await gearIconSource(
        async (url) => readFile(runtime(decodeURIComponent(url))),
        revision,
      );
      expect(icons.source, rebuild).toBe(source);
    },
  ));

it("has a small sheet for what a new character wears, cut from the big one of today", () => {
  const [crew] = GEAR_ICON_SHEETS;
  expect(
    [Object.keys(FIRST_GEAR_ICONS.cells), FIRST_GEAR_ICONS.source],
    "run: python3 scripts/build_first_gear_icons.py",
  ).toEqual([
    STARTER_EQUIPMENT.map((e) => e.definitionId),
    `${crew.url} ${crew.maskUrl}`,
  ]);
});

it("gives every item a rendered picture of the model that is worn, held and dropped", () => {
  const plans = new Map(
    [undefined, ...ARSENAL_CATALOGUES.map((c) => c.revision)].map(
      (revision) => [revision, gearIconPlan(revision)],
    ),
  );
  const wrong: string[] = [];
  const fault = (id: string, what: string) => wrong.push(`${id}: ${what}`);
  for (const d of INVENTORY_DEFINITIONS) {
    const model = itemModel(d),
      worn = wornModel(d),
      gun = gunItem(d.id),
      sheet = gearPicture(d)?.sheet,
      url = inventoryIconUrl(d);
    // Worn pieces of a sheet: the tests above tie the sheet to these models.
    if (sheet) {
      const plan = plans.get(sheet.catalogue)!,
        row = plan.rows[plan.cells[d.id]];
      if (row?.part !== worn?.part) fault(d.id, "picture of another worn part");
    }
    // Baked from the model file, which `item-models.test.ts` checks by checksum.
    else if (model?.icon) {
      if (url !== model.icon) fault(d.id, "does not use its baked picture");
    } else if (gun) {
      if (url !== gunIconUrl(gun)) fault(d.id, "picture of another gun");
      if (!model?.near.startsWith(`/assets/crew/${gun.art}/`))
        fault(d.id, "picture and model are of different sets");
    } else fault(d.id, "has no picture of its own model");
    if (!sheet && !existsSync(runtime(url.split("?")[0])))
      fault(d.id, "missing " + url);
    const dropped = groundItemMeshUrl(d)!;
    if (dropped !== (worn ? worn.url : model?.far))
      fault(d.id, "lies on the floor as another model");
    if (!existsSync(runtime(decodeURIComponent(dropped))))
      fault(d.id, "missing " + dropped);
    if (worn && model && model.near !== worn.url)
      fault(d.id, "is pictured as another model than the one worn");
  }
  expect(wrong).toEqual([]);
});

it("keeps the first picture files, which older saves name, at the picture of today", () => {
  const today = firstItemPictures();
  expect(
    firstPictures,
    "run: python3 scripts/build_first_item_pictures.py",
  ).toEqual(today);
  expect(Object.keys(today)).toHaveLength(126);
  for (const file of Object.keys(today))
    expect(existsSync(runtime(`/assets/${file}`)), file).toBe(true);
});

it("shows the backpack of a new character in the colours of the suit they start with", () => {
  const { suit } = schemeColours({});
  const pack = INVENTORY_DEFINITIONS.find((d) => d.id === "field-pack")!;
  expect(wornItemPalette(pack, wornModel(pack)!).suit_primary).toBe(suit);
  expect(
    itemIcons.items["item.field_pack"].suit,
    "run: python3 scripts/build_item_icons.py field_pack",
  ).toBe(suit);
  // Any other pack is known by its own colours.
  const other = INVENTORY_DEFINITIONS.find(
    (d) => d.id === "wardrobe-armor-back-strider-rare",
  )!;
  expect(wornItemPalette(other, wornModel(other)!).suit_primary).not.toBe(suit);
  // Whoever looks at a dropped one sees it in their own suit colours, if they chose any.
  const palette = (d: typeof pack) =>
    wornItemPalette(d, wornModel(d)!, { suit: "#f2f4f8" }).suit_primary;
  expect(palette(pack)).toBe("#f2f4f8");
  expect(palette(other)).toBe(
    wornItemPalette(other, wornModel(other)!).suit_primary,
  );
  // On a character, the sheet's colour mask follows the wearer.
  expect(gearPicture(pack)).toBeUndefined();
  expect(gearPicture(pack, true)?.sheet.maskUrl).toBeDefined();
});
