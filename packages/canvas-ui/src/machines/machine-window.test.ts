import { expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createMachineWindow, machineWindowSize } from "./machine-window";
import { STATE_SAMPLES, stateSample } from "./gallery";
import { lengthText, rateText } from "./status";
import {
  createMachineBench,
  hardestMachine,
  MACHINE_BENCHES,
  type BenchOptions,
  type MachineBenchId,
} from "./samples";
import { MACHINE_SIZES } from "@sidereal/content/factory";
import { FACILITIES, type Facility } from "@sidereal/content/industry-core";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { machineView, productGroup, type MachineSnapshot } from "./view";
import { every } from "@sidereal/content/test-every";

const SIZES = [
  [1920, 1080],
  [844, 390],
  [390, 844],
  [320, 568],
] as const;
function mount(
  id: MachineBenchId,
  width = 1200,
  height = 900,
  over: Partial<MachineSnapshot> = {},
) {
  const f = kitFixture(width, height);
  const bench = createMachineBench(MACHINE_BENCHES[id] as BenchOptions);
  const window = createMachineWindow(f.ui, "m");
  const state = { over };
  f.ui.draw = () => {
    const v = bench.view(state.over);
    const { w, h } = machineWindowSize(v, width, height);
    window.draw({ x: 20, y: 60, w: w - 36, h: h - 72 }, v, {
      ...bench.actions,
      dismissRefusal: () => {
        state.over = {};
      },
    });
  };
  f.paint();
  return { ...f, f, bench, window, state };
}

test("every state draws at desktop, phone and 320 px sizes with controls inside", () => {
  for (const [width, height] of SIZES)
    for (const { id } of STATE_SAMPLES) {
      const f = kitFixture(width, height);
      const { view, bench } = stateSample(id);
      const window = createMachineWindow(f.ui, "m");
      const { w, h } = machineWindowSize(view, width, height);
      const r = { x: 6, y: 50, w: w - 24, h: h - 62 };
      f.ui.draw = () => window.draw(r, view, bench.actions);
      f.paint();
      for (const { id: hit, rect } of f.ui.hits) {
        expect(rect.x, hit).toBeGreaterThanOrEqual(r.x - 1);
        expect(rect.x + rect.w, `${id} ${width} ${hit}`).toBeLessThanOrEqual(
          r.x + r.w + 1,
        );
      }
    }
});

test("up to four lanes fit above the machine on every screen, and each can be opened", () => {
  const ids = ["working", "starved-dry", "full-line", "power"];
  const views = ids.map((id) => stateSample(id).view);
  for (const [width, height] of SIZES) {
    const f = kitFixture(width, height);
    const window = createMachineWindow(f.ui, "m");
    const { w, h } = machineWindowSize(views[0]!, width, height);
    const r = { x: 6, y: 50, w: w - 24, h: h - 62 };
    let shown = 0;
    f.ui.draw = () =>
      window.draw(
        r,
        views[shown]!,
        {},
        { views, shown, pick: (i) => (shown = i) },
      );
    f.paint();
    const lanes = f.ui.hits.filter(({ id }) => id.startsWith("m-lane-"));
    expect(lanes.map(({ label }) => label)).toEqual(
      ids.map((_, i) => `Lane ${i + 1}`),
    );
    for (const { rect } of lanes)
      expect(rect.x + rect.w).toBeLessThanOrEqual(r.x + r.w + 1);
    // What stopped it is said on the lane itself.
    expect(new Set(lanes.map(({ a11y }) => a11y?.description)).size).toBe(4);
    f.click("m-lane-3");
    expect(shown).toBe(2);
  }
});

