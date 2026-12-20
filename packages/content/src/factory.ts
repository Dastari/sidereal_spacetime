// Draft plant settings for the production planner. The repair bay keeps its
// separate, pinned onboard recipes and does not acquire new utility drains.
import type { Facility, Product } from "./industry-core";

function machine(
  process: string,
  widthM: number,
  depthM: number,
  heatKw: number,
  fuelKw: number,
  bufferUnits: number,
  frame: string,
) {
  return { process, widthM, depthM, heatKw, fuelKw, bufferUnits, frame };
}
// Heat is the required capacity of the coolant return. Fuel is delivered
// thermal energy, separate from the existing electrical load in FACILITIES.
export const FACTORY_PROFILES = {
  extractor: machine(
    "Cut and separate",
    3,
    2,
    4,
    0,
    32,
    "servo sensor-head bearing filter",
  ),
  smelter: machine(
    "Melt and cast",
    3,
    2,
    42,
    24,
    64,
    "heat-exchanger pressure-vessel field-coil",
  ),
  chemical_refinery: machine(
    "Separate and condense",
    3,
    2,
    28,
    10,
    64,
    "valve pressure-vessel filter heat-exchanger",
  ),
  polymer_plant: machine(
    "Polymerise and extrude",
    3,
    2,
    16,
    0,
    48,
    "valve pressure-vessel cooling-loop nozzle",
  ),
  composite_fabricator: machine(
    "Lay up and cure",
    4,
    2,
    25,
    0,
    48,
    "servo pressure-seal cooling-loop alloy-sheet",
  ),
  advanced_alloy_forge: machine(
    "Hydraulic press",
    4,
    2,
    80,
    0,
    96,
    "heat-exchanger field-coil graphite magnetic-rail",
  ),
  biotech_vat: machine(
    "Culture and harvest",
    3,
    2,
    12,
    0,
    48,
    "filter pressure-vessel optics cooling-loop",
  ),
  capital_forge: machine(
    "Induction forge",
    5,
    3,
    210,
    65,
    128,
    "heat-exchanger pressure-vessel drive-bell field-coil",
  ),
  drydock: machine(
    "Assemble and launch",
    8,
    4,
    410,
    0,
    16384,
    "servo turret-ring launch-rail logic-board",
  ),
  fabricator_sm: machine(
    "Print and finish",
    2,
    2,
    5,
    0,
    1024,
    "servo weld-head logic-board",
  ),
  fabricator_md: machine(
    "Machine and fit",
    3,
    2,
    24,
    0,
    2048,
    "servo weld-head logic-board bearing",
  ),
  fabricator_lg: machine(
    "Assemble on gantry",
    5,
    3,
    76,
    0,
    8192,
    "servo weld-head turret-ring heat-exchanger",
  ),
  recycler: machine(
    "Shred and sort",
    3,
    2,
    17,
    0,
    48,
    "servo bearing magnetic-rail filter",
  ),
} satisfies Record<Facility, ReturnType<typeof machine>>;

const liquids = new Set(
  "lithium-brine acidic-brine crude-hydrocarbons distilled-water liquid-hydrogen liquid-oxygen ammonia methanol plastics-feedstock industrial-acids ceramic-slurry neutron-paste coolant polymer-resin thermal-gel cryoresin neurogel med-gel".split(
    " ",
  ),
);
const gases = new Set([
  "hydrogen-gas",
  "nitrogen-gas",
  "helium-3",
  "inert-gas",
]);
export function transportFor(product: Product) {
  if (liquids.has(product.id)) return "liquid";
  if (gases.has(product.id)) return "gas";
  if (product.massKg > 40 || product.id.startsWith("ship:")) return "gantry";
  return "belt";
}

// Input and output quantities are kg per batch. Other bulk products use
// the standard recipe yield. Grades with costly separation run longer.
export const refineryRuns: Record<string, readonly [number, number, number]> = {
  "iron-ingot": [10, 8, 8],
  "nickel-ingot": [10, 7, 12],
  "copper-cathode": [10, 8, 10],
  "titanium-sponge": [12, 6, 18],
  "aluminum-ingot": [12, 7, 14],
  "tungsten-bar": [12, 5, 24],
  "chromium-metal": [10, 6, 16],
  "cobalt-metal": [10, 5, 15],
  "silicon-wafer": [10, 6, 20],
  glass: [10, 9, 9],
  "carbon-powder": [10, 9, 8],
  graphite: [10, 8, 14],
  "refined-sulfur": [10, 8, 10],
  "rare-earth-oxides": [12, 4, 22],
  "lithium-salts": [12, 5, 18],
  "enriched-uranium": [16, 3, 32],
  "distilled-water": [10, 9, 12],
  "liquid-hydrogen": [10, 8, 18],
  "liquid-oxygen": [10, 7, 14],
  "aetherite-shards": [8, 5, 21],
  "void-salt-crystals": [8, 6, 18],
  "phase-quartz-lattice": [8, 4, 28],
  "graviton-flakes": [8, 5, 24],
  "neutron-paste": [8, 3, 32],
  "reclaimed-alloy": [10, 6, 10],
};
