import { test, expect, vi } from "vitest";
import {
  flightHistory,
  manoeuvres,
  type FlightReading,
} from "./flight-diagnostics-model";
import { flightHudPixels } from "./flight-diagnostics-hud";
import type { GameUIState } from "./index";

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
