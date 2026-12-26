import {
  workshopLimits,
  workshopProducts,
} from "@sidereal/content/material-grades";
/** Factory machines on local stock, for the galleries and tests. They run the real
 * factory rules and never touch a character's inventory.
 *
 * The full catalogue would bring every prefab into the game bundle, so this keeps
 * a small copy of the recipes it needs; a test checks them against the catalogue. */
import {
  FACTORY_PROFILES,
  machineLayout,
  transportFor,
  type MachineSize,
} from "@sidereal/content/factory";
import {
  FACILITIES,
  type Bill,
  type Facility,
  type Product,
} from "@sidereal/content/industry-core";
import {
  loadManual,
  manualRoom,
  stepFactory,
  type Link,
  type Plant,
  type Services,
} from "@sidereal/sim/factory";
import { recipeOf } from "@sidereal/sim/factory-floor";
import type { SlotStack } from "../slot-grid";
import {
  factoryLinks,
  machineView,
  productName,
  type MachineActions,
  type MachineItem,
  type MachineLink,
  type MachineSample,
  type MachineSnapshot,
  type MachineView,
  type PlantStatus,
} from "./view";

const RECIPES: readonly (readonly [
  id: string,
  name: string,
  facility: Facility,
  seconds: number,
  output: number,
  inputs: string,
  waste?: Bill,
])[] = [
  ["iron-ingot", "Iron Ingot", "smelter", 8, 8, "iron-ore:10", { slag: 2 }],
  [
    "nickel-ingot",
    "Nickel Ingot",
    "smelter",
    12,
    7,
    "nickel-ore:10",
    { slag: 3 },
  ],
  [
    "copper-cathode",
    "Copper Cathode",
    "smelter",
    10,
    8,
    "copper-ore:10",
    { slag: 2 },
  ],
  ["aluminum-ingot", "Aluminum Ingot", "smelter", 14, 7, "bauxite:12"],
  [
    "titanium-sponge",
    "Titanium Sponge",
    "smelter",
    18,
    6,
    "titanium-ore:12",
    { slag: 6 },
  ],
  ["chromium-metal", "Chromium Metal", "smelter", 16, 6, "chromite-ore:10"],
  ["glass", "Glass", "smelter", 9, 9, "silica:10"],
  [
    "rare-earth-oxides",
    "Rare Earth Oxides",
    "smelter",
    22,
    4,
    "rare-earth-concentrate:12",
  ],
  ["carbon-powder", "Carbon Powder", "smelter", 8, 9, "carbonaceous-rock:10"],
  ["graphite", "Graphite", "smelter", 14, 8, "carbon-powder:10"],
  ["steel", "Steel", "smelter", 8, 9, "iron-ingot:8 carbon-powder:2"],
  [
    "tungsten-steel",
    "Tungsten Steel",
    "smelter",
    8,
    9,
    "steel:5 tungsten-bar:5",
  ],
  [
    "stainless-steel",
    "Stainless Steel",
    "smelter",
    8,
    9,
    "iron-ingot:4 chromium-metal:3 nickel-ingot:3",
  ],
  [
    "distilled-water",
    "Distilled Water",
    "chemical_refinery",
    12,
    9,
    "water-ice:10",
  ],
  [
    "methanol",
    "Methanol",
    "chemical_refinery",
    12,
    8,
    "methane-ice:5 distilled-water:5",
  ],
  ["ammonia", "Ammonia", "chemical_refinery", 12, 8, "ammonia-ice:10"],
  [
    "ceramic-slurry",
    "Ceramic Slurry",
    "chemical_refinery",
    12,
    8,
    "silica:5 distilled-water:5",
  ],
  [
    "coolant",
    "Coolant",
    "chemical_refinery",
    12,
    9,
    "distilled-water:4 ammonia:3 methanol:3",
  ],
  [
    "ceramic-matrix",
    "Ceramic Matrix",
    "composite_fabricator",
    16,
    9,
    "carbon-fiber:5 ceramic-slurry:5",
  ],
  ["reclaimed-alloy", "Reclaimed Alloy", "recycler", 10, 6, "raw-scrap:10"],
  [
    "alloy-sheet",
    "Alloy Sheet",
    "advanced_alloy_forge",
    6,
    10,
    "iron-ingot:10",
  ],
  [
    "metal-frame",
    "Metal Frame",
    "advanced_alloy_forge",
    8,
    10,
    "iron-ingot:8 nickel-ingot:2",
  ],
  ["optics", "Optics", "fabricator_sm", 6, 2, "glass:1 alloy-sheet:1"],
  ["bearing", "Bearing", "fabricator_sm", 6, 2, "stainless-steel:1 graphite:1"],
  ["coil", "Coil", "fabricator_sm", 6, 2, "wire:1 iron-ingot:1"],
  [
    "logic-board",
    "Logic Board",
    "fabricator_sm",
    6,
    3,
    "silicon-wafer:1 polymer-resin:1 wire:1",
  ],
  [
    "servo",
    "Servo",
    "fabricator_sm",
    6,
    3,
    "coil:1 metal-frame:1 logic-board:1",
  ],
  [
    "turret-ring",
    "Turret Ring",
    "fabricator_md",
    12,
    3,
    "bearing:1 servo:1 steel:1",
  ],
];
const RESOURCES: readonly (readonly [string, string, string])[] = [
  ["iron-ore", "Iron Ore", "ferric asteroid"],
  ["nickel-ore", "Nickel Ore", "ferric asteroid"],
  ["copper-ore", "Copper Ore", "rocky asteroid"],
  ["silica", "Silica", "rocky asteroid"],
  ["rare-earth-concentrate", "Rare Earth Concentrate", "rocky asteroid"],
  ["water-ice", "Water Ice", "comet core"],
  ["raw-scrap", "Raw Scrap", "recovered wreckage"],
];
const product = (
  id: string,
  name: string,
  more: Partial<Product>,
): [string, Product] => [
  id,
  { id, name, model: id, massKg: 1, costCredits: 0, tier: 1, ...more },
];
export const sampleCatalog: ReadonlyMap<string, Product> = new Map([
  ...RESOURCES.map(([id, name, source]) => product(id, name, { source })),
  ...RECIPES.map(([id, name, facility, seconds, output, bill, waste]) =>
    product(id, name, {
      recycled:
        id === "iron-ingot"
          ? {
              id: "recycle:iron-ingot",
              facility: "recycler",
              seconds: 10,
              output: 7,
              energyKj: 10 * FACILITIES.recycler[0],
              inputs: { "raw-scrap": 10 },
            }
          : undefined,
      recipe: {
        id: "make:" + id,
        facility,
        seconds,
        output,
        energyKj: seconds * FACILITIES[facility][0],
        inputs: Object.fromEntries(
          bill.split(" ").map((part) => {
            const [item, n] = part.split(":");
            return [item, Number(n)];
          }),
        ),
        ...(waste && { waste }),
      },
    }),
  ),
]);

