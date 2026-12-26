// Draft plant settings for the production planner. The repair bay keeps its
// separate, pinned onboard recipes and does not acquire new utility drains.
import { OPEN_TECHNOLOGY } from "./technology-open";
import type { Technology } from "./technology";
import type { Facility, Product } from "./industry-core";
import type { ShipThemeId } from "./ship-prefab";
import { SHOP_CARRY_MAX_KG } from "./station-shops";

/** Factions with factories of their own. Every machine is exported once for each. The Common Watch
 * guards stations and makes nothing. */
export const FACTORY_THEMES = [
  "federation",
  "riftjack",
  "aurelian",
  "industrial",
  "crystalline",
] as const satisfies readonly ShipThemeId[];

function machine(
  process: string,
  widthM: number,
  depthM: number,
  heatKw: number,
  fuelKw: number,
  bufferUnits: number,
) {
  return { process, widthM, depthM, heatKw, fuelKw, bufferUnits };
}
// Heat is the required capacity of the coolant return. Fuel is delivered
// thermal energy, separate from the existing electrical load in FACILITIES.
export const FACTORY_PROFILES = {
  extractor: machine("Cut and separate", 3, 2, 4, 0, 32),
  smelter: machine("Melt and cast", 3, 2, 42, 24, 64),
  chemical_refinery: machine("Separate and condense", 3, 2, 28, 10, 64),
  polymer_plant: machine("Polymerise and extrude", 3, 2, 16, 0, 48),
  composite_fabricator: machine("Lay up and cure", 4, 2, 25, 0, 48),
  advanced_alloy_forge: machine("Hydraulic press", 4, 2, 80, 0, 96),
  biotech_vat: machine("Culture and harvest", 3, 2, 12, 0, 48),
  capital_forge: machine("Induction forge", 5, 3, 210, 65, 128),
  drydock: machine("Assemble and launch", 8, 4, 410, 0, 32768),
  fabricator_sm: machine("Print and finish", 2, 2, 5, 0, 1024),
  fabricator_md: machine("Machine and fit", 3, 2, 24, 0, 2048),
  // Holds the 27 t of the largest reactor.
  fabricator_lg: machine("Assemble on gantry", 5, 3, 76, 0, 32768),
  recycler: machine("Shred and sort", 3, 2, 17, 0, 48),
} satisfies Record<Facility, ReturnType<typeof machine>>;

/** Readable machine names shared by client tooltips/windows and server wreck labels. */
export const FACILITY_NAMES: Readonly<Record<Facility, string>> = {
  extractor: "Extractor",
  smelter: "Smelter",
  chemical_refinery: "Refinery",
  polymer_plant: "Polymer plant",
  composite_fabricator: "Composite fabricator",
  advanced_alloy_forge: "Press",
  biotech_vat: "Plant vat",
  capital_forge: "Capital forge",
  drydock: "Drydock",
  // The rules number these by the size of what they build, not of the machine.
  fabricator_sm: "Parts fabricator",
  fabricator_md: "Module fabricator",
  fabricator_lg: "Heavy fabricator",
  recycler: "Recycler",
};
const SIZE_NAMES: Readonly<Record<MachineSize, string>> = {
  sm: "Small",
  md: "Medium",
  lg: "Large",
  xl: "Extra large",
};
export const machineName = (facility: Facility, size: MachineSize) =>
  `${SIZE_NAMES[size]} ${FACILITY_NAMES[facility].toLowerCase()}`;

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
  // A gun or a pair of boots is one thing for a hand, not goods for a belt.
  if (product.massKg > 40 || /^(ship|item):/.test(product.id)) return "gantry";
  return "belt";
}
/** Finished things that nobody carries away: every ship part, and an item heavier than what a shop puts
 * into a bag. They go to the Freight exchange (#1436). */
export const goesToFreight = ({ id, massKg }: Pick<Product, "id" | "massKg">) =>
  id.startsWith("component:") ||
  (id.startsWith("item:") && massKg > SHOP_CARRY_MAX_KG);

// Input and output quantities are kg per batch. Other bulk products use
// the standard recipe yield. Grades with costly separation run longer.
export const refineryRuns: Record<string, readonly [number, number, number]> = {
  "titanium-sponge": [12, 6, 18],
  "aluminum-ingot": [12, 7, 14],
  "tungsten-bar": [12, 5, 24],
  "chromium-metal": [10, 6, 16],
  "cobalt-metal": [10, 5, 15],
  graphite: [10, 8, 14],
  "refined-sulfur": [10, 8, 10],
  "rare-earth-oxides": [12, 4, 22],
  "lithium-salts": [12, 5, 18],
  "aetherite-shards": [8, 5, 21],
  "void-salt-crystals": [8, 6, 18],
  "graviton-flakes": [8, 5, 24],
  "neutron-paste": [8, 3, 32],
  "reclaimed-alloy": [10, 6, 10],
  voidsteel: [10, 9, 24],
  "aetherium-alloy": [10, 9, 24],
  gravimetal: [10, 9, 24],
  "phase-nickel": [10, 9, 24],
  "sunforged-alloy": [10, 9, 24],
  "neutronium-laminate": [10, 9, 24],
};

