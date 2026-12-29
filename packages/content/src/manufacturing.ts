import { recipeReader } from "./recipe-settings";
import { shipAmmoItemId } from "./ship-ammunition";
import { isJumpPart, jumpPartModel } from "./jump-parts";
import { hasShipHead, wholeHeadModel } from "./ship-cameras";
import { substance } from "./contraband";
import { silencerItem } from "./silencers";
import { shipCoverItem } from "./ship-covers";
import { isFound } from "./never-made";
import {
  FACTORY_PROFILES,
  MACHINE_SIZES,
  machineModelPath,
  refineryRuns,
} from "./factory";
import { INVENTORY_DEFINITIONS, type InventoryDefinition } from "./inventory";
import { playerShipComponents } from "./ship-components-source";
import {
  CRYSTAL_CHARGE,
  inGoodsCatalogue,
  plainPartId,
  technologyBill,
  technologyOf,
} from "./technology";
import { shipPart } from "./ship-part-items";
import { FED_SENTINEL, PREFAB_SHIPS, SMALL_CRAFT } from "./prefabs/index";
import { machineBuildPrice } from "./build-prices";
import { jumpDriveCrystalKg, shipMaterials } from "./ship-materials";
import { defaultPrefabComponentCatalog } from "./ship-prefab-catalog";
import { shipPartPrice } from "./goods-prices";

import {
  FACILITIES,
  PLASMA_STORM,
  WRITTEN_REPAIR_RECIPES,
  type Facility,
  type Bill,
  type Product,
} from "./industry-core";
export * from "./industry-core";
/** What comes out of rock, with credits for one kilogram. */
const RAW: Record<string, Bill> = {
  "ferric asteroid": { "iron-ore": 1, "nickel-ore": 2 },
  "rocky asteroid": {
    ...{ "copper-ore": 1, silica: 5 },
    // For ship parts of technology 4 and 5.
    ...(inGoodsCatalogue("titanium-ore") && { "titanium-ore": 7 }),
  },
  "carbonaceous asteroid": { "carbonaceous-rock": 1 },
  "comet core": { "water-ice": 1, "phase-quartz": 36 },
  "radioactive deposit": { uraninite: 1 },
  "recovered wreckage": { "raw-scrap": 1 },
  // Never made for themselves: what other recipes leave over (`waste`).
  "left over": { slag: 1 },
};
type Chain = readonly [
  facility: Facility,
  seconds: number,
  output: number,
  inputs: string,
  waste?: Bill,
];
/** The production chains (#1045, approved by the owner on 2026-12-25), kilograms in and out. An
 * input without a number is one. Wiki: Design/Features/Proposed/Production Chains. */
