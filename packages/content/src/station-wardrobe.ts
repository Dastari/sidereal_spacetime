import { inventoryDefinition } from "./inventory";

/**
 * What the people of a station wear: whole outfits from the released clothing families, in dyes and
 * with wear of their own. The dyes, the dirt and the patches are for people of a station only: they
 * are not items, nobody can buy them, and a player who wears the same pieces has their usual colours.
 */

/** Colours of one piece by paint slot: main, second, accent, metal (often light cloth), dark, glow. */
type Dye = Partial<Record<"p" | "s" | "a" | "m" | "d" | "e", string>>;
const SLOTS = {
  p: "suit_primary",
  s: "suit_secondary",
  a: "accent",
  m: "metal",
  d: "dark",
  e: "emit",
} as const;
export interface ClothesWear {
  /** From 0, clean, to 1. */
  dirt: number;
  /** Pieces of other cloth sewn on. */
  patches?: number;
  /** Holes that show the skin, on gloves, elbows and knees. */
  holes?: number;
  /** This arm has lost its sleeve. */
  bareArm?: "L" | "R";
  /** Of the patches. */
  cloth?: readonly string[];
}
export interface StationOutfit {
  /** For whoever dresses people in developer mode. */
  label: string;
  equipped: Readonly<Record<string, string>>;
  dyes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  wear?: ClothesWear;
}
type Piece = string | readonly [piece: string, dye: Dye];

function outfit(
  label: string,
  pieces: readonly Piece[],
  wear?: ClothesWear,
): StationOutfit {
  const equipped: Record<string, string> = {},
    dyes: Record<string, Record<string, string>> = {};
  for (const piece of pieces) {
    const [short, dye] = typeof piece === "string" ? [piece] : piece,
      id = `wardrobe-${short}`,
      slot = inventoryDefinition(id).equipSlot;
    if (!slot || equipped[slot]) throw Error(`${label}: ${short}`);
    equipped[slot] = id;
    if (dye)
      dyes[slot] = Object.fromEntries(
        Object.entries(dye).map(([k, colour]) => [SLOTS[k as "p"], colour]),
      );
  }
  return { label, equipped, dyes, ...(wear ? { wear } : {}) };
}

// ---------------------------------------------------------------- the lawless port
const RUST = "#96482a",
  SOOT = "#2f2b2d",
  OLIVE = "#5f6233",
  BONE = "#c0ab82",
  RED = "#97342d",
  OCHRE = "#ad7c2a",
  LEATHER = "#5c3b26",
  ASH = "#57524f",
  TAR = "#1c1a1b",
  PINE = "#2f4f45",
  LAMP = "#d08a34";
const RAGS = [RUST, OLIVE, BONE, RED, ASH];
const worn = (
  dirt: number,
  patches = 0,
  more: Partial<ClothesWear> = {},
): ClothesWear => ({ dirt, patches, cloth: RAGS, ...more });
/** What the port's own guards have in common, whatever else they wear: a plate cut from a red hull on
 * one shoulder and a red strip at the belt. Nobody else there has it. */
const HOUSE: readonly Piece[] = [
  [
    "armor-shoulders-scrapjack-superior",
    { p: "#b32c22", a: "#d9c49a", m: "#d9c49a", d: TAR, e: LAMP },
  ],
  ["belt-scrapjack-common", { p: SOOT, s: "#b32c22", m: BONE, d: TAR }],
];