export interface BenchOptions {
  readonly refine?: boolean;
  readonly facility: Facility;
  readonly size: MachineSize;
  readonly target: string;
  readonly input?: Bill;
  readonly output?: Bill;
  /** Carried by the player, for hand loading. */
  readonly bag?: Bill;
  /** Each arrives on its own belt or pipe from a machine of this name. */
  readonly feeds?: readonly {
    readonly product: string;
    readonly name: string;
    /** Units left at the source. Endless when left out. */
    readonly stock?: number;
  }[];
  /** A machine that uses the output, by the product it makes. */
  readonly sink?: {
    readonly target: string;
    readonly name: string;
    /** It stops taking goods when it does not run. */
    readonly runs?: boolean;
  };
}

/** One machine with its neighbours. Small machines without belts run a number of
 * batches the player asks for; connected machines run while they are on. */
export function createMachineBench(o: BenchOptions) {
  const hand = o.size === "sm";
  const small = hand && !o.feeds && !o.sink;
  const catalog = sampleCatalog;
  const profile = FACTORY_PROFILES[o.facility];
  const [powerKw] = FACILITIES[o.facility];
  const work = o.refine
    ? workshopProducts(
        catalog.get(o.target)!,
        workshopLimits(1, { industry: 4, engineering: 0 }, 5),
      ).find((p) => p.recipe!.inputs[o.target])
    : undefined;
  const plant: Plant = {
    facility: o.facility,
    work,
    size: o.size,
    target: work?.id ?? o.target,
    input: { ...o.input },
    output: { ...o.output },
  };
  const bag: Bill = { ...o.bag };
  const plants: Record<string, Plant> = { machine: plant };
  const names: Record<string, string> = {};
  const links: Link[] = [];
  const stores = (o.feeds ?? []).map((feed, i) => {
    const made = catalog.get(feed.product)!;
    const facility = made.recipe?.facility ?? "extractor";
    const key = "feed-" + i;
    const via = transportFor(made);
    const fluid = via === "gas" || via === "liquid";
    plants[key] = {
      facility,
      size: "md",
      target: feed.product,
      input: {},
      output: {},
      // An empty deposit: the bench fills the output itself.
      deposit: made.source ? { source: made.source, remaining: 0 } : undefined,
    };
    names[key] = feed.name;
    links.push({
      from: key,
      to: "machine",
      product: feed.product,
      via,
      fromLane: 0,
      toLane: fluid
        ? 0
        : links.filter((l) => l.via === "belt" || l.via === "gantry").length,
    });
    return { plant: plants[key], product: feed.product, left: feed.stock };
  });
  if (o.sink) {
    const next = catalog.get(o.sink.target)!;
    plants.sink = {
      facility: next.recipe!.facility,
      size: "md",
      target: o.sink.target,
      input: {},
      output: {},
    };
    names.sink = o.sink.name;
    links.push({
      from: "machine",
      to: "sink",
      product: o.target,
      via: transportFor(catalog.get(o.target)!),
    });
  }
  const history: MachineSample[] = [];
  let batches = 1,
    asked = 0,
    done = 0,
    paused = false,
    on = true,
    status: PlantStatus | undefined;
  const supply: Services = {
    powerKj: powerKw,
    coolingKj: profile.heatKw,
    fuelKj: profile.fuelKw,
  };
  const give = (id: string, n: number) => {
    if (n) bag[id] = (bag[id] ?? 0) + n;
  };
  const recipe = () => recipeOf(catalog, plant)!;
  const used = (bin: Bill) => Object.values(bin).reduce((a, b) => a + b, 0);
  /** Batches the loaded stock and the free output allow. A recipe with several
   * ingredients can be loaded while it runs. */
  const available = () => {
    const parts = Object.entries(recipe().inputs);
    const free = Math.floor(
      (profile.bufferUnits - used(plant.output)) / recipe().output,
    );
    return parts.length > 1
      ? free
      : Math.min(
          free,
          Math.floor((plant.input[parts[0][0]] ?? 0) / parts[0][1]),
        );
  };
  const rest = () => {
    asked = done = 0;
    paused = false;
    batches = 1;
    status = undefined;
  };
  function load(id: string, quantity = Infinity) {
    const { inputs } = recipe();
    const n = Math.min(quantity, bag[id] ?? 0, manualRoom(plant, inputs, id));
    if (n <= 0) return;
    bag[id] -= n;
    loadManual(plant, inputs, id, n);
    if (!asked) status = undefined;
  }
  /** Return the slot, the part-built batch and the running batch to the player. */
  function unload() {
    for (const bin of [
      plant.input,
      plant.staged?.inputs ?? {},
      plant.job?.escrow ?? {},
    ])
      for (const [id, n] of Object.entries(bin)) give(id, n);
    plant.input = {};
    delete plant.staged;
    delete plant.job;
    rest();
  }
  function collect() {
    for (const [id, n] of Object.entries(plant.output)) give(id, n);
    plant.output = {};
    if (!asked) status = undefined;
  }
  function tick() {
    let made = 0,
      power = 0;
    for (const s of stores) {
      const has = s.plant.output[s.product] ?? 0;
      const n = Math.min(16 - has, s.left ?? 16);
      if (n > 0) {
        s.plant.output[s.product] = has + n;
        if (s.left !== undefined) s.left -= n;
      }
    }
    if (plants.sink && o.sink?.runs !== false) plants.sink.input = {};
    if (small ? asked && !paused : on) {
      status = stepFactory(
        catalog,
        plants,
        links,
        Object.fromEntries(
          Object.keys(plants).map((key) => [
            key,
            key === "machine"
              ? { ...supply }
              : { powerKj: 0, coolingKj: 0, fuelKj: 0 },
          ]),
        ),
      ).machine as PlantStatus;
      if (status === "working" || status === "completed") power = powerKw;
      if (status === "completed") {
        made = recipe().output;
        done++;
        if (small && done >= asked) rest();
      }
    }
    if (history.length >= 60) history.shift();
    history.push({ made, powerKw: power });
  }
  const actions: MachineActions = small
    ? {
        choose(id) {
          if (asked || id === plant.target) return;
          unload();
          collect();
          delete plant.work;
          plant.target = id;
          history.length = 0;
        },
        load: (stack) => load(stack.definitionId, stack.quantity),
        unload,
        collect,
        setBatches(n) {
          if (!asked) batches = Math.max(1, Math.min(available(), n));
        },
        start() {
          if (!asked && batches <= available()) asked = batches;
        },
        pause(value) {
          if (asked) paused = value;
        },
        cancel: unload,
      }
    : {
        setOn(value) {
          on = value;
          status = undefined;
        },
        ...(hand
          ? {
              load: (stack: SlotStack) =>
                load(stack.definitionId, stack.quantity),
              unload,
              collect,
            }
          : {}),
      };
  return {
    plant,
    bag,
    history,
    supply,
    actions,
    tick,
    load,
    available,
    /** `over` replaces any part of the snapshot, to show a state the rules lack. */
    view: (over: Partial<MachineSnapshot> = {}): MachineView =>
      machineView({
        id: `${o.facility}-${o.size}`,
        plant,
        catalog,
        status,
        supplied: supply,
        taps: { power: true, coolant: true, fuel: true },
        links: small
          ? undefined
          : factoryLinks("machine", plants, links, catalog, (id) => names[id]),
        on: small ? undefined : on,
        order: small
          ? {
              batches: asked || batches,
              done,
              active: asked > 0,
              paused,
              limit: available(),
            }
          : undefined,
        history,
        carried: hand
          ? Object.keys(bag).flatMap((id) =>
              // A stack holds at most what the slot does.
              Array.from(
                { length: Math.ceil((bag[id] ?? 0) / profile.bufferUnits) },
                (_, i): SlotStack => ({
                  id: `bag-${id}-${i}`,
                  definitionId: id,
                  quantity: Math.min(
                    profile.bufferUnits,
                    bag[id] - i * profile.bufferUnits,
                  ),
                }),
              ),
            )
          : undefined,
        ...over,
      }),
  };
}
export type MachineBench = ReturnType<typeof createMachineBench>;

