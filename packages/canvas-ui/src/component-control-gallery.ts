import { linePath } from "@sidereal/sim/service-laying";
import {
  createComponentControlWindow,
  type ComponentControlState,
  type ControlEntry,
  type ControlRun,
  type LayingActions,
} from "./component-control";
import type { KitPage } from "./kit/gallery-page";
import type { Rect } from "./layout";

const part = (
  id: string,
  name: string,
  at: [number, number],
  rest: Partial<ControlEntry> = {},
): ControlEntry => ({
  id,
  name,
  at,
  group: "Power",
  tone: "good",
  state: "Runs",
  missing: [],
  figures: [{ label: "Uses", value: "12 kW" }],
  channels: ["power"],
  switchable: true,
  on: true,
  deck: "1",
  ...rest,
});

/** A small ship: a reactor, a battery, a pump on a cut line and a shield. */
const sample = (off: ReadonlySet<string>): ComponentControlState => {
  const cut = !off.has("pump");
  const entries = [
    part("pump", "Coolant pump", [2, -1], {
      group: "Cooling",
      tone: cut ? "danger" : "off",
      state: "Stands still",
      missing: cut ? ["Its power line is cut"] : [],
    }),
    part("smelter", "Small smelter", [1, 2], {
      group: "Production",
      channels: [],
      switchable: false,
      state: "Working",
      rate: "480/h",
      figures: [
        { label: "Makes", value: "Iron ingot" },
        { label: "Observed rate", value: "480/h (8 in 60 s)" },
      ],
    }),
    part("shield", "Shield generator", [3, 1.5], {
      group: "Shields and weapons",
      refusal: "Go to the machine or to a console",
    }),
    part("reactor", "Reactor", [-4, 0], {
      figures: [{ label: "Gives", value: "40 of 60 kW" }],
    }),
    part("battery", "Battery", [-1, 1.5], { charge: 0.72, state: "Charging" }),
  ].map((entry): ControlEntry =>
    off.has(entry.id)
      ? { ...entry, on: false, tone: "off", state: "Switched off" }
      : entry,
  );
  return {
    title: "Machines and lines",
    ready: true,
    error: "",
    pending: "",
    alerts: [],
    meters: [
      { label: "Power", value: 40, max: 60, text: "40 of 60 kW", bad: "high" },
      { label: "Stored", value: 72, max: 100, text: "72%", bad: "low" },
    ],
    breakers: [
      {
        id: "breaker",
        name: "Front section",
        on: !off.has("breaker"),
        tone: off.has("breaker") ? "off" : "good",
        state: off.has("breaker") ? "Switched off" : "18 kW",
      },
    ],
    entries,
    decks: [
      {
        id: "1",
        name: "Deck 1",
        areas: [
          {
            id: "hull",
            loops: [
              [
                [-6, -3],
                [5, -3],
                [6, 0],
                [5, 3],
                [-6, 3],
              ],
            ],
          },
        ],
      },
    ],
    runs: [
      ["battery", false],
      ["shield", false],
      ["pump", true],
    ].map(([to, broken]) => ({
      id: "line-" + to,
      channel: "power" as const,
      from: "reactor",
      to: String(to),
      cut: !!broken,
      deck: "1",
      points: ["reactor", String(to)].map(
        (id) => entries.find((e) => e.id === id)!.at!,
      ),
    })),
  };
};

/** Lines that are laid here and nowhere else. */
function sampleLaying(changed: () => void) {
  let laid: readonly ControlRun[] = sample(new Set()).runs,
    plan: readonly ControlRun[] | undefined,
    past: (readonly ControlRun[])[] = [],
    count = 0;
  const put = (next: readonly ControlRun[]) => {
    past.push(plan!);
    plan = next;
    changed();
  };
  const stop = () => {
    plan = undefined;
    past = [];
    changed();
  };
  const at = (id: string) =>
    sample(new Set()).entries.find((e) => e.id === id)!.at!;
  const actions: LayingActions = {
    start: () => {
      plan = laid;
      changed();
    },
    cancel: stop,
    save: () => {
      laid = plan!;
      stop();
    },
    undo: () => {
      plan = past.pop() ?? plan;
      changed();
    },
    standard: () => put(sample(new Set()).runs),
    add: ({ channel, from, to, corners }) =>
      put([
        ...plan!,
        {
          id: `laid-${++count}`,
          channel,
          from,
          to,
          cut: false,
          deck: "1",
          points: linePath(
            [at(from), ...corners, at(to)].map(([x, y]) => [x, y]),
          ),
        },
      ]),
    remove: (id) => put(plan!.filter((run) => run.id !== id)),
  };
  return {
    actions,
    read: (state: ComponentControlState): ComponentControlState => ({
      ...state,
      runs: plan ?? laid,
      laying: {
        active: !!plan,
        changed: past.length > 0,
        canUndo: past.length > 0,
        note: {
          bad: false,
          text: past.length
            ? "Every machine is joined. Takes 12 wiring, 4 alloy sheet"
            : "The ship runs on these lines now",
        },
      },
    }),
  };
}

const page = (
  id: string,
  title: string,
  options: { page?: "Overview" | "Machines" | "Lines"; focus?: string },
): KitPage => ({
  id,
  title,
  create(ui) {
    let rect: Rect = { x: 0, y: 0, w: 780, h: 620 };
    const off = new Set<string>(),
      laying = sampleLaying(() => ui.invalidate());
    const view = createComponentControlWindow(
      () => laying.read(sample(off)),
      {
        close: () => {},
        flip(id, on) {
          if (on) off.delete(id);
          else off.add(id);
          ui.invalidate();
        },
        lay: laying.actions,
      },
      { ...options, frame: () => rect },
    );
    return ({ area, viewport }) => {
      const h = Math.max(320, Math.min(620, viewport.h - 12));
      rect = { x: area.x, y: area.y, w: Math.min(area.w, 780), h };
      view.draw(ui);
      return h + 16;
    };
  },
});

/** The lines of a ship design: one page, and every step counts at once. */
const design: KitPage = {
  id: "design-lines",
  title: "Lines of a ship design",
  create(ui) {
    let rect: Rect = { x: 0, y: 0, w: 780, h: 520 };
    const laying = sampleLaying(() => ui.invalidate());
    laying.actions.start();
    const { save: _, ...lay } = laying.actions;
    const view = createComponentControlWindow(
      () => {
        const state = laying.read(sample(new Set()));
        return {
          ...state,
          title: "Under the floor",
          runs: state.runs.map((run) => ({ ...run, under: "Engine room" })),
        };
      },
      { close: () => {}, flip: () => {}, lay: { ...lay, cancel: () => {} } },
      { page: "Lines", only: true, frame: () => rect },
    );
    return ({ area, viewport }) => {
      const h = Math.max(320, Math.min(520, viewport.h - 12));
      rect = { x: area.x, y: area.y, w: Math.min(area.w, 780), h };
      view.draw(ui);
      return h + 16;
    };
  },
};

export const pages: readonly KitPage[] = [
  page("overview", "Overview of the machines", {}),
  page("machine", "One machine", { focus: "pump" }),
  page("lines", "Map of the lines, and laying them", {
    page: "Lines",
    focus: "pump",
  }),
  design,
];
