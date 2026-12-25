import { afterEach, expect, test, vi } from "vitest";
import {
  createComponentControlWindow,
  type ComponentControlState,
  type ControlEntry,
} from "./component-control";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const entry = (id: string, rest: Partial<ControlEntry> = {}): ControlEntry => ({
  id,
  name: id,
  group: "Power",
  tone: "good",
  state: "Runs",
  missing: [],
  figures: [{ label: "Size", value: "M" }],
  switchable: true,
  on: true,
  at: [0, 0],
  deck: "1",
  ...rest,
});
function setup(width = 1024, focus?: string) {
  const state: ComponentControlState = {
    title: "Machines and lines",
    ready: true,
    error: "",
    pending: "",
    alerts: [],
    meters: [{ label: "Power", value: 1, max: 2, text: "1 of 2", bad: "high" }],
    breakers: [
      {
        id: "breaker:hall",
        name: "Hall",
        on: true,
        tone: "good",
        state: "9 kW",
      },
    ],
    entries: [
      entry("pump", {
        tone: "danger",
        missing: ["Its power line is cut"],
        at: [4, 0],
      }),
      entry("reactor"),
      entry("far", { refusal: "Go to the machine or to a console" }),
    ],
    decks: [
      {
        id: "1",
        name: "Deck 1",
        areas: [
          {
            id: "a",
            loops: [
              [
                [-5, -5],
                [9, -5],
                [9, 5],
                [-5, 5],
              ],
            ],
          },
        ],
      },
    ],
    runs: [
      {
        id: "r",
        channel: "power",
        from: "reactor",
        to: "pump",
        cut: true,
        deck: "1",
        points: [
          [0, 0],
          [4, 0],
        ],
      },
    ],
  };
  const actions = { close: vi.fn(), flip: vi.fn() };
  const view = createComponentControlWindow(() => state, actions, { focus });
  const f = kitFixture(width, 768);
  const text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    text.mockClear();
    view.draw(f.ui);
  };
  f.paint();
  return {
    ...f,
    view,
    state,
    actions,
    words: () => text.mock.calls.map(([value]) => value),
  };
}

test("trouble leads to the machine, its switch and its line on the map", () => {
  const f = setup();
  f.click("control-trouble-pump");
  expect(f.words()).toContain("Electrical to REACTOR, cut");
  f.click("control-switch-pump");
  expect(f.actions.flip).toHaveBeenCalledWith("pump", false);
  f.click("control-show-lines");
  expect(f.has("control-node-reactor")).toBe(true);
  expect(f.has("control-node-far")).toBe(false);
  f.click("control-node-reactor");
  f.click("control-open-machine");
  f.click("control-switch-reactor");
  expect(f.actions.flip).toHaveBeenLastCalledWith("reactor", false);
});
test("a switch out of reach says where to go, and one runs at a time", () => {
  const f = setup(1024, "far");
  expect(f.words()).toContain("Go to the machine or to a console");
  f.click("control-switch-far");
  f.state.pending = "breaker:hall";
  f.click("control-tab-Overview");
  f.click("control-switch-breaker:hall");
  expect(f.actions.flip).not.toHaveBeenCalled();
});
test("on a phone the machine covers the list until the player returns", () => {
  const f = setup(380);
  f.click("control-tab-Machines");
  f.click("control-list:pump");
  expect(f.has("control-switch-pump")).toBe(true);
  expect(f.view.close!()).toBe(true);
  f.paint();
  expect(f.has("control-switch-pump")).toBe(false);
  expect(f.view.close!()).toBe(false);
});
