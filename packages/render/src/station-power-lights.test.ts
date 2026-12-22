import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { StationSectionState } from "@sidereal/sim/station-sections";
import { stationPaletteRow, type StationLighting } from "./station/materials";
import { createStationPowerLights } from "./station-power-lights";

const state = (level: StationSectionState["level"]): StationSectionState => ({
  sectionId: "market",
  level,
  motion: level !== "emergency",
  sinceMicros: 1n,
});
const market = stationPaletteRow(KEYSTONE_PLAN, "market");
function fixture() {
  const calls: [number, StationLighting][] = [];
  const lights = createStationPowerLights(KEYSTONE_PLAN, {
    light: (row, how) => void calls.push([row, how]),
  });
  return { calls, lights };
}

it("flickers one section into emergency light and back, then rests", () => {
  const { calls, lights } = fixture();
  expect(lights.update([], 0.016)).toBe(false);
  const dark = [state("emergency")];
  for (let t = 0; t < 2; t += 0.016) lights.update(dark, 0.016);
  expect(calls.length).toBeGreaterThan(3);
  expect(calls.length).toBeLessThan(12);
  expect(calls.every(([row]) => row === market)).toBe(true);
  expect(calls.at(-1)).toEqual([market, "emergency"]);
  // Lamps there lose their soft edge; every other room keeps it.
  const rooms = lights.dark();
  expect(rooms.has("street")).toBe(false);
  expect(rooms.has("armour")).toBe(true);
  const rest = calls.length;
  for (let i = 0; i < 100; i++) expect(lights.update(dark, 0.016)).toBe(false);
  expect(calls).toHaveLength(rest);
  for (let t = 0; t < 2; t += 0.016) lights.update([], 0.016);
  expect(calls.at(-1)).toEqual([market, "mains"]);
  expect(lights.dark().size).toBe(0);
});
it("does not flicker on arrival, with reduced motion or when only shops go", () => {
  for (const [level, still, before] of [
    ["emergency", false, false],
    ["emergency", true, true],
    ["low", false, true],
  ] as const) {
    const { calls, lights } = fixture();
    if (before) lights.update([], 0.016, still);
    lights.update([state(level)], 0.016, still);
    for (let i = 0; i < 100; i++) lights.update([state(level)], 0.016, still);
    expect(calls).toEqual([[market, level]]);
  }
});
