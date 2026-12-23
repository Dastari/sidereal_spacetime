import { afterEach, expect, test, vi } from "vitest";
import { createFlightDiagnostics } from "./flight-diagnostics";
import {
  flightHistory,
  manoeuvres,
  type FlightReading,
} from "./flight-diagnostics-model";
import { flightHudPixels } from "./flight-diagnostics-hud";
import type { GameUIState } from "./index";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("sample at most twice a second, expire history and clear across ships", () => {
  const history = flightHistory();
  const read = vi.fn(() => ({ id: "ship", speed: 8 }) as FlightReading);
  for (let time = 0; time <= 65000; time += 10)
    history.update("ship", read, time);
  expect(read).toHaveBeenCalledTimes(131);
  expect(history.samples).toHaveLength(121);
  history.update(
    "other",
    () => ({ id: "other", speed: 4 }) as FlightReading,
    65001,
  );
  expect(history.samples.map((s) => s.speed)).toEqual([4]);
  history.update(undefined, undefined, 65002);
  expect(history.current).toBeUndefined();
  expect(history.samples).toHaveLength(0);
});
test("a stale design cannot block painting and the next valid sample recovers", () => {
  const history = flightHistory();
  const read = () => ({ id: "ship", speed: 8 }) as FlightReading;
  history.update("ship", read, 0);
  history.update(
    "ship",
    () => {
      throw new Error("Unknown component");
    },
    500,
  );
  expect(history.current).toBeUndefined();
  expect(history.samples).toHaveLength(0);
  history.update("ship", read, 1000);
  expect(history.current?.speed).toBe(8);
});
test("no invented braking when reverse authority is absent", () => {
  const stats = manoeuvres({ speed: 30, acceleration: [3, 0] } as NonNullable<
    FlightReading["flight"]
  >);
  expect(stats).toEqual({ accel: 10, brake: undefined, stop: undefined });
});
test("steady cruise ignores hidden telemetry while preserving route, gauge and warning changes", () => {
  const state = (tick: number, speed = 30, brownout = false) =>
    ({
      x: tick,
      y: tick,
      heading: 0.01 * tick,
      speed,
      revision: String(tick),
      shipHud: {
        grid: { generationW: 150000, demandW: 123005 + tick, brownout, tick },
        shields: [
          {
            sector: 0,
            chargeHp: 10,
            capacityHp: 10,
            powered: true,
            updatedMicros: tick,
          },
        ],
      },
    }) as unknown as GameUIState;
  const reference = flightHudPixels(state(0));
  for (let i = 1; i <= 40; i++)
    expect(flightHudPixels(state(i))).toEqual(reference);
  expect(flightHudPixels(state(1, 29))).not.toEqual(reference);
  expect(flightHudPixels(state(1, 30, true))).not.toEqual(reference);
  const tactical = { waypoint: { x: 3, y: 5 } } as GameUIState["tactical"];
  expect(flightHudPixels({ ...state(1), tactical })).not.toEqual(
    flightHudPixels({ ...state(2), tactical }),
  );
});

const reading: FlightReading = {
  id: "wren",
  status: "Current",
  plan: {
    length: 24,
    beam: 11,
    dry: 52000,
    cx: 0,
    cy: 0,
    hulls: [
      {
        plate: false,
        rings: [
          [
            [-5, -12],
            [5, -12],
            [5, 12],
            [-5, 12],
          ],
        ],
      },
    ],
  },
  systems: ["Reactor", "Main engine"].map((name, i) => ({
    id: `mount:${i}`,
    name,
    attach: "interior",
    drive: i === 1,
    weapon: false,
    draw: 12,
    thermal: 8,
    broken: i === 1,
    throttle: 0,
    x: 0,
    y: i,
    w: 2,
    h: 2,
  })),
  installed: 2,
  flight: {
    mass: 61000,
    cx: 0,
    cy: -0.4,
    force: [240000, 90000, 40000, 40000],
    acceleration: [3.9, 1.5, 0.7, 0.7],
    cw: 90000,
    ccw: 90000,
    half: 6,
    full: 10,
    speed: 30,
  },
  speed: 12,
  turn: 2,
  rejection: 30,
  weaponHeat: 0,
  weaponCapacity: 0,
  nozzles: 4,
  firing: 2,
};
test.each([
  [1600, 1000],
  [844, 390],
  [390, 844],
])("shows every page at %i by %i, with dashes for what is unknown", (w, h) => {
  const f = kitFixture(w, h);
  f.paint();
  const panel = createFlightDiagnostics(f.ui);
  const state = {
    hasActor: true,
    connected: true,
    status: "ready",
    shipName: "Wren",
    flightTelemetry: { id: "wren", read: () => reading },
  } as unknown as GameUIState;
  const text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    panel.revision(state);
    panel.draw(state);
  };
  const words = () => {
    text.mockClear();
    f.paint();
    return text.mock.calls.map(([value]) => value.replace(/\u00a0/g, " "));
  };
  expect(panel.toggle(state)).toBe(true);
  expect(words()).toContain("61.00 t");
  for (const page of [
    "Propulsion",
    "Power",
    "Thermal",
    "Signature",
    "Systems",
  ]) {
    // A narrow window keeps the tabs that do not fit in a menu.
    if (!f.has("flight-tab-" + page)) f.click("flight-tab-more");
    f.click(page);
    const shown = words();
    // Nothing has reported power, heat or a signature yet.
    expect(shown, page).toContain(page === "Propulsion" ? "30.0 m/s" : "—");
    for (const { id, rect } of f.ui.hits)
      if (rect.x < -0.5 || rect.x + rect.w > w + 0.5)
        throw new Error(`${id} leaves the screen on ${page}`);
  }
  expect(words().join(" ")).toContain("Destroyed");
  f.click("flight-info-close");
  expect(panel.open).toBe(false);
});
