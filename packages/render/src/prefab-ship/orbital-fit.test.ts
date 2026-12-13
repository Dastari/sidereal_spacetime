import { describe, it, expect } from "vitest";
import { transformPoint } from "./frames";
import { machineFit, headroom, wallAllowance } from "./orbital-fit";
import catalogue from "../../../../assets/runtime/ship-components/r004/manifest.json";
import content from "@sidereal/content/ship-components.v1.json";
describe("Orbital machinery sockets", () => {
  it("retains the floor datum, both wall setbacks and the ceiling for every published interior machine", () => {
    expect(headroom).toBe(2.3125);
    expect(wallAllowance).toBe(0.25);
    let checked = 0;
    for (const item of catalogue.components) {
      if (item.frame !== "interior") continue;
      const spec = content.components.find((c) => c.id === item.id)!;
      const [w, d] = spec.mount.cells,
        [lo, hi] = item.boundsM;
      const height = spec.mount.envelopeM[1][2];
      const m = machineFit(
        [lo[0], lo[2], -hi[1], hi[0], hi[2], -lo[1]],
        [w, d],
        height,
      );
      for (const [x, y, z] of item.boundsM) {
        const [a, b, c] = transformPoint(m, [x, z, -y]);
        expect(Math.abs(a)).toBeLessThanOrEqual(w / 2 - 0.125 + 1e-6);
        expect(Math.abs(c)).toBeLessThanOrEqual(d / 2 - 0.125 + 1e-6);
        expect(b).toBeLessThanOrEqual(Math.min(height, headroom) + 1e-6);
        if (z === lo[2]) expect(b).toBeCloseTo(0);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(15);
  });
  it("rejects empty or degenerate machines", () =>
    expect(() => machineFit([0, 0, 0, 0, 0, 0], [1, 1], 1)).toThrow());
});
