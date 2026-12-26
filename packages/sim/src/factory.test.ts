import {
  canConnectProductRun,
  canSnapProduct,
  canSnapService,
  placedMachinePorts,
  placedPort,
  underfloorServiceStatus,
  type MachinePlacement,
} from "./factory-connections";
import { machineLayout, type MachinePort } from "@sidereal/content/factory";
import { expect, test } from "vitest";
import {
  manufacturingCatalog,
  FACILITIES,
} from "@sidereal/content/manufacturing";
import { FACTORY_PROFILES, transportFor } from "@sidereal/content/factory";
import { besideProduct } from "@sidereal/content/industry-core";
import {
  stepFactory,
  unloadManualBatch,
  type Plant,
  type Link,
} from "./factory";

const catalog = manufacturingCatalog();
function machine(target: string): Plant {
  const p = catalog.get(target)!;
  return {
    facility: p.recipe?.facility ?? "extractor",
    size: "md",
    target,
    input: {},
    output: {},
    deposit: p.source ? { source: p.source, remaining: 10 } : undefined,
  };
}
const tap = () => ({
  powerKj: 50000000,
  coolingKj: 50000000,
  fuelKj: 50000000,
});
test("every catalogue recipe fits, finishes and accounts for its utilities", () => {
  for (const p of catalog.values()) {
    const m = machine(p.id),
      feed = tap(),
      taps = { m: feed };
    m.input = { ...p.recipe?.inputs };
    const profile = FACTORY_PROFILES[m.facility],
      [kw, time] = FACILITIES[m.facility],
      seconds = p.recipe?.seconds ?? time;
    for (let i = 0; i < seconds; i++) stepFactory(catalog, { m }, [], taps);
    expect(m.output, p.id).toEqual({
      [p.id]: p.recipe?.output ?? 1,
      ...Object.fromEntries(besideProduct(p.recipe, m.size)),
    });
    expect(feed).toEqual({
      powerKj: tap().powerKj - kw * seconds,
      coolingKj: tap().coolingKj - profile.heatKw * seconds,
      fuelKj: tap().fuelKj - profile.fuelKw * seconds,
    });
  }
  // Every second of every recipe is one step, so this is slow on a busy machine.
}, 30_000);
test("water gives oxygen and hydrogen together in a larger refinery, and one of them in a small one", () => {
  const run = (size: "sm" | "md", target: string, batches: number) => {
    const m: Plant = { ...machine(target), size };
    for (let i = 0; i < batches; i++) {
      m.input = { "distilled-water": 10 };
      for (let s = 0; s < 14; s++)
        stepFactory(catalog, { m }, [], { m: tap() });
      // Somebody carries only the product away.
      if (batches > 1) m.output[target] = 0;
    }
    return m.output;
  };
  for (const target of ["liquid-oxygen", "liquid-hydrogen"]) {
    expect(run("md", target, 1)).toEqual({
      "liquid-oxygen": 7,
      "liquid-hydrogen": 3,
    });
    expect(Object.keys(run("sm", target, 1))).toEqual([target]);
  }
  // The other one fills up, leaves room for a batch, and never stops the machine.
  const { bufferUnits } = FACTORY_PROFILES.chemical_refinery;
  expect(run("md", "liquid-oxygen", 40)).toEqual({
    "liquid-oxygen": 0,
    "liquid-hydrogen": bufferUnits - 2 * 7,
  });
  // Slag has no use, so no machine keeps it.
  const { recipe } = catalog.get("plastics-feedstock")!;
  expect(recipe!.waste).toEqual({ slag: 2 });
  expect(besideProduct(recipe, "md")).toEqual([]);
});
test("finite deposit feeds the furnace and its belt stalls when casting is blocked", () => {
  const mine = machine("iron-ore"),
    cast = machine("iron-ingot");
  const taps = { mine: tap(), cast: tap() };
  const link: Link = {
    from: "mine",
    to: "cast",
    product: mine.target,
    via: "belt",
  };
  const tick = () => stepFactory(catalog, { mine, cast }, [link], taps);
  for (let i = 0; i < 20; i++) tick();
  expect(mine.output[mine.target]).toBe(1);
  expect(cast.input[mine.target]).toBe(9);
  expect(tick()).toEqual({ mine: "starved", cast: "working" });
  expect(mine.deposit?.remaining).toBe(0);
  expect(cast.job?.escrow).toEqual({ "iron-ore": 10 });
  const snapshot = structuredClone(cast.job);
  for (const [service, why] of [
    ["coolingKj", "cooling"],
    ["powerKj", "power"],
    ["fuelKj", "fuel"],
  ] as const) {
    taps.cast[service] = 0;
    const before = { ...taps.cast };
    expect(tick().cast).toBe(why);
    expect(taps.cast).toEqual(before);
    expect(cast.job).toEqual(snapshot);
    taps.cast = tap();
  }
  cast.output[cast.target] = 64;
  expect(tick().cast).toBe("blocked");
  expect(cast.job).toEqual(snapshot);
  cast.output[cast.target] = 0;
  for (let i = 0; i < 7; i++) tick();
  expect(cast.output).toEqual({ "iron-ingot": 8 });
  expect(tick().cast).toBe("starved");
});
test("pipes, belts and gantries are typed and capped before any stock moves", () => {
  for (const [id, target, n] of [
    ["nitrogen-gas", "inert-gas", 10],
    ["lithium-brine", "lithium-salts", 8],
    ["iron-ore", "iron-ingot", 4],
    ["component:thrust-block.sm", "ship:fed.s.wren-plan", 1],
  ] as const) {
    const a = machine(id),
      b = machine(target),
      taps = { a: tap(), b: { ...tap(), powerKj: 0 } };
    a.output[id] = 12;
    const via = transportFor(catalog.get(id)!);
    const link: Link = { from: "a", to: "b", product: id, via };
    const tick = (routes: Link[]) =>
      stepFactory(catalog, { a, b }, routes, taps);
    expect(() => tick([link, link])).toThrow("Output already connected");
    expect(() =>
      tick([{ ...link, via: via === "gas" ? "belt" : "gas" }]),
    ).toThrow("Incompatible");
    expect(a.output[id]).toBe(12);
    tick([link]);
    expect(a.output[id]).toBe(12 - n);
    expect(b.input[id]).toBe(n);
  }
});