test("a player loads, starts, pauses and collects with the window's controls", () => {
  const m = mount("small-smelter");
  m.click("m-load");
  expect(m.bench.plant.input["iron-ore"]).toBe(64);
  m.click("m-batches-next");
  m.click("m-start");
  expect(m.bench.view().order).toMatchObject({ active: true, batches: 2 });
  for (let i = 0; i < 8; i++) m.bench.tick();
  m.paint();
  m.click("m-pause");
  expect(m.bench.view().state).toBe("paused");
  m.click("m-pause");
  expect(m.bench.view().state).not.toBe("paused");
  m.click("m-take");
  expect(m.bench.bag["iron-ingot"]).toBe(8);
  m.click("m-cancel");
  expect(m.bench.bag["iron-ore"]).toBe(110);
});

test("a heavy output names its destination before collection", () => {
  const f = kitFixture(1200, 900);
  const window = createMachineWindow(f.ui, "m");
  let { view } = stateSample("idle");
  const output = {
    ...view.output,
    count: 1,
    item: { ...view.output.item, freight: true },
  };
  const collect = vi.fn();
  const send = vi.fn();
  let toGrid: (() => void) | undefined;
  f.ui.draw = () =>
    window.draw(
      { x: 20, y: 60, w: 950, h: 700 },
      { ...view, output },
      { collect, toGrid },
    );
  const label = () => f.ui.hits.find((hit) => hit.id === "m-take")?.label;
  f.paint();
  expect(label()).toContain("freight counter");
  toGrid = send;
  f.paint();
  expect(label()).toContain("this station’s cargo grid");
  expect(label()).toContain("2 × 2 m of clear floor");
  f.click("m-take");
  view = stateSample("working").view;
  f.paint();
  expect(label()).toContain("this station’s cargo grid");
  f.click("m-take");
  expect(send).toHaveBeenCalledTimes(2);
  expect(collect).not.toHaveBeenCalled();
});

test("a finished station core points to the available route instead of another order", () => {
  const f = kitFixture(1200, 900);
  const window = createMachineWindow(f.ui, "m");
  const { view } = stateSample("idle");
  const output = {
    ...view.output,
    count: 1,
    item: { ...view.output.item, id: "item:station-core", freight: true },
  };
  const words: string[] = [];
  f.ui.ctx.fillText = (text) => void words.push(text);
  const advice = (exchange: boolean, toGrid?: () => void, crates = false) => {
    words.length = 0;
    f.ui.draw = () =>
      window.draw(
        { x: 20, y: 60, w: 950, h: 700 },
        { ...view, output, exchange, crates },
        { collect: vi.fn(), toGrid },
      );
    f.paint();
    return words.join(" ");
  };
  expect(advice(false)).toContain("Dock at a station and choose To freight");
  expect(advice(true)).toContain("Freight exchange");
  expect(advice(false, vi.fn())).toContain("on this station’s cargo grid");
  expect(advice(true, vi.fn())).toContain("on this station’s cargo grid");
  expect(advice(true, vi.fn(), true)).toContain("on your docked ship");
  output.count = 0;
  expect(advice(false)).not.toContain("Station core ready");
});

test("a single core shows the part names, shortage and no empty freight capacity", () => {
  const f = kitFixture(960, 540);
  const screen = createMachineWindow(f.ui, "core");
  const { view, bench } = stateSample("idle");
  const words: string[] = [];
  f.ui.ctx.fillText = (text) => void words.push(text);
  function draw(have: number) {
    words.length = 0;
    const inputs = [
      "Metal frame · G1",
      "Alloy sheet",
      "Pressure vessel",
      "Logic board",
      "Battery cell",
      "Servo",
    ].map((name, i) => ({
      ...view.inputs[0]!,
      item: { ...view.inputs[0]!.item, name },
      batch: 1500,
      count: i < have ? 1500 : 0,
      staged: 0,
    }));
    f.ui.draw = () =>
      screen.draw(
        { x: 22, y: 62, w: 915, h: 450 },
        {
          ...view,
          inputs,
          order: { batches: 1, done: 0, active: false, endless: false },
          buffer: { ...view.buffer, capacity: 32768, output: 0 },
          output: {
            ...view.output,
            count: 0,
            item: {
              ...view.output.item,
              id: "item:station-core",
              freight: true,
            },
          },
        },
        { ...bench.actions, start: vi.fn() },
      );
    f.paint();
    return words.join(" ");
  }
  const missing = draw(0);
  expect(missing).toContain("6 of 6 parts are missing");
  expect(missing).toContain("METAL FRAME · G1");
  expect(missing).not.toContain("0 of 32,768");
  expect(draw(6)).toContain("Ready to start");
});

