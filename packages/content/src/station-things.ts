/**
 * What the player reads about the things on a station (#727): a name, a word for
 * what sort of thing it is and one or two short sentences. Everybody may read
 * all of it, so nothing here tells what is inside a thing, who used it or how it
 * is guarded. A place that hides something has the words of any other such
 * place.
 */
import type { StationFurnish, StationFurnishRow } from "./station-furnish";

export interface StationThingText {
  name: string;
  sort: string;
  about: string;
}
type Row = readonly [name: string, sort: string, about: string];
const read = <K extends string>(rows: Record<K, Row>) =>
  new Map<string, StationThingText>(
    Object.entries<Row>(rows).map(([kind, [name, sort, about]]) => [
      kind,
      { name, sort, about },
    ]),
  );

const rowsOf = <const K extends string>(kinds: readonly K[], row: Row) =>
  Object.fromEntries(kinds.map((kind) => [kind, row])) as Record<K, Row>;
/** The parts of a gantry read as one thing. */
const GANTRY = {
  ...rowsOf(
    [
      "gantry.edge.1",
      "gantry.edge.2",
      "gantry.edge.4",
      "gantry.sill.1",
      "gantry.sill.2",
      "gantry.sill.4",
      "gantry.grate.1",
      "gantry.grate.2",
      "gantry.grate.4",
      "gantry.plate",
      "gantry.post",
      "gantry.leg.15",
      "gantry.leg.30",
      "gantry.bracket.1",
      "gantry.bracket.2",
    ],
    [
      "Gantry",
      "Walkway",
      "A walkway above the machines. The stairs and ladders lead up to it.",
    ],
  ),
  ...rowsOf(
    [
      "gantry.stair.15",
      "gantry.stair.30",
      "gantry.steep.15",
      "gantry.steep.30",
    ],
    ["Gantry stair", "Walkway", "Steps up to the walkway above the machines."],
  ),
  "gantry.ladder.30": [
    "Caged ladder",
    "Walkway",
    "The short way up to the gantry. The cage keeps you on it.",
  ],
  "gantry.cabin": [
    "Control cabin",
    "Walkway",
    "From here one sees the whole hall and what the cranes carry.",
  ],
} satisfies Record<string, Row>;
const CRANE = {
  ...rowsOf(
    [
      "crane.runway.1",
      "crane.runway.4",
      "crane.pillar",
      "crane.truck",
      "crane.girder.1",
      "crane.trolley",
      "crane.grab",
      "crane.rope",
    ],
    [
      "Bridge crane",
      "Crane",
      "Carries loads between the crates below it. It stops while somebody stands under the load.",
    ],
  ),
  ...rowsOf(
    ["crane.jib.mast", "crane.jib.arm", "crane.jib.trolley"],
    ["Jib crane", "Crane", "A small crane that turns round its column."],
  ),
  ...rowsOf(
    ["crane.portal", "crane.track.2"],
    [
      "Dock crane",
      "Crane",
      "Runs along the berth on two rails and reaches over the ship.",
    ],
  ),
  ...rowsOf(
    [
      "crane.arm.foot",
      "crane.arm.turn",
      "crane.arm.lower",
      "crane.arm.upper",
      "crane.arm.hand",
    ],
    ["Robot arm", "Crane", "Puts things on the belt and takes them off."],
  ),
  "crane.desk": [
    "Crane desk",
    "Crane",
    "Turns the crane on and off and says what it carries where.",
  ],
} satisfies Record<string, Row>;

const COUNTER: Row = [
  "Counter",
  "Counter",
  "People are served here. Step up to it and somebody will help you.",
];
const TILL: Row = [
  "Shop counter",
  "Counter",
  "Pay here for what you take from the shelves.",
];
const BAR: Row = [
  "Bar counter",
  "Counter",
  "Food and drink go over this counter all day.",
];
const RUG: Row = ["Carpet", "Furnishing", "Soft underfoot, and quieter."];
const GUARD: Row = [
  "Guard rail",
  "Safety",
  "Keeps people away from the edge and out of the machines.",
];
const PIPE: Row = [
  "Pipe",
  "Pipes and tanks",
  "Carries water, air or coolant from one end of the station to the other.",
];
const LOW_COVER: Row = [
  "Low cover",
  "Cover",
  "Chest high. It stops shots, and you can shoot over it.",
];
const HIGH_COVER: Row = [
  "High cover",
  "Cover",
  "Taller than you. Nothing gets over it, not even you.",
];
const GLASS_COVER: Row = [
  "Glass cover",
  "Cover",
  "Stops shots like steel does, and lets everybody see you hide.",
];