const PORT = {
  "port-dungarees": outfit(
    "Port: oily dungarees",
    [
      ["uniform-fieldhand-common", { p: OLIVE, s: RUST, m: BONE }],
      ["wear-chest-fieldhand-common", { p: OLIVE, s: RUST, m: OCHRE }],
      ["wear-legs-fieldhand-common", { p: OLIVE }],
      ["wear-boots-fieldhand-common", { d: SOOT }],
      ["wear-gloves-machinist-common", { s: LEATHER, d: TAR }],
      ["study-goggles_up_orange", { p: ASH, d: TAR, a: BONE, e: LAMP }],
    ],
    worn(0.9, 5, { holes: 1 }),
  ),
  "port-apron": outfit(
    "Port: leather apron, bare arms",
    [
      ["uniform-machinist-common", { p: SOOT, m: BONE }],
      ["wear-chest-machinist-common", { s: LEATHER, m: BONE, d: TAR }],
      ["wear-belt-machinist-common", { s: RUST, m: ASH, d: TAR }],
      ["wear-boots-machinist-common", { s: LEATHER, m: ASH, d: TAR }],
      ["wear-gloves-undercity-common", { p: ASH, s: BONE, d: TAR }],
      ["wear-hat-machinist-common", { p: RED, s: LEATHER }],
    ],
    worn(0.95, 4),
  ),
  "port-loader": outfit(
    "Port: tool vest and knit cap",
    [
      ["uniform-dockhand-common", { s: ASH, m: RED }],
      ["wear-chest-dockhand-common", { p: SOOT, s: ASH, m: RED }],
      ["wear-legs-dockhand-common", { s: LEATHER }],
      ["wear-belt-dockhand-common", { p: OCHRE, m: ASH, d: TAR }],
      ["wear-gloves-dockhand-common", { p: OCHRE, d: LEATHER }],
      ["wear-boots-dockhand-common", { s: ASH, d: TAR }],
      ["wear-hat-dockhand-common", { p: OCHRE }],
    ],
    worn(0.8, 5, { holes: 3 }),
  ),
  "port-dust-coat": outfit(
    "Port: dust coat and wide hat",
    [
      ["uniform-drifter-common", { s: SOOT, m: BONE }],
      ["wear-chest-drifter-common", { p: RUST, m: BONE }],
      ["wear-legs-drifter-common", { p: LEATHER, s: SOOT, m: ASH }],
      ["wear-belt-drifter-common", { m: OLIVE, d: TAR }],
      ["wear-boots-drifter-common", { p: LEATHER, m: ASH, d: TAR }],
      ["wear-hat-drifter-common", { p: LEATHER, d: TAR }],
    ],
    worn(0.85, 5),
  ),
  "port-hood": outfit(
    "Port: hood, scarf and torn kilt",
    [
      ["uniform-undercity-common", { p: OLIVE, s: ASH, d: SOOT }],
      ["wear-chest-undercity-common", { p: OLIVE, s: LEATHER, d: TAR }],
      ["wear-legs-undercity-common", { p: SOOT, s: RUST, d: TAR }],
      ["wear-boots-undercity-common", { p: LEATHER, m: ASH, d: TAR }],
      ["wear-hat-undercity-common", { s: OLIVE, d: TAR }],
      ["study-scarf_olive", { p: RED }],
    ],
    worn(0.8, 4, { holes: 1 }),
  ),
  "port-bar": outfit(
    "Port: stained apron and neck cloth",
    [
      ["uniform-machinist-uncommon", { p: LEATHER, a: RUST, m: ASH }],
      ["wear-chest-machinist-uncommon", { s: BONE, a: RED, m: ASH }],
      ["wear-boots-layover-common", { p: SOOT, m: ASH }],
      ["wear-neck-drifter-common", { m: RED }],
      ["wear-gloves-layover-common", { d: LEATHER }],
    ],
    worn(0.9, 2),
  ),
  "port-bookmaker": outfit(
    "Port: old red bomber and headset",
    [
      ["uniform-layover-common", { s: SOOT, m: OCHRE }],
      ["wear-chest-layover-common", { p: RED, m: BONE }],
      ["wear-legs-layover-common", { s: ASH, m: BONE, d: TAR }],
      ["wear-belt-layover-common", { m: OCHRE, d: TAR }],
      ["wear-boots-layover-common", { p: BONE, m: ASH }],
      ["study-headset_orange", { p: OCHRE, s: ASH, d: TAR, e: LAMP }],
      ["wear-gloves-layover-common", { d: TAR }],
    ],
    worn(0.65, 5),
  ),
  "port-shawl": outfit(
    "Port: shawl and long skirt",
    [
      ["uniform-homeport-common", { s: BONE, d: SOOT }],
      ["wear-chest-homeport-common", { p: PINE, s: BONE }],
      ["wear-legs-homeport-common", { m: LEATHER }],
      ["wear-shawl-homeport-common", { m: RUST }],
      ["wear-boots-undercity-common", { p: SOOT, m: ASH, d: TAR }],
      ["wear-gloves-undercity-common", { p: LEATHER, s: BONE, d: TAR }],
      ["wear-back-dockhand-common", { p: OLIVE, s: LEATHER, d: TAR }],
    ],
    worn(0.75, 7),
  ),
  "port-one-sleeve": outfit(
    "Port: one sleeve gone",
    [
      ["uniform-undercity-common", { p: RUST, s: OLIVE, d: SOOT }],
      ["wear-legs-drifter-uncommon", { p: OLIVE, s: ASH, a: RED, m: BONE }],
      ["wear-boots-garrison-common", { s: LEATHER, d: TAR }],
      ["wear-gloves-drifter-common", { m: BONE, d: LEATHER }],
      ["wear-belt-drifter-common", { m: RED, d: TAR }],
    ],
    worn(0.9, 4, { bareArm: "L", holes: 1 }),
  ),
  "port-flight-suit": outfit(
    "Port: worn out flight suit",
    [
      ["uniform-skyhand-common", { p: OCHRE, s: SOOT, m: ASH }],
      ["armor-shoulders-scrapjack-common", { p: ASH, m: RUST, d: TAR }],
      ["wear-belt-skyhand-common", { p: LEATHER, m: ASH }],
      ["wear-boots-skyhand-common", { s: LEATHER, m: ASH, d: TAR }],
      ["wear-gloves-layover-common", { d: SOOT }],
      ["study-goggles_teal", { p: LEATHER, d: TAR, e: "#7d2f22" }],
    ],
    worn(0.95, 7, { holes: 2 }),
  ),
  "port-chest-rig": outfit(
    "Port: found armour over a check shirt",
    [
      ["uniform-fieldhand-uncommon", { p: LEATHER, s: RED, a: SOOT }],
      ["armor-chest-picket-common", { p: ASH, s: SOOT, d: TAR }],
      ["wear-legs-dockhand-uncommon", { p: SOOT, s: OLIVE, d: TAR }],
      ["boots-scrapjack-common", { p: ASH, s: LEATHER, d: TAR }],
      ["wear-beret-garrison-common", { s: SOOT, m: BONE, d: TAR }],
    ],
    worn(0.8, 5, { holes: 1 }),
  ),
  "port-sleeper": outfit(
    "Port: long shirt and wrapped feet",
    [
      ["uniform-drifter-common", { s: OLIVE, m: ASH }],
      ["wear-neck-drifter-common", { m: RUST }],
      ["wear-boots-homeport-common", { p: LEATHER, s: BONE, d: SOOT }],
    ],
    worn(1, 9, { holes: 1 }),
  ),
  "port-trader": outfit(
    "Port: a rich man's coat, long ago",
    [
      ["uniform-drifter-uncommon", { s: SOOT, a: RED, m: OCHRE }],
      ["wear-chest-regent-common", { p: RED, s: BONE, m: OCHRE }],
      ["wear-belt-regent-common", { s: OCHRE }],
      ["wear-boots-undercity-common", { p: LEATHER, m: OCHRE, d: TAR }],
      ["wear-gloves-regent-common", { s: LEATHER }],
      ["wear-scarf-layover-common", { m: OLIVE }],
    ],
    worn(0.65, 4),
  ),
  "port-freight": outfit(
    "Port: harness vest and eared cap",
    [
      ["uniform-garrison-common", { p: LEATHER, s: SOOT }],
      ["wear-chest-dockhand-uncommon", { p: RUST, s: SOOT, a: BONE, m: ASH }],
      ["wear-belt-garrison-common", { p: LEATHER, s: SOOT, m: ASH, d: TAR }],
      ["wear-boots-dockhand-common", { s: LEATHER, d: SOOT }],
      ["wear-hat-machinist-common", { p: OLIVE, s: LEATHER }],
      ["wear-gloves-garrison-common", { s: LEATHER, d: TAR }],
    ],
    worn(0.75, 4, { holes: 1 }),
  ),
  "port-medic": outfit(
    "Port: a coat that was white",
    [
      [
        "study-clothing-scientist",
        { p: "#b9ad93", s: PINE, a: RED, m: ASH, d: SOOT },
      ],
      ["wear-boots-machinist-common", { s: LEATHER, m: ASH, d: TAR }],
      ["wear-gloves-machinist-common", { s: "#7b2a26", d: TAR }],
      ["study-goggles_blue", { p: ASH, d: TAR, e: LAMP }],
    ],
    worn(1, 2),
  ),
  "port-guard-pier": outfit(
    "Port guard: patched dock coat",
    [
      ["uniform-dockhand-common", { s: SOOT, m: RED }],
      ["armor-chest-picket-common", { p: SOOT, s: RUST, d: TAR }],
      ["wear-legs-dockhand-common", { s: LEATHER }],
      ["wear-boots-garrison-common", { s: ASH, d: TAR }],
      ["wear-hat-dockhand-common", { p: RUST }],
      ...HOUSE,
    ],
    worn(0.8, 2),
  ),
  "port-lookout": outfit(
    "Port: saffron vest and field trousers",
    [
      ["uniform-garrison-common", { p: SOOT, s: LEATHER }],
      ["wear-chest-dockhand-common", { p: OCHRE, s: RUST, m: ASH }],
      ["wear-legs-dockhand-common", { s: SOOT }],
      ["wear-boots-dockhand-common", { s: LEATHER, d: TAR }],
    ],
    worn(0.7, 3),
  ),
  "port-guard-plate": outfit(
    "Port guard: half a breastplate",
    [
      ["uniform-liner-common", { p: SOOT, s: TAR }],
      ["armor-chest-scrapjack-common", { p: ASH, s: LEATHER, m: RUST, d: TAR }],
      ["armor-legs-scrapjack-common", { p: ASH, s: SOOT, d: TAR }],
      ["boots-scrapjack-common", { p: ASH, s: SOOT, d: TAR }],
      ["gloves-scrapjack-common", { p: RUST, s: LEATHER, d: TAR }],
      ["study-balaclava", { p: SOOT, s: TAR }],
      ...HOUSE,
    ],
    worn(0.7, 2),
  ),
  "port-guard-jacket": outfit(
    "Port guard: field jacket",
    [
      ["uniform-garrison-common", { p: OLIVE, s: SOOT }],
      ["wear-chest-garrison-common", { p: OLIVE, s: LEATHER }],
      ["armor-legs-scrapjack-common", { p: RUST, s: LEATHER, d: TAR }],
      ["wear-boots-garrison-common", { s: ASH, d: TAR }],
      ["wear-gloves-undercity-common", { p: SOOT, s: BONE, d: TAR }],
      ["wear-hat-garrison-common", { p: SOOT }],
      ...HOUSE,
    ],
    worn(0.7, 5),
  ),
  "port-guard-vest": outfit(
    "Port guard: vest, bare arms",
    [
      ["uniform-machinist-common", { p: LEATHER, m: ASH }],
      ["armor-chest-picket-common", { p: LEATHER, s: OLIVE, d: TAR }],
      ["wear-boots-drifter-common", { p: SOOT, m: ASH, d: TAR }],
      ["wear-gloves-drifter-common", { m: BONE, d: SOOT }],
      ...HOUSE,
    ],
    worn(0.85, 4),
  ),
} as const satisfies Record<string, StationOutfit>;