test("a recycler asks before it breaks a thing up, and takes loose scrap at once", () => {
  const f = kitFixture(1200, 900),
    { view } = stateSample("scrap"),
    window = createMachineWindow(f.ui, "m"),
    loaded: string[] = [];
  f.ui.draw = () =>
    window.draw({ x: 20, y: 60, w: 800, h: 600 }, view, {
      load: ({ id }) => loaded.push(id),
    });
  f.paint();
  f.click("m-carried-0");
  expect(loaded).toEqual(["loose"]);
  const asked = vi.spyOn(f.ui, "openDialog").mockImplementation(() => {});
  f.click("m-carried-1");
  expect(loaded).toEqual(["loose"]);
  const [dialog] = asked.mock.calls[0]!;
  expect(dialog.title).toBe("Scrap Ballistic rifle?");
  expect(dialog.message).toContain("You get 2 scrap metal");
  dialog.onAccept!();
  expect(loaded).toEqual(["loose", "gun"]);
});

test("dragging a carried stack loads it, and the output takes nothing", () => {
  const m = mount("small-smelter");
  const from = m.find("m-carried-0").rect,
    to = m.find("m-input").rect,
    out = m.find("m-output").rect;
  m.drag("m-carried-0", out.x - from.x + 10, out.y - from.y + 10);
  expect(m.bench.plant.input["iron-ore"] ?? 0).toBe(0);
  m.drag("m-carried-0", to.x - from.x + 10, to.y - from.y + 10);
  expect(m.bench.plant.input["iron-ore"]).toBe(64);
  // Full now: the next stack is offered as disabled.
  expect(m.find("m-carried-0").disabled).toBe(true);
});

test("the dragged stack follows the pointer, and only while it is held", () => {
  const seen: string[] = [];
  const f = kitFixture(1200, 900);
  const bench = createMachineBench(
    MACHINE_BENCHES["small-smelter"] as BenchOptions,
  );
  const window = createMachineWindow(f.ui, "m", {
    art: {
      item: (id) => {
        seen.push(id);
        return undefined;
      },
    },
  });
  // Counts the last frame only: one paint can take several.
  f.ui.draw = () => {
    seen.length = 0;
    window.draw({ x: 20, y: 60, w: 880, h: 660 }, bench.view(), bench.actions);
  };
  const drawn = () => {
    f.paint();
    return seen.filter((id) => id === "iron-ore").length;
  };
  const before = drawn();
  const { x, y } = f.find("m-carried-0").rect;
  f.pointer("pointerdown", x + 10, y + 10);
  f.pointer("pointermove", x + 90, y - 40);
  expect(drawn()).toBe(before + 1);
  f.pointer("pointerup", x + 90, y - 40);
  expect(drawn()).toBe(before);
});

test("keyboard and controller reach the same loading path", () => {
  const m = mount("small-smelter");
  m.ui.focus = "m-carried-0";
  m.ui.keyboard = true;
  m.key("Enter");
  expect(m.bench.plant.input["iron-ore"]).toBe(64);
});

test("connected machines never offer hand loading", () => {
  const m = mount("medium-smelter");
  expect(m.ui.hits.some((h) => /input|carried|output/.test(h.id))).toBe(false);
  m.click("m-power");
  expect(m.bench.view().state).toBe("off");
  m.click("m-power");
  expect(m.bench.view().state).not.toBe("off");
});