test("a small furnace has one stack each way and takes one belt each way", () => {
  const a = machine("iron-ore"),
    b = machine("iron-ingot");
  const taps = { a: tap(), b: tap() };
  const link: Link = { from: "a", to: "b", product: a.target, via: "belt" };
  const tick = (links: Link[] = []) =>
    stepFactory(catalog, { a, b }, links, taps);
  a.output = { "iron-ore": 10 };
  for (const size of ["md", "sm"] as const) {
    a.size = size;
    b.size = size === "sm" ? "md" : "sm";
    a.output = { "iron-ore": 10 };
    b.input = {};
    tick([link]);
    expect(b.input["iron-ore"]).toBe(4);
    // There is no second belt on a small machine.
    if (size === "sm")
      expect(() => tick([{ ...link, fromLane: 1 }])).toThrow(
        "Missing transport port",
      );
  }
  a.size = "md";
  b.size = "sm";
  b.input = { "iron-ore": 20, "nickel-ore": 1 };
  expect(() => tick()).toThrow("one stack");
  b.input = { "iron-ore": 20 };
  b.output = { glass: 1 };
  expect(tick().b).toBe("blocked");
  expect(b.input["iron-ore"]).toBe(20);
  b.output = {};
  for (let i = 0; i < 16; i++) tick();
  expect(b.output).toEqual({ "iron-ingot": 16 });
  expect(b.input["iron-ore"]).toBe(0);
});
test("every small machine accepts sequential manual ingredients with no material lost", () => {
  for (const p of catalog.values()) {
    const m = machine(p.id);
    m.size = "sm";
    const supply = { m: tap() };
    const tick = () => stepFactory(catalog, { m }, [], supply).m;
    for (const [id, n] of Object.entries(p.recipe?.inputs ?? {})) {
      m.input = { [id]: n };
      tick();
      expect(m.input[id] ?? 0, p.id).toBe(0);
    }
    if (!p.recipe) tick();
    while (m.job) tick();
    expect(m.output, p.id).toEqual({ [p.id]: p.recipe?.output ?? 1 });
    expect(m.staged).toBeUndefined();
  }
});