export const MACHINE_SIZES = ["sm", "md", "lg", "xl"] as const;
export type MachineSize = (typeof MACHINE_SIZES)[number];
export const MACHINE_CLIPS = [
  "off",
  "on",
  "idle",
  "processing",
  "error",
] as const;
export type MachinePort = {
  name: string;
  kind: "manual" | "solid" | "fluid" | "power" | "coolant" | "fuel";
  direction: "in" | "out";
  position: [number, number, number];
  normal: [number, number, number];
};

/** Machines whose recipes never take a fluid. */
const DRY = new Set<Facility>([
  "extractor",
  "smelter",
  "recycler",
  "fabricator_lg",
]);
/** A pipe inlet sits this far behind the belt of its lane, above a floor cell
 * that no belt of the machine uses. */
const PIPE_OFFSET_M = 0.84;

/** Model coordinates in metres, centred in plan, Z up. SM has two UI interaction points.
 * Only solid and fluid connectors accept product routes. Larger machines have
 * one belt inlet and one pipe inlet per lane, side by side on the intake face. */
/** Drawn with fewer triangles, the same to look at, since R006 (#778). */
const LIGHTER = new Set<Facility>(["recycler", "chemical_refinery"]);
/** Technology models live in the runtime factory directory. A theme paints
 * a shared mesh. Unknown and locked levels retain the existing machine. */
const modeledMachines = new Set<Facility>([
  "fabricator_lg",
  "fabricator_sm",
  "composite_fabricator",
  "smelter",
  "fabricator_md",
  "advanced_alloy_forge",
  "chemical_refinery",
]);
export function machineTechnology(
  id: Facility,
  level: Technology = 1,
): Technology {
  return modeledMachines.has(id) &&
    Number.isInteger(level) &&
    level > 1 &&
    level <= OPEN_TECHNOLOGY
    ? level
    : 1;
}
/** Fitting a wet lap changes the working end of the refinery. It keeps
 * the same building, power connections and process lanes. */
export function machineTool(id: Facility, target?: string) {
  return id === "chemical_refinery" && target === "phase-quartz-lattice"
    ? "crystal"
    : id;
}
export function machineTechnologyIcon(
  id: Facility,
  size: MachineSize,
  level: Technology,
  target?: string,
) {
  const t = machineTechnology(id, level);
  const tool = machineTool(id, target);
  return t === 1
    ? undefined
    : `/assets/factory/technology/r001/${tool}/${tool}.t${t}.${size}.png`;
}
/** The model of a machine, below `assets/art-library/` and `/assets/factory/`.
 * Only small machines have belt gates over their hand trays, since R005. */
export const machineModelPath = (
  id: Facility,
  theme: string,
  size: MachineSize,
  level: Technology = 1,
  far = false,
  target?: string,
) => {
  const t = machineTechnology(id, level);
  const tool = machineTool(id, target);
  if (t > 1)
    return `technology/r001/${tool}/${tool}.t${t}.${size}${far ? "-far" : ""}.glb`;
  const revision = LIGHTER.has(id) ? "r006" : size === "sm" ? "r005" : "r004";
  return `industry/${revision}/${id}/${theme}-${size}.glb`;
};

export function machineLayout(id: Facility, size: MachineSize) {
  const profile = FACTORY_PROFILES[id];
  const lanes = MACHINE_SIZES.indexOf(size) + 1;
  if (!lanes) throw Error("Invalid machine size");
  const { widthM, depthM } = profile;
  const ports: MachinePort[] = [];
  const add = (
    kind: MachinePort["kind"],
    direction: MachinePort["direction"],
    x: number,
    y: number,
    z: number,
    lane = 0,
  ) => {
    const name =
      (kind === "power" ? "power" : kind + "_" + direction) +
      (lane ? "_" + (lane + 1) : "");
    const normal: MachinePort["normal"] = !z
      ? [0, 0, -1]
      : kind === "fluid" && direction === "out"
        ? [0, 1, 0]
        : [direction === "in" ? -1 : 1, 0, 0];
    ports.push({ name, kind, direction, position: [x, y, z], normal });
  };
  for (let i = 0; i < lanes; i++) {
    const y = (i - (lanes - 1) / 2) * depthM;
    add("power", "in", 0, y, 0, i);
    add("coolant", "in", -0.36, y, 0, i);
    add("coolant", "out", 0.36, y, 0, i);
    if (profile.fuelKw) add("fuel", "in", 0, y + 0.4, 0, i);
    if (size === "sm") {
      // Loaded by hand, by one belt each way, or both (owner, 2026-12-23).
      add("manual", "in", 0.25 - widthM / 2, 0, 0.56);
      add("manual", "out", widthM / 2 - 0.25, 0, 0.56);
    }
    if (id !== "extractor") add("solid", "in", -widthM / 2, y, 0.56, i);
    add("solid", "out", widthM / 2, y, 0.56, i);
    if (size !== "sm" && !DRY.has(id))
      add("fluid", "in", -widthM / 2, y + PIPE_OFFSET_M, 0.41, i);
  }
  if (size !== "sm") {
    const rear = (depthM * lanes) / 2;
    if (
      [
        "extractor",
        "chemical_refinery",
        "biotech_vat",
        "polymer_plant",
        "fabricator_sm",
      ].includes(id)
    )
      add("fluid", "out", 0.34, rear, 0.41);
  }
  return { widthM, depthM: depthM * lanes, lanes, ports };
}