/** By kind of piece in the furniture list of a station. */
const PIECES = read({
  "arm.loader": [
    "Loader arm",
    "Machine",
    "Lifts crates with a magnet head. Stay clear while its lamp turns.",
  ],
  "bar.back.2": [
    "Back bar",
    "Bar",
    "Two lit boards of bottles, the good ones on top.",
  ],
  "bar.case.1": [
    "Food case",
    "Bar",
    "Four trays behind glass, kept warm or cold as they should be.",
  ],
  "bar.end.l": BAR,
  "bar.end.r": BAR,
  "bar.mid.1": BAR,
  "bar.mid.2": BAR,
  "bar.taps": ["Taps", "Bar", "Three taps. The middle one is only water."],
  barrel: ["Barrel", "Freight", "A steel barrel with a tight lid."],
  "barrel.4": [
    "Barrels",
    "Freight",
    "Four barrels strapped to a pallet, ready to move.",
  ],
  "bed.medical": [
    "Sick bed",
    "Medical",
    "Raised head, side rails and a soft light underneath.",
  ],
  "belt.queue.2": [
    "Queue belt",
    "Furnishing",
    "Shows where the queue goes. Most people follow it.",
  ],
  "bench.2": ["Bench", "Seat", "A padded bench without a back."],
  "bench.work.3": [
    "Workbench",
    "Workshop",
    "A tool wall, a vice and a good lamp.",
  ],
  "bin.sort": [
    "Waste bin",
    "Furnishing",
    "Two flaps: one for what can be used again, one for the rest.",
  ],
  "booth.guard": [
    "Guard booth",
    "Security",
    "Glass on all sides, so the guard sees you and you see the guard.",
  ],
  "booth.seat": [
    "Booth bench",
    "Seat",
    "A padded bench for two with a high back.",
  ],
  "bunk.open.2": [
    "Bunk bed",
    "Bed",
    "Two made beds, one above the other, and drawers for what you carry.",
  ],
  "bunk.pod.2": [
    "Sleeping pods",
    "Bed",
    "Two pods, one above the other, with a warm light and a ladder.",
  ],
  "cabinet.medical": [
    "Medicine cabinet",
    "Medical",
    "Glass doors and lit shelves. Only for the staff.",
  ],
  "cabinet.power": [
    "Power cabinet",
    "Power",
    "Shares out the power for the rooms around it. Not a place for wet hands.",
  ],
  "cage.2": [
    "Customs cage",
    "Security",
    "Wire on all sides. Goods wait here until customs lets them go.",
  ],
  "cart.tool": ["Tool cart", "Workshop", "Five drawers of tools on wheels."],
  "case.wall": [
    "Wall case",
    "Display",
    "A lit glass case that keeps one good piece upright.",
  ],
  "cell.front.3": [
    "Cell",
    "Security",
    "Steel bars and a sliding gate. Best seen from this side.",
  ],
  "chair.cafe": ["Chair", "Seat", "A moulded chair on steel legs."],
  "chair.desk": [
    "Office chair",
    "Seat",
    "Black padding, steel arms, and it turns.",
  ],
  "chart.orbit": [
    "Orbit chart",
    "Screen",
    "A large screen on the wall: the planets of this system on their rings.",
  ],
  "console.desk.2": [
    "Control desk",
    "Control",
    "Keys, two screens and somebody's cold coffee.",
  ],
  "console.drone": [
    "Drone console",
    "Arena",
    "Sends out training drones and calls them back.",
  ],
  "console.end": [
    "Control desk",
    "Control",
    "The end of a row of control desks.",
  ],
  "cover.glass.1": GLASS_COVER,
  "cover.glass.2": GLASS_COVER,
  "cover.metal.1": LOW_COVER,
  "cover.metal.2": HIGH_COVER,
  "cover.thick.1": LOW_COVER,
  "cover.thick.2": HIGH_COVER,
  "crate.l": ["Long crate", "Freight", "As long as two crates. Takes two."],
  "crate.m": ["Crate", "Freight", "A plain freight crate with a clamp lid."],
  "crate.medical": [
    "Medical crate",
    "Freight",
    "Marked in mint green, so it is found quickly.",
  ],
  "crate.s": ["Small case", "Freight", "Small enough for one person to carry."],
  "crate.stack.a": [
    "Stack of crates",
    "Freight",
    "Crates and cases, stacked and strapped.",
  ],
  "crate.stack.b": [
    "Stack of crates",
    "Freight",
    "Crates and cases, stacked and strapped.",
  ],
  "crate.stack.c": [
    "Stack of crates",
    "Freight",
    "A low stack that waits along the wall.",
  ],
  "crate.store": [
    "Store crate",
    "Freight",
    "One of many. The number on it says where it belongs.",
  ],
  "curtain.2": [
    "Curtain",
    "Medical",
    "Gives a patient some peace from the next bed.",
  ],
  "desk.office": [
    "Office desk",
    "Office",
    "Pale top, dark frame and drawers that all lock.",
  ],
  "desk.staff.l": [
    "Official's desk",
    "Office",
    "Papers are looked at here, and stamped when they are right.",
  ],
  "board.main": [
    "Main switchboard",
    "Power",
    "All the power of the station passes through here. Do not lean on it.",
  ],
  "frame.battery": [
    "Battery frame",
    "Power",
    "Holds the battery and its bus bars. Hands off the orange ones.",
  ],
  "hoist.9": [
    "Reactor hoist",
    "Power",
    "Lifts a reactor core out when it needs work.",
  ],
  "plinth.xl": [
    "Reactor base",
    "Power",
    "Cables and coolant run inside it. The chain means: crew of the plant only.",
  ],
  "plinth.xxl": [
    "Large reactor base",
    "Power",
    "Four heat exchangers and two sets of cables. The chain means: crew of the plant only.",
  ],
  "rack.end.e": [
    "Pipe rack",
    "Pipes and tanks",
    "Power, coolant and fuel between the reactors and the wall.",
  ],
  "rack.end.w": [
    "Pipe rack",
    "Pipes and tanks",
    "Power, coolant and fuel between the reactors and the wall.",
  ],
  "rack.pipe.6": [
    "Pipe rack",
    "Pipes and tanks",
    "Power, coolant and fuel between the reactors and the wall.",
  ],
  "rack.post": [
    "Pipe rack",
    "Pipes and tanks",
    "Power, coolant and fuel between the reactors and the wall.",
  ],
  "riser.cool.xl": [
    "Coolant line",
    "Pipes and tanks",
    "Blue is always coolant. This one is warm.",
  ],
  "riser.cool.xxl": [
    "Coolant line",
    "Pipes and tanks",
    "Blue is always coolant. This one is warm.",
  ],
  "riser.fuel.xl": [
    "Fuel line",
    "Pipes and tanks",
    "Fuel for a reactor. No open flames.",
  ],
  "riser.fuel.xxl": [
    "Fuel line",
    "Pipes and tanks",
    "Fuel for a reactor. No open flames.",
  ],
  "riser.power.xl": [
    "Power lines",
    "Power",
    "Three thick cables from a reactor to the rack.",
  ],
  "riser.power.xxl": [
    "Power lines",
    "Power",
    "Three thick cables from a reactor to the rack.",
  ],
  "riser.pump": [
    "Coolant line",
    "Pipes and tanks",
    "Blue is always coolant. This one is warm.",
  ],
  "riser.tank": [
    "Fuel line",
    "Pipes and tanks",
    "Fuel for a reactor. No open flames.",
  ],
  "tray.cable.2": [
    "Cable tray",
    "Power",
    "From the batteries to the switchboard. One steps over it.",
  ],
  "walkway.5": [
    "Walkway",
    "Walkway",
    "For the crew that looks after the reactors. One walks below it.",
  ],
  "drum.cable": [
    "Cable drum",
    "Workshop",
    "Heavy cable on a drum, enough to cross a hangar.",
  ],
  // On the boards of a shelf, which is what gets selected.
  "fill.books": ["Books and files", "Goods", "Everything on paper."],
  "fill.bottles": ["Bottles", "Goods", "Bottles, glasses and jars."],
  "fill.boxes": ["Boxes", "Goods", "Grey store boxes and small cases."],
  "fill.clothes": ["Folded clothes", "Goods", "Work clothes in all sizes."],
  "fill.coils": [
    "Coils and cable",
    "Goods",
    "Copper windings, cable reels and a hose.",
  ],
  "fill.drink": ["Drinks", "Goods", "Bottles and cans."],
  "fill.food": ["Food", "Goods", "Packets, cans and jars."],
  "fill.fuses": [
    "Fuses and tool cases",
    "Goods",
    "Fuses, power cells and tools in their cases.",
  ],
  "fill.mixed": ["Groceries", "Goods", "A little of everything."],
  "fill.pumps": [
    "Pumps and motors",
    "Goods",
    "Pump heads, filters, a small motor and a meter.",
  ],
  "fill.tubes": [
    "Pipes and tubes",
    "Goods",
    "Pipes, seals, glass tubes and a valve.",
  ],
  "frame.target": [
    "Target",
    "Shooting range",
    "A board with rings on a steel stand. Aim for the middle.",
  ],
  "engine.stand.3": [
    "Engine on a stand",
    "Ship part",
    "An engine out of its ship, open at the side so that somebody can get at it.",
  ],
  "frame.wall.3": [
    "Panel frame",
    "Workshop",
    "Holds a wall or hull panel upright while somebody works on it, or shoots at it.",
  ],
  "fridge.1": ["Cool store", "Kitchen", "Keeps food cold. Close the door."],
  "gantry.4": [
    "Walkway",
    "Walkway",
    "A raised walkway for the crew that looks after the tanks.",
  ],
  "gantry.stair": [
    "Walkway stair",
    "Walkway",
    "Steel steps up to the raised walkway.",
  ],
  ...GANTRY,
  ...CRANE,
  "gate.scan.wide": [
    "Walk-through scanner",
    "Security",
    "Looks at everybody who walks through. It only takes a moment.",
  ],
  "good.bar": ["Snack bar", "Food", "Goes into any pocket."],
  "good.bottle": ["Bottle", "Drink", "Somebody left it standing here."],
  "good.bowl": ["Bowl", "Food", "Still a little warm."],
  "good.can": ["Can", "Drink", "A can from the machine."],
  "good.cup": ["Cup", "Drink", "Coffee, most likely."],
  "good.wrap": ["Wrap", "Food", "Lunch for somebody in a hurry."],
  "headwall.medical.2": [
    "Bed wall",
    "Medical",
    "A lamp, air and power for the bed in front of it.",
  ],
  "hero.end.l": COUNTER,
  "hero.end.r": COUNTER,
  "hero.mid.1": COUNTER,
  "hero.mid.2": COUNTER,
  "hopper.4": [
    "Ore hopper",
    "Machine",
    "Ore goes in at the top and comes out below, a little at a time.",
  ],
  island: [
    "Display island",
    "Display",
    "Eight lit bays behind glass. Walk around it.",
  ],
  "kiosk.info": [
    "Station map",
    "Information",
    "Shows where you are and the way to every room.",
  ],
  "kitchen.prep.2": [
    "Prep table",
    "Kitchen",
    "Boards, bowls and very sharp knives.",
  ],
  "kitchen.range.2": [
    "Cooker",
    "Kitchen",
    "Two big pots and a ring for the wok.",
  ],
  "kitchen.run.2": [
    "Small kitchen",
    "Kitchen",
    "A hob, a sink and cupboards. Wash up after yourself.",
  ],
  "kitchen.sink.2": ["Sink", "Kitchen", "Two basins and a tall tap."],
  lifter: [
    "Fork lifter",
    "Machine",
    "Pushed by hand. Lifts what no one could carry.",
  ],
  "locker.row.2": [
    "Lockers",
    "Storage",
    "Four tall crew lockers with a name on each door.",
  ],
  "machine.advanced_alloy_forge": [
    "Press",
    "Machine",
    "Melts metals together into plates that are stronger than each alone.",
  ],
  "machine.biotech_vat": [
    "Plant vat",
    "Machine",
    "Grows greens in water, and medical gel out of greens.",
  ],
  "machine.chemical_refinery": [
    "Refinery",
    "Machine",
    "Turns raw stock into fuel, coolant and plastics.",
  ],
  "machine.composite_fabricator": [
    "Composite fabricator",
    "Machine",
    "Lays fibre and resin into light, strong panels.",
  ],
  "machine.fabricator_sm": [
    "Parts fabricator",
    "Machine",
    "Builds small parts from a plan and the right materials.",
  ],
  "machine.recycler": [
    "Recycler",
    "Machine",
    "Takes old things apart and gives back some of the materials.",
  ],
  "machine.smelter": ["Smelter", "Machine", "Melts ore into metal bars."],
  "monitor.medical": [
    "Bedside monitor",
    "Medical",
    "Watches a heartbeat, and calls when it does not like it.",
  ],
  pallet: ["Pallet", "Freight", "An empty steel pallet with fork slots."],
  "pipe.pump": [
    "Pump",
    "Pipes and tanks",
    "Keeps things moving through the pipes.",
  ],
  "pipe.riser": PIPE,
  "pipe.straight": PIPE,
  "pipe.tee": PIPE,
  "pipe.valve": [
    "Valve",
    "Pipes and tanks",
    "Shuts one pipe off. Please leave it as it is.",
  ],
  "plant.big": [
    "Broadleaf",
    "Plant",
    "Big shiny leaves. Somebody dusts them every week.",
  ],
  "plant.fern": [
    "Fern",
    "Plant",
    "Likes shade and damp air. The air plant sees to that.",
  ],
  "plant.flowers": [
    "Pink flowers",
    "Plant",
    "Flowers all year, because here it is always spring.",
  ],
  "plant.hang": [
    "Hanging plant",
    "Plant",
    "Grows down instead of up, and is happy with that.",
  ],
  "plant.sword": [
    "Sword plant",
    "Plant",
    "Stiff upright leaves. Very hard to kill, but people have tried.",
  ],
  "planter.box.1": [
    "Planter",
    "Plant",
    "A square planter with a small lamp at its foot.",
  ],
  "planter.box.2": [
    "Planter",
    "Plant",
    "A long planter that divides the room a little.",
  ],
  "planter.round": [
    "Round planter",
    "Plant",
    "A planter with seats around it.",
  ],
  "post.queue": [
    "Queue post",
    "Furnishing",
    "Holds the belt that holds the queue.",
  ],
  "rack.gun": [
    "Weapon rack",
    "Display",
    "Long guns on a lit board, with drawers below.",
  ],
  "rack.news": [
    "News rack",
    "Shop",
    "News from the whole system, some of it from this week.",
  ],
  "rack.paint": [
    "Paint samples",
    "Shop",
    "Hull plates in every colour the dock can spray.",
  ],
  "rack.pallet.3": [
    "Pallet rack",
    "Storage",
    "Three levels of crates. The robots know what is where.",
  ],
  "rail.clothes": ["Clothes rail", "Shop", "Jackets and overalls, in rows."],
  "rail.guard.2": GUARD,
  "rail.target.2": [
    "Target rail",
    "Shooting range",
    "A target rides along it, to and fro.",
  ],
  "range.lane": [
    "Lane divider",
    "Shooting range",
    "Keeps your empty cases out of your neighbour's collar.",
  ],
  "range.table.2": [
    "Firing point",
    "Shooting range",
    "Stand here and point the weapon that way, never this way.",
  ],
  "plate.hull.2": [
    "Hull plate",
    "Ship part",
    "Armour for the outside of a ship, ready to be fitted.",
  ],
  "plate.hull.open.2": [
    "Open hull plate",
    "Ship part",
    "The skin is off. What you see are the ribs and cables behind it.",
  ],
  "hull.section.6": [
    "Hull section",
    "Ship part",
    "A length of hull on its cradles. In the middle the frames are still bare.",
  ],
  "rug.10": RUG,
  "rug.3": RUG,
  "rug.4": RUG,
  "rug.6": RUG,
  "suit.stand.1": [
    "Space suit",
    "Suit room",
    "Checked, filled and ready to step into. It belongs to the station.",
  ],
  "scan.bag": [
    "Bag scanner",
    "Security",
    "Looks into bags without opening them.",
  ],
  "scan.belt.2": ["Roller belt", "Machine", "Trays and crates roll along it."],
  "screen.wall.1": [
    "Wall screen",
    "Screen",
    "Station news, one line at a time.",
  ],
  "screen.wall.2": [
    "Wall screen",
    "Screen",
    "Hangs where everybody who comes in can see it.",
  ],
  "screen.wall.4": [
    "Wall of screens",
    "Screen",
    "A map in the middle and lists at the sides.",
  ],
  "seat.row.3": ["Row of seats", "Seat", "Three padded seats in a row."],
  "seat.row.end": [
    "Row of seats",
    "Seat",
    "The end of a row, with an arm rest.",
  ],
  shelf: ["Shop shelf", "Shop", "Three lit boards of goods."],
  "shelf.gondola": [
    "Floor shelf",
    "Shop",
    "Goods on both sides, and low enough to see over.",
  ],
  "shelf.wide": [
    "Wide shelf",
    "Shop",
    "Broad places for crates and covers of ships.",
  ],
  "shelf.office": [
    "Office shelf",
    "Office",
    "Warm wood and lit boards, for books and files.",
  ],
  "shelf.wall.2": [
    "Wall shelf",
    "Furnishing",
    "Two wooden boards with books, a plant and a lamp.",
  ],
  "shower.1": ["Shower", "Washroom", "Hot water. Three minutes each."],
  "slats.2": ["Wood panel", "Furnishing", "Real wood, or very nearly."],
  "stand.armour": [
    "Suit stand",
    "Display",
    "Holds a whole suit of armour, with a light on it.",
  ],
  "stand.part.2": ["Part stand", "Display", "Shows one ship part, well lit."],
  "stand.part.4": [
    "Large part stand",
    "Display",
    "Shows a big ship part. Walk around it.",
  ],
  "stand.show.1": [
    "Low part stand",
    "Display",
    "One ship part at its real size.",
  ],
  "stand.show.2": [
    "Low part stand",
    "Display",
    "Two ship parts at their real size.",
  ],
  "stand.show.4": [
    "Low part stand",
    "Display",
    "Four ship parts at their real size.",
  ],
  "stand.show.big": [
    "Showroom plate",
    "Display",
    "A big ship part at its real size. Walk around it.",
  ],
  "stand.show.long": [
    "Showroom plate",
    "Display",
    "A drive or a ship gun at its real size. Walk around it.",
  ],
  "stand.show.pair": [
    "Low part stand",
    "Display",
    "Two broad ship parts at their real size.",
  ],
  "stand.plinth": ["Plinth", "Display", "A lit plinth for one special piece."],
  "stool.bar": ["Bar stool", "Seat", "High enough to lean on the bar."],
  "stool.medical": ["Stool", "Medical", "A round stool on wheels."],
  "table.cafe": ["Table", "Table", "A small table with cut corners."],
  "table.council": [
    "Council table",
    "Table",
    "Ten seats, one light line, long meetings.",
  ],
  "table.long": ["Long table", "Table", "Room for a whole crew."],
  "table.low": ["Low table", "Table", "For cups, and for feet."],
  "tank.2": [
    "Tank",
    "Pipes and tanks",
    "Two metres wide. Holds water, air or coolant.",
  ],
  "tank.4": [
    "Large tank",
    "Pipes and tanks",
    "Four metres wide. Holds enough for a whole district.",
  ],
  "till.end.l": TILL,
  "till.end.r": TILL,
  "till.mid.1": TILL,
  "till.mid.2": TILL,
  "top.lamp": ["Desk lamp", "Office", "A warm light for late work."],
  "top.monitor": ["Desk screen", "Screen", "Somebody is logged in."],
  "top.mug": ["Mug", "Office", "Not yours."],
  "top.tablet": ["Tablet and papers", "Office", "Notes from the last meeting."],
  "meal.stew": [
    "Stew and bread",
    "Meal",
    "Still steaming. It belongs to somebody.",
  ],
  "meal.plate": ["Dumplings and greens", "Meal", "Today's plate."],
  "meal.eaten": ["Empty tray", "Meal", "The trays go back to the counter."],
  "place.set": ["Laid place", "Table", "Free. Sit down."],
  "top.plant": [
    "Table plant",
    "Plant",
    "Water it on the first day of the week.",
  ],
  "top.caddy": ["Sauces and napkins", "Table", "The red one is hot."],
  "top.carafe": ["Carafe and glasses", "Table", "Water. Nothing else."],
  "top.terminal": ["Till", "Shop", "Takes credits, never cash."],
  "top.trays": ["Paper trays", "Office", "In, out, and never."],
  "tray.bag": ["Scanner tray", "Security", "For what is in your pockets."],
  "tree.broad": [
    "Atrium tree",
    "Plant",
    "Older than the station. It came here as a seed.",
  ],
  "tree.small": ["Small tree", "Plant", "A young tree with room to grow."],
  trolley: ["Hand trolley", "Freight", "Yellow rails and one bad wheel."],
  "vend.drink": [
    "Drinks machine",
    "Vending machine",
    "Cold drinks at any hour.",
  ],
  "vend.snack": [
    "Snack machine",
    "Vending machine",
    "Something to eat when the kitchens are closed.",
  ],
  "wash.2": ["Wash stand", "Washroom", "Two basins and one long mirror."],
  "bag.case": [
    "Travel case",
    "Luggage",
    "On wheels, with the handle still out. Somebody is in a hurry.",
  ],
  "board.case.2": [
    "Case board",
    "Security",
    "Photos, notes and red threads. Do not lean on it.",
  ],
  "board.own.3": [
    "Empty sign board",
    "Sign",
    "The lamp works, the board is free. It waits for a sign of your own.",
  ],
  "board.pods.2": [
    "Pod board",
    "Information",
    "One lamp for each pod. Green means it is free.",
  ],
  "bunk.cell": [
    "Cell bunk",
    "Bed",
    "Bolted down, with a thin mattress. Nobody books it twice.",
  ],
  "camera.stand": [
    "Camera",
    "Security",
    "Takes one picture from the front and one from the side.",
  ],
  "cart.linen": [
    "Linen cart",
    "Furnishing",
    "Fresh sheets on top, used ones in the bag.",
  ],
  "cell.open.3": ["Cell, open", "Security", "The gate stands open. For now."],
  "cell.side.3": [
    "Cell wall",
    "Security",
    "Solid between the cells, so nobody can plan anything.",
  ],
  "cooler.1": [
    "Water cooler",
    "Furnishing",
    "Cold water for all, and the best place for station news.",
  ],
  "divider.2": [
    "Room divider",
    "Furnishing",
    "Gives a little peace in a big room.",
  ],
  "divider.post": [
    "Divider post",
    "Furnishing",
    "Holds the divider up where it ends or turns.",
  ],
  "fence.gate.2": [
    "Mesh gate",
    "Security",
    "The way into the store. It is locked when nobody is there.",
  ],
  "fence.leaf.1": [
    "Mesh gate",
    "Security",
    "The way into the store. It is locked when nobody is there.",
  ],
  "fence.mesh.2": [
    "Mesh fence",
    "Security",
    "You can look through it, and that is all.",
  ],
  "hooks.2": [
    "Hook rail",
    "Storage",
    "Towels, a coat and a bag that somebody forgot.",
  ],
  "laundry.2": [
    "Washer and dryer",
    "Machine",
    "Washes on the left, dries on the right, eats one sock a week.",
  ],
  "lectern.1": [
    "Lectern",
    "Office",
    "The speaker reads from a small screen. Keep it short.",
  ],
  "mug.wall.1": [
    "Height wall",
    "Security",
    "Lines for the height of those who are brought in. Look ahead.",
  ],
  "rack.duty.2": [
    "Duty rack",
    "Security",
    "Clear shields, helmets and batons, ready for the next shift.",
  ],
  "rack.evidence.2": [
    "Evidence shelf",
    "Security",
    "Boxes with numbers and dates. Every one is signed for.",
  ],
  "rack.luggage.2": [
    "Luggage rack",
    "Storage",
    "Leave the big bags here and keep your papers with you.",
  ],
  "rack.shoes.2": [
    "Shoe rack",
    "Storage",
    "Boots off before you climb in. The next guest thanks you.",
  ],
  "shelf.linen.2": [
    "Linen shelf",
    "Storage",
    "Folded sheets, blankets and towels.",
  ],
  "toilet.stall.1": [
    "Toilet",
    "Furnishing",
    "Free if the lamp at the door is green.",
  ],
  "toilet.steel": [
    "Steel toilet",
    "Security",
    "Steel all over, because everything else gets broken.",
  ],
});

