import { expect, it } from "vitest";
import { stationLayout } from "@sidereal/content/station-layout";
import { deckUV, freightZones, galleryProjection } from "./station-deck";
import { every } from "@sidereal/content/test-every";

it("projects metre coordinates continuously onto three separate padded atlas bands in every program", () =>
  every(["cargo", "gateway", "research", "resort"] as const, (program) => {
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
  }));

it("keeps freight stencils inside the curved shell and clear of each other, belt warnings and dispatch aisle in every program", () =>
  every(["cargo", "gateway", "research", "resort"] as const, (program) => {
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
  }));

it("keeps shop stencils sharp and maps each gallery floor with one affine scale in every program", () =>
  every(["cargo", "gateway", "research", "resort"] as const, (program) => {
    const wings = new Set<number>();
    for (let i = 0; i < 16; i++) {
      const plan = stationLayout(program, Math.imul(i, 0x9e3779b9) >>> 0);
      const { uv } = galleryProjection(plan);
      const near = deckUV(plan, 0, 0, "gallery"),
        step = deckUV(plan, 1, 1, "gallery");
      for (const shop of plan.boutiques) {
        const [u, v] = uv(shop.x, shop.y),
          [um, vm] = uv(shop.x + 8, shop.y + 8);
        // Both maps have the same width, but the local map is half as tall.
        expect((um - u) / 8).toBeGreaterThanOrEqual(
          3 * (step[0] - near[0]) - 1e-8,
        );
        expect((vm - v) / 16).toBeGreaterThan(3 * (step[1] - near[1]));
      }
      for (const p of plan.pieces) {
        if (
          p.layer !== "gallery" ||
          !(p.part === "floor" || p.part === "quadrant")
        )
          continue;
        const span = p.part === "floor" ? 4 : 8;
        if (p.y < plan.landing) wings.add(p.x < plan.width / 2 ? 0 : 1);
        const from = uv(p.x, p.y),
          to = uv(p.x + span, p.y + span);
        const mid = uv(p.x + span / 2, p.y + span / 2);
        for (let axis = 0; axis < 2; axis++) {
          expect(from[axis]).toBeGreaterThan(0);
          expect(to[axis]).toBeLessThan(1);
          expect(to[axis]).toBeGreaterThan(from[axis]);
          expect(mid[axis]).toBeCloseTo((from[axis] + to[axis]) / 2, 12);
        }
      }
    }
    expect(wings.size).toBe(2);
  }));
