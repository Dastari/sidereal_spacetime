/** Machine windows on local stock. No server, order or inventory is involved. */
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { firstChain } from "@sidereal/sim/factory-floor-demo";
import { stepFloor, type Floor } from "@sidereal/sim/factory-floor";
import { buttonWidth, drawButton } from "../kit/display/button";
import { controlHeight } from "../kit/display/layout";
import { createFloorLine } from "./floor-line";
import { createLineOverview, lineWindowSize } from "./line-overview";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import { drawMachineCard, MACHINE_CARD } from "./card";
import { createMachineWindow, machineWindowSize } from "./machine-window";
import { drawStateStrip, type MachineArt } from "./parts";
import {
  createMachineBench,
  MACHINE_BENCHES,
  sampleCatalog,
  type BenchOptions,
  type MachineBenchId,
} from "./samples";
import { MACHINE_STATES } from "./status";
import type { MachineSample, MachineSnapshot } from "./view";

/** A bench that runs in real time behind one machine window. */
export function createMachineDemo(
  ui: CanvasUI,
  id: MachineBenchId,
  art: MachineArt = {},
) {
  const bench = createMachineBench(MACHINE_BENCHES[id] as BenchOptions);
  const window = createMachineWindow(ui, `demo-${id}`, { art });
  let last = 0;
  // Start with a minute behind it, so the record has something to show.
  if (bench.view().size !== "sm") for (let i = 0; i < 60; i++) bench.tick();
  return {
    bench,
    window,
    title: bench.view().name,
    draw(r: Rect, over: Partial<MachineSnapshot> = {}) {
      const now = performance.now();
      if (!last || now - last > 60_000) last = now;
      while (now - last >= 1000) {
        bench.tick();
        last += 1000;
      }
      ui.wake(100);
      window.draw(
        r,
        bench.view({ elapsedMs: ui.still() ? 0 : now - last, ...over }),
        bench.actions,
      );
    },
  };
}

export const LINE_NAMES: Readonly<Record<string, string>> = {
  ore: "Iron ore store",
  "nickel-ore": "Nickel ore store",
  goods: "Goods store",
  "iron-1": "Iron smelter 1",
  "iron-2": "Iron smelter 2",
  nickel: "Nickel smelter",
  press: "Frame press",
};
/** What can go wrong on the line, each set up on the running floor. */
export const LINE_SAMPLES: readonly {
  readonly id: string;
  readonly label: string;
  readonly seconds: number;
  readonly setup?: (floor: Floor) => void;
}[] = [
  { id: "running", label: "Running", seconds: 150 },
  {
    id: "dry",
    label: "A store runs out",
    seconds: 260,
    setup: ({ state }) => {
      state.bins["nickel-ore"]!.stock = { "nickel-ore": 20 };
    },
  },
  {
    id: "closed",
    label: "The last store is closed",
    seconds: 420,
    setup: ({ state }) => {
      state.bins.goods.closed = true;
    },
  },
  {
    id: "broken",
    label: "A belt is broken",
    seconds: 90,
    setup: ({ state }) => {
      state.faults["nickel.4"] = "damaged";
    },
  },
  {
    id: "power",
    label: "No power",
    seconds: 90,
    setup: () => {},
  },
];
/** The conveyor lane's first test chain behind the overview, in real time. */
export function createLineDemo(
  ui: CanvasUI,
  art: MachineArt = {},
  sample = LINE_SAMPLES[0].id,
) {
  const { seconds, setup } = LINE_SAMPLES.find((s) => s.id === sample)!;
  const floor = firstChain(sampleCatalog);
  setup?.(floor);
  const line = createFloorLine(floor, LINE_NAMES);
  const overview = createLineOverview(ui, "line", { art });
  const window = createMachineWindow(ui, "line-machine", { art });
  const history = new Map<string, MachineSample[]>();
  let last = 0,
    ticks = 0,
    open: string | undefined;
  function step() {
    stepFloor(floor);
    if (++ticks % 20) return;
    for (const [id, status] of Object.entries(floor.state.status)) {
      const { target } = floor.state.plants[id];
      const list = history.get(id) ?? [];
      list.push({
        made:
          status === "completed"
            ? sampleCatalog.get(target)!.recipe!.output
            : 0,
      });
      history.set(id, list.slice(-60));
    }
  }
  for (let i = 0; i < seconds * 20; i++) step();
  if (sample === "power") {
    floor.state.powered = false;
    for (let i = 0; i < 40; i++) step();
  }
  const read = () =>
    line.read(
      Object.fromEntries(
        [...history].map(([id, list]) => [
          id,
          {
            history: list,
            elapsedMs: ui.still() ? 0 : (ticks % 20) * 50,
            ...(sample === "power" && {
              taps: { power: false, coolant: true, fuel: true },
            }),
          },
        ]),
      ),
    );
  return {
    floor,
    read,
    overview,
    window,
    get open() {
      return open;
    },
    show(id: string | undefined) {
      open = id;
      ui.invalidate();
    },
    /** Title and outer size of the window that `draw` fills. */
    frame(width: number, height: number) {
      const stop = read().stops.find((s) => s.id === open);
      return stop?.kind === "machine"
        ? {
            title: stop.name,
            ...machineWindowSize(stop.view, width, height),
          }
        : { title: "Production line", ...lineWindowSize(width, height) };
    },
    advance() {
      const now = performance.now();
      if (!last || now - last > 5000) last = now;
      while (now - last >= 50) {
        step();
        last += 50;
      }
      ui.wake(100);
    },
    /** The overview, or the window of the machine that was opened from it. */
    draw(r: Rect) {
      const view = read();
      const stop = view.stops.find((s) => s.id === open);
      if (stop?.kind === "machine")
        window.draw(r, stop.view, { showLine: () => this.show(undefined) });
      else overview.draw(r, view, { open: (id) => this.show(id) });
    },
  };
}

