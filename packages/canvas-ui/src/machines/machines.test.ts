import { expect, test } from "vitest";
import { FACTORY_PROFILES, MACHINE_SIZES } from "@sidereal/content/factory";
import { FACILITIES, type Facility } from "@sidereal/content/industry-core";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { stationThingText } from "@sidereal/content/station-things";
import type { Plant } from "@sidereal/sim/factory";
import {
  createMachineBench,
  MACHINE_BENCHES,
  sampleCatalog,
  type BenchOptions,
} from "./samples";
import { describeStop, inSentence, MACHINE_STATES } from "./status";
import {
  connectionLimit,
  FACILITY_NAMES,
  linkFor,
  madeLastMinute,
  machineName,
  machineProgress,
  machineView,
} from "./view";
import { recipeReady } from "./machine-window";
import { createFloorLine } from "./floor-line";
import { createFloor } from "@sidereal/sim/factory-floor";
import { lineDesign, lineTanks } from "@sidereal/sim/factory-line-designs";

const catalog = manufacturingCatalog();
const bench = (id: keyof typeof MACHINE_BENCHES, over: object = {}) =>
  createMachineBench({ ...(MACHINE_BENCHES[id] as BenchOptions), ...over });
const run = (b: ReturnType<typeof createMachineBench>, seconds: number) => {
  for (let i = 0; i < seconds; i++) b.tick();
};

test("the sample recipes match the catalogue", () => {
  for (const [id, sample] of sampleCatalog) {
    const real = catalog.get(id)!;
    expect(real, id).toBeDefined();
    expect(sample.name).toBe(real.name);
    expect(sample.source).toBe(real.source);
    expect(sample.recipe).toEqual(real.recipe);
    if (sample.recycled) expect(sample.recycled).toEqual(real.recycled);
  }
});

test("every gallery bench opens and its connected machines produce goods", () => {
  for (const [id, options] of Object.entries(MACHINE_BENCHES)) {
    const b = createMachineBench(options);
    expect(b.view().product.id, id).toBe(
      id === "grade-pass" ? "iron-ingot#G2" : options.target,
    );
    if ("feeds" in options) {
      run(b, 60);
      expect(
        b.history.some(({ made }) => (made ?? 0) > 0),
        id,
      ).toBe(true);
    }
  }
});

test("every facility and size reads into one view", () => {
  const products = [...catalog.values()];
  for (const facility of Object.keys(FACILITIES) as Facility[])
    for (const size of MACHINE_SIZES) {
      const target = products.find(
        (p) => (p.recipe?.facility ?? "extractor") === facility,
      )!;
      const plant: Plant = {
        facility,
        size,
        target: target.id,
        input: {},
        output: {},
        deposit: target.source
          ? { source: target.source, remaining: 5 }
          : undefined,
      };
      const v = machineView({ id: "m", plant, catalog });
      const [kw] = FACILITIES[facility];
      expect(v.services[0]).toEqual({ kind: "power", needKw: kw });
      expect(v.services.some((s) => s.kind === "fuel")).toBe(
        FACTORY_PROFILES[facility].fuelKw > 0,
      );
      expect(v.ports.filter((p) => p.kind === "solid").length).toBe(
        (facility === "extractor" ? 1 : 2) * (MACHINE_SIZES.indexOf(size) + 1),
      );
      expect(v.recipes).toContain(target);
      expect(v.state).toBe(target.recipe ? "starved" : "idle");
      expect(v.name).toBe(machineName(facility, size));
      // Nothing the caller left out may appear as a made-up number.
      expect([
        v.on,
        v.order,
        v.history,
        v.carried,
        v.bag,
        v.services[0].gotKw,
      ]).toEqual(Array(6).fill(undefined));
    }
});

test("a larger refinery shows the hydrogen beside its oxygen, not as something in the way", () => {
  const plant: Plant = {
    ...{ facility: "chemical_refinery", size: "md", target: "liquid-oxygen" },
    ...{ input: {}, output: { "liquid-oxygen": 14, "liquid-hydrogen": 6 } },
  };
  const v = machineView({ id: "m", plant, catalog });
  expect(v.leftover).toBeUndefined();
  expect(v.beside).toMatchObject([
    { item: { name: "Liquid hydrogen" }, count: 6, batch: 3 },
  ]);
  const small = machineView({
    id: "m",
    plant: { ...plant, size: "sm", output: { "liquid-hydrogen": 3 } },
    catalog,
  });
  expect(small.beside).toEqual([]);
  expect(small.leftover?.count).toBe(3);
});

test("a small machine says what to load, and one part never blocks the next", () => {
  const b = bench("small-fabricator");
  expect(b.view().stop).toMatchObject({
    title: "Out of stainless steel",
    advice: "One batch needs 1. Put stainless steel in the input slot.",
    action: "load",
  });
  b.load("stainless-steel", 5);
  b.actions.start!();
  b.tick();
  const v = b.view();
  expect(v.state).toBe("starved");
  expect(v.inputs.map((i) => i.staged)).toEqual([5, 0]);
  expect(v.stop).toMatchObject({
    title: "Out of graphite",
    action: "load",
  });
  expect(v.inputs[1]!.room).toBeGreaterThan(0);
});

