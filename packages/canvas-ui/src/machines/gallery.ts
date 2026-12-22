/** Machine windows on local stock. No server, order or inventory is involved. */
import { machineLayout } from "@sidereal/content/factory";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import { createMachineWindow, machineWindowSize } from "./machine-window";
import { drawStateStrip, type MachineArt } from "./parts";
import {
  createMachineBench,
  MACHINE_BENCHES,
  type BenchOptions,
  type MachineBenchId,
} from "./samples";
import { MACHINE_STATES } from "./status";
import type { MachineSnapshot } from "./view";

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
  "small-smelter": "Small smelter",
  "medium-smelter": "Medium smelter",
  "chemical-refinery": "Chemical refinery",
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
    const { facility, size } = MACHINE_BENCHES[id];
    const ports = machineLayout(facility, size).ports;
    return ({ area, viewport }) => {
      const outer = machineWindowSize(
        {
          ports: ports.flatMap((p) =>
            p.kind === "solid" || p.kind === "fluid"
              ? [
                  {
                    name: p.name,
                    kind: p.kind,
                    direction: p.direction,
                    lane: 1,
                  },
                ]
              : [],
          ),
        },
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
export const pages: readonly KitPage[] = [...benchPages, states];
