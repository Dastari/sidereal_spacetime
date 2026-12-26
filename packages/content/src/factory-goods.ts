/** Goods that machines on the server take in and make (#565), as ordinary items
 * in the hand, in a crate and on a belt. One kilogram each, as in the recipes. */
import type { InventoryDefinition } from "./inventory";
import { isGoodOpen } from "./technology";

/** One batch of ore, and what still fits into the field pack of a new player,
 * which holds 24 kg. */
const STACK = 10;
const goods = (
  id: string,
  name: string,
  role: string,
  /** The first goods have a picture of their own; later ones show their model. */
  drawn = true,
): InventoryDefinition =>
  Object.freeze({
    id,
    name,
    width: 1,
    height: 1,
    massKg: 1,
    assetId: id,
    // Rendered by scripts/art_library/industry/part_icons.py.
    ...(drawn && { iconUrl: `/assets/equipment/parts-r001/icons/${id}.png` }),
    role,
    maxStack: STACK,
  });
export const FACTORY_GOODS_DEFINITIONS: readonly InventoryDefinition[] =
  Object.freeze([
    goods("iron-ore", "Iron ore", "Smelted into iron ingots"),
    goods("iron-ingot", "Iron ingot", "Metal for parts"),
    goods("copper-ore", "Copper ore", "Smelted into copper cathodes"),
    goods("copper-cathode", "Copper cathode", "Pure copper for wiring"),
    goods("nickel-ore", "Nickel ore", "Smelted into nickel ingots"),
    goods("nickel-ingot", "Nickel ingot", "Metal for tough alloys"),
    goods(
      "silica",
      "Silica",
      "Smelted into glass panes and silicon wafers",
      false,
    ),
    goods(
      "carbonaceous-rock",
      "Carbonaceous rock",
      "Refined into plastics feedstock or smelted into carbon powder",
      false,
    ),
    goods(
      "plastics-feedstock",
      "Plastics feedstock",
      "Turned into polymer resin in a polymer plant",
      false,
    ),
    goods(
      "carbon-powder",
      "Carbon powder",
      "Mixed with polymer resin for reinforced polymer and cells",
      false,
    ),
    // What is shot off ships (#422), and what a recycler makes of unwanted things.
    goods("raw-scrap", "Scrap metal", "Sorted for metal in a recycler", false),
    goods("glass", "Glass panes", "For windows and lenses", false),
    goods("polymer-resin", "Polymer resin", "For paint and plastics", false),
    goods(
      "reinforced-polymer",
      "Reinforced polymer",
      "Fabricated into pressure seals",
      false,
    ),
    goods(
      "water-ice",
      "Water ice",
      "Refined into distilled water and quantum fuel",
      false,
    ),
    goods(
      "phase-quartz",
      "Uncut drive crystal",
      "Cut into drive crystals for jump drives and quantum fuel",
      false,
    ),
    goods(
      "phase-quartz-lattice",
      "Cut drive crystal",
      isGoodOpen("charged-crystal")
        ? "Crystal core for jump drives and quantum fuel. Takes up a charge on the cargo grid of a ship in the heart of a plasma storm"
        : "Crystal core for jump drives and quantum fuel",
      false,
    ),
    goods(
      "pressure-vessel",
      "Pressure vessel",
      "Holds fuel, gas and reactor coolant",
      false,
    ),
    // With alloy sheet, pressure seals and glass, what ships are built from (#1045).
    goods("metal-frame", "Metal frame", "Holds hulls and walls up", false),
    goods("wire", "Wiring", "For doors, guns and machines", false),
    goods("hull-paint", "Hull paint", "For the outside of ships", false),
    // For the jump drive (#1203).
    goods("coil", "Coil", "For jump drives", false),
    goods("heat-exchanger", "Heat exchanger", "Cools jump drives", false),
    // Without it no drone, armour or clothes from raw goods (#422).
    goods("armor-liner", "Armour lining", "For drones and armour", false),
    // The parts inside a drone, a gun, a console and a reactor: until now only numbers in their recipes.
    goods("silicon-wafer", "Silicon wafer", "For logic boards", false),
    goods("logic-board", "Logic board", "For drones and consoles", false),
    goods("optics", "Optics", "For drones, scanners and lasers", false),
    goods("nozzle", "Nozzle", "For weld heads and engines", false),
    goods("servo", "Servo", "For tools, guns and doors", false),
    goods("barrel", "Barrel", "For guns", false),
    goods("cartridge", "Cartridge", "For ammunition", false),
    // For ship parts of technology 4 and 5 (`technology.ts`), with the looks of goods like them.
    ...[
      goods("titanium-ore", "Titanium ore", "Smelted into titanium", false),
      {
        ...goods(
          "titanium-sponge",
          "Titanium",
          "Light metal for ship parts of high technology",
          false,
        ),
        assetId: "nickel-ingot",
      },
      {
        ...goods(
          "charged-crystal",
          "Charged drive crystal",
          "For ship parts of the highest technology",
          false,
        ),
        assetId: "phase-quartz-lattice",
      },
    ].filter(({ id }) => isGoodOpen(id)),
    goods("uraninite", "Uraninite", "Refined into reactor fuel", false),
    goods("enriched-uranium", "Enriched uranium", "For reactors", false),
    // What people live on, out of ice (#1437).
    goods(
      "distilled-water",
      "Distilled water",
      "For plants, food, medicine and oxygen",
      false,
    ),
    goods("greens", "Greens", "For food, drinks and medical gel", false),
    goods("med-gel", "Medical gel", "For medkits", false),
    goods("liquid-oxygen", "Liquid oxygen", "Fills the tank of a suit", false),
    goods("liquid-hydrogen", "Liquid hydrogen", "Fuel for missiles", false),
  ]);
/** What the hull, walls and floors of every ship are built from (#1045), the most used first. Two of
 * them are parts of the patch kit as well and stand with the repair stock in `inventory.ts`. */
export const SHIP_GOODS = [
  "alloy-sheet",
  "metal-frame",
  "pressure-seal",
  "wire",
  "hull-paint",
  "glass",
] as const;
export const isShipGoods = (id: string) =>
  (SHIP_GOODS as readonly string[]).includes(id);
export const FACTORY_GOODS_IDS: readonly string[] = Object.freeze(
  FACTORY_GOODS_DEFINITIONS.map(({ id }) => id),
);
