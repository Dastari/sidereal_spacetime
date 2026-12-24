import { isContraband } from "./contraband";
import { silencerItem } from "./silencers";
import { shipCoverItem } from "./ship-covers";
import { isFactionSignature } from "./faction-signatures";
import { factionUnique } from "./faction-uniques";
import {
  FACTORY_PROFILES,
  MACHINE_SIZES,
  machineModelPath,
  refineryRuns,
} from "./factory";
import {
  INVENTORY_DEFINITIONS,
  REPAIR_STOCK_ITEM_IDS,
  type InventoryDefinition,
} from "./inventory";
import { FACTORY_GOODS_IDS, isShipGoods } from "./factory-goods";
import { buildShipComponentCatalog } from "./ship-components-source";
import { shipPart } from "./ship-part-items";
import { FED_SENTINEL, PREFAB_SHIPS } from "./prefabs/index";
import {
  CONSTRUCTION_GRAMMAR,
  placedTilePolygon,
  signedArea,
} from "./construction-grammar";
import type { ShipPrefabDocumentV1 } from "./ship-prefab";
import { shipPartPrice } from "./goods-prices";
import { uniqueQuality } from "./item-rolls";

import {
  FACILITIES,
  REPAIR_RECIPES,
  type Facility,
  type Bill,
  type Product,
} from "./industry-core";
export * from "./industry-core";
const raw = {
  "ferric asteroid": ["iron-ore", "nickel-ore", "chromite-ore", "cobalt-ore"],
  "rocky asteroid": [
    "copper-ore",
    "titanium-ore",
    "bauxite",
    "tungsten-ore",
    "silica",
    "rare-earth-concentrate",
  ],
  "carbonaceous asteroid": [
    "carbonaceous-rock",
    "sulfur",
    "crude-hydrocarbons",
  ],
  "salt flats": ["lithium-brine", "chlorine-salts", "acidic-brine"],
  "radioactive deposit": ["uraninite"],
  "comet core": ["water-ice", "methane-ice", "ammonia-ice"],
  "gas giant atmosphere": ["hydrogen-gas", "helium-3", "nitrogen-gas"],
  "rift deposit": [
    "aetherite-crystal",
    "void-salt",
    "graviton-shale",
    "phase-quartz",
    "neutron-dust",
  ],
  "living reef": ["sunspine-coral", "mycelium-bloom", "cryoflora-resin"],
  "recovered wreckage": ["raw-scrap"],
  // Left over in the furnace; no machine hands it out yet (#1045).
  smelting: ["slag"],
};
// Each line defines one recipe. Repeated sources express proportions at
// assembly. Refining losses and fabrication offcuts never create mass.
const chains: Partial<Record<Facility, string>> = {
  smelter: `
iron-ingot iron-ore
nickel-ingot nickel-ore
copper-cathode copper-ore
titanium-sponge titanium-ore
aluminum-ingot bauxite
tungsten-bar tungsten-ore
chromium-metal chromite-ore
cobalt-metal cobalt-ore
silicon-wafer silica
glass silica
carbon-powder carbonaceous-rock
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
enriched-uranium uraninite
distilled-water water-ice
liquid-hydrogen hydrogen-gas
liquid-oxygen distilled-water
ammonia ammonia-ice
methanol methane-ice distilled-water
plastics-feedstock crude-hydrocarbons methane-ice
industrial-acids refined-sulfur acidic-brine chlorine-salts
ceramic-slurry silica distilled-water
aetherite-shards aetherite-crystal
void-salt-crystals void-salt
graviton-flakes graviton-shale
phase-quartz-lattice phase-quartz
neutron-paste neutron-dust
coolant distilled-water ammonia methanol
hull-paint polymer-resin slag
inert-gas nitrogen-gas`,
  polymer_plant: `
polymer-resin plastics-feedstock
reinforced-polymer polymer-resin carbon-powder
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
alloy-sheet iron-ingot
metal-frame iron-ingot iron-ingot iron-ingot iron-ingot nickel-ingot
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
wire copper-cathode polymer-resin
logic-board silicon-wafer fiberglass wire
bearing stainless-steel graphite
coil wire alnico
servo coil bearing logic-board
pressure-seal reinforced-polymer
battery-cell lithium-salts graphite copper-cathode
optics glass rare-earth-oxides
sensor-head optics logic-board
cooling-loop copper-nickel coolant
power-stage battery-cell logic-board coil
valve bearing pressure-seal steel
microdrive valve nichrome duralumin
nozzle tungsten-steel ceramic-matrix
weld-head nozzle power-stage
drone-frame duralumin carbon-fiber
flight-controller sensor-head logic-board
barrel tungsten-steel nichrome
receiver bearing steel reinforced-polymer
magnetic-rail coil tungsten-steel cooling-loop
armor-liner reinforced-polymer carbon-fiber
pressure-bladder pressure-seal fiberglass
med-gel distilled-water thermal-gel
cartridge copper-nickel tungsten-steel
warhead reinforced-polymer steel power-stage
filter graphite fiberglass`,
  fabricator_md: `
pressure-vessel valve pressure-bladder steel inert-gas
heat-exchanger cooling-loop nichrome aluminum-ingot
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
const parts: Record<string, string> = {
  "ion-drive": "drive-bell field-coil",
  "thrust-block": "drive-bell valve",
  rcs: "microdrive nozzle",
  "vtol-thruster": "drive-bell servo",
  "resonance-drive": "drive-bell phase-mesh",
  "warp-drive": "inertial-core-housing arc-circuit-assembly",
  reactor: "reactor-stack enriched-uranium",
  "aux-generator": "reactor-stack helium-3",
  battery: "battery-cell wire",
  capacitor: "power-stage coil",
  "solar-array": "silicon-wafer glass wire",
  "fuel-tank": "pressure-vessel valve",
  radiator: "heat-exchanger aluminum-ingot",
  "heat-sink": "thermal-gel copper-cathode",
  "coolant-pump": "cooling-loop servo",
  autocannon: "barrel rotary-feed turret-ring",
  "flak-cannon": "barrel rotary-feed sensor-head",
  "side-cannon": "barrel receiver turret-ring",
  "point-defense": "rotary-feed barrel flight-controller",
  "laser-cannon": "optics power-stage turret-ring",
  railgun: "magnetic-rail turret-ring",
  "plasma-turret": "field-coil nozzle turret-ring",
  "missile-pod": "launch-rail guidance",
  "torpedo-launcher": "launch-rail pressure-vessel guidance",
  magazine: "rotary-feed pressure-seal",
  "shield-generator": "field-coil heat-exchanger",
  "shield-emitter": "field-coil sensor-head",
  "armor-plate": "titanium-ceramic-plate armor-liner",
  "sensor-dish": "sensor-head servo",
  "radar-array": "sensor-head coil",
  "scanner-mast": "sensor-head optics",
  "relay-beacon": "coil logic-board",
  "tractor-projector": "field-coil sensor-head",
  "mining-laser": "optics power-stage cooling-loop",
  "salvage-arm": "servo weld-head",
  "docking-clamp": "servo tungsten-steel",
  "drone-bay": "launch-rail flight-controller weld-head",
  "cargo-door": "servo bulkhead",
  airlock: "bulkhead valve pressure-seal",
  hatch: "pressure-seal bearing",
  "docking-port": "bulkhead launch-rail pressure-seal",
  "life-support": "filter pressure-vessel cooling-loop",
  "air-filter": "filter valve",
  "oxygen-tank": "pressure-vessel liquid-oxygen",
  hydroponics: "distilled-water filter optics",
  "computer-core": "logic-board logic-board heat-exchanger",
  console: "glass logic-board wire",
  "gravity-unit": "coil graviton-flakes",
  "crew-bunk": "reinforced-polymer pressure-bladder",
};
const REPAIR_STOCK_ITEM_ID_SET = new Set(REPAIR_STOCK_ITEM_IDS);
/** One square metre of ship, in the weights of the flight rules (`massPerM2`, `FLOOR_KG_PER_M2`):
 * roof and hull together are the 120 kg of a full deck, the deck tile is the 40 kg floor on it. */
const SHIP_TILES = {
  "hull-tile": { massKg: 80, parts: "steel steel pressure-seal" },
  "roof-tile": { massKg: 40, parts: "duralumin pressure-seal" },
  "deck-tile": { massKg: 40, parts: "steel reinforced-polymer" },
} as const;
/** Tiles of a whole ship. Lower classes, as wings and side pods, weigh less for each square metre and
 * so count as part of a tile. Inner walls and doors are built in place and are not in here. */
function shipTiles(hull: ShipPrefabDocumentV1): Bill {
  let shellKg = 0,
    floorM2 = 0;
  for (const volume of hull.volumes) {
    // Tiles of a volume never overlap, so their areas add up.
    const area = volume.tiles.reduce(
      (sum, tile) => sum + signedArea(placedTilePolygon(tile)),
      0,
    );
    const { massPerM2, walkable } =
      CONSTRUCTION_GRAMMAR.heightClasses[volume.height];
    shellKg += area * massPerM2 * 1000;
    if (walkable) floorM2 += area;
  }
  const shell = Math.ceil(
    shellKg / (SHIP_TILES["hull-tile"].massKg + SHIP_TILES["roof-tile"].massKg),
  );
  return {
    "deck-tile": Math.ceil(floorM2),
    "roof-tile": shell,
    "hull-tile": shell,
  };
}
/** What is found or given, and never made: every Unique, the named armour sets, and what is banned. */
const neverMade = (id: string) =>
  uniqueQuality(id) !== undefined ||
  !!factionUnique(id) ||
  isFactionSignature(id) ||
  isContraband(id) ||
  /^wardrobe-(epic|legend)-/.test(id);
function personalParts(item: InventoryDefinition) {
  const { id } = item;
  if (REPAIR_STOCK_ITEM_ID_SET.has(id)) return id;
  // Cooked and packed on the station; there is no farming yet.
  if (/^(food|drink)-/.test(id)) return "distilled-water polymer-resin";
  if (/ammo|grenade/.test(id))
    return /missile|torpedo/.test(id)
      ? "missile-body warhead"
      : /grenade|flak/.test(id)
        ? "warhead cartridge"
        : "cartridge";
  if (item.equipSlot && item.equipSlot !== "hand") {
    if (/visor|helmet/.test(id)) return "optics pressure-seal armor-liner";
    if (/jetpack|thruster/.test(id))
      return "microdrive pressure-vessel flight-controller";
    if (item.storage) return "reinforced-polymer pressure-seal";
    return /chest|legs|shoulders/.test(id)
      ? "armor-liner titanium-ceramic-plate"
      : "armor-liner pressure-seal";
  }
  if (id === "medgun") return "med-gel valve receiver";
  if (id === "medkit-ampoule") return "med-gel valve";
  if (id === "medkit-cuff") return "med-gel polymer-resin servo";
  if (id === "medkit") return "med-gel polymer-resin";
  if (id === "grapple") return "servo wire receiver";
  if (/rail/.test(id)) return "receiver magnetic-rail";
  if (/beam|plasma|welder|cutter|repair-tool/.test(id))
    return "weld-head battery-cell optics";
  if (/stun|shield|baton/.test(id)) return "coil battery-cell";
  if (/drone/.test(id)) return "drone-frame flight-controller microdrive";
  if (/scanner|data-pad|flashlight/.test(id)) return "sensor-head battery-cell";
  if (/power-cell/.test(id)) return "battery-cell pressure-seal";
  if (/pack|box|canister/.test(id))
    return "pressure-bladder reinforced-polymer";
  if (/multi-tool|mining-drill|wrench/.test(id)) return "servo tungsten-steel";
  if (item.category === "weapon") return "receiver barrel";
  if (silencerItem(id)) return "barrel reinforced-polymer";
  if (shipCoverItem(id)) return "alloy-sheet reinforced-polymer";
  throw Error("Missing personal equipment recipe " + id);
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
export function manufacturingCatalog() {
  const products = new Map<string, Product>();
  function add(p: Product) {
    if (products.has(p.id)) throw Error("Duplicate product " + p.id);
    products.set(p.id, p);
  }
  for (const [source, ids] of Object.entries(raw))
    for (const id of ids) {
      const rare = /rift|reef/.test(source);
      add({
        id,
        name: title(id),
        source,
        model: model(id),
        tier: 0,
        massKg: 1,
        costCredits: rare ? 36 : 1 + ids.indexOf(id),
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
  for (const [station, lines] of Object.entries(chains)) {
    const facility = station as Facility;
    for (const line of lines.trim().split("\n")) {
      const [id, ...inputs] = line.trim().split(" ");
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
    }
  }
  for (const [id, { massKg, parts }] of Object.entries(SHIP_TILES))
    recipe(id, "fabricator_md", bill(parts, massKg), model(id), massKg);
  for (const [id, r] of Object.entries(REPAIR_RECIPES)) {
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
  for (const facility of Object.keys(FACILITIES) as Facility[]) {
    const size =
      facility === "fabricator_sm"
        ? 1
        : facility === "fabricator_md"
          ? 2
          : facility === "fabricator_lg"
            ? 3
            : 2;
    const contents = FACTORY_PROFILES[facility].frame;
    const inputs = bill("steel " + contents, size * 150);
    // One size larger is one lane more, and every lane is a whole SM machine.
    for (const [i, machineSize] of MACHINE_SIZES.entries()) {
      const lanes = i + 1;
      recipe(
        "plant:" + facility + (i ? ":" + machineSize : ""),
        "drydock",
        Object.fromEntries(
          Object.entries(inputs).map(([id, units]) => [id, units * lanes]),
        ),
        i
          ? "assets/art-library/" +
              machineModelPath(facility, "federation", machineSize)
          : model(facility),
        size * 150 * lanes,
        title(facility) + (i ? " " + machineSize.toUpperCase() : ""),
      );
    }
  }
  for (const item of INVENTORY_DEFINITIONS) {
    // Material is a product already, with a recipe of its own.
    if (FACTORY_GOODS_IDS.includes(item.id) || isShipGoods(item.id)) continue;
    if (neverMade(item.id)) continue;
    // A crated ship part is the ship component below, not a second product.
    if (shipPart(item.id)) continue;
    // A production run makes a box of ammunition or a tray of food. The item
    // itself is still a single one so counts match the inventory catalogue.
    const batched = /ammo|^(food|drink)-/.test(item.id);
    const output = batched && item.massKg < 10 ? 10 : 1;
    const facility =
      item.massKg >= 300
        ? "fabricator_lg"
        : item.massKg >= 40
          ? "fabricator_md"
          : "fabricator_sm";
    const kg = item.massKg * output;
    recipe(
      "item:" + item.id,
      facility,
      bill(personalParts(item), kg),
      "inventory:" + item.assetId,
      item.massKg,
      item.name,
      0,
      Math.ceil(Math.sqrt(Math.max(1, kg)) * FACILITIES[facility][1]),
      output,
    );
  }
  for (const c of buildShipComponentCatalog().components) {
    const facility = (
      {
        SM: "fabricator_sm",
        MD: "fabricator_md",
        LG: "fabricator_lg",
        XL: "drydock",
        XXL: "drydock",
      } as const
    )[c.sizeClass];
    const inputs =
      (
        {
          "armor-plate.reactive.sm": "ceramic-matrix power-stage armor-liner",
          "armor-plate.heavy.sm":
            "titanium-ceramic-plate tungsten-steel armor-liner",
          "armor-plate.light.sm": "duralumin armor-liner",
        } as Record<string, string>
      )[c.id] ?? parts[c.kind];
    if (!inputs) throw Error("Missing manufacturing family " + c.kind);
    const frame =
      c.sizeClass === "XL" || c.sizeClass === "XXL"
        ? "citadel-armor"
        : c.sizeClass === "LG"
          ? "titanium-alloy"
          : "duralumin";
    recipe(
      "component:" + c.id,
      facility,
      bill(frame + " " + inputs, c.massKg),
      c.art.glb ?? model(c.id),
      c.massKg,
      c.name,
      shipPartPrice(c),
      c.economy.buildTimeS,
    );
  }
  for (const hull of [...PREFAB_SHIPS, FED_SENTINEL]) {
    const inputs = shipTiles(hull);
    const n = inputs["hull-tile"]!;
    for (const mount of hull.mounts) {
      const id = "component:" + mount.component;
      inputs[id] = (inputs[id] ?? 0) + 1;
    }
    // Signature grades are proposed drydock inputs for the named hulls.
    if (hull.id === "cry.m.shard") inputs["symbiotic-ship-tissue"] = n;
    if (hull.id === "rj.l.maw") inputs["shadow-hull-plating"] = n;
    if (hull.id === "au.l.cathedral") inputs["stellar-engine-casing"] = 4;
    if (hull.id === "au.s.lumen") inputs["lattice-foam"] = n;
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
  const visiting = new Set<string>();
  function resolve(id: string): Product {
    const p = products.get(id);
    if (!p || visiting.has(id)) throw Error("Missing or circular recipe " + id);
    if (p.tier || !p.recipe) return p;
    visiting.add(id);
    let price = 0,
      kg = 0;
    for (const [input, quantity] of Object.entries(p.recipe.inputs)) {
      const child = resolve(input);
      if (!Number.isSafeInteger(quantity) || quantity < 1)
        throw Error("Invalid quantity " + input);
      price += child.costCredits * quantity;
      kg += child.massKg * quantity;
      p.tier = Math.max(p.tier, 1 + child.tier);
    }
    if (kg + 1e-6 < p.massKg * p.recipe.output)
      throw Error("Output exceeds inputs " + id);
    if (!p.costCredits)
      p.costCredits = Math.ceil(
        (price + p.recipe.energyKj / 1000) / p.recipe.output,
      );
    visiting.delete(id);
    return p;
  }
  for (const id of products.keys()) resolve(id);
  return products;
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