// ------------------------------------------------ stations that wash their clothes
const NAVY = "#24407c",
  TEAL = "#1c7f80",
  SAND = "#d3b988",
  WHITE = "#e9e6dc",
  HIVIS = "#f08a1d",
  YELLOW = "#e6b325",
  STEEL = "#6b7887",
  COAL = "#2b2e37",
  BROWN = "#6b452c",
  GREEN = "#3f7a4a",
  BRICK = "#b04a35",
  PLUM = "#6d2f55",
  SKY = "#4a90c4";
const used = (dirt: number, patches = 0): ClothesWear => ({ dirt, patches });

const CLEAN = {
  "guard-jacket": outfit("Guard: jacket and visor", [
    "uniform-garrison-security",
    "wear-chest-garrison-security",
    "wear-legs-garrison-security",
    "wear-boots-garrison-security",
    "wear-belt-garrison-security",
    "wear-hat-shoreleave-security",
  ]),
  "guard-vest": outfit("Guard: checkpoint vest", [
    "uniform-garrison-security",
    "armor-chest-picket-security",
    "wear-legs-garrison-security",
    "wear-boots-garrison-security",
    "wear-belt-garrison-security",
    "wear-gloves-garrison-security",
  ]),
  "guard-sentry": outfit("Guard: vest and shoulder plates", [
    "uniform-garrison-security",
    "armor-chest-picket-security",
    "armor-shoulders-cordon-security",
    "wear-legs-garrison-security",
    "wear-boots-garrison-security",
    "wear-belt-garrison-security",
    "wear-hat-shoreleave-security",
    "wear-gloves-garrison-security",
  ]),
  "guard-desk": outfit("Guard: fatigues and headset", [
    "uniform-garrison-security",
    "wear-belt-garrison-security",
    "wear-boots-garrison-security",
    ["study-headset_blue", { p: NAVY, s: WHITE, a: WHITE, d: COAL }],
  ]),
  "dock-orange": outfit(
    "Dock: orange vest and knit cap",
    [
      ["uniform-dockhand-common", { s: NAVY, m: WHITE }],
      ["wear-chest-dockhand-uncommon", { p: HIVIS, s: NAVY, a: WHITE }],
      ["wear-legs-dockhand-common", { s: NAVY }],
      ["wear-belt-dockhand-common", { p: BROWN, d: COAL }],
      ["wear-gloves-dockhand-common", { p: YELLOW, d: BROWN }],
      ["wear-boots-dockhand-common", { s: COAL, d: BROWN }],
      ["wear-hat-dockhand-common", { p: NAVY }],
    ],
    used(0.35),
  ),
  "dock-harness": outfit(
    "Dock: harness and hard hat lamp",
    [
      ["uniform-garrison-common", { p: STEEL, s: COAL }],
      ["armor-chest-beacon-common", { p: HIVIS, s: COAL, m: WHITE }],
      ["wear-legs-dockhand-uncommon", { p: HIVIS, s: STEEL, d: COAL }],
      ["wear-boots-dockhand-common", { s: STEEL, d: COAL }],
      ["wear-gloves-machinist-common", { s: BROWN, d: COAL }],
      ["wear-hat-machinist-uncommon", { p: YELLOW, s: COAL, a: WHITE }],
    ],
    used(0.4),
  ),
  "dock-steward": outfit("Dock: steward's jacket and side cap", [
    ["uniform-regent-common", { s: WHITE, d: NAVY }],
    ["wear-chest-garrison-common", { p: TEAL, s: NAVY }],
    ["wear-legs-regent-common", { d: NAVY }],
    ["wear-boots-regent-common", { m: WHITE, d: COAL }],
    ["wear-hat-regent-common", { p: TEAL }],
  ]),
  "dock-inspector": outfit("Dock: inspector's yellow vest", [
    ["uniform-garrison-common", { p: SAND, s: BROWN }],
    ["wear-chest-dockhand-common", { p: YELLOW, s: SAND, m: WHITE }],
    ["wear-legs-garrison-common", { p: BROWN }],
    ["wear-belt-garrison-common", { p: BROWN, s: COAL }],
    ["wear-boots-garrison-common", { s: BROWN, d: COAL }],
    ["study-glasses", { d: COAL }],
  ]),
  "dock-fuel": outfit(
    "Dock: fuel hand's red coveralls",
    [
      ["uniform-skyhand-common", { p: BRICK, s: COAL, m: SAND }],
      ["wear-belt-skyhand-common", { p: COAL, m: SAND }],
      ["wear-gloves-machinist-common", { s: COAL, d: COAL }],
      ["wear-boots-fieldhand-common", { d: COAL }],
      ["study-goggles_up_orange", { p: YELLOW, d: COAL, e: "#d9a24a" }],
    ],
    used(0.6),
  ),
  "dock-loader": outfit(
    "Dock: check shirt and braces",
    [
      ["uniform-fieldhand-uncommon", { p: BROWN, s: GREEN, a: SAND }],
      ["wear-belt-dockhand-common", { p: BROWN, d: COAL }],
      ["wear-gloves-dockhand-common", { p: SAND, d: BROWN }],
      ["wear-boots-dockhand-common", { s: BROWN, d: COAL }],
      ["wear-hat-layover-common", { s: SAND }],
      ["wear-back-dockhand-common", { p: BROWN, s: COAL, d: COAL }],
    ],
    used(0.55, 2),
  ),
  "tech-coveralls": outfit(
    "Technician: blue coveralls",
    [
      ["uniform-machinist-uncommon", { p: NAVY, m: WHITE }],
      ["wear-belt-machinist-common", { s: BROWN, d: COAL }],
      ["wear-gloves-machinist-common", { s: BROWN, d: COAL }],
      ["wear-boots-machinist-common", { s: BROWN, d: COAL }],
      ["wear-hat-machinist-common", { p: NAVY, s: BROWN }],
    ],
    used(0.4),
  ),
  "tech-orange": outfit(
    "Technician: orange work suit",
    [
      "study-clothing-engineer",
      ["wear-boots-skyhand-common", { s: COAL, d: COAL }],
      ["wear-gloves-skyhand-common", { s: COAL }],
    ],
    used(0.25),
  ),
  "tech-engines": outfit(
    "Technician: red apron and tools",
    [
      ["uniform-machinist-common", { p: COAL, m: SAND }],
      ["wear-chest-machinist-common", { s: BRICK, d: COAL }],
      ["wear-belt-machinist-uncommon", { s: BROWN, d: COAL }],
      ["wear-boots-machinist-common", { s: COAL, d: COAL }],
      ["study-goggles_up_orange", { p: STEEL, d: COAL, e: "#d9a24a" }],
    ],
    used(0.45),
  ),
  "tech-plant": outfit(
    "Technician: green coveralls and lamp cap",
    [
      ["uniform-machinist-rare", { p: GREEN, m: SAND }],
      ["wear-belt-machinist-common", { s: COAL, d: COAL }],
      ["wear-gloves-undercity-common", { p: COAL, s: SAND, d: COAL }],
      ["wear-boots-fieldhand-common", { d: BROWN }],
      ["wear-hat-machinist-uncommon", { p: SAND, s: BROWN }],
    ],
    used(0.6, 1),
  ),
  "tech-painter": outfit(
    "Technician: white overalls full of paint",
    [
      ["uniform-fieldhand-common", { p: WHITE, s: SKY, m: SAND }],
      ["wear-chest-fieldhand-common", { p: WHITE, s: SKY, m: SAND }],
      ["wear-legs-fieldhand-common", { p: WHITE }],
      ["wear-boots-layover-common", { p: BROWN, m: WHITE }],
      ["wear-hat-layover-common", { s: WHITE }],
    ],
    { dirt: 0.15, patches: 7, cloth: [BRICK, SKY, YELLOW, GREEN] },
  ),
  "smith-dark": outfit(
    "Smith: black apron and gauntlets",
    [
      ["uniform-machinist-common", { p: BROWN, m: STEEL }],
      ["wear-chest-machinist-common", { s: COAL, m: YELLOW, d: COAL }],
      ["wear-gloves-machinist-common", { s: COAL, d: COAL }],
      ["wear-boots-garrison-common", { s: COAL, d: COAL }],
      ["study-goggles_up_orange", { p: COAL, d: COAL, a: STEEL, e: "#d9a24a" }],
    ],
    used(0.5),
  ),
  "shop-armourer": outfit("Shop: armourer's rig", [
    ["uniform-garrison-common", { p: COAL, s: STEEL }],
    ["armor-chest-picket-common", { p: STEEL, s: COAL, d: COAL }],
    ["wear-boots-garrison-common", { s: COAL, d: COAL }],
    ["wear-belt-garrison-common", { p: COAL, s: COAL }],
    ["wear-gloves-layover-common", { d: COAL }],
  ]),
  "shop-range": outfit("Shop: range clerk's jacket", [
    ["uniform-garrison-common", { p: SAND, s: BROWN }],
    ["wear-chest-garrison-uncommon", { p: BRICK, s: COAL }],
    ["wear-boots-garrison-common", { s: BROWN, d: COAL }],
    ["wear-hat-garrison-common", { p: BRICK }],
  ]),
  "shop-outfitter": outfit("Shop: outfitter's waistcoat", [
    ["uniform-regent-common", { s: WHITE, d: PLUM }],
    ["wear-chest-dockhand-common", { p: PLUM, s: WHITE, m: YELLOW }],
    ["wear-boots-regent-common", { m: YELLOW, d: COAL }],
    ["wear-belt-regent-common", { s: YELLOW }],
    ["study-glasses", { d: COAL }],
  ]),
  "shop-cardigan": outfit("Shop: brick red cardigan", [
    ["uniform-homeport-common", { s: WHITE, d: BROWN }],
    ["wear-chest-homeport-common", { p: BRICK, s: WHITE }],
    ["wear-boots-homeport-common", { p: BROWN, s: SAND, d: BROWN }],
    ["study-glasses", { d: COAL }],
  ]),
  "shop-suits": outfit("Shop: suit fitter, white and blue", [
    ["uniform-skyhand-common", { p: WHITE, s: NAVY, m: HIVIS }],
    ["wear-belt-skyhand-common", { p: HIVIS, m: WHITE }],
    ["wear-boots-skyhand-common", { s: NAVY, m: WHITE, d: COAL }],
    "study-headset_orange",
  ]),
  "shop-broker": outfit("Shop: broker's long coat", [
    ["uniform-regent-uncommon", { s: WHITE, a: YELLOW, d: NAVY }],
    ["wear-chest-regent-uncommon", { p: NAVY, s: WHITE, a: YELLOW }],
    ["wear-boots-regent-common", { m: YELLOW, d: COAL }],
  ]),
  "shop-green": outfit("Shop: green apron", [
    ["uniform-layover-common", { s: BROWN, m: WHITE }],
    ["wear-chest-machinist-common", { s: GREEN, m: YELLOW, d: COAL }],
    ["wear-boots-layover-common", { p: GREEN, m: WHITE }],
  ]),
  "shop-blue": outfit("Shop: blue pullover and cap", [
    ["uniform-homeport-uncommon", { s: SKY, d: COAL, a: WHITE }],
    ["wear-boots-layover-common", { p: COAL, m: WHITE }],
    ["wear-hat-garrison-common", { p: NAVY }],
  ]),
  "cook-white": outfit(
    "Kitchen: white with a red neck cloth",
    [
      ["uniform-machinist-common", { p: COAL, m: WHITE }],
      ["wear-chest-machinist-common", { s: WHITE, m: BRICK, d: COAL }],
      ["wear-hat-regent-common", { p: WHITE }],
      ["wear-neck-drifter-common", { m: BRICK }],
      ["wear-boots-machinist-common", { s: COAL, d: COAL }],
    ],
    used(0.2),
  ),
  "cook-teal": outfit(
    "Kitchen: teal apron and knit cap",
    [
      ["uniform-dockhand-common", { s: COAL, m: SAND }],
      ["wear-chest-machinist-common", { s: TEAL, m: YELLOW, d: COAL }],
      ["wear-hat-dockhand-common", { p: BRICK }],
      ["wear-boots-machinist-common", { s: BROWN, d: COAL }],
    ],
    used(0.3),
  ),
  "cook-yellow": outfit(
    "Kitchen: yellow shirt and sun visor",
    [
      ["uniform-layover-common", { s: NAVY, m: YELLOW }],
      ["wear-hat-shoreleave-common", { p: BRICK, s: WHITE }],
      ["wear-boots-layover-common", { p: BRICK, m: WHITE }],
      ["wear-belt-layover-common", { m: BRICK, d: COAL }],
    ],
    used(0.15),
  ),
  "cook-check": outfit(
    "Kitchen: check shirt and brown apron",
    [
      ["uniform-fieldhand-uncommon", { p: COAL, s: BRICK, a: WHITE }],
      ["wear-chest-machinist-common", { s: BROWN, m: SAND, d: COAL }],
      ["wear-boots-fieldhand-common", { d: COAL }],
      ["wear-beret-garrison-common", { s: COAL, m: YELLOW }],
    ],
    used(0.25),
  ),
  "cook-navy": outfit(
    "Kitchen: navy apron, sleeves up",
    [
      ["uniform-dockhand-common", { s: BROWN, m: SKY }],
      ["wear-chest-machinist-common", { s: NAVY, m: WHITE, d: COAL }],
      ["wear-hat-layover-common", { s: NAVY }],
      ["wear-boots-fieldhand-common", { d: BROWN }],
    ],
    used(0.25),
  ),
  "coffee-plum": outfit("Coffee: plum apron, bare arms", [
    ["uniform-machinist-common", { p: BROWN, m: SAND }],
    ["wear-chest-machinist-common", { s: PLUM, m: YELLOW, d: COAL }],
    ["wear-boots-layover-common", { p: PLUM, m: WHITE }],
  ]),
  "coffee-knit": outfit("Coffee: cream knit and scarf", [
    ["uniform-homeport-common", { s: SAND, d: BROWN }],
    ["wear-scarf-layover-common", { m: TEAL }],
    ["wear-boots-homeport-common", { p: TEAL, s: WHITE, d: BROWN }],
    ["wear-belt-layover-common", { m: BROWN, d: BROWN }],
  ]),
  "coffee-cap": outfit("Coffee: striped top and bucket hat", [
    ["uniform-layover-uncommon", { s: TEAL, a: SAND, m: WHITE }],
    ["wear-chest-machinist-common", { s: COAL, m: SAND, d: COAL }],
    ["wear-hat-layover-common", { s: BROWN }],
    ["wear-boots-layover-common", { p: TEAL, m: WHITE }],
  ]),
  bartender: outfit("Bar: dress shirt, sash and bow", [
    ["uniform-regent-common", { s: WHITE, d: COAL }],
    ["wear-chest-undercity-common", { p: COAL, s: BRICK, d: COAL }],
    ["wear-belt-regent-common", { s: BRICK }],
    ["wear-bow-gala-common", { p: BRICK }],
    ["wear-boots-regent-common", { m: YELLOW, d: COAL }],
  ]),
  quartermaster: outfit("Federation: command uniform", [
    "uniform-command",
    ["wear-hat-regent-common", { p: NAVY }],
    ["wear-boots-regent-common", { m: WHITE, d: COAL }],
  ]),
  medic: outfit("Medic: white and red, field cap", [
    "uniform-medical",
    "study-nurse-cap",
    ["wear-boots-machinist-common", { s: STEEL, m: WHITE, d: STEEL }],
  ]),
  lab: outfit("Medic: lab coat and glasses", [
    ["study-clothing-scientist", { s: TEAL, d: COAL }],
    ["wear-boots-layover-common", { p: WHITE, m: STEEL }],
    ["study-glasses", { d: COAL }],
  ]),
  "trader-coat": outfit("Trader: long green coat", [
    ["uniform-drifter-common", { s: BROWN, m: WHITE }],
    ["wear-chest-drifter-uncommon", { p: GREEN, s: BROWN }],
    ["wear-boots-drifter-common", { p: BROWN, d: COAL }],
    ["wear-belt-drifter-common", { m: YELLOW, d: BROWN }],
    ["wear-hat-drifter-common", { p: BROWN, d: COAL }],
  ]),
  "trader-post": outfit(
    "Trader: canvas coat and scarf",
    [
      ["uniform-drifter-uncommon", { s: COAL, a: BRICK, m: SAND }],
      ["wear-chest-garrison-common", { p: BROWN, s: COAL }],
      ["study-scarf_yellow", {}],
      ["wear-boots-drifter-common", { p: BROWN, d: COAL }],
      ["wear-gloves-layover-common", { d: BROWN }],
      ["wear-belt-dockhand-common", { p: COAL, d: COAL }],
    ],
    used(0.4, 1),
  ),
  "freight-clerk": outfit("Freight: sand shirt and blue vest", [
    ["uniform-garrison-common", { p: SAND, s: NAVY }],
    ["wear-chest-dockhand-common", { p: NAVY, s: SAND, m: YELLOW }],
    ["wear-legs-garrison-common", { p: NAVY }],
    ["wear-boots-dockhand-common", { s: NAVY, d: BROWN }],
    ["wear-hat-garrison-common", { p: YELLOW }],
  ]),
  "freight-outpost": outfit(
    "Freight: thick jacket and eared cap",
    [
      ["uniform-garrison-common", { p: COAL, s: BROWN }],
      ["wear-chest-layover-common", { p: GREEN, m: SAND }],
      ["wear-legs-dockhand-common", { s: COAL }],
      ["wear-boots-dockhand-common", { s: BROWN, d: COAL }],
      ["wear-hat-machinist-common", { p: BRICK, s: SAND }],
      ["wear-gloves-dockhand-common", { p: BROWN, d: COAL }],
    ],
    used(0.45, 1),
  ),
  "miner-lamp": outfit(
    "Miner: lamp vest, thick gloves",
    [
      ["uniform-garrison-common", { p: BROWN, s: COAL }],
      ["armor-chest-beacon-common", { p: YELLOW, s: COAL, m: STEEL }],
      ["armor-legs-cask-common", { p: BROWN, s: COAL, m: STEEL }],
      ["boots-cask-common", { p: BROWN, d: COAL }],
      ["wear-gloves-machinist-common", { s: YELLOW, d: COAL }],
      ["wear-hat-machinist-rare", { p: YELLOW, s: COAL, a: WHITE }],
    ],
    used(0.7),
  ),
  "miner-shoreside": outfit(
    "Miner: off shift, padded trousers",
    [
      ["uniform-dockhand-common", { s: COAL, m: SAND }],
      ["wear-chest-dockhand-common", { p: BROWN, s: COAL, m: SAND }],
      ["armor-legs-foundry-common", { p: BROWN, s: COAL, d: COAL }],
      ["boots-foundry-common", { p: COAL, d: COAL }],
      ["study-goggles_up_orange", { p: BROWN, d: COAL, e: "#d9a24a" }],
      ["wear-gloves-layover-common", { d: BROWN }],
    ],
    used(0.65, 1),
  ),
  "travel-bomber": outfit("Traveller: teal bomber jacket", [
    ["uniform-layover-common", { s: COAL, m: WHITE }],
    ["wear-chest-layover-common", { p: TEAL, m: YELLOW }],
    ["wear-boots-layover-common", { p: BRICK, m: WHITE }],
    ["wear-back-layover-common", { s: BROWN, d: COAL }],
  ]),
  "travel-skirt": outfit("Traveller: long skirt and shawl", [
    ["uniform-homeport-common", { s: WHITE, d: COAL }],
    ["wear-legs-homeport-uncommon", { m: BRICK }],
    ["wear-shawl-homeport-common", { m: YELLOW }],
    ["wear-boots-homeport-common", { p: BROWN, s: WHITE, d: BROWN }],
  ]),
  "travel-holiday": outfit("Traveller: open shirt and shorts", [
    ["uniform-shoreleave-common", { p: NAVY, s: WHITE }],
    ["wear-chest-shoreleave-uncommon", { p: HIVIS, s: WHITE, a: YELLOW }],
    ["wear-boots-shoreleave-common", { d: WHITE }],
    ["wear-hat-fieldhand-common", { s: HIVIS, m: SAND }],
  ]),
  "travel-gala": outfit("Traveller: plum evening jacket", [
    ["uniform-gala-common", { s: WHITE, d: COAL }],
    ["wear-chest-gala-common", { p: PLUM, s: WHITE, m: YELLOW, d: COAL }],
    ["wear-legs-gala-common", { p: PLUM }],
    ["wear-boots-gala-common", { d: COAL }],
  ]),
  "travel-drifter": outfit(
    "Traveller: wrapped shirt, blanket roll",
    [
      ["uniform-drifter-uncommon", { s: STEEL, a: HIVIS, m: SAND }],
      ["wear-back-drifter-common", { m: BRICK, d: BROWN }],
      ["wear-boots-drifter-common", { p: BROWN, d: COAL }],
      ["wear-neck-drifter-common", { m: BRICK }],
      ["wear-hat-drifter-common", { p: SAND, d: BROWN }],
    ],
    used(0.4, 1),
  ),
  "travel-pilot": outfit("Traveller: pilot between two flights", [
    ["uniform-skyhand-common", { p: STEEL, s: BRICK, m: WHITE }],
    ["wear-boots-skyhand-common", { s: BRICK, d: COAL }],
    ["wear-hat-skyhand-common", { p: BRICK, s: COAL, d: COAL }],
    ["wear-belt-skyhand-common", { p: BRICK, m: WHITE }],
  ]),
  "travel-farmer": outfit(
    "Traveller: dungarees and sun hat",
    [
      ["uniform-fieldhand-common", { p: NAVY, s: YELLOW, m: SAND }],
      ["wear-chest-fieldhand-common", { p: NAVY, s: YELLOW, m: SAND }],
      ["wear-boots-fieldhand-common", { d: BROWN }],
      ["wear-hat-fieldhand-common", { s: NAVY, m: SAND }],
      ["wear-back-fieldhand-common", { m: GREEN, d: BROWN }],
    ],
    used(0.3),
  ),
  "travel-purple": outfit("Traveller: hooded jacket, high boots", [
    ["uniform-undercity-common", { p: COAL, s: PLUM, d: COAL }],
    ["wear-chest-undercity-uncommon", { p: STEEL, s: PLUM, a: YELLOW }],
    ["wear-boots-undercity-common", { p: COAL, m: STEEL, d: COAL }],
  ]),
  "captain-olive": outfit(
    "Captain: olive field jacket",
    [
      ["uniform-garrison-common", { p: SAND, s: BROWN }],
      ["wear-chest-garrison-uncommon", { p: "#6b7038", s: BROWN }],
      ["wear-boots-garrison-common", { s: BROWN, d: COAL }],
      ["wear-hat-garrison-common", { p: "#6b7038" }],
      ["wear-belt-garrison-common", { p: BROWN, s: COAL }],
    ],
    used(0.35),
  ),
  "captain-red": outfit("Captain: red coat with gold", [
    ["uniform-regent-common", { s: WHITE, d: COAL }],
    ["wear-chest-regent-common", { p: BRICK, s: WHITE, m: YELLOW }],
    ["wear-boots-undercity-common", { p: COAL, m: YELLOW, d: COAL }],
    ["wear-hat-regent-common", { p: BRICK }],
  ]),
  "captain-fur": outfit(
    "Captain: brown flight jacket",
    [
      ["uniform-dockhand-common", { s: NAVY, m: WHITE }],
      ["wear-chest-layover-common", { p: BROWN, m: SAND }],
      ["wear-boots-dockhand-common", { s: BROWN, d: COAL }],
      ["study-goggles_up_orange", { p: BROWN, d: COAL, e: "#d9a24a" }],
      ["wear-gloves-layover-common", { d: BROWN }],
    ],
    used(0.35, 1),
  ),
  "captain-teal": outfit("Captain: teal cardigan and long skirt", [
    ["uniform-homeport-common", { s: SAND, d: BROWN }],
    ["wear-chest-homeport-common", { p: TEAL, s: SAND }],
    ["wear-legs-homeport-common", { m: NAVY }],
    ["wear-scarf-layover-common", { m: HIVIS }],
    ["wear-boots-undercity-common", { p: BROWN, m: SAND, d: COAL }],
  ]),
  "captain-dust": outfit(
    "Captain: grey dust coat",
    [
      ["uniform-drifter-common", { s: COAL, m: SAND }],
      ["wear-chest-drifter-common", { p: STEEL, m: SAND }],
      ["wear-boots-drifter-common", { p: COAL, m: SAND, d: COAL }],
      ["wear-hat-drifter-common", { p: COAL, d: BRICK }],
      ["wear-belt-drifter-common", { m: BRICK, d: COAL }],
    ],
    used(0.5, 2),
  ),
  "captain-flight": outfit("Captain: yellow flight suit", [
    ["uniform-skyhand-uncommon", { p: YELLOW, s: COAL }],
    ["wear-shoulders-garrison-common", { s: COAL, d: COAL }],
    ["wear-boots-skyhand-common", { s: COAL, d: COAL }],
    ["wear-belt-skyhand-common", { p: COAL, m: WHITE }],
    ["study-headset_orange", {}],
  ]),
  "store-keeper": outfit("Stores: green cardigan and glasses", [
    ["uniform-dockhand-common", { s: BROWN, m: WHITE }],
    ["wear-chest-homeport-common", { p: GREEN, s: WHITE }],
    ["wear-boots-layover-common", { p: BROWN, m: WHITE }],
    ["study-glasses", { d: COAL }],
  ]),
  "control-white": outfit("Control room: white shirt, orange headset", [
    ["uniform-skyhand-common", { p: WHITE, s: STEEL, m: NAVY }],
    ["wear-legs-regent-common", { d: NAVY }],
    ["wear-boots-regent-common", { m: WHITE, d: COAL }],
    ["study-headset_orange", {}],
  ]),
  "control-navy": outfit("Control room: navy jacket, blue headset", [
    ["uniform-garrison-common", { p: STEEL, s: NAVY }],
    ["wear-chest-garrison-common", { p: NAVY, s: STEEL }],
    ["wear-boots-garrison-common", { s: COAL, d: COAL }],
    ["study-headset_blue", { p: COAL, s: WHITE, a: WHITE, d: COAL }],
  ]),
  "control-freight": outfit("Control room: yellow vest over a brown shirt", [
    ["uniform-garrison-common", { p: BROWN, s: COAL }],
    ["wear-chest-dockhand-common", { p: YELLOW, s: COAL, m: WHITE }],
    ["wear-boots-dockhand-common", { s: BROWN, d: COAL }],
    ["study-headset_orange", {}],
  ]),
  "office-blue": outfit("Office: sky blue cardigan, long skirt", [
    ["uniform-homeport-common", { s: WHITE, d: NAVY }],
    ["wear-chest-homeport-common", { p: SKY, s: WHITE }],
    ["wear-legs-homeport-common", { m: NAVY }],
    ["wear-boots-homeport-common", { p: NAVY, s: WHITE, d: COAL }],
  ]),
  "office-waistcoat": outfit("Office: navy waistcoat and bow", [
    ["uniform-regent-common", { s: WHITE, d: NAVY }],
    ["wear-chest-dockhand-common", { p: NAVY, s: WHITE, m: YELLOW }],
    ["wear-bow-gala-common", { p: BRICK }],
    ["wear-boots-regent-common", { m: YELLOW, d: COAL }],
  ]),
  "hotel-host": outfit("Hotel: teal jacket, red scarf", [
    ["uniform-regent-common", { s: WHITE, d: COAL }],
    ["wear-chest-regent-common", { p: TEAL, s: WHITE, m: YELLOW }],
    ["wear-scarf-layover-common", { m: BRICK }],
    ["wear-boots-regent-common", { m: YELLOW, d: COAL }],
  ]),
  "reactor-white": outfit("Reactor: white suit with yellow, gauntlets", [
    ["uniform-skyhand-common", { p: WHITE, s: YELLOW, m: COAL }],
    ["wear-belt-skyhand-common", { p: YELLOW, m: COAL }],
    ["wear-gloves-machinist-common", { s: YELLOW, d: COAL }],
    ["wear-boots-skyhand-common", { s: YELLOW, m: WHITE, d: COAL }],
    ["study-headset_blue", { p: YELLOW, s: COAL, a: WHITE, d: COAL }],
  ]),
  "factory-teal": outfit(
    "Factory: teal coveralls and yellow cap",
    [
      ["uniform-machinist-uncommon", { p: TEAL, m: SAND }],
      ["wear-belt-machinist-common", { s: BROWN, d: COAL }],
      ["wear-gloves-machinist-common", { s: YELLOW, d: COAL }],
      ["wear-boots-machinist-common", { s: BROWN, d: COAL }],
      ["wear-hat-machinist-common", { p: YELLOW, s: COAL }],
    ],
    used(0.4),
  ),
  "refit-welder": outfit(
    "Refit: grey coveralls, orange apron, goggles",
    [
      ["uniform-machinist-uncommon", { p: STEEL, m: COAL }],
      ["wear-chest-machinist-common", { s: HIVIS, m: COAL, d: COAL }],
      ["wear-gloves-machinist-common", { s: HIVIS, d: COAL }],
      ["wear-boots-garrison-common", { s: STEEL, d: COAL }],
      ["study-goggles_up_orange", { p: COAL, d: COAL, e: "#d9a24a" }],
    ],
    used(0.5),
  ),
  "parts-fitter": outfit(
    "Parts: brick red coveralls and lamp cap",
    [
      ["uniform-machinist-rare", { p: BRICK, m: SAND }],
      ["wear-belt-machinist-uncommon", { s: BROWN, d: COAL }],
      ["wear-gloves-dockhand-common", { p: SAND, d: BROWN }],
      ["wear-boots-dockhand-common", { s: COAL, d: BROWN }],
      ["wear-hat-machinist-uncommon", { p: NAVY, s: COAL }],
    ],
    used(0.45),
  ),
  "suit-hand": outfit("Suit room: white and orange, headset", [
    ["uniform-skyhand-common", { p: WHITE, s: HIVIS, m: NAVY }],
    ["wear-belt-skyhand-common", { p: NAVY, m: WHITE }],
    ["wear-boots-skyhand-common", { s: HIVIS, m: WHITE, d: COAL }],
    ["study-headset_blue", { p: HIVIS, s: WHITE, a: WHITE, d: COAL }],
  ]),
} as const satisfies Record<string, StationOutfit>;