test("a small machine on belts keeps its hand slots and names both ends", () => {
  for (const [width, height] of SIZES) {
    const m = mount("belted-smelter", width, height);
    for (let i = 0; i < 12; i++) m.bench.tick();
    m.f.paint();
    expect(m.ui.hits.map((h) => h.id)).toEqual(
      expect.arrayContaining(["m-output", "m-carried-0"]),
    );
  }
  const m = mount("belted-smelter");
  for (let i = 0; i < 12; i++) m.bench.tick();
  const v = m.bench.view();
  expect(v.ports.map((p) => [p.name, p.link?.other.name])).toEqual([
    ["solid_in", "Ore crate"],
    ["solid_out", "Goods crate"],
  ]);
  // The belt keeps one batch ready; a person may add to it.
  m.click("m-carried-0");
  expect(m.bench.bag["iron-ore"]).toBeLessThan(40);
});

test("a small machine on belts names the belt at fault, not the hand slot", () => {
  const dry = createMachineBench({
    ...MACHINE_BENCHES["belted-smelter"],
    feeds: [{ product: "iron-ore", name: "Ore crate", stock: 0 }],
  });
  dry.tick();
  const { stop } = dry.view();
  expect(stop).toMatchObject({ title: "No iron ore · G1 is arriving" });
  expect(stop!.advice).toContain("Ore crate");
  // Without belts the same machine still asks for a person.
  expect(
    createMachineBench(MACHINE_BENCHES["small-smelter"] as BenchOptions).view()
      .stop!.advice,
  ).toContain("input slot");
});

test("a waiting command turns every control off", () => {
  const m = mount("small-smelter", 1200, 900, { pending: "Loading iron ore" });
  for (const id of ["m-input", "m-start", "m-change"])
    expect(m.find(id).disabled, id).toBe(true);
});

test("the recipe list searches ingredients, shows what is missing and chooses", () => {
  const m = mount("small-smelter");
  m.click("m-change");
  m.click("m-search");
  m.type("copper");
  expect(m.ui.hits.some((h) => h.label === "Copper cathode · G1, ready")).toBe(
    true,
  );
  expect(m.ui.hits.some((h) => h.label === "Iron ingot · G1, ready")).toBe(
    false,
  );
  m.click("Copper cathode · G1, ready");
  m.click("m-make");
  expect(m.bench.plant.target).toBe("copper-cathode");
  expect(m.window.picking).toBe(false);
});

test("a phone chooses a recipe with one tap", () => {
  const m = mount("small-smelter", 390, 844);
  m.click("m-change");
  m.click("Nickel ingot · G1, ready");
  expect(m.bench.plant.target).toBe("nickel-ingot");
});

test("the recipe is locked while a batch is under way", () => {
  const m = mount("small-smelter");
  m.click("m-load");
  m.click("m-start");
  m.bench.tick();
  m.paint();
  expect(m.find("m-change").disabled).toBe(true);
});

test("a refusal takes the strip until the player has read it", () => {
  const m = mount("small-smelter", 1200, 900, { refused: "Too far away." });
  expect(m.ui.hits.some((h) => h.id === "m-load")).toBe(false);
  m.click("m-dismiss");
  m.click("m-load");
  expect(m.bench.plant.input["iron-ore"]).toBe(64);
});

test("a mixed belt is not reported as a missing one", () => {
  const items = createMachineBench(
    MACHINE_BENCHES["medium-smelter"] as BenchOptions,
  )
    .view()
    .inputs.map((i) => i.item);
  const link = {
    port: "solid_in",
    items,
    via: "belt" as const,
    state: "moving" as const,
    other: { id: "floor", name: "Sorting belt" },
  };
  const m = mount("medium-smelter", 1200, 900, {
    links: [link],
    mixedBelts: true,
  });
  expect(m.ui.hits.some((h) => h.id === "m-power")).toBe(true);
  expect(m.bench.view(m.state.over).stop?.title).not.toMatch(/^No belt/);
});

