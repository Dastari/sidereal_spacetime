import { tunedRow } from "./economy-factors";
import { tuneBatch } from "./recipe-settings";
// Proposed industrial revision. A unit of bulk stock weighs 1 kg. Finished
// articles use the mass of their live definition. Existing prices stay intact.
export const INDUSTRY_REVISION = 1;
// [operating power in kW, minimum cycle in seconds]
export const FACILITIES = {
  extractor: [10, 2],
  smelter: [60, 8],
  chemical_refinery: [48, 12],
  polymer_plant: [30, 10],
  composite_fabricator: [55, 16],
  advanced_alloy_forge: [130, 6],
  biotech_vat: [35, 32],
  capital_forge: [350, 45],
  drydock: [850, 90],
  fabricator_sm: [12, 6],
  fabricator_md: [45, 12],
  fabricator_lg: [140, 24],
  recycler: [30, 10],
} as const;
export type Facility = keyof typeof FACILITIES;
/** Where cut crystals take up a charge, aboard a ship (`world/crystal-charging`). */
export const PLASMA_STORM = "plasma storm";
export type Bill = Record<string, number>;
export type Recipe = {
  id: string;
  facility: Facility;
  seconds: number;
  energyKj: number;
  output: number;
  inputs: Bill;
  /** Left over beside the output, and lost in a machine with one outlet. */
  waste?: Bill;
};
/** Waste that is thrown away wherever it comes out. */
const THROWN_AWAY = "slag";
/** What a machine gives beside its product: only from the medium size up is there a second outlet. */
export const besideProduct = (
  recipe: Pick<Recipe, "waste"> | undefined,
  size: string,
): (readonly [id: string, units: number])[] =>
  size === "sm"
    ? []
    : Object.entries(recipe?.waste ?? {}).filter(([id]) => id !== THROWN_AWAY);
export type Product = {
  id: string;
  name: string;
  massKg: number;
  costCredits: number;
  tier: number;
  model: string;
  source?: string;
  /** No recipe of today needs it. Only old records and the test factory still name it. */
  setAside?: true;
  recipe?: Recipe;
  /** The other way to it: out of scrap, in a recycler (#1045). */
  recycled?: Recipe;
  /** Made aboard a ship in the heart of a plasma storm. No machine can be told to do that. */
  charged?: Omit<Recipe, "facility">;
};
const again = new WeakMap<Recipe, Product>();
/** A product as this kind of machine makes it: the recycler works by recipes of its own. */
export function madeIn(p: Product, facility: Facility): Product {
  if (facility !== "recycler" || !p.recycled) return p;
  let made = again.get(p.recycled);
  if (!made) again.set(p.recycled, (made = { ...p, recipe: p.recycled }));
  return made;
}

// Shared recipe pins for onboard manufacturing. Importing the entire catalogue
// here would also load every prefab and the offline catalogue builder on the server.
export const WRITTEN_REPAIR_RECIPES = {
  "repair-drone": {
    inputs: {
      "drone-frame": 2,
      "flight-controller": 1,
      microdrive: 2,
      "weld-head": 1,
      "battery-cell": 2,
    },
    seconds: 42,
    output: 1,
  },
  "patch-kit": {
    inputs: { "alloy-sheet": 1, "pressure-seal": 1 },
    seconds: 6,
    output: 2,
  },
} as const;

export const REPAIR_RECIPES = {
  "repair-drone": tuneBatch(
    "make:repair-drone",
    "Hull repair drone",
    WRITTEN_REPAIR_RECIPES["repair-drone"],
  ),
  "patch-kit": tuneBatch(
    "make:patch-kit",
    "Patch kit",
    WRITTEN_REPAIR_RECIPES["patch-kit"],
  ),
};

export const REPAIR_DEFAULTS = {
  cell: 1,
  splice: 1,
  component: 120,
  machine: 120,
  wait: 10,
  patchPart: 12,
  patchHole: 5,
  perKit: 3,
  longest: 30,
  partShare: 0.05,
  holeShare: 0.05,
};
export const REPAIRS = tunedRow(
  "repairs",
  "Repairs",
  REPAIR_DEFAULTS,
  {
    cell: ["Full hull cell", "kits", 1, 64],
    splice: ["Severed conduit", "kits", 1, 64],
    component: ["Component repair per kit", "HP", 1, 10000],
    machine: ["Machine repair per kit", "HP", 1, 10000],
    wait: ["Station machine repair", "min", 1, 1440],
    patchPart: ["Emergency part patch", "s", 1, 30, 1],
    patchHole: ["Emergency hull patch", "s", 1, 60, 1],
    perKit: ["Hand repair per kit", "s", 0.1, 60, 1],
    longest: ["Longest hand repair", "s", 15, 600, 1],
    partShare: ["Patched part health", "share", 0.01, 0.1, 3],
    holeShare: ["Patched hull integrity", "share", 0.01, 0.1, 3],
  },
  true,
);