const CHAINS: Record<string, Chain> = {
  "iron-ingot": ["smelter", 8, 8, "10 iron-ore", { slag: 2 }],
  "nickel-ingot": ["smelter", 12, 7, "10 nickel-ore", { slag: 3 }],
  "copper-cathode": ["smelter", 10, 8, "10 copper-ore", { slag: 2 }],
  glass: ["smelter", 9, 9, "10 silica"],
  "silicon-wafer": ["smelter", 20, 6, "10 silica", { slag: 4 }],
  "carbon-powder": ["smelter", 8, 9, "10 carbonaceous-rock"],
  "plastics-feedstock": [
    "chemical_refinery",
    12,
    8,
    "10 carbonaceous-rock",
    { slag: 2 },
  ],
  "polymer-resin": ["polymer_plant", 10, 9, "10 plastics-feedstock"],
  "reinforced-polymer": [
    "polymer_plant",
    10,
    9,
    "5 polymer-resin 5 carbon-powder",
  ],
  "distilled-water": ["chemical_refinery", 12, 9, "10 water-ice"],
  "liquid-oxygen": [
    "chemical_refinery",
    14,
    7,
    "10 distilled-water",
    { "liquid-hydrogen": 3 },
  ],
  // The same water: a small refinery has one outlet and loses the other half, a larger one keeps both.
  "liquid-hydrogen": [
    "chemical_refinery",
    14,
    3,
    "10 distilled-water",
    { "liquid-oxygen": 7 },
  ],
  "enriched-uranium": ["chemical_refinery", 32, 3, "16 uraninite"],
  ...(inGoodsCatalogue("titanium-sponge") && {
    "titanium-sponge": ["smelter", 18, 6, "12 titanium-ore", { slag: 6 }],
  }),
  "phase-quartz-lattice": [
    "chemical_refinery",
    28,
    4,
    "8 phase-quartz",
    { slag: 4 },
  ],
  "alloy-sheet": ["advanced_alloy_forge", 6, 10, "10 iron-ingot"],
  "metal-frame": ["advanced_alloy_forge", 8, 10, "8 iron-ingot 2 nickel-ingot"],
  wire: ["fabricator_sm", 6, 2, "copper-cathode polymer-resin"],
  "pressure-seal": ["fabricator_sm", 6, 1, "reinforced-polymer"],
  // Iron oxide is the pigment; slag stays factory waste rather than a carried item.
  "hull-paint": ["chemical_refinery", 12, 9, "5 polymer-resin 5 iron-ore"],
  "armor-liner": ["composite_fabricator", 16, 2, "polymer-resin carbon-powder"],
  // Plants grow on water and carbon. Slag never leaves a machine, so it feeds nothing (#1437).
  greens: ["biotech_vat", 32, 8, "8 distilled-water 2 carbon-powder"],
  "med-gel": ["biotech_vat", 32, 9, "5 greens 5 distilled-water"],
  "logic-board": ["fabricator_sm", 6, 3, "silicon-wafer polymer-resin wire"],
  coil: ["fabricator_sm", 6, 2, "wire iron-ingot"],
  servo: ["fabricator_sm", 6, 3, "coil metal-frame logic-board"],
  "battery-cell": [
    "fabricator_sm",
    6,
    3,
    "nickel-ingot carbon-powder copper-cathode",
  ],
  optics: ["fabricator_sm", 6, 2, "glass alloy-sheet"],
  "pressure-vessel": ["fabricator_sm", 6, 3, "2 alloy-sheet pressure-seal"],
  "heat-exchanger": ["fabricator_sm", 6, 2, "copper-cathode alloy-sheet"],
  barrel: ["fabricator_sm", 6, 2, "metal-frame nickel-ingot"],
  nozzle: ["fabricator_sm", 6, 2, "alloy-sheet nickel-ingot"],
  cartridge: ["fabricator_sm", 6, 3, "copper-cathode iron-ingot carbon-powder"],
  "drone-frame": ["fabricator_sm", 6, 2, "metal-frame armor-liner"],
  "flight-controller": ["fabricator_sm", 6, 2, "logic-board optics"],
  microdrive: ["fabricator_sm", 6, 2, "coil alloy-sheet"],
  "weld-head": ["fabricator_sm", 6, 2, "nozzle coil"],
};
/** What a recycler gets out of scrap (#1045, #422): seconds, units out, units in. It sorts for one
 * metal at a time and loses the rest, so scrap never gives back what it was made of. */
const RECYCLED: Record<string, readonly [number, number, string]> = {
  "iron-ingot": [10, 7, "10 raw-scrap"],
  "copper-cathode": [10, 2, "10 raw-scrap"],
};
function parse(inputs: string): Bill {
  const bill: Bill = {};
  for (const [, n, id] of inputs.matchAll(/(?:(\d+) )?([a-z][a-z-]*)/g))
    bill[id!] = Number(n ?? 1);
  return bill;
}

/* Goods that no recipe above uses any more (owner decision 2026-12-25). They stay readable, for old
 * records and the test factory, but no new thing may need one: `setAside`. */
