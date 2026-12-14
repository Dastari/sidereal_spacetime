import { expect, it } from "vitest";
import { stationLayout } from "@sidereal/content/station-layout";
import { deckUV, freightZones } from "./station-deck";

it.each(["cargo", "gateway", "research", "resort"] as const)(
  "projects %s metre coordinates continuously onto three separate padded atlas bands",
  (program) => {
    for (const seed of [0, 713, 0x7fffffff, 0xffffffff]) {
      const plan = stationLayout(program, seed);
      let previous = 0;
      for (const layer of ["ground", "gallery", "roof"] as const) {
        const [west, south] = deckUV(plan, 0, 0, layer);
        const [east, north] = deckUV(plan, plan.width, plan.depth, layer);
        expect(west).toBeGreaterThan(0);
        expect(east).toBeGreaterThan(west);
        expect(east).toBeLessThan(1);
        expect(south).toBeGreaterThan(previous);
        expect(north).toBeGreaterThan(south);
        expect(north).toBeLessThan(1);
        previous = north;
        // Interpolation across a large quadrant and neighbouring straight
        // tiles must put the very same plan point on the same texel.
        const [u, v] = deckUV(plan, plan.freightWidth, plan.landing, layer);
        expect(u).toBeCloseTo(
          west + ((east - west) * plan.freightWidth) / plan.width,
          12,
        );
        expect(v).toBeCloseTo(
          south + ((north - south) * plan.landing) / plan.depth,
          12,
        );
      }
    }
  },
);

it.each(["cargo", "gateway", "research", "resort"] as const)(
  "keeps %s freight stencils inside the curved shell and clear of each other, belt warnings and dispatch aisle",
  (program) => {
    for (let i = 0; i < 32; i++) {
      const plan = stationLayout(program, Math.imul(i, 0x9e3779b9) >>> 0);
      const [entry, exit] = freightZones(plan);
      expect(entry.text).toBe("INBOUND");
      expect(exit.text).toBe("DISPATCH");
      expect(entry.x + entry.width / 2).toBeLessThan(exit.x - exit.width / 2);
      expect(
        Math.hypot(8 - (entry.x - entry.width / 2), 8 - (entry.y - 2)),
      ).toBeLessThan(7.3);
      expect(exit.x + exit.width / 2).toBeCloseTo(plan.freightWidth - 4);
      const first = Math.min(
        ...plan.pieces.filter((p) => p.part === "belt").map((p) => p.y),
      );
      expect(Math.max(entry.y, exit.y) + 2).toBeLessThan(first - 0.58);
    }
  },
);
