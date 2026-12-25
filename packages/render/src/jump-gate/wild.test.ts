import { expect, it } from "vitest";
import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { gateParts } from "@sidereal/sim/jump-gate";
import { stationDistanceM } from "@sidereal/sim/station-structure";
import { createStationGeometry } from "../station/geometry";
import { podBody } from "./wild";

/** Points on all faces of the generators, about 1 m apart: side of the way, along it, height. */
function surface() {
  const { pods, leanDeg } = GATE_LOOKS.wild!;
  const geometry = createStationGeometry(0);
  pods!.forEach((pod, i) => podBody(geometry, pod, i, leanDeg));
  const { positions, indices } = geometry.raw(),
    points: [number, number, number][] = [];
  for (let t = 0; t < indices.length; t += 3)
    for (let u = 0; u <= 8; u++)
      for (let v = 0; v <= 8 - u; v++) {
        const at = [0, 1, 2].map((k) =>
          [8 - u - v, u, v].reduce(
            (sum, share, n) =>
              sum + (share / 8) * positions[indices[t + n]! * 3 + k]!,
            0,
          ),
        );
        points.push([at[0]!, -at[2]!, at[1]!]);
      }
  return points;
}

it("no generator of a wild gate hangs in the way, and those beside it are solid", () => {
  const look = GATE_LOOKS.wild!,
    gate = { x: 900, y: -40, heading: 0 },
    parts = gateParts("g", look, gate),
    // Ships of today are 24 m wide, and lower than this over and under their deck.
    level = surface().filter(([, , up]) => up > -4 && up < 8);
  expect(level.length).toBeGreaterThan(100);
  for (const [side, along] of level) {
    expect(Math.abs(side)).toBeGreaterThan(look.mouthM);
    const at = { x: gate.x + side, y: gate.y + along },
      away = Math.min(...parts.map((part) => stationDistanceM(part, at)));
    expect(away).toBeLessThan(0.8);
  }
  // Nothing solid where there is nothing to see.
  for (const [side, along] of [
    [0, 0],
    [20, 0],
    [37, 14],
    [-37, -12],
  ] as const)
    expect(
      Math.min(
        ...parts.map((part) =>
          stationDistanceM(part, { x: gate.x + side, y: gate.y + along }),
        ),
      ),
    ).toBeGreaterThan(1);
});