test("every machine window fits every size and screen with its hardest recipes", () =>
  every(Object.keys(FACILITIES) as Facility[], (facility) => {
    const catalog = manufacturingCatalog();
    const actions = { choose() {}, load() {}, unload() {}, setOn() {} };
    for (const size of MACHINE_SIZES)
      for (const by of ["parts", "name"] as const) {
        const view = machineView(hardestMachine(catalog, facility, size, by));
        for (const [width, height] of SIZES) {
          const f = kitFixture(width, height);
          const window = createMachineWindow(f.ui, "m");
          const { w, h } = machineWindowSize(view, width, height);
          const r = { x: 6, y: 50, w: w - 24, h: h - 62 };
          f.ui.draw = () => window.draw(r, view, actions);
          f.paint();
          for (const { id, rect } of f.ui.hits) {
            expect(rect.x, id).toBeGreaterThanOrEqual(r.x - 1);
            expect(rect.x + rect.w, `${size} ${width} ${id}`).toBeLessThan(
              r.x + r.w + 2,
            );
          }
        }
      }
  }));

test("over a thousand recipes are sorted into kinds, by mouse and by controller", () => {
  const f = kitFixture(1200, 900);
  const catalog = manufacturingCatalog();
  const view = createMachineBench(MACHINE_BENCHES["small-fabricator"]).view({
    catalog,
    recipes: [...catalog.values()].filter(
      (p) => p.recipe?.facility === "fabricator_sm",
    ),
  });
  expect(view.recipes.length).toBeGreaterThan(1000);
  const seen: string[] = [];
  const item = (id: string) => void seen.push(id);
  const window = createMachineWindow(f.ui, "m", { art: { item } });
  f.ui.draw = () => {
    seen.length = 0;
    window.draw({ x: 20, y: 60, w: 880, h: 660 }, view, { choose() {} });
  };
  f.paint();
  f.click("m-change");
  // The first picture is the product in the head, the next are the rows in sight.
  const kinds = () =>
    new Set(seen.slice(1, 8).map((id) => productGroup({ id })));
  f.click("m-group");
  f.type("Ammu");
  f.key("Enter");
  expect(kinds()).toEqual(new Set(["Ammunition"]));
  // A controller sends the same keys.
  f.ui.focus = "m-group";
  f.ui.keyboard = true;
  f.key("Enter");
  f.key("End");
  f.key("Enter");
  expect(kinds().size).toBe(1);
  expect(kinds()).not.toEqual(new Set(["Ammunition"]));
});

test("a phone on its side shows supplies, production and the way out at once", () => {
  const f = kitFixture(844, 390);
  const bench = createMachineBench(MACHINE_BENCHES["small-smelter"]);
  const window = createMachineWindow(f.ui, "m");
  f.ui.draw = () =>
    window.draw({ x: 18, y: 58, w: 796, h: 314 }, bench.view(), bench.actions);
  f.paint();
  const load = f.ui.hits.find((h) => h.id === "m-load")!;
  const start = f.ui.hits.find((h) => h.id === "m-start")!;
  expect(load.rect.y).toBe(start.rect.y);
  // Nothing in the column scrolls, so its list takes no wheel or drag.
  expect(f.ui.hits.some((h) => h.id.startsWith("m-side") && h.drag)).toBe(
    false,
  );
});

test("long jobs read in hours and slow rates per day", () => {
  expect([5, 119, 120, 150, 3600, 18_071].map(lengthText)).toEqual([
    "5 s",
    "119 s",
    "2 min",
    "2 min 30 s",
    "1 h",
    "5 h 1 min",
  ]);
  expect(lengthText(7199)).toBe("2 h");
  expect(rateText(9, 8)).toBe("67.5 / min");
  expect(rateText(1, 180)).toBe("20 / h");
  expect(rateText(1, 18_071)).toBe("4.8 / day");
});