export type StationOutfitId = keyof typeof PORT | keyof typeof CLEAN;
export const STATION_OUTFITS: Readonly<Record<string, StationOutfit>> = {
  ...CLEAN,
  ...PORT,
};

/** Kinds of work, as the plans name them: the plain uniforms from before there were outfits. A plan
 * that says no more than the kind leaves the outfit to this table. */
const KIND = "wardrobe-study-clothing-";
const POOLS: Readonly<Record<string, readonly StationOutfitId[]>> = {
  civilian: [
    "travel-bomber",
    "travel-drifter",
    "travel-farmer",
    "travel-pilot",
    "travel-holiday",
    "trader-coat",
    "miner-shoreside",
    "shop-cardigan",
    "shop-blue",
  ],
  civilian_f: [
    "travel-skirt",
    "travel-gala",
    "travel-purple",
    "travel-bomber",
    "coffee-knit",
    "trader-coat",
    "shop-green",
    "travel-drifter",
  ],
  engineer: [
    "tech-orange",
    "tech-plant",
    "tech-coveralls",
    "dock-inspector",
    "dock-steward",
    "tech-engines",
  ],
  mechanic: [
    "dock-orange",
    "dock-loader",
    "dock-harness",
    "dock-fuel",
    "miner-lamp",
    "tech-coveralls",
  ],
  scientist: ["lab", "medic", "shop-suits"],
  security: ["guard-jacket", "guard-vest", "guard-sentry", "guard-desk"],
};
/** At the port nobody buys new clothes. The guards' plate is left to its guards. */
const PORT_POOL = (Object.keys(PORT) as (keyof typeof PORT)[]).filter(
  (id) => !id.startsWith("port-guard"),
);
const PORT_GUARDS = [
  "port-guard-jacket",
  "port-guard-vest",
  "port-guard-plate",
] as const;