/** The machines shown in the galleries. */
export const MACHINE_BENCHES = {
  "grade-pass": {
    facility: "smelter",
    size: "sm",
    target: "iron-ingot",
    refine: true,
    input: { "iron-ingot": 10 },
  },
  "small-smelter": {
    facility: "smelter",
    size: "sm",
    target: "iron-ingot",
    bag: { "iron-ore": 120, "nickel-ore": 40, "copper-ore": 40 },
  },
  "belted-smelter": {
    facility: "smelter",
    size: "sm",
    target: "iron-ingot",
    feeds: [{ product: "iron-ore", name: "Ore crate" }],
    sink: { target: "steel", name: "Goods crate" },
    bag: { "iron-ore": 40 },
  },
  "medium-smelter": {
    facility: "smelter",
    size: "md",
    target: "steel",
    feeds: [
      { product: "iron-ingot", name: "Iron smelter" },
      { product: "carbon-powder", name: "Carbon smelter" },
    ],
    sink: { target: "tungsten-steel", name: "Tungsten smelter" },
  },
  "chemical-refinery": {
    facility: "chemical_refinery",
    size: "md",
    target: "ceramic-slurry",
    feeds: [
      { product: "silica", name: "Silica extractor" },
      { product: "distilled-water", name: "Water refinery" },
    ],
    sink: { target: "ceramic-matrix", name: "Composite fabricator" },
  },
  "parts-fabricator": {
    facility: "fabricator_sm",
    size: "lg",
    target: "servo",
    feeds: [
      { product: "coil", name: "Coil fabricator" },
      { product: "metal-frame", name: "Frame press" },
      { product: "logic-board", name: "Board fabricator" },
    ],
    sink: { target: "turret-ring", name: "Turret fabricator" },
  },
  "small-fabricator": {
    facility: "fabricator_sm",
    size: "sm",
    target: "bearing",
    bag: { "stainless-steel": 12, graphite: 9 },
  },
  recycler: {
    facility: "recycler",
    size: "md",
    target: "iron-ingot",
    feeds: [{ product: "raw-scrap", name: "Salvage extractor" }],
    sink: { target: "alloy-sheet", name: "Sheet fabricator" },
  },
} satisfies Record<string, BenchOptions>;
export type MachineBenchId = keyof typeof MACHINE_BENCHES;