/** By kind of fixture in the plan of a station. */
const FIXTURES = read({
  "kiosk-shop": [
    "Kiosk",
    "Shop",
    "A small shop with its counter on three sides.",
  ],
  "route-map": [
    "Route map",
    "Information",
    "The rooms on this deck and the ways between them.",
  ],
  "berth-board": [
    "Departures board",
    "Information",
    "Which ship is at which berth, and which is coming.",
  ],
  "supply-board": [
    "Supply board",
    "Information",
    "Which supply ships come next, and what they bring.",
  ],
  "drill-panel": [
    "Drill panel",
    "Safety",
    "Starts and ends an evacuation drill. Nothing happens to anybody.",
  ],
  "sign-hanging": ["Sign", "Information", "Shows the way."],
  "work-counter": TILL,
  "work-shelf": ["Shop shelf", "Shop", "Goods for sale from the shop's stock."],
  "work-lift": ["Lift button", "Transport", "Calls the lift to this deck."],
  "work-machine": [
    "Workshop machine",
    "Workshop",
    "Put materials in the input slot and collect the finished goods here.",
  ],
  "map-kiosk": [
    "Station map",
    "Information",
    "Shows where you are and the way to every room.",
  ],
  "drone-pad": [
    "Drone pad",
    "Arena",
    "Drones start from here. Do not stand on it.",
  ],
  "drone-dock": ["Drone dock", "Arena", "Drones rest and charge here."],
  platform: ["Platform", "Arena", "A raised floor with a rail around it."],
  "cover:metal": HIGH_COVER,
  "cover:thick": HIGH_COVER,
  "cover:glass": GLASS_COVER,
  "cover:metal:low": LOW_COVER,
  "cover:thick:low": LOW_COVER,
  "cover:glass:low": GLASS_COVER,
  tree: [
    "Tree ring",
    "Seat",
    "Seats all around the old tree. A good place to meet.",
  ],
  neon: ["Neon sign", "Information", "Bright enough to find from afar."],
  "drone-console": [
    "Drone console",
    "Arena",
    "Sends out training drones and calls them back.",
  ],
  "damage-board": [
    "Damage board",
    "Arena",
    "Shows how hard you hit, and with what.",
  ],
  "scanner-gate": [
    "Scanner gate",
    "Security",
    "Looks at everybody who walks through. It only takes a moment.",
  ],
  "armoury-crate": [
    "Armoury crate",
    "Storage",
    "Equipment for practice. Open it and take what you need.",
  ],
  "power-console": [
    "Power console",
    "Power",
    "Shares out the station's power between its districts.",
  ],
  "equipment:reactor": [
    "Reactor",
    "Power",
    "Makes the power for the whole station.",
  ],
  "equipment:battery": [
    "Battery bank",
    "Power",
    "Keeps the lights on when a reactor stops.",
  ],
  "equipment:fuel-tank": [
    "Fuel tank",
    "Power",
    "Fuel for the reactors. No open flames.",
  ],
  "equipment:coolant-pump": [
    "Coolant pump",
    "Power",
    "Keeps the reactors from getting too hot.",
  ],
  "equipment:shield-generator": [
    "Shield generator",
    "Defence",
    "Holds up a part of the shield around the station.",
  ],
  "equipment:life-support": [
    "Air plant",
    "Life support",
    "Cleans the air you are breathing now.",
  ],
  "equipment:computer-core": [
    "Computer core",
    "Control",
    "Runs doors, lifts, lights and most of the paperwork.",
  ],
});