/** Everybody who ships with the game, `[kind their post names, outfit]`. For a shop there is no kind:
 * a plan that names clothes for its keeper gets those. */
const OF_PERSON: Readonly<
  Record<string, readonly [kind: string, outfit: StationOutfitId]>
> = {
  "keystone.weapons": ["", "shop-armourer"],
  "keystone.armour": ["", "shop-outfitter"],
  "keystone.general": ["", "shop-cardigan"],
  "keystone.eva": ["", "shop-suits"],
  "keystone.engines": ["", "tech-engines"],
  "keystone.power": ["", "tech-orange"],
  "keystone.guns-and-shields": ["", "tech-coveralls"],
  "keystone.ship-hall": ["", "shop-broker"],
  "keystone.hull-and-paint": ["", "tech-painter"],
  "keystone.gunsmith": ["", "smith-dark"],
  "keystone.noodle-bar": ["", "cook-white"],
  "keystone.food-terrace": ["", "cook-teal"],
  "keystone.zenith-bar": ["", "bartender"],
  "keystone.freight": ["", "freight-clerk"],
  "keystone.orion-quartermaster": ["", "quartermaster"],
  "keystone.kiosk-1": ["", "coffee-plum"],
  "keystone.kiosk-2": ["", "shop-green"],
  "keystone.kiosk-3": ["", "cook-check"],
  "keystone.kiosk-4": ["", "shop-blue"],
  "keystone.kiosk-5": ["", "coffee-knit"],
  "keystone.kiosk-6": ["", "cook-yellow"],
  "keystone.kiosk-9": ["", "shop-range"],
  "keystone.kiosk-10": ["", "coffee-cap"],
  "keystone.kiosk-11": ["", "cook-navy"],
  "keystone.arrivals-gate": ["security", "guard-jacket"],
  "keystone.arrivals-baggage": ["security", "guard-vest"],
  "keystone.crew-checkpoint": ["security", "guard-sentry"],
  "keystone.camera-desk": ["security", "guard-desk"],
  "keystone.cargo-inspector": ["engineer", "dock-inspector"],
  "keystone.cargo-loader": ["mechanic", "dock-orange"],
  "keystone.berth-steward": ["engineer", "dock-steward"],
  "keystone.wharf-loader": ["mechanic", "dock-harness"],
  "keystone.visitor-lounge-1": ["civilian", "travel-pilot"],
  "keystone.visitor-lounge-2": ["scientist", "medic"],
  "keystone.visitor-atrium": ["civilian_f", "travel-skirt"],
  "keystone.visitor-terrace-1": ["mechanic", "miner-shoreside"],
  "keystone.visitor-terrace-2": ["civilian_f", "travel-gala"],
  "keystone.visitor-arrivals": ["civilian", "travel-holiday"],
  "keystone.store-clerk": ["mechanic", "store-keeper"],
  "keystone.traffic-1": ["engineer", "control-white"],
  "keystone.traffic-2": ["engineer", "control-navy"],
  "keystone.freight-control": ["engineer", "control-freight"],
  "keystone.office-clerk": ["civilian_f", "office-blue"],
  "keystone.counter-clerk": ["civilian", "office-waistcoat"],
  "keystone.hotel-host": ["civilian_f", "hotel-host"],
  "keystone.reactor-operator": ["engineer", "reactor-white"],
  "keystone.air-hand": ["engineer", "tech-plant"],
  "keystone.refinery-hand": ["mechanic", "dock-fuel"],
  "keystone.factory-hand": ["mechanic", "factory-teal"],
  "keystone.recycling-hand": ["mechanic", "dock-loader"],
  "keystone.refit-hand": ["mechanic", "refit-welder"],
  "keystone.parts-hand": ["mechanic", "parts-fitter"],
  "keystone.suit-fitter": ["engineer", "suit-hand"],
  "keystone.medic": ["scientist", "lab"],
  "tumbe.outpost-trader": ["", "trader-post"],
  "tumbe.freight": ["", "freight-outpost"],
  "tumbe.fuel-hand": ["mechanic", "dock-fuel"],
  "tumbe.plant-hand": ["engineer", "tech-plant"],
  "tumbe.loader": ["mechanic", "dock-loader"],
  "tumbe.visitor-hall": ["civilian", "miner-lamp"],
  "tumbe.visitor-quay": ["civilian_f", "travel-purple"],
  "tumbe.tank-hand": ["mechanic", "dock-harness"],
  "nelcynda.outpost-trader": ["", "port-trader"],
  "nelcynda.freight": ["", "port-freight"],
  "nelcynda.port-clinic": ["", "port-medic"],
  "nelcynda.fuel-hand": ["mechanic", "port-dungarees"],
  "nelcynda.plant-hand": ["engineer", "port-apron"],
  "nelcynda.loader": ["mechanic", "port-loader"],
  "nelcynda.visitor-hall": ["civilian", "port-dust-coat"],
  "nelcynda.visitor-quay": ["civilian_f", "port-hood"],
  "nelcynda.heavy-1": ["mechanic", "port-guard-jacket"],
  "nelcynda.heavy-2": ["engineer", "port-guard-vest"],
  "nelcynda.heavy-pier": ["mechanic", "port-guard-pier"],
  "nelcynda.pier-desk": ["mechanic", "port-lookout"],
  "nelcynda.heavy-row": ["engineer", "port-guard-plate"],
  "nelcynda.bar-hand": ["civilian", "port-bar"],
  "nelcynda.board-hand": ["civilian", "port-bookmaker"],
  "nelcynda.stall-hand": ["civilian_f", "port-shawl"],
  "nelcynda.visitor-row": ["civilian_f", "port-one-sleeve"],
  "nelcynda.punter-1": ["mechanic", "port-flight-suit"],
  "nelcynda.punter-2": ["civilian_f", "port-chest-rig"],
  "nelcynda.sleeper-row": ["civilian", "port-sleeper"],
};