test("only opposed and coincident transport endpoints snap, including after turning", () => {
  const { ports } = machineLayout("smelter", "md");
  const a = ports.find((p) => p.name === "solid_out")!;
  const b = ports.find((p) => p.name === "solid_in")!;
  expect(canSnapProduct(a, placedPort(b, 3, 0, 0, 0))).toBe(true);
  expect(
    canSnapProduct(placedPort(a, 0, 0, 0, 1), placedPort(b, 0, 3, 0, 1)),
  ).toBe(true);
  expect(canSnapProduct(a, placedPort(b, 3, 0, 0.01, 0))).toBe(false);
  expect(canSnapProduct(a, placedPort(b, 0, -2, 0, 2))).toBe(false);
  expect(canSnapProduct(a, { ...b, position: a.position, kind: "fluid" })).toBe(
    false,
  );
  const manual = machineLayout("smelter", "sm").ports.filter(
    (p) => p.kind === "manual",
  );
  expect(manual.map((p) => p.name)).toEqual(["manual_in", "manual_out"]);
  expect(
    canSnapProduct(manual[0], { ...manual[1], position: manual[0].position }),
  ).toBe(false);
  // Diagonal, vertical (across-deck), and zero normals never snap for products.
  expect(
    canSnapProduct(
      { ...a, normal: [1, 1, 0] },
      { ...b, position: a.position, normal: [-1, -1, 0] },
    ),
  ).toBe(false);
  expect(
    canSnapProduct(
      { ...a, normal: [0, 0, 1] },
      { ...b, position: a.position, normal: [0, 0, -1] },
    ),
  ).toBe(false);
  expect(
    canSnapProduct(
      { ...a, normal: [0, 0, 0] },
      { ...b, position: a.position, normal: [0, 0, 0] },
    ),
  ).toBe(false);
  // Rotations never emit negative zero.
  const rotatedTap = placedPort(
    machineLayout("smelter", "sm").ports.find((p) => p.name === "power")!,
    0,
    0,
    0,
    1,
  );
  expect(Object.is(rotatedTap.normal[0], -0)).toBe(false);
  expect(rotatedTap.normal).toEqual([0, 0, -1]);
});

function risersFor(
  facility: Plant["facility"],
  size: Plant["size"],
  placement: MachinePlacement,
): MachinePort[] {
  return placedMachinePorts(facility, size, placement)
    .filter(
      (p) => p.kind === "power" || p.kind === "coolant" || p.kind === "fuel",
    )
    .map((p) => ({
      ...p,
      name: "riser:" + p.name,
      direction: p.direction === "in" ? "out" : "in",
      normal: [0, 0, 1],
    }));
}