/** One bench per state, each reached the way a player would meet it. */
export const STATE_SAMPLES: readonly {
  readonly id: string;
  readonly label: string;
  readonly bench: BenchOptions;
  readonly seconds?: number;
  readonly setup?: (b: ReturnType<typeof createMachineBench>) => void;
  readonly over?: Partial<MachineSnapshot>;
}[] = (() => {
  const small: BenchOptions = MACHINE_BENCHES["small-smelter"];
  const medium: BenchOptions = MACHINE_BENCHES["medium-smelter"];
  const refinery: BenchOptions = MACHINE_BENCHES["chemical-refinery"];
  return [
    {
      id: "working",
      label: "Working",
      bench: medium,
      seconds: 66,
    },
    {
      id: "idle",
      label: "Idle, ready to start",
      bench: small,
      setup: (b) => b.load("iron-ore"),
    },
    {
      id: "off",
      label: "Off",
      bench: medium,
      seconds: 66,
      over: { on: false },
    },
    {
      id: "paused",
      label: "Paused",
      bench: small,
      setup: (b) => {
        b.load("iron-ore");
        b.actions.setBatches!(3);
        b.actions.start!();
        for (let i = 0; i < 11; i++) b.tick();
        b.actions.pause!(true);
      },
    },
    { id: "starved-hand", label: "Needs input, by hand", bench: small },
    {
      id: "starved-line",
      label: "Needs input, line not connected",
      bench: { ...refinery, feeds: refinery.feeds!.slice(0, 1) },
      seconds: 9,
    },
    {
      id: "starved-dry",
      label: "Needs input, source is empty",
      bench: {
        ...refinery,
        feeds: [refinery.feeds![0], { ...refinery.feeds![1], stock: 12 }],
      },
      seconds: 60,
    },
    {
      id: "full-hand",
      label: "Output full, by hand",
      bench: { ...small, output: { "iron-ingot": 64 } },
      setup: (b) => b.load("iron-ore"),
    },
    {
      id: "full-line",
      label: "Output full, next machine is full",
      bench: { ...medium, sink: { ...medium.sink!, runs: false } },
      seconds: 100,
    },
    {
      id: "power",
      label: "No power",
      bench: medium,
      seconds: 66,
      setup: (b) => {
        b.supply.powerKj = 35;
        b.tick();
      },
    },
    {
      id: "cooling",
      label: "Too hot",
      bench: medium,
      seconds: 66,
      setup: (b) => {
        b.supply.coolingKj = 18;
        b.tick();
      },
    },
    {
      id: "station-tank",
      label: "Empty station tank",
      bench: medium,
      seconds: 66,
      over: {
        status: "fuel",
        stationFuel: { capacity: 140e6, remaining: 0, perKj: 250 },
      },
    },
    {
      id: "fuel",
      label: "No fuel",
      bench: medium,
      seconds: 66,
      setup: (b) => {
        b.supply.fuelKj = 0;
        b.tick();
      },
      over: { taps: { power: true, coolant: true, fuel: false } },
    },
    {
      id: "damaged",
      label: "Damaged",
      bench: medium,
      seconds: 66,
      over: { damaged: true },
    },
    {
      id: "locked",
      label: "No access",
      bench: medium,
      seconds: 66,
      over: { access: false },
    },
    {
      id: "pending",
      label: "Waiting for the server",
      bench: small,
      over: { pending: "Loading iron ore" },
    },
    {
      id: "refused",
      label: "Refused",
      bench: small,
      over: { refused: "You are too far from the machine." },
    },
    {
      id: "shared",
      label: "Shared with others",
      bench: small,
      over: {
        keeps: "Kept for you for 24 hours, then at the Freight exchange",
      },
    },
    {
      id: "scrap",
      label: "Worn things for the recycler",
      bench: { facility: "recycler", size: "sm", target: "reclaimed-alloy" },
      over: {
        carried: [
          { id: "loose", definitionId: "raw-scrap", quantity: 14 },
          {
            ...{ id: "gun", definitionId: "ballistic-rifle", quantity: 1 },
            ...{
              name: "Ballistic rifle",
              scrap: { id: "raw-scrap", units: 2 },
            },
          },
          {
            ...{ id: "plates", definitionId: "alloy-sheet", quantity: 20 },
            ...{ name: "Alloy plates", scrap: { id: "raw-scrap", units: 15 } },
          },
        ],
      },
    },
  ];
})();
export function stateSample(id: string) {
  const s = STATE_SAMPLES.find((x) => x.id === id);
  if (!s) throw Error("Unknown state sample " + id);
  const bench = createMachineBench(s.bench);
  for (let i = 0; i < (s.seconds ?? 0); i++) bench.tick();
  s.setup?.(bench);
  return { bench, view: bench.view(s.over), label: s.label };
}