export interface Dressed {
  /** `npcId`. */
  id: string;
  planId: string;
  /** What the plan says: an outfit, a kind of work, or nothing. */
  clothes?: string;
  guard: boolean;
}
/** An outfit for each of these people, by their id. Those a plan or the table names come first; the
 * others take one that nobody in the list wears yet, as long as there is one. */
export function dressPeople(
  people: readonly Dressed[],
): ReadonlyMap<string, StationOutfitId> {
  const out = new Map<string, StationOutfitId>(),
    taken = new Set<string>();
  const wear = (id: string, planId: string, outfit: StationOutfitId) => {
    out.set(id, outfit);
    taken.add(`${planId}:${outfit}`);
  };
  const open = people.filter(({ id, planId, clothes }) => {
    const named = OF_PERSON[id];
    if (clothes && Object.hasOwn(STATION_OUTFITS, clothes))
      wear(id, planId, clothes as StationOutfitId);
    else if (named && (!clothes || clothes === KIND + named[0]))
      wear(id, planId, named[1]);
    else return !clothes || clothes.startsWith(KIND);
    return false;
  });
  for (const { id, planId, clothes, guard } of open) {
    const pool =
        planId === "nelcynda"
          ? guard
            ? PORT_GUARDS
            : PORT_POOL
          : (POOLS[(clothes ?? "").slice(KIND.length)] ?? POOLS.civilian!),
      first = hash(id) % pool.length,
      turn = pool.map((_, i) => pool[(first + i) % pool.length]!);
    wear(
      id,
      planId,
      turn.find((o) => !taken.has(`${planId}:${o}`)) ?? turn[0]!,
    );
  }
  return out;
}
function hash(id: string) {
  let n = 0x811c9dc5;
  for (const letter of id) n = Math.imul(n ^ letter.charCodeAt(0), 0x01000193);
  return (n ^ (n >>> 15)) >>> 0;
}