test("a part-filled slot asks for the exact shortfall", () => {
  const b = bench("small-smelter");
  b.load("iron-ore", 4);
  expect(b.view().stop).toMatchObject({
    title: "Not enough iron ore · G1",
    advice: "One batch needs 10 and has 4. Put 6 more in the input slot.",
  });
  b.load("iron-ore");
  expect(b.view()).toMatchObject({ state: "idle", stop: undefined });
});

test("connected machines name the belt or pipe at fault", () => {
  const dry = bench("chemical-refinery", {
    feeds: [
      { product: "silica", name: "Silica extractor" },
      { product: "distilled-water", name: "Water refinery", stock: 0 },
    ],
  });
  run(dry, 3);
  expect(dry.view().stop).toMatchObject({
    title: "No distilled water is arriving",
    advice: "Water refinery has none to send. Check why it stopped.",
  });
  const view = dry.view();
  const crates = view.ports.map((p) => ({
    ...p,
    link: p.link && { ...p.link, other: { ...p.link.other, crate: true } },
  }));
  expect(describeStop({ ...view, ports: crates })?.advice).toBe(
    "Water refinery has no distilled water. Put some in.",
  );
  // Nobody is told to fill what they cannot open.
  expect(
    describeStop({ ...view, ports: crates, cratesShut: true })?.advice,
  ).toBe("Water refinery has no distilled water.");
  const cut = bench("chemical-refinery", {
    feeds: [{ product: "silica", name: "Silica extractor" }],
  });
  run(cut, 3);
  expect(cut.view().stop).toMatchObject({
    title: "No pipe brings distilled water",
    advice: "Connect a pipe with distilled water to a free input.",
  });
  const jam = bench("medium-smelter", {
    sink: { target: "tungsten-steel", name: "Tungsten smelter", runs: false },
  });
  run(jam, 90);
  expect(jam.view()).toMatchObject({
    state: "full",
    stop: { title: "Tungsten smelter is full" },
  });
  const { ports } = jam.view();
  const toCrate = ports.map((p) => ({
    ...p,
    link: p.link && { ...p.link, other: { ...p.link.other, crate: true } },
  }));
  expect(describeStop({ ...jam.view(), ports: toCrate })?.advice).toBe(
    "It takes no more steel. Take some out.",
  );
  const end = bench("medium-smelter", { sink: undefined });
  run(end, 90);
  expect(end.view().stop).toMatchObject({
    title: "Nothing takes the steel away",
    advice: "Connect a belt to an output.",
  });
});

test("shortages give the need, the supply and the fix", () => {
  const b = bench("medium-smelter");
  b.supply.powerKj = 35;
  run(b, 5);
  expect(b.view().stop).toMatchObject({
    title: "Not enough power",
    advice:
      "It needs 60 kW of power and gets 35 kW. Add a generator, or turn off another machine.",
  });
  expect(
    b.view({ taps: { power: false, coolant: true, fuel: true } }).stop?.title,
  ).toBe("Power is not connected");
  // A ship has no cable to run: its machines wait for a reactor or a berth.
  expect(
    b.view({
      aboard: true,
      taps: { power: false, coolant: true, fuel: true },
    }).stop?.title,
  ).toBe("Waiting for ship power");
  b.supply.powerKj = 60;
  b.supply.coolingKj = 0;
  b.tick();
  expect(b.view().state).toBe("cooling");
  // Nor a pipe to lay: its pump or its radiator has stopped.
  expect(
    b.view({
      aboard: true,
      taps: { power: true, coolant: false, fuel: true },
    }).stop?.title,
  ).toBe("The ship is not cooling its machines");
  b.supply.coolingKj = 42;
  b.supply.fuelKj = 0;
  b.tick();
  expect(b.view().stop?.title).toBe("Not enough fuel");
});

test("access, damage and the switch come before the rule result", () => {
  const b = bench("medium-smelter");
  run(b, 3);
  expect(b.view().state).toBe("working");
  expect(b.view({ on: false }).state).toBe("off");
  expect(b.view({ on: false, damaged: true }).state).toBe("damaged");
  expect(b.view({ damaged: true, access: false }).state).toBe("locked");
  for (const s of Object.values(MACHINE_STATES)) expect(s.label).toBeTruthy();
});

test("progress and the last minute come from the running job and full samples", () => {
  const b = bench("small-smelter");
  b.load("iron-ore");
  b.actions.start!();
  run(b, 4);
  expect(machineProgress(b.view())).toBe(0.5);
  run(b, 4);
  expect(madeLastMinute(b.view())).toBe(8);
  run(b, 60);
  expect(b.history).toHaveLength(60);
  expect(madeLastMinute(b.view())).toBe(0);
  expect(
    madeLastMinute(b.view({ history: [{ made: 8 }, { made: null }] })),
  ).toBeUndefined();
});

