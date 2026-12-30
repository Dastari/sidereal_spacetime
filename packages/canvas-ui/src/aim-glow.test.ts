import { describe, expect, it } from "vitest";
import { drawAimGlow } from "./aim-glow";
import type { FireCone, FireOverlay } from "./fire-control";
import { LINE_STRIDE, LineStrips } from "./line-pen";

function makeCone(arc = 120): FireCone {
  const outer = [];
  const inner = [];
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16 - 0.5) * ((arc * Math.PI) / 180);
    outer.push({ x: 0.5 + Math.sin(a) * 0.3, y: 0.5 - Math.cos(a) * 0.3 });
    inner.push({ x: 0.5 + Math.sin(a) * 0.1, y: 0.5 - Math.cos(a) * 0.1 });
  }
  return {
    origin: { x: 0.5, y: 0.5 },
    outer,
    inner,
    edges: [outer[0]!, outer[outer.length - 1]!],
    arc,
    aimFraction: 0.5,
    distance: 150,
    range: 400,
    effective: 280,
    inside: true,
  };
}

describe("drawAimGlow scratch geometry reuse", () => {
  it("produces bit-identical LineStrips vertices across repeated frames and weapon types", () => {
    const components = [
      "railgun.md",
      "laser-cannon.sm",
      "autocannon.md",
      "torpedo-launcher.sm",
      "plasma-turret.md",
      "flak-cannon.sm",
      "missile-pod.sm",
      "point-defense.sm",
    ];
    for (const component of components) {
      const overlay: FireOverlay = {
        ...makeCone(110),
        arc: 110,
        pointer: { x: 0.62, y: 0.32 },
        damage: 10,
        contacts: [],
        component,
        charge: 0.65,
        others: [makeCone(360)],
      };
      const first = new LineStrips();
      drawAimGlow(first, overlay, 1280, 720, "#78e7ff");
      expect(first.count).toBeGreaterThan(0);
      const snapshot = new Float32Array(
        first.data.subarray(0, first.count * LINE_STRIDE),
      );
      for (let i = 0; i < snapshot.length; i++) {
        expect(Number.isFinite(snapshot[i])).toBe(true);
      }

      const second = new LineStrips();
      drawAimGlow(second, overlay, 1280, 720, "#78e7ff");
      expect(second.count).toBe(first.count);
      expect(
        Array.from(second.data.subarray(0, second.count * LINE_STRIDE)),
      ).toEqual(Array.from(snapshot));
    }
  });
});