/** By kind of opening in a wall. */
const DOORS = read({
  cargo: ["Cargo door", "Door", "Wide enough for a loaded lifter."],
  sliding: ["Sliding door", "Door", "Opens when somebody comes near."],
  arch: ["Archway", "Passage", "Always open."],
  joint: ["Passage", "Passage", "Leads to the next part of the station."],
  counter: ["Service hatch", "Counter", "People are served through it."],
  staff: ["Staff door", "Door", "Opens for people who work here."],
  glass: ["Glass door", "Door", "Opens when somebody comes near."],
  window: ["Window", "Window", "Thick glass. It does not open."],
  airlock: [
    "Airlock",
    "Airlock",
    "The way out into space. Put a suit on first.",
  ],
  blast: [
    "Blast door",
    "Door",
    "A very thick door between you and something dangerous.",
  ],
  berth: ["Berth door", "Door", "Leads to the ship that is docked here."],
});

/** By kind of way between decks. */
const LINKS = read({
  stair: ["Stairs", "Way", "Leads to the next deck. Good for the heart."],
  lift: ["Lift", "Way", "Goes from deck to deck. Call it and step in."],
  "goods-lift": [
    "Freight lift",
    "Way",
    "Slow and strong, for people with cargo.",
  ],
  hoist: ["Goods hoist", "Machine", "Lifts crates between decks. Not people."],
});

