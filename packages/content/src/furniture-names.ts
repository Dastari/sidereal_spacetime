/**
 * What a piece of furniture is called, for everybody: the tooltip, the inspect card, the window of
 * what is kept in it, the ship builder and the server. The name says what sort of thing it is and
 * comes from the design of the piece alone, so one thing never has two names.
 */
import { CABIN_FURNITURE } from "./cabin-furniture";
import { ROOM_PROPS } from "./ship-furniture";

const NAMES: ReadonlyMap<string, string> = new Map([
  ...ROOM_PROPS.map(({ id, name }) => [id, name] as const),
  ...CABIN_FURNITURE.map(({ id, name }) => [id, name] as const),
  ...Object.entries({
    // The place for a canister at a tank is called like the tank.
    "extinguisher-holder": "Fire extinguisher",
    "fuel-tank.canister": "Fuel tank",
    "quantum-tank.canister": "Quantum fuel tank",
    "cargo.fluid.medium": "Fluid canister",
    "cargo.standard.medium": "Storage crate",
    "pale-studless.kitchen.standard": "Kitchen cupboard",
    "shipyard.equipment.bridge-bank": "Bridge screens",
    "shipyard.equipment.command-console": "Command console",
    "shipyard.equipment.crew-bunk": "Crew bunk",
    "shipyard.equipment.hydroponics": "Grow tray",
    // Some rooms have the straight one.
    "shipyard.equipment.lounge-sofa": "Lounge sofa",
    "shipyard.equipment.pilot-seat": "Pilot chair",
    "shipyard.equipment.reactor": "Reactor",
    "shipyard.equipment.wall-locker": "Gear locker",
    // The furniture of the first Wayfarer, by its model.
    "prop.props_bridge.cockpit_side_panel": "Cockpit side panel",
    "prop.props_bridge.floor_hatch": "Floor hatch",
    "prop.props_bridge.pilot_chair": "Pilot chair",
    "prop.props_bridge.screen_box": "Screen console",
    "prop.props_bridge.wall_console": "Wall console",
    "prop.props_bridge.wall_console_low": "Low wall console",
    "prop.props_bridge.wall_light_cyan_v": "Wall light",
    "prop.props_lounge.coffee_table": "Lounge table",
    "prop.props_lounge.fridge_cabinet": "Drinks cabinet",
    "prop.props_lounge.plant_tall": "Tall plant",
    "prop.props_lounge.poster_goodcrew": "Crew poster",
    "prop.props_lounge.shelf_unit": "Shelf unit",
    "prop.props_lounge.sofa_l": "Corner sofa",
    "prop.props_lounge.wall_screen_tall": "Tall wall screen",
    "prop.props_quarters.cyan_wall_strip": "Wall light",
    "prop.props_quarters.desk_set": "Writing desk",
    "prop.props_quarters.poster_planet": "Planet poster",
    "prop.props_quarters.side_table_plant": "Bedside table",
    "prop.props_quarters.wall_screen_small": "Small wall screen",
    "prop.props_walls.walls_hall_lampcol": "Lamp column",
    "prop.props_walls.walls_hall_mid": "Wall panel",
    "prop.props_walls.walls_hall_post": "Wall post",
    "prop.props_walls.walls_hall_screenbay": "Wall screens",
    "prop.props_walls.walls_lounge_alcove": "Wall alcove",
    "prop.props_walls.walls_qa_duct": "Air duct",
    "prop.props_walls.walls_qa_terminal": "Wall terminal",
    "prop.props_walls.walls_qb_column": "Wall column",
    "prop.props_walls.walls_qb_glyph": "Wall panel",
    "prop.props_walls.walls_qb_head": "Bed panel",
    "prop.props_workrooms.bench_case": "Tool case",
    "prop.props_workrooms.blue_case_trolley": "Case trolley",
    "prop.props_workrooms.cabinet_dark": "Tall cabinet",
    "prop.props_workrooms.canister_red": "Fluid canister",
    "prop.props_workrooms.cargo_rack": "Cargo rack",
    "prop.props_workrooms.fabricator": "Fabricator shell",
    "prop.props_workrooms.galley_floor_unit": "Kitchen cupboard",
    "prop.props_workrooms.grow_hood": "Grow tray",
    "prop.props_workrooms.jerry_can": "Fuel can",
    "prop.props_workrooms.machine_small": "Small machine",
    "prop.props_workrooms.machine_yellow": "Workshop machine",
    "prop.props_workrooms.planter_row": "Planter row",
    "prop.props_workrooms.robot_box": "Robot box",
    "prop.props_workrooms.toolbox_tray": "Toolbox tray",
    "prop.props_workrooms.utility_console": "Utility terminal",
    "prop.props_workrooms.utility_twin": "Twin utility terminal",
    "prop.props_workrooms.wall_hatch_orange": "Wall hatch",
    "prop.props_workrooms.wall_lamp_amber": "Wall lamp",
    "prop.props_workrooms.wall_shelf_screen": "Wall shelf",
    "prop.props_workrooms.wall_strip_amber": "Wall light",
    "prop.props_workrooms.workbench": "Workbench",
  }),
]);

/** Undefined for a design nobody has named: a test keeps such a piece out of every ship. */
export const knownFurnitureName = (design: string) =>
  NAMES.get(design) ??
  // Walls inside the first Wayfarer, by their length and by their colour.
  (design.startsWith("int.halfwall.")
    ? "Half wall"
    : design.startsWith("int.post.")
      ? "Wall post"
      : undefined);
export const furnitureName = (design: string | null | undefined) =>
  (design && knownFurnitureName(design)) || "Furniture";

/** Names the server gave to storage by itself, in this or an older release. */
const ISSUED = new Set([
  "Cargo crate",
  "Storage",
  "Storage crate",
  "Storage locker",
  "Wall locker",
]);
/** The name of what is kept in a piece: the piece's own, unless somebody chose another one. */
export const storageName = (design: string | undefined, stored: string) =>
  // What the server called it up to release 44.
  stored === "EVA suit locker"
    ? "Suit locker"
    : design && ISSUED.has(stored)
      ? furnitureName(design)
      : stored;