test("SM has no pipes for fluids, avoids empty staged leaks, and unloads cleanly", () => {
  const gasMine = machine("nitrogen-gas");
  const refinery = machine("inert-gas");
  const fluidLink: Link = {
    from: "gasMine",
    to: "refinery",
    product: "nitrogen-gas",
    via: "gas",
  };
  gasMine.output = { "nitrogen-gas": 10 };
  for (const size of ["md", "sm"] as const) {
    gasMine.size = size;
    refinery.size = size === "sm" ? "md" : "sm";
    expect(() =>
      stepFactory(catalog, { gasMine, refinery }, [fluidLink], {
        gasMine: tap(),
        refinery: tap(),
      }),
    ).toThrow("Missing transport port");
  }

  // Two stacks in SM output reject.
  const sm = machine("steel");
  sm.size = "sm";
  sm.output = { steel: 1, glass: 1 };
  expect(() => stepFactory(catalog, { sm }, [], { sm: tap() })).toThrow(
    "Only one stack fits",
  );
  sm.output = {};

  // Starving an empty multi-input SM plant does not allocate an empty staged batch.
  expect(stepFactory(catalog, { sm }, [], { sm: tap() }).sm).toBe("starved");
  expect(sm.staged).toBeUndefined();
  sm.target = "iron-ingot";
  expect(stepFactory(catalog, { sm }, [], { sm: tap() }).sm).toBe("starved");

  // Unload partial manual batch to switch orders without losing materials.
  sm.target = "steel";
  sm.input = { "iron-ingot": 10 };
  expect(stepFactory(catalog, { sm }, [], { sm: tap() }).sm).toBe("starved");
  expect(sm.staged).toEqual({ target: "steel", inputs: { "iron-ingot": 10 } });
  expect(sm.input).toEqual({});
  sm.input = {};
  sm.target = "iron-ingot";
  expect(() => stepFactory(catalog, { sm }, [], { sm: tap() })).toThrow(
    "Finish or unload the current batch",
  );
  sm.target = "steel";
  expect(unloadManualBatch(sm)).toEqual({ "iron-ingot": 10 });
  expect(sm.staged).toBeUndefined();
  sm.target = "iron-ingot";
  expect(stepFactory(catalog, { sm }, [], { sm: tap() }).sm).toBe("starved");

  // Single-input SM recipe rejects unexpected staged payload instead of silently dropping it.
  sm.staged = { target: "iron-ingot", inputs: { "iron-ore": 5 } };
  expect(() => stepFactory(catalog, { sm }, [], { sm: tap() })).toThrow(
    "Unexpected manual batch",
  );
  delete sm.staged;

  // Invalid machine size is rejected even when no links are connected.
  const bad = machine("iron-ingot");
  bad.size = "xxl" as Plant["size"];
  expect(() => stepFactory(catalog, { bad }, [], { bad: tap() })).toThrow(
    "Invalid machine size",
  );
  // Unload rejects non-SM or active-job plants.
  expect(() => unloadManualBatch(machine("steel"))).toThrow("Cannot unload");
});

test("MD+ links support independent fromLane/toLane routing and strict fluid/solid typing", () => {
  const iron = machine("iron-ingot");
  const chrome = machine("chromium-metal");
  const nickel = machine("nickel-ingot");
  const alloy = machine("stainless-steel");
  alloy.size = "lg"; // 3 solid input lanes for 3 distinct ingredients
  iron.output = { "iron-ingot": 4 };
  chrome.output = { "chromium-metal": 3 };
  nickel.output = { "nickel-ingot": 3 };
  const links: Link[] = [
    {
      from: "iron",
      to: "alloy",
      product: "iron-ingot",
      via: "belt",
      fromLane: 0,
      toLane: 0,
    },
    {
      from: "chrome",
      to: "alloy",
      product: "chromium-metal",
      via: "belt",
      fromLane: 0,
      toLane: 1,
    },
    {
      from: "nickel",
      to: "alloy",
      product: "nickel-ingot",
      via: "belt",
      fromLane: 0,
      toLane: 2,
    },
  ];
  const taps = { iron: tap(), chrome: tap(), nickel: tap(), alloy: tap() };
  expect(
    stepFactory(catalog, { iron, chrome, nickel, alloy }, links, taps).alloy,
  ).toBe("working");
  expect(alloy.job?.escrow).toEqual({
    "iron-ingot": 4,
    "chromium-metal": 3,
    "nickel-ingot": 3,
  });

  // One MD producer can fan out on both of its solid output lanes.
  const src = machine("iron-ore");
  const dst1 = machine("iron-ingot");
  const dst2 = machine("iron-ingot");
  src.output = { "iron-ore": 8 };
  const fanout: Link[] = [
    {
      from: "src",
      to: "dst1",
      product: "iron-ore",
      via: "belt",
      fromLane: 0,
      toLane: 0,
    },
    {
      from: "src",
      to: "dst2",
      product: "iron-ore",
      via: "belt",
      fromLane: 1,
      toLane: 0,
    },
  ];
  stepFactory(catalog, { src, dst1, dst2 }, fanout, {
    src: tap(),
    dst1: tap(),
    dst2: tap(),
  });
  expect(dst1.input["iron-ore"]).toBe(4);
  expect(dst2.input["iron-ore"]).toBe(4);

  // Liquid vs gas and belt vs gantry cannot substitute.
  const gas = machine("nitrogen-gas");
  const lh2 = machine("inert-gas");
  expect(() =>
    stepFactory(
      catalog,
      { gas, lh2 },
      [{ from: "gas", to: "lh2", product: "nitrogen-gas", via: "liquid" }],
      { gas: tap(), lh2: tap() },
    ),
  ).toThrow("Incompatible transport");
  const thrust = machine("component:thrust-block.sm");
  const ship = machine("ship:fed.s.wren-plan");
  expect(() =>
    stepFactory(
      catalog,
      { thrust, ship },
      [{ from: "thrust", to: "ship", product: thrust.target, via: "belt" }],
      { thrust: tap(), ship: tap() },
    ),
  ).toThrow("Incompatible transport");
});