/** By type of combat drone. */
const DRONES = read({
  scout: [
    "Scout drone",
    "Drone",
    "Small and fast. It comes close and does not stay still.",
  ],
  trooper: [
    "Trooper drone",
    "Drone",
    "The one you meet most. A steady shot at middle distance.",
  ],
  shield: [
    "Shield drone",
    "Drone",
    "Carries a shield in front. Get behind it.",
  ],
  sniper: [
    "Sniper drone",
    "Drone",
    "Shoots from far away. Its thin line shows you where.",
  ],
  brute: ["Brute drone", "Drone", "Slow, heavy and very hard to stop."],
});

/** By kind of person. */
const PEOPLE = read({
  staff: [
    "Shop assistant",
    "Station staff",
    "Works here and knows the shelves by heart.",
  ],
  player: ["Traveller", "Person", "Somebody on their own way through space."],
});

const CAMERAS = read({
  security: [
    "Security camera",
    "Security",
    "Shows the Watch what happens in this room. It turns after trouble.",
  ],
});

/** By kind of piece on a production line. */
const BELTS = read({
  straight: [
    "Conveyor belt",
    "Production line",
    "Carries crates along the line from one machine to the next.",
  ],
  "corner-left": [
    "Corner belt",
    "Production line",
    "Turns a belt run through a right angle.",
  ],
  "corner-right": [
    "Corner belt",
    "Production line",
    "Turns a belt run through a right angle.",
  ],
  "ramp-up": [
    "Belt ramp",
    "Production line",
    "Carries crates up to a higher belt level.",
  ],
  "ramp-down": [
    "Belt ramp",
    "Production line",
    "Brings crates down from an upper belt level.",
  ],
  "lift-up": [
    "Belt lift",
    "Production line",
    "Lifts crates straight up between belt levels.",
  ],
  "lift-down": [
    "Belt lift",
    "Production line",
    "Lowers crates straight down between belt levels.",
  ],
  splitter: [
    "Belt splitter",
    "Production line",
    "Shares crates evenly across outgoing belts.",
  ],
  merger: [
    "Belt merger",
    "Production line",
    "Joins incoming belts into one line.",
  ],
  sorter: [
    "Belt sorter",
    "Production line",
    "Sends one kind of product down the side branch.",
  ],
  buffer: [
    "Belt buffer",
    "Production line",
    "Holds crates on the line until the next machine has room.",
  ],
});