test("a sealed fuel canister opens storage instead of trying the bag", () => {
  const f = kitFixture(1100, 780),
    window = createMachineWindow(f.ui, "m");
  const view = machineView({
    id: "m",
    aboard: true,
    catalog: manufacturingCatalog(),
    plant: {
      facility: "chemical_refinery",
      size: "sm",
      target: "quantum-canister",
      input: {},
      output: { "quantum-canister": 2 },
    },
  });
  const collect = vi.fn(),
    openStorage = vi.fn();
  f.ui.draw = () =>
    window.draw({ x: 20, y: 20, w: 900, h: 640 }, view, {
      collect,
      openStorage,
    });
  f.paint();
  f.click("m-take");
  expect(openStorage).toHaveBeenCalledOnce();
  expect(collect).not.toHaveBeenCalled();
});

test("a tank with two goods does not count the second as the first", () => {
  const f = kitFixture(1200, 900);
  const window = createMachineWindow(f.ui, "m");
  const view = machineView({
    id: "m",
    catalog: manufacturingCatalog(),
    plant: {
      ...{ facility: "chemical_refinery", size: "md", target: "liquid-oxygen" },
      ...{ input: {}, output: { "liquid-oxygen": 14, "liquid-hydrogen": 6 } },
    },
  });
  const words: string[] = [];
  f.ui.ctx.fillText = (text) => void words.push(text);
  f.ui.draw = () => window.draw({ x: 20, y: 60, w: 860, h: 700 }, view, {});
  f.paint();
  expect(words).toContain("14 stored");
  expect(words).toContain("Also 6 Liquid hydrogen");
});

test("a paused station smelter offers a pour, with a source and a runtime for a full tank", () => {
  const f = kitFixture(1100, 800),
    { bench, view } = stateSample("station-tank");
  const window = createMachineWindow(f.ui, "m");
  const refuel = vi.fn();
  f.ui.draw = () =>
    window.draw({ x: 10, y: 10, w: 860, h: 680 }, view, { refuel });
  f.paint();
  expect(view.stop?.title).toBe("Station tank empty");
  expect(view.services.find((s) => s.kind === "fuel")?.gotKw).toBe(0);
  f.click("m-refuel");
  expect(refuel).toHaveBeenCalledOnce();
  expect(
    bench.view({
      stationFuel: { remaining: 140e6, perKj: 250, capacity: 140e6 },
    }).fuelSource,
  ).toMatch(/140.*6 h 29 min/);
  expect(bench.view({ aboard: false }).fuelSource).toContain(
    "supplied by the station",
  );
});

test("grid actions use one press for the chosen number or all stock and leave room for Start", () => {
  const f = kitFixture(960, 540),
    bench = createMachineBench(MACHINE_BENCHES["small-smelter"]);
  const window = createMachineWindow(f.ui, "m");
  const start = vi.fn();
  f.ui.draw = () =>
    window.draw(
      { x: 22, y: 106, w: 888, h: 406 },
      bench.view({ order: { active: false, done: 0, batches: 12 } }),
      {
        ...bench.actions,
        setEndless: vi.fn(),
        grid: { batches: 12, limit: 500, start },
      },
    );
  f.paint();
  f.click("m-from-grid");
  expect(start).toHaveBeenCalledWith(false);
  f.click("m-grid-all");
  expect(start).toHaveBeenCalledWith(true);
  expect(start).toHaveBeenCalledTimes(2);
  const targets = ["m-from-grid", "m-grid-all", "m-endless", "m-start"].map(
    (id) => f.ui.hits.find((h) => h.id === id)!.rect,
  );
  for (const [i, r] of targets.entries())
    for (const other of targets.slice(0, i))
      expect(other.x + other.w <= r.x || other.y + other.h <= r.y).toBe(true);
});