const TITLES: Readonly<Record<MachineBenchId, string>> = {
  "grade-pass": "Refine iron",
  "small-smelter": "Small smelter",
  "belted-smelter": "Small smelter on belts",
  "medium-smelter": "Medium smelter",
  "chemical-refinery": "Refinery",
  "parts-fabricator": "Parts fabricator",
  "small-fabricator": "Small fabricator",
  recycler: "Recycler",
};
const benchPages: readonly KitPage[] = (
  Object.keys(MACHINE_BENCHES) as MachineBenchId[]
).map((id) => ({
  id,
  title: TITLES[id],
  create(ui) {
    const demo = createMachineDemo(ui, id);
    return ({ area, viewport }) => {
      const outer = machineWindowSize(
        demo.bench.view(),
        area.w + 12,
        Math.max(viewport.h, 300) + 12,
      );
      demo.draw({ ...area, w: outer.w, h: outer.h });
      return outer.h;
    };
  },
}));
const states: KitPage = {
  id: "states",
  title: "Machine states",
  create(ui) {
    const samples = STATE_SAMPLES.map(({ id }) => ({ id, ...stateSample(id) }));
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        samples.map(({ id, label, view }) => ({
          label,
          height: 118,
          draw: (r) => {
            const look = MACHINE_STATES[view.state];
            drawStateStrip(ui, `state-${id}`, r, {
              icon: look.icon,
              tone: view.stop?.tone ?? look.tone,
              title: view.pending ?? view.stop?.title ?? look.label,
              text: view.refused ?? view.stop?.advice,
              pending: !!view.pending,
            });
          },
        })),
        340,
      );
  },
};
const cards: KitPage = {
  id: "cards",
  title: "Status card",
  create(ui) {
    const samples = STATE_SAMPLES.map(({ id }) => ({ id, ...stateSample(id) }));
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        samples.map(({ id, label, view }, i) => ({
          label: i ? label : `${label}, on a touch screen`,
          height: MACHINE_CARD.h,
          draw: (r) =>
            drawMachineCard(
              ui,
              `card-${id}`,
              { ...r, w: Math.min(r.w, MACHINE_CARD.w) },
              view,
              i ? { hint: "E" } : { open: () => {} },
            ),
        })),
        Math.min(area.w, MACHINE_CARD.w),
      );
  },
};
const line: KitPage = {
  id: "line",
  title: "Production line",
  create(ui) {
    let sample = LINE_SAMPLES[0].id;
    let demo = createLineDemo(ui, {}, sample);
    return ({ area, viewport }) => {
      const h = controlHeight(ui, "md");
      let x = area.x,
        y = area.y;
      for (const { id, label } of LINE_SAMPLES) {
        const w = buttonWidth(ui, label);
        if (x > area.x && x + w > area.x + area.w) {
          x = area.x;
          y += h + 6;
        }
        drawButton(
          ui,
          `line-sample-${id}`,
          label,
          { x, y, w: Math.min(w, area.w), h },
          () => {
            sample = id;
            demo = createLineDemo(ui, {}, id);
            ui.invalidate();
          },
          { selected: id === sample, variant: "ghost" },
        );
        x += w + 6;
      }
      y += h + 14;
      demo.advance();
      const height = Math.max(420, viewport.h - (y - area.y) - 8);
      demo.draw({ x: area.x, y, w: area.w, h: height });
      return y + height - area.y;
    };
  },
};
/** A machine with three lanes. A click on one opens it below. */
const lanes: KitPage = {
  id: "lanes",
  title: "Lanes of a machine",
  create(ui) {
    const window = createMachineWindow(ui, "lanes");
    const samples = ["working", "starved-dry", "idle"].map(stateSample);
    const views = samples.map(({ view }, i) => ({
      ...view,
      name: "Large smelter",
      size: "lg" as const,
      order: {
        batches: i === 1 ? 20 : 0,
        done: i === 1 ? 6 : 0,
        active: i < 2,
      },
    }));
    let shown = 0;
    return ({ area, viewport }) => {
      const outer = machineWindowSize(
        views[shown],
        area.w + 12,
        Math.max(viewport.h, 300) + 12,
      );
      window.draw(
        { ...area, w: outer.w, h: outer.h },
        views[shown],
        samples[shown].bench.actions,
        {
          views,
          shown,
          pick: (lane) => {
            shown = lane;
            ui.invalidate();
          },
        },
      );
      return outer.h;
    };
  },
};
export const pages: readonly KitPage[] = [
  ...benchPages,
  lanes,
  states,
  cards,
  line,
];