/** Goods riding on a belt. */
const CRATES = read({
  load: ["Line crate", "Freight", "A crate moving along the production line."],
});

/** Items on shelves, in racks, or lying on the floor. */
const GOODS = read({
  shop: ["Shop good", "Shop", "On show here. Talk to the shopkeeper to buy."],
  armoury: [
    "Armoury item",
    "Armoury",
    "Equipment kept on display in the armoury.",
  ],
  ground: ["Loose item", "Item", "Lying loose on the deck."],
});

/** Overhead concourse signs derived from the station plan. */
const SIGNS = read({
  overhead: [
    "Overhead sign",
    "Information",
    "Hangs above the concourse and points the way.",
  ],
});

/** Defence hardware mounted on the outside of a station. */
const OUTSIDE = read({
  turret: [
    "Station turret",
    "Defence",
    "Heavy turret mounted on the outer hull. Tracks and fires on threats in range.",
  ],
  "shield-pylon": [
    "Shield pylon",
    "Defence",
    "Projects and anchors the station's outer shield envelope.",
  ],
});

const TEXTS = {
  piece: PIECES,
  fixture: FIXTURES,
  door: DOORS,
  link: LINKS,
  drone: DRONES,
  camera: CAMERAS,
  person: PEOPLE,
  belt: BELTS,
  crate: CRATES,
  good: GOODS,
  sign: SIGNS,
  outside: OUTSIDE,
} as const;
export type StationThingFamily = keyof typeof TEXTS;