test("placed MD+ conveyors and fluid pipes enforce orthogonal same-deck snapping", () => {
  const mine = machine("iron-ore");
  const cast = machine("iron-ingot");
  mine.placement = { x: 0, y: 0, z: 0, turns: 0 };
  cast.placement = { x: 6, y: 2, z: 0, turns: 0 };
  mine.output = { "iron-ore": 10 };

  const mineOut = placedMachinePorts("extractor", "md", mine.placement).find(
    (p) => p.name === "solid_out",
  )!;
  const castIn2 = placedMachinePorts("smelter", "md", cast.placement).find(
    (p) => p.name === "solid_in_2",
  )!;

  // Orthogonal Z-shaped conveyor belt on same deck snaps cleanly.
  const validBelt: [number, number, number][] = [
    mineOut.position,
    [3, mineOut.position[1], mineOut.position[2]],
    [3, castIn2.position[1], castIn2.position[2]],
    castIn2.position,
  ];
  expect(canConnectProductRun(mineOut, castIn2, validBelt)).toBe(true);

  // Diagonal and across-deck conveyor paths reject before moving any stock.
  const diagonalBelt: [number, number, number][] = [
    mineOut.position,
    castIn2.position,
  ];
  const crossDeckBelt: [number, number, number][] = [
    mineOut.position,
    [mineOut.position[0], mineOut.position[1], 3],
    [castIn2.position[0], castIn2.position[1], 3],
    castIn2.position,
  ];
  expect(canConnectProductRun(mineOut, castIn2, diagonalBelt)).toBe(false);
  expect(canConnectProductRun(mineOut, castIn2, crossDeckBelt)).toBe(false);
  expect(() =>
    stepFactory(
      catalog,
      { mine, cast },
      [
        {
          from: "mine",
          to: "cast",
          product: "iron-ore",
          via: "belt",
          fromLane: 0,
          toLane: 1,
          path: diagonalBelt,
        },
      ],
      { mine: tap(), cast: tap() },
    ),
  ).toThrow("Unsnapped transport route");
  expect(mine.output["iron-ore"]).toBe(10);

  stepFactory(
    catalog,
    { mine, cast },
    [
      {
        from: "mine",
        to: "cast",
        product: "iron-ore",
        via: "belt",
        fromLane: 0,
        toLane: 1,
        path: validBelt,
      },
    ],
    { mine: tap(), cast: tap() },
  );
  expect(cast.input["iron-ore"]).toBe(4);

  // A pipe leaves at the rear and enters on the intake face of the next machine.
  const brine = machine("lithium-brine");
  const salts = machine("lithium-salts");
  brine.output = { "lithium-brine": 8 };
  brine.placement = { x: 0, y: 0, z: 0, turns: 0 };
  salts.placement = { x: 4, y: 0, z: 0, turns: 0 };
  const fluidOut = placedMachinePorts("extractor", "md", brine.placement).find(
    (p) => p.name === "fluid_out",
  )!;
  const fluidIn = placedMachinePorts(
    "chemical_refinery",
    "md",
    salts.placement,
  ).find((p) => p.name === "fluid_in")!;
  const rear = fluidOut.position[1] + 1;
  const between = fluidIn.position[0] - 0.25;
  const pipe: [number, number, number][] = [
    fluidOut.position,
    [fluidOut.position[0], rear, fluidOut.position[2]],
    [between, rear, fluidOut.position[2]],
    [between, fluidIn.position[1], fluidIn.position[2]],
    fluidIn.position,
  ];
  expect(canConnectProductRun(fluidOut, fluidIn, pipe)).toBe(true);
  stepFactory(
    catalog,
    { brine, salts },
    [
      {
        from: "brine",
        to: "salts",
        product: "lithium-brine",
        via: "liquid",
        path: pipe,
      },
    ],
    { brine: tap(), salts: tap() },
  );
  expect(salts.input["lithium-brine"]).toBe(8);
});

