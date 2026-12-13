import { applyOrbitalBelt } from "./orbital-belt";
import { describe, expect, it } from "vitest";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { rectTiles, top } from "@sidereal/content/prefabs/builders";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { applyOrbitalShoulders } from "./orbital-shoulder";

const catalog = defaultPrefabComponentCatalog();
const pieces = new Map([["dorsal.ramp", true]]);
function decks() {
  const lower = blankShipPrefab("test.lower", "Lower");
  const upper = blankShipPrefab("test.upper", "Upper");
  upper.volumes[0].tiles = rectTiles(1, 1, 7, 3);
  return { lower, upper };
}

describe("Orbital shoulder fairings", () => {
  it("turns the rise inward on all four sides without covering the upper floor", () => {
    const { lower, upper } = decks();
    const plan = compileAuthoredTemplatePlan(lower, { catalog });
    applyOrbitalShoulders(lower, plan, pieces, upper);
    const panels = plan.instances.filter((r) => r.piece === "dorsal.ramp");
    expect(panels).toHaveLength(6);
    const cells = new Set<string>();
    for (const { matrix: m } of panels) {
      const span = m[0][0] * m[1][1] - m[0][1] * m[1][0];
      expect(span).toBeGreaterThan(0);
      for (let i = 0; i < span; i++) {
        const u = (i + 0.5) / span;
        const [x, y] = m
          .slice(0, 2)
          .map((r) => Math.floor(r[3] + 0.5 * r[0] + u * r[1]));
        const inside = (a: number, b: number) =>
          a >= 1 && a < 7 && b >= 1 && b < 3;
        expect(inside(x, y)).toBe(false);
        expect(inside(x + m[0][0], y + m[1][0])).toBe(true);
        cells.add(x + "," + y);
      }
    }
    expect(cells.size).toBe(16);
    expect(
      plan.instances.filter(
        (r) => r.role === "roof" && r.piece !== "dorsal.ramp",
      ),
    ).toHaveLength(16);
  });
  it("leaves mount reservations, skylights and cutouts in the lower plan intact", () => {
    const { lower, upper } = decks();
    lower.mounts = [top("cooler", "radiator.md", [1, 0])];
    lower.skylights = [{ id: "daylight", at: [5, 0], size: [1, 1] }];
    const plan = compileAuthoredTemplatePlan(lower, { catalog });
    const preserved = plan.instances.filter(
      (r) => r.role === "roof" && r.piece.startsWith("floor."),
    );
    expect(preserved.length).toBeGreaterThan(0);
    applyOrbitalShoulders(lower, plan, pieces, upper);
    expect(
      plan.instances.filter(
        (r) => r.role === "roof" && r.piece.startsWith("floor."),
      ),
    ).toEqual(preserved);
    const runs = plan.instances.filter(
      (r) => r.piece === "dorsal.ramp" && r.matrix[1][0] === 1,
    );
    expect(runs.map((r) => [r.matrix[0][3], r.matrix[0][1]])).toEqual([
      [5, -2],
      [7, -1],
    ]);
  });
  it("preserves the native plan for a missing piece, missing upper deck or flush deck", () => {
    const { lower, upper } = decks();
    const plan = compileAuthoredTemplatePlan(lower, { catalog });
    const before = structuredClone(plan.instances);
    applyOrbitalShoulders(lower, plan, new Map(), upper);
    applyOrbitalShoulders(lower, plan, pieces);
    applyOrbitalShoulders(lower, plan, pieces, lower);
    expect(plan.instances).toEqual(before);
  });
});

it("groups only adjacent armour bays, preserving every covered metre in each view", () => {
  const { lower } = decks();
  const plan = compileAuthoredTemplatePlan(lower, { catalog });
  const coverage = () =>
    plan.instances
      .filter((r) => r.role === "hull")
      .flatMap(({ matrix: [x, y], view }) => {
        const span = Math.abs(x[0]);
        if (y[0] !== 0 || ![1, 2].includes(span)) return [];
        return Array.from({ length: span }, (_, i) =>
          [view, y[3], x[3] + Math.sign(x[0]) * (i + 0.5)].join(),
        );
      })
      .sort();
  const before = coverage();
  applyOrbitalBelt(lower, plan, new Map([["upper.dark", true]]), 1);
  expect(
    plan.instances.some(
      (r) => r.piece === "upper.dark" && Math.abs(r.matrix[0][0]) === 2,
    ),
  ).toBe(true);
  expect(coverage()).toEqual(before);
});