/** Name and words for a kind of thing, or undefined when nobody wrote them: a
 * test finds every such kind of a station. */
export const stationThingText = (
  family: StationThingFamily,
  kind: string,
): StationThingText | undefined => TEXTS[family].get(kind);

/** The kind of a fixture in these texts: cover comes in two heights. */
export const stationFixtureKind = ({
  kind,
  material = "metal",
  heightM = 0,
}: {
  kind: string;
  material?: string;
  heightM?: number;
}) =>
  kind === "cover" ? `cover:${material}${heightM > 1.5 ? "" : ":low"}` : kind;

/** Every text there is, for tests of the wording. */
export const stationThingTexts = (): readonly StationThingText[] =>
  Object.values(TEXTS).flatMap((texts) => [...texts.values()]);

/** What can be selected on a station. A machine is one of a production line, and a store is a
 * large crate at its end. */
export type StationThingSort =
  StationThingFamily | "machine" | "store" | "staff" | "gun" | "pylon";
const SORTS: readonly string[] = [
  ...Object.keys(TEXTS),
  "machine",
  "store",
  "staff",
  "gun",
  "pylon",
];
/** Selection ids of a station, beside `prefab:` and the others. */
export const STATION_THING_PREFIX = "station:";
export const stationThingId = (sort: StationThingSort, id: string) =>
  `${STATION_THING_PREFIX}${sort}:${id}`;