test("the player's material survives a pause, a recipe change and a cancel", () => {
  const b = bench("small-smelter", {
    bag: { "iron-ore": 120, "nickel-ore": 120 },
  });
  const a = b.actions;
  b.load("iron-ore");
  a.setBatches!(2);
  a.start!();
  b.tick();
  expect(b.plant.input["iron-ore"]).toBe(54);
  a.pause!(true);
  b.tick();
  expect(b.view().state).toBe("paused");
  expect(b.history.at(-1)?.powerKw).toBe(0);
  a.choose!("nickel-ingot");
  expect(b.plant.target).toBe("iron-ingot");
  a.pause!(false);
  run(b, 8);
  expect(b.view().order).toMatchObject({ done: 1, active: true });
  expect(b.view().output.count).toBe(8);
  a.cancel!();
  a.collect!();
  a.collect!();
  expect(b.bag).toMatchObject({ "iron-ore": 110, "iron-ingot": 8 });
  a.choose!("nickel-ingot");
  b.load("nickel-ore");
  a.choose!("copper-cathode");
  expect(b.bag["nickel-ore"]).toBe(120);
});

test("a recipe with more goods than ports says so", () => {
  const v = bench("chemical-refinery").view();
  expect(connectionLimit(v, sampleCatalog.get("ceramic-slurry")!)).toBe(
    undefined,
  );
  expect(connectionLimit(v, sampleCatalog.get("coolant")!)).toBe(
    "Needs 3 pipe inputs. This machine has 2.",
  );
  expect(
    connectionLimit(
      bench("small-fabricator").view(),
      sampleCatalog.get("servo")!,
    ),
  ).toBe(undefined);
});

test("the recipe list counts goods the current recipe does not use", () => {
  const v = bench("small-smelter").view();
  expect(new Set(v.carried!.map((s) => s.definitionId))).toEqual(
    new Set(["iron-ore"]),
  );
  expect(recipeReady(v, sampleCatalog.get("nickel-ingot")!)).toBe(true);
  expect(recipeReady(v, sampleCatalog.get("glass")!)).toBe(false);
});

test("a tank at a machine is where its liquid comes from", () => {
  const design = lineDesign("keystone-drones")!;
  const { layout, orders, crates } = design;
  const floor = createFloor(
    manufacturingCatalog(),
    layout,
    orders,
    Object.fromEntries(
      crates.map(({ store, lanes }) => [
        store,
        { stock: {}, capacity: 10, ...(lanes && { lanes }) },
      ]),
    ),
    "standard",
    lineTanks(design, 5),
  );
  const machine = createFloorLine(floor, {})
    .read()
    .stops.find((s) => s.id === "composite");
  const { view } = machine as Extract<typeof machine, { kind: "machine" }>;
  expect(linkFor(view, "in", "polymer-resin")).toMatchObject({
    state: "moving",
    other: { name: "Polymer resin tank" },
  });
  // Goods have one name, in the bag and in the machine.
  expect(view.output.item.name).toBe("Armour lining");
});

test("one belt can bring several goods", () => {
  const b = bench("medium-smelter");
  const belt = b.view().ports.find((p) => p.name === "solid_in")!.link!;
  const items = b.view().inputs.map((i) => i.item);
  const mixed = b.view({ links: [{ ...belt, items }], mixedBelts: true });
  for (const { id } of items)
    expect(linkFor(mixed, "in", id)?.port).toBe("solid_in");
  // The rules today give each belt input one product.
  const three = { "iron-ingot": 1, steel: 1, "carbon-powder": 1 };
  const steel = sampleCatalog.get("steel")!;
  const product = { ...steel, recipe: { ...steel.recipe!, inputs: three } };
  expect(connectionLimit(b.view(), product)).toBe(
    "Needs 3 belt inputs. This machine has 2.",
  );
  expect(connectionLimit(mixed, product)).toBe(undefined);
});

test("names keep their capitals inside a sentence", () => {
  expect(inSentence("Iron Ore")).toBe("iron ore");
  expect(inSentence("Battery bank LG")).toBe("battery bank LG");
  expect(inSentence("Hamal resonance drive")).toBe("Hamal resonance drive");
});

test("every machine keeps one name across windows, tooltips and station furniture", () => {
  expect(machineName("advanced_alloy_forge", "sm")).toBe("Small press");
  expect(machineName("chemical_refinery", "sm")).toBe("Small refinery");
  expect(machineName("smelter", "sm")).toBe("Small smelter");
  for (const facility of Object.keys(FACILITIES) as Facility[]) {
    const thing = stationThingText("piece", `machine.${facility}`);
    if (thing) expect(thing.name, facility).toBe(FACILITY_NAMES[facility]);
  }
});