/** Any machine of the full catalogue on its hardest recipe: the most ingredients,
 * or the longest name. For reviews and tests. The caller brings the catalogue, so
 * the gallery does not have to. */
export function hardestMachine(
  catalog: ReadonlyMap<string, Product>,
  facility: Facility,
  size: MachineSize,
  by: "parts" | "name" = "parts",
): MachineSnapshot {
  const parts = (p: Product) => Object.keys(p.recipe?.inputs ?? {}).length;
  const made = [...catalog.values()].filter(
    (p) => (p.recipe?.facility ?? "extractor") === facility,
  );
  const [product] = made.sort(
    (a, b) =>
      (by === "parts" ? parts(b) - parts(a) : 0) ||
      b.name.length - a.name.length,
  );
  const small = size === "sm";
  const bill = Object.entries(product.recipe?.inputs ?? {});
  // Every third ingredient is short, so both kinds of row are on show.
  const have = bill.map(
    ([id, n], i) => [id, i % 3 === 1 ? Math.floor(n * 0.4) : n] as const,
  );
  const layout = machineLayout(facility, size);
  const ports = (kind: string, direction: string) =>
    layout.ports.filter((p) => p.kind === kind && p.direction === direction);
  const itemOf = (p: Product): MachineItem => ({
    id: p.id,
    name: productName(p),
    via: transportFor(p),
  });
  const links = new Map<string, MachineLink>();
  if (!small)
    bill.forEach(([id], i) => {
      const item = itemOf(catalog.get(id)!);
      const fluid = item.via === "gas" || item.via === "liquid";
      const free = ports(fluid ? "fluid" : "solid", "in");
      const port = free[i % free.length]?.name;
      if (!port) return;
      const at = links.get(port);
      links.set(port, {
        port,
        via: item.via,
        state: "moving",
        items: [...(at?.items ?? []), item],
        other: {
          id: `from-${port}`,
          name: at
            ? `Extra large mixed goods store ${(i % free.length) + 1}`
            : `Extra large ${item.name} store`,
        },
      });
    });
  const via = transportFor(product);
  const out = ports(
    via === "gas" || via === "liquid" ? "fluid" : "solid",
    "out",
  );
  return {
    id: `${facility}-${size}`,
    catalog,
    plant: {
      facility,
      size,
      target: product.id,
      input: Object.fromEntries(small ? have.slice(0, 1) : have),
      output: { [product.id]: product.recipe?.output ?? 1 },
      staged: small
        ? { target: product.id, inputs: Object.fromEntries(have.slice(1, 9)) }
        : undefined,
      deposit: product.recipe
        ? undefined
        : { source: product.source ?? "", remaining: 48_200 },
    },
    supplied: {
      powerKj: FACILITIES[facility][0],
      coolingKj: FACTORY_PROFILES[facility].heatKw,
      fuelKj: FACTORY_PROFILES[facility].fuelKw,
    },
    taps: { power: true, coolant: true, fuel: true },
    links: small
      ? undefined
      : [
          ...links.values(),
          ...out.map(({ name }, i): MachineLink => ({
            port: name,
            via,
            items: [itemOf(product)],
            state: "moving",
            other: { id: `to-${name}`, name: `Finished goods store ${i + 1}` },
          })),
        ],
    mixedBelts: true,
    on: small ? undefined : true,
    order: small ? { batches: 1, done: 0, active: false, limit: 1 } : undefined,
    history: Array.from({ length: 60 }, (_, i) => ({
      made:
        i % 9 || (product.recipe?.seconds ?? 6) > 60
          ? 0
          : (product.recipe?.output ?? 1),
    })),
    carried: small
      ? bill.map(([id, n]) => ({
          id: `bag-${id}`,
          definitionId: id,
          quantity: Math.min(64, n),
        }))
      : undefined,
  };
}