export function readStationThingId(selected: string | undefined) {
  const [, sort, id] =
    /^station:([a-z]+):(.{1,300})$/s.exec(selected ?? "") ?? [];
  return id && SORTS.includes(sort!)
    ? { sort: sort as StationThingSort, id }
    : undefined;
}

/** Parts of a production line: `<line>#<part>`, and `<line>#<slot>:<stock key>` for
 * a crate on a belt. */
export const linePartId = (line: string, part: string | number) =>
  `${line}#${part}`;
export const lineCrateId = (line: string, slot: number, product = "") =>
  linePartId(line, `${slot}:${product}`);
/** Reads them again. The key of graded goods ends in `#G2` or `#G3`, and the id of a
 * line may hold both separators, so a crate is cut at its slot number. */
export function readLinePart(
  sort: StationThingSort,
  id: string,
): { line: string; part: string; product?: string } | undefined {
  const [, line, part, product] =
    (sort === "crate" ? /^(.+)#(\d+)(?::(.*))?$/s : /^(.+)#([^#]*)$/s).exec(
      id,
    ) ?? [];
  return line === undefined
    ? undefined
    : { line, part: part!, ...(product && { product }) };
}

export interface StationPieceRow {
  /** `<room>/<kind>-<n>`, the n-th of its kind, as seats and goods name it. */
  id: string;
  /** Place in the furniture list of the room. */
  index: number;
  row: StationFurnishRow;
}
const named = new WeakMap<StationFurnish, Map<string, StationPieceRow[]>>();
/** The furniture of a room with the names it has in ids. */
export function stationPieceRows(
  furnish: StationFurnish | undefined,
  room: string,
): readonly StationPieceRow[] {
  if (!furnish || !Object.hasOwn(furnish.rooms, room)) return [];
  const rooms = named.get(furnish) ?? new Map<string, StationPieceRow[]>();
  named.set(furnish, rooms);
  let rows = rooms.get(room);
  if (!rows) {
    const count = new Map<string, number>();
    rows = furnish.rooms[room]!.map((row, index) => {
      const n = (count.get(row[0]) ?? 0) + 1;
      count.set(row[0], n);
      return { id: `${room}/${row[0]}-${n}`, index, row };
    });
    rooms.set(room, rows);
  }
  return rows;
}