const SET_ASIDE_RAW = {
  "ferric asteroid": ["chromite-ore", "cobalt-ore"],
  "rocky asteroid": [
    "titanium-ore",
    "bauxite",
    "tungsten-ore",
    "rare-earth-concentrate",
  ],
  "carbonaceous asteroid": ["sulfur", "crude-hydrocarbons"],
  "salt flats": ["lithium-brine", "chlorine-salts", "acidic-brine"],
  "comet core": ["methane-ice", "ammonia-ice"],
  "gas giant atmosphere": ["hydrogen-gas", "helium-3", "nitrogen-gas"],
  "rift deposit": [
    "aetherite-crystal",
    "void-salt",
    "graviton-shale",
    "neutron-dust",
  ],
  "living reef": ["sunspine-coral", "mycelium-bloom", "cryoflora-resin"],
};
// Each line defines one recipe. Repeated sources express proportions at
// assembly. Refining losses and fabrication offcuts never create mass.
const SET_ASIDE: Partial<Record<Facility, string>> = {
  smelter: `
titanium-sponge titanium-ore
aluminum-ingot bauxite
tungsten-bar tungsten-ore
chromium-metal chromite-ore
cobalt-metal cobalt-ore
graphite carbon-powder
refined-sulfur sulfur
rare-earth-oxides rare-earth-concentrate
steel iron-ingot iron-ingot iron-ingot carbon-powder
stainless-steel iron-ingot chromium-metal nickel-ingot
titanium-alloy titanium-sponge aluminum-ingot
alnico aluminum-ingot nickel-ingot cobalt-metal
nichrome nickel-ingot chromium-metal
tungsten-steel steel tungsten-bar
duralumin aluminum-ingot copper-cathode
copper-nickel copper-cathode nickel-ingot
cobalt-superalloy cobalt-metal nickel-ingot chromium-metal`,
  chemical_refinery: `
lithium-salts lithium-brine
ammonia ammonia-ice
methanol methane-ice distilled-water
industrial-acids refined-sulfur acidic-brine chlorine-salts
ceramic-slurry silica distilled-water
aetherite-shards aetherite-crystal
void-salt-crystals void-salt
graviton-flakes graviton-shale
neutron-paste neutron-dust
coolant distilled-water ammonia methanol
inert-gas nitrogen-gas`,
  polymer_plant: `
thermal-gel polymer-resin coolant`,
  composite_fabricator: `
carbon-fiber carbon-powder polymer-resin
fiberglass silica polymer-resin
ceramic-matrix carbon-fiber ceramic-slurry
titanium-ceramic-plate titanium-alloy ceramic-matrix
aetherglass glass aetherite-shards rare-earth-oxides
void-weave sunspine-fibers void-salt-crystals polymer-resin
phase-mesh carbon-fiber phase-quartz-lattice
cryoceramic ceramic-slurry cryoresin tungsten-bar
lattice-foam phase-mesh reinforced-polymer`,
  advanced_alloy_forge: `
voidsteel steel void-salt-crystals nickel-ingot
aetherium-alloy titanium-alloy aetherite-shards
gravimetal tungsten-bar graviton-flakes cobalt-metal
phase-nickel nickel-ingot phase-quartz-lattice
sunforged-alloy aluminum-ingot titanium-alloy sunspine-fibers
neutronium-laminate titanium-alloy neutron-paste`,
  biotech_vat: `
sunspine-fibers sunspine-coral
mycelial-substrate mycelium-bloom
cryoresin cryoflora-resin
graviflex mycelial-substrate graviton-flakes cryoresin
neurogel mycelial-substrate rare-earth-oxides industrial-acids
sunspine-bioplastic sunspine-fibers polymer-resin mycelial-substrate
symbiotic-ship-tissue sunspine-bioplastic graviflex`,
  capital_forge: `
shadow-hull-plating voidsteel void-weave
arc-circuit-assembly aetherium-alloy aetherglass neurogel
inertial-core-housing gravimetal phase-mesh
stellar-engine-casing sunforged-alloy cryoceramic
citadel-armor neutronium-laminate phase-nickel`,
  recycler: "reclaimed-alloy raw-scrap",
  fabricator_sm: `
bearing stainless-steel graphite
sensor-head optics logic-board
cooling-loop copper-nickel coolant
power-stage battery-cell logic-board coil
valve bearing pressure-seal steel
receiver bearing steel reinforced-polymer
magnetic-rail coil tungsten-steel cooling-loop
pressure-bladder pressure-seal fiberglass
warhead reinforced-polymer steel power-stage
filter graphite fiberglass`,
  fabricator_md: `
field-coil coil cooling-loop power-stage
drive-bell nozzle microdrive heat-exchanger cobalt-superalloy
rotary-feed servo receiver
turret-ring bearing servo steel
guidance flight-controller microdrive power-stage
missile-body guidance pressure-vessel warhead liquid-hydrogen
reactor-stack field-coil pressure-vessel heat-exchanger
launch-rail bearing servo logic-board
bulkhead steel pressure-seal fiberglass`,
};
/** Ship parts by kind, in equal shares of weight: a case or a frame, and what makes it work. */
const PARTS: Record<string, string> = {
  "ion-drive": "alloy-sheet nozzle coil",
  "thrust-block": "alloy-sheet nozzle pressure-vessel",
  rcs: "alloy-sheet nozzle",
  "vtol-thruster": "alloy-sheet nozzle servo",
  "resonance-drive": "alloy-sheet nozzle coil phase-quartz-lattice",
  // And the crystal: `jumpDriveCrystalKg`.
  "warp-drive": "metal-frame coil heat-exchanger",
  "quantum-tank": "alloy-sheet pressure-vessel",
  reactor: "alloy-sheet heat-exchanger pressure-vessel enriched-uranium",
  "aux-generator": "alloy-sheet coil pressure-vessel",
  battery: "alloy-sheet battery-cell wire",
  capacitor: "alloy-sheet coil battery-cell",
  "solar-array": "metal-frame silicon-wafer glass wire",
  "fuel-tank": "alloy-sheet pressure-vessel",
  radiator: "metal-frame heat-exchanger",
  "heat-sink": "metal-frame heat-exchanger",
  "coolant-pump": "heat-exchanger servo",
  autocannon: "metal-frame barrel servo",
  "flak-cannon": "metal-frame barrel servo",
  "side-cannon": "metal-frame barrel servo",
  "point-defense": "metal-frame barrel servo logic-board",
  "laser-cannon": "metal-frame optics coil servo",
  railgun: "metal-frame coil barrel servo",
  "plasma-turret": "metal-frame coil nozzle servo",
  "missile-pod": "metal-frame servo logic-board",
  "torpedo-launcher": "metal-frame servo pressure-vessel logic-board",
  magazine: "alloy-sheet metal-frame servo",
  "shield-generator": "alloy-sheet coil heat-exchanger",
  "shield-emitter": "alloy-sheet coil",
  "armor-plate": "alloy-sheet armor-liner",
  "sensor-dish": "metal-frame optics logic-board servo",
  "radar-array": "metal-frame coil logic-board",
  "scanner-mast": "metal-frame optics logic-board",
  "relay-beacon": "metal-frame coil logic-board",
  "tractor-projector": "metal-frame coil servo",
  "mining-laser": "metal-frame optics coil servo",
  "salvage-arm": "metal-frame servo",
  "docking-clamp": "metal-frame servo",
  "drone-bay": "metal-frame servo logic-board",
  "front-light": "metal-frame optics glass",
  "spot-light": "metal-frame optics servo",
  "outside-camera": "metal-frame optics logic-board",
  "cargo-door": "alloy-sheet metal-frame servo",
  airlock: "alloy-sheet pressure-seal servo",
  hatch: "alloy-sheet pressure-seal",
  "docking-port": "metal-frame pressure-seal servo",
  "life-support": "alloy-sheet pressure-vessel servo",
  "air-filter": "alloy-sheet armor-liner",
  "oxygen-tank": "alloy-sheet pressure-vessel",
  hydroponics: "metal-frame glass pressure-vessel",
  "computer-core": "alloy-sheet logic-board heat-exchanger",
  console: "alloy-sheet glass logic-board wire",
  "gravity-unit": "metal-frame coil",
  "crew-bunk": "metal-frame armor-liner",
};
/** Light enough for one person, but it takes the big machine. */
const MISSILE = shipAmmoItemId("missile-std");
/** Undefined for something of no known family: `item-sources.test.ts` asks for a recipe then. */
function personalParts(item: InventoryDefinition): string | undefined {
  const { id } = item;
  if (id === "drink-water") return "distilled-water";
  if (/^(food|drink)-/.test(id)) return "greens distilled-water";
  if (/ammo|grenade/.test(id))
    return id === MISSILE
      ? "cartridge logic-board pressure-vessel liquid-hydrogen"
      : /missile|torpedo/.test(id)
        ? "cartridge logic-board pressure-vessel"
        : /grenade|flak/.test(id)
          ? "cartridge alloy-sheet"
          : "cartridge";
  if (item.equipSlot && item.equipSlot !== "hand") {
    if (/visor|helmet/.test(id))
      return "optics pressure-seal alloy-sheet armor-liner";
    if (/jetpack|thruster/.test(id)) return "nozzle pressure-vessel servo";
    return !item.storage && /chest|legs|shoulders/.test(id)
      ? "armor-liner alloy-sheet pressure-seal"
      : "armor-liner pressure-seal";
  }
  if (id === "bypass-tool") return "wire logic-board battery-cell";
  if (id === "precision-bypass" || id === "card-copier")
    return "optics logic-board logic-board battery-cell";
  if (id === "key-card") return "logic-board polymer-resin";
  if (id === "lock-module") return "servo logic-board metal-frame";
  if (id === "medgun") return "med-gel servo metal-frame";
  if (id === "medkit-cuff") return "med-gel polymer-resin servo";
  if (/^medkit/.test(id)) return "med-gel polymer-resin";
  if (id === "fire-extinguisher") return "pressure-vessel nozzle pressure-seal";
  if (id === "grapple") return "servo wire metal-frame";
  if (/welder|cutter|repair-tool/.test(id))
    return "weld-head battery-cell optics";
  if (/rail|beam|plasma/.test(id))
    return "barrel metal-frame coil battery-cell";
  if (/stun|shield|baton/.test(id)) return "metal-frame coil battery-cell";
  if (/drone/.test(id)) return "drone-frame flight-controller microdrive";
  if (/scanner|data-pad|flashlight/.test(id))
    return "optics logic-board battery-cell";
  if (/power-cell/.test(id)) return "battery-cell pressure-seal";
  if (/pack|box|canister/.test(id)) return "alloy-sheet pressure-seal";
  if (/multi-tool|mining-drill|wrench/.test(id)) return "servo metal-frame";
  if (item.category === "weapon" || silencerItem(id))
    return "barrel metal-frame";
  if (shipCoverItem(id)) return "alloy-sheet armor-liner";
  return undefined;
}
const title = (id: string) =>
  id.replace(/[-_]/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
const model = (shape: string) =>
  "assets/art-library/industry/" +
  (shape === "repair-drone" ? "r001/" : "r002/") +
  shape +
  ".glb";
function bill(parts: string, kg: number): Bill {
  const ids = parts.split(" ");
  const inputs: Bill = {};
  // Inputs are whole units. The 5% machining allowance is rounded upward.
  const units = Math.ceil((kg * 1.05) / ids.length);
  for (const id of ids) inputs[id] = (inputs[id] ?? 0) + units;
  return inputs;
}
/** With places to stop at: the bills of all hulls take most of the time. */
function* buildCatalog(): Generator<void, Map<string, Product>> {
  const products = new Map<string, Product>();
  function add(p: Product) {
    if (products.has(p.id)) throw Error("Duplicate product " + p.id);
    products.set(p.id, p);
  }
  const rock = (id: string, source: string, costCredits: number) => ({
    ...{ id, name: title(id), source, model: model(id) },
    ...{ tier: 0, massKg: 1, costCredits },
  });
  for (const [source, prices] of Object.entries(RAW))
    for (const [id, credits] of Object.entries(prices))
      add(rock(id, source, credits));
  for (const [source, ids] of Object.entries(SET_ASIDE_RAW))
    for (const [i, id] of ids.entries()) {
      // In use again: it is among the rocks above.
      if (products.has(id)) continue;
      add({
        ...rock(id, source, /rift|reef/.test(source) ? 36 : 2 + i),
        setAside: true,
      });
    }
  function recipe(
    id: string,
    facility: Facility,
    inputs: Bill,
    shape: string,
    massKg = 1,
    name = title(id),
    price = 0,
    duration = 0,
    output = 1,
  ) {
    const [kw, time] = FACILITIES[facility],
      seconds = duration || Math.max(time, Math.ceil(Math.sqrt(massKg) * time));
    add({
      id,
      name,
      massKg,
      model: shape,
      costCredits: price,
      tier: 0,
      recipe: {
        id: "make:" + id,
        facility,
        seconds,
        energyKj: kw * seconds,
        output,
        inputs,
      },
    });
  }
  for (const [id, [facility, seconds, output, inputs, waste]] of Object.entries(
    CHAINS,
  )) {
    const bill = parse(inputs);
    recipe(id, facility, bill, model(id), 1, title(id), 0, seconds, output);
    if (waste) products.get(id)!.recipe!.waste = waste;
  }
  for (const [id, [seconds, output, inputs]] of Object.entries(RECYCLED))
    products.get(id)!.recycled = {
      id: "recycle:" + id,
      ...{ facility: "recycler", seconds, output, inputs: parse(inputs) },
      energyKj: FACILITIES.recycler[0] * seconds,
    };
  // The one good that is no single kilogram: a canister of 25 kg. Two at a time, or the
  // batch would not fit into a refinery.
  recipe(
    "quantum-canister",
    "chemical_refinery",
    { "phase-quartz-lattice": 1, "water-ice": 40, "pressure-vessel": 9 },
    model("quantum-canister"),
    25,
    "Quantum canister",
    0,
    60,
    2,
  );
  if (inGoodsCatalogue(CRYSTAL_CHARGE.to))
    add({
      ...{ id: CRYSTAL_CHARGE.to, name: "Charged Crystal", massKg: 1 },
      ...{ model: model(CRYSTAL_CHARGE.from), costCredits: 0, tier: 0 },
      source: PLASMA_STORM,
      charged: {
        id: "charge:" + CRYSTAL_CHARGE.to,
        ...{ seconds: 60, energyKj: CRYSTAL_CHARGE.kw * 60 },
        output: CRYSTAL_CHARGE.unitsAMinute,
        inputs: { [CRYSTAL_CHARGE.from]: CRYSTAL_CHARGE.unitsAMinute },
      },
    });
  for (const [station, lines] of Object.entries(SET_ASIDE)) {
    const facility = station as Facility;
    for (const line of lines.trim().split("\n")) {
      const [id, ...inputs] = line.trim().split(" ");
      if (products.has(id)) continue;
      // Bulk processing preserves proportions. A ten-unit run has one
      // unit of offcut. Extraction concentrates and salvage lose more.
      const bulk = facility !== "fabricator_sm" && facility !== "fabricator_md";
      const run = refineryRuns[id];
      const batch = run?.[0] ?? (bulk ? 10 : inputs.length);
      const feed: Bill = {};
      for (let i = 0; i < batch; i++) {
        const key = inputs[i % inputs.length];
        feed[key] = (feed[key] ?? 0) + 1;
      }
      const output = !bulk
        ? inputs.length
        : facility === "recycler"
          ? 6
          : inputs.some((key) => products.get(key)?.source)
            ? 8
            : 9;
      recipe(
        id,
        facility,
        feed,
        model(id),
        1,
        title(id),
        0,
        run?.[2] ?? 0,
        run?.[1] ?? output,
      );
      products.get(id)!.setAside = true;
    }
  }
  for (const [id, r] of Object.entries(WRITTEN_REPAIR_RECIPES)) {
    const drone = id === "repair-drone";
    recipe(
      id,
      "fabricator_sm",
      { ...r.inputs },
      model(id),
      drone ? 7 : 1,
      drone ? "Hull repair drone" : title(id),
      0,
      r.seconds,
      r.output,
    );
  }
  yield;
  // A machine is built in place, for the metal that its owner pays.
  for (const facility of Object.keys(FACILITIES) as Facility[])
    for (const [i, size] of MACHINE_SIZES.entries()) {
      const metal = machineBuildPrice(facility, size);
      recipe(
        "plant:" + facility + (i ? ":" + size : ""),
        "drydock",
        metal,
        i
          ? "assets/art-library/" +
              machineModelPath(facility, "federation", size)
          : model(facility),
        Object.values(metal).reduce((sum, units) => sum + units, 0),
        title(facility) + (i ? " " + size.toUpperCase() : ""),
      );
    }
  yield;
  for (const item of INVENTORY_DEFINITIONS) {
    // Material and the parts of a repair bay are products already, with recipes of their own.
    if (products.has(item.id)) continue;
    // Restricted tools are manufactured. Controlled substances have no recipe.
    if (isFound(item.id) || substance(item.id)) continue;
    // A crated ship part is the ship component below, not a second product.
    if (shipPart(item.id)) continue;
    if (item.id === "station-core") {
      recipe(
        "item:" + item.id,
        "fabricator_lg",
        {
          "metal-frame": 1500,
          "alloy-sheet": 900,
          "pressure-vessel": 450,
          "logic-board": 300,
          "battery-cell": 300,
          servo: 150,
        },
        "inventory:" + item.assetId,
        item.massKg,
        item.name,
        0,
        900,
      );
      continue;
    }
    const parts = personalParts(item);
    if (!parts) continue;
    // A production run makes a box of ammunition or a tray of food. The item
    // itself is still a single one so counts match the inventory catalogue.
    const batched = /ammo|^(food|drink)-/.test(item.id);
    const output = batched && item.massKg < 10 ? 10 : 1;
    const facility =
      item.massKg >= 300
        ? "fabricator_lg"
        : item.massKg >= 40 || item.id === MISSILE
          ? "fabricator_md"
          : "fabricator_sm";
    const kg = item.massKg * output;
    recipe(
      "item:" + item.id,
      facility,
      bill(parts, kg),
      "inventory:" + item.assetId,
      item.massKg,
      item.name,
      0,
      Math.ceil(Math.sqrt(Math.max(1, kg)) * FACILITIES[facility][1]),
      output,
    );
  }
  yield;
  for (const c of playerShipComponents()) {
    yield;
    const facility = (
      {
        SM: "fabricator_sm",
        MD: "fabricator_md",
        LG: "fabricator_lg",
        // Players cannot put up a drydock (#1435).
        XL: "fabricator_lg",
        XXL: "fabricator_lg",
      } as const
    )[c.sizeClass];
    const inputs = PARTS[c.kind];
    if (!inputs) throw Error("Missing manufacturing family " + c.kind);
    recipe(
      "component:" + c.id,
      facility,
      technologyBill(
        {
          ...(c.kind === "warp-drive" && {
            "phase-quartz-lattice": jumpDriveCrystalKg(c.massKg),
          }),
          ...bill(inputs, c.massKg),
        },
        technologyOf(c.id),
      ),
      c.art.glb ??
        (isJumpPart(c.id)
          ? jumpPartModel(c.id)!.replace("/assets/", "assets/runtime/")
          : hasShipHead(c.id)
            ? wholeHeadModel(c.id).replace("/assets/", "assets/runtime/")
            : model(plainPartId(c.id))),
      c.massKg,
      c.name,
      shipPartPrice(c),
      c.economy.buildTimeS,
    );
  }
  yield;
  const shipParts = defaultPrefabComponentCatalog();
  for (const hull of [...PREFAB_SHIPS, FED_SENTINEL, ...SMALL_CRAFT]) {
    yield;
    const inputs = { ...shipMaterials(hull, shipParts).built };
    for (const mount of hull.mounts) {
      const id = "component:" + mount.component;
      inputs[id] = (inputs[id] ?? 0) + 1;
    }
    const kg = Object.entries(inputs).reduce(
      (sum, [id, count]) => sum + products.get(id)!.massKg * count,
      0,
    );
    recipe(
      "ship:" + hull.id,
      "drydock",
      inputs,
      "prefab:" + hull.id,
      kg,
      hull.name,
    );
  }
  yield;
  const visiting = new Set<string>();
  function resolve(id: string): Product {
    const p = products.get(id);
    if (!p || visiting.has(id)) throw Error("Missing or circular recipe " + id);
    const way = p.recipe ?? p.charged;
    if (p.tier || !way) return p;
    visiting.add(id);
    let price = 0,
      kg = 0;
    for (const [input, quantity] of Object.entries(way.inputs)) {
      const child = resolve(input);
      if (!Number.isSafeInteger(quantity) || quantity < 1)
        throw Error("Invalid quantity " + input);
      price += child.costCredits * quantity;
      kg += child.massKg * quantity;
      p.tier = Math.max(p.tier, 1 + child.tier);
    }
    if (kg + 1e-6 < p.massKg * way.output)
      throw Error("Output exceeds inputs " + id);
    if (!p.costCredits)
      p.costCredits = Math.ceil((price + way.energyKj / 1000) / way.output);
    visiting.delete(id);
    return p;
  }
  for (const id of products.keys()) resolve(id);
  let n = 0;
  for (const product of products.values()) {
    if (n++ % 100 === 0) yield;
    if (product.setAside) continue;
    for (const key of ["recipe", "recycled"] as const) {
      const recipe = product[key];
      if (!recipe || recipe.facility === "drydock") continue;
      const name =
        key === "recycled" ? "Recycle · " + product.name : product.name;
      Object.defineProperty(product, key, {
        enumerable: true,
        get: recipeReader(recipe, name),
      });
    }
  }
  return products;
}
export function manufacturingCatalog() {
  const build = buildCatalog();
  for (;;) {
    const { done, value } = build.next();
    if (done) return value;
  }
}

let known: ReadonlyMap<string, Product> | undefined;
let begun: ReturnType<typeof buildCatalog> | undefined;
/** The one catalogue of a program that only reads it, built when it is first asked for. With `budgetMs`
 * it works on for about so long and answers nothing until it is done: for whoever may not stop a frame.
 * Prices and times of recipes follow the settings of the economy, before and after. */
export function sharedCatalog(): ReadonlyMap<string, Product>;
export function sharedCatalog(
  budgetMs: number,
): ReadonlyMap<string, Product> | undefined;
export function sharedCatalog(budgetMs?: number) {
  // The server has no such clock, and gives no budget.
  const until = budgetMs === undefined ? 0 : performance.now() + budgetMs;
  while (!known) {
    begun ??= buildCatalog();
    const { done, value } = begun.next();
    if (done) known = value;
    else if (until && performance.now() >= until) return undefined;
  }
  return known;
}

// Expand any assembly to purchased or extracted inputs, including the
// workstation load for each stage. Aggregate before visiting the next tier.
export function productionPlan(
  catalog: ReadonlyMap<string, Product>,
  target: string,
  units = 1,
  stock: Readonly<Bill> = {},
) {
  if (!catalog.has(target) || !Number.isSafeInteger(units) || units < 1)
    throw Error("Invalid order");
  const demand: Bill = { [target]: units },
    sources: Bill = {},
    seconds: Bill = {};
  const surplus: Bill = {},
    reserved: Bill = {};
  const stages: { product: string; cycles: number }[] = [];
  let energyKj = 0,
    credits = 0;
  for (const p of [...catalog.values()].sort((a, b) => b.tier - a.tier)) {
    const wanted = demand[p.id];
    if (!wanted) continue;
    const available = p.id === target ? 0 : (stock[p.id] ?? 0);
    if (!Number.isSafeInteger(available) || available < 0)
      throw Error("Invalid feedstock");
    const used = Math.min(wanted, available);
    if (used) reserved[p.id] = used;
    const count = wanted - used;
    if (!count) continue;
    const r = p.recipe;
    if (!r) {
      sources[p.id] = count;
      credits += count * p.costCredits;
      continue;
    }
    const cycles = Math.ceil(count / r.output);
    stages.push({ product: p.id, cycles });
    if (cycles * r.output > count) surplus[p.id] = cycles * r.output - count;
    seconds[r.facility] = (seconds[r.facility] ?? 0) + r.seconds * cycles;
    energyKj += r.energyKj * cycles;
    for (const [id, qty] of Object.entries(r.inputs))
      demand[id] = (demand[id] ?? 0) + qty * cycles;
  }
  if (!Number.isSafeInteger(energyKj) || !Number.isSafeInteger(credits))
    throw Error("Order too large");
  return {
    sources,
    seconds,
    energyKj,
    credits,
    surplus,
    reserved,
    stages: stages.reverse(),
  };
}