test("every recipe with fluids can be piped at some size, coolant from large (#492)", () => {
  const isFluid = (id: string) => {
    const via = transportFor(catalog.get(id)!);
    return via === "liquid" || via === "gas";
  };
  /** Smallest size whose own pipe inlets take every fluid of the recipe. */
  const sizeFor = (id: string) => {
    const { recipe } = catalog.get(id)!;
    const fluids = Object.keys(recipe!.inputs).filter(isFluid);
    return (["md", "lg", "xl"] as const).find((size) => {
      // Makers that can send this fluid, one pipe each into its own lane.
      const user: Plant = { ...machine(id), size };
      const plants: Record<string, Plant> = { user };
      const links = fluids.map((product, lane): Link => {
        plants[product] = {
          ...machine(product),
          output: { [product]: 1 },
        };
        const via = transportFor(catalog.get(product)!);
        return { from: product, to: "user", product, via, toLane: lane };
      });
      const taps = Object.fromEntries(
        Object.keys(plants).map((key) => [key, tap()]),
      );
      try {
        stepFactory(catalog, plants, links, taps);
      } catch (error) {
        expect((error as Error).message).toBe("Missing transport port");
        return false;
      }
      // Every fluid arrives, whether or not the batch can start already.
      return fluids.every((f) => user.input[f] === 1 || user.job);
    });
  };
  const sizes = new Map<string, string | undefined>();
  for (const p of catalog.values())
    if (Object.keys(p.recipe?.inputs ?? {}).some(isFluid))
      sizes.set(p.id, sizeFor(p.id));
  expect(sizes.size).toBeGreaterThan(5);
  expect([...sizes].filter(([, size]) => !size)).toEqual([]);
  expect(sizes.get("coolant")).toBe("lg");
  for (const id of ["thermal-gel", "cryoceramic", "med-gel", "item:medkit"])
    expect(sizes.get(id), id).toBe("md");
});

