import {
  createComponentControlWindow,
  type ComponentControlState,
  type ControlEntry,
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

const page = (
  id: string,
  title: string,
  options: { page?: "Overview" | "Machines" | "Lines"; focus?: string },
): KitPage => ({
  id,
  title,
  create(ui) {
    let rect: Rect = { x: 0, y: 0, w: 780, h: 620 };
    const off = new Set<string>();
    const view = createComponentControlWindow(
      () => sample(off),
      {
        close: () => {},
        flip(id, on) {
          if (on) off.delete(id);
          else off.add(id);
          ui.invalidate();
        },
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

export const pages: readonly KitPage[] = [
  page("overview", "Overview of the machines", {}),
  page("machine", "One machine", { focus: "pump" }),
  page("lines", "Map of the lines", { page: "Lines", focus: "pump" }),
];