test("underfloor power, closed coolant loop and fuel risers gate machine execution", () => {
  const furnace = machine("iron-ingot");
  furnace.size = "sm";
  furnace.input = { "iron-ore": 10 };
  furnace.placement = { x: 2, y: -1, z: 0, turns: 1 };
  const allRisers = risersFor("smelter", "sm", furnace.placement);
  const powerTap = placedMachinePorts("smelter", "sm", furnace.placement).find(
    (p) => p.name === "power",
  )!;

  expect(canSnapService(powerTap, allRisers[0])).toBe(true);
  expect(canSnapService(powerTap, { ...allRisers[0], kind: "fuel" })).toBe(
    false,
  );
  expect(canSnapService(powerTap, { ...allRisers[0], direction: "in" })).toBe(
    false,
  );
  expect(canSnapService(powerTap, { ...allRisers[0], normal: [1, 0, 0] })).toBe(
    false,
  );

  // Missing coolant return (coolant_out) breaks the coolant loop even when coolant_in is snapped.
  const noReturn = allRisers.filter((r) => r.name !== "riser:coolant_out");
  expect(
    underfloorServiceStatus("smelter", "sm", furnace.placement, noReturn),
  ).toEqual({
    power: true,
    coolant: false,
    fuel: true,
    missing: ["coolant_out"],
  });

  for (const [omit, expected] of [
    ["riser:power", "power"],
    ["riser:coolant_out", "cooling"],
    ["riser:fuel_in", "fuel"],
  ] as const) {
    const supply = { furnace: tap() };
    const before = { ...supply.furnace };
    expect(
      stepFactory(catalog, { furnace }, [], supply, {
        risers: allRisers.filter((r) => r.name !== omit),
      }).furnace,
    ).toBe(expected);
    expect(supply.furnace).toEqual(before);
    expect(furnace.job).toBeUndefined();
  }

  // Cross-deck risers at wrong Z do not satisfy floor taps.
  const wrongDeck = allRisers.map((r) => ({
    ...r,
    position: [r.position[0], r.position[1], 3] as [number, number, number],
  }));
  expect(
    stepFactory(
      catalog,
      { furnace },
      [],
      { furnace: tap() },
      { risers: wrongDeck },
    ).furnace,
  ).toBe("power");

  // Full underfloor riser set lets the rotated furnace run.
  expect(
    stepFactory(
      catalog,
      { furnace },
      [],
      { furnace: tap() },
      { risers: allRisers },
    ).furnace,
  ).toBe("working");

  // Electric-only machines require no fuel riser, but MD requires both lanes' taps.
  const mine = machine("iron-ore");
  mine.placement = { x: 0, y: 0, z: 0, turns: 0 };
  const mineRisers = risersFor("extractor", "md", mine.placement);
  expect(mineRisers.some((r) => r.kind === "fuel")).toBe(false);
  expect(
    underfloorServiceStatus("extractor", "md", mine.placement, mineRisers),
  ).toEqual({ power: true, coolant: true, fuel: true, missing: [] });
  expect(
    underfloorServiceStatus(
      "extractor",
      "md",
      mine.placement,
      mineRisers.filter((r) => r.name !== "riser:power_2"),
    ),
  ).toEqual({ power: false, coolant: true, fuel: true, missing: ["power_2"] });
});

test("stepFactory validates job state atomically and keeps sub-second finish taps integer-safe", () => {
  const mine = machine("iron-ore");
  const cast = machine("iron-ingot");
  mine.output = { "iron-ore": 10 };
  cast.job = {
    revision: 999,
    product: "iron-ingot",
    remainingMs: 1000,
    escrow: { "iron-ore": 10 },
    output: 8,
  };
  expect(() =>
    stepFactory(
      catalog,
      { mine, cast },
      [{ from: "mine", to: "cast", product: "iron-ore", via: "belt" }],
      { mine: tap(), cast: tap() },
    ),
  ).toThrow("Unrecognised recipe revision");
  // No stock moved on failed transaction.
  expect(mine.output["iron-ore"]).toBe(10);
  expect(cast.input["iron-ore"]).toBeUndefined();

  // Sub-second remaining job finishes cleanly with integer tap deductions.
  const sub = machine("iron-ingot");
  sub.job = {
    revision: 1,
    product: "iron-ingot",
    remainingMs: 500,
    escrow: { "iron-ore": 10 },
    output: 8,
  };
  const supply = { sub: tap() };
  expect(stepFactory(catalog, { sub }, [], supply).sub).toBe("completed");
  expect(Number.isSafeInteger(supply.sub.powerKj)).toBe(true);
  expect(Number.isSafeInteger(supply.sub.coolingKj)).toBe(true);
  expect(Number.isSafeInteger(supply.sub.fuelKj)).toBe(true);
  // Follow-up tick does not crash tap validation.
  expect(stepFactory(catalog, { sub }, [], supply).sub).toBe("starved");
});
