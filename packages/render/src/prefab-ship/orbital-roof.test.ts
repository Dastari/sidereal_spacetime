import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileAuthoredTemplatePlan,
  type AuthoredTemplateInstance,
} from "@sidereal/sim/authored-template-plan";
import { applyOrbitalRoof } from "./orbital-roof";

const catalog = defaultPrefabComponentCatalog();
const pieces = new Map(
  [
    "ridge",
    "ramp",
    "clamp",
    "rail",
    "armor",
    "grille",
    "hatch",
    "radiator",
  ].map((name) => ["dorsal." + name, true]),
);
const dorsal = (row: AuthoredTemplateInstance) =>
  row.piece.startsWith("dorsal.");

describe("Orbital dorsal panels", () => {
  it("runs the central fairing between two inward ramps and mirrors the shoulder rails", () => {
    const doc = blankShipPrefab("test.cap", "Cap");
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    applyOrbitalRoof(doc, plan, pieces);
    const panels = plan.instances.filter(dorsal);
    expect(panels).toHaveLength(7);
    expect(
      panels.filter((r) => r.piece === "dorsal.ramp").map((r) => r.matrix[0]),
    ).toEqual([
      [2, 0, 0, 0],
      [-2, 0, 0, 8],
    ]);
    expect(
      panels.find((r) => r.piece === "dorsal.ridge")?.matrix.slice(0, 2),
    ).toEqual([
      [4, 0, 0, 2],
      [0, 2, 0, 1],
    ]);
    expect(
      panels
        .filter((r) => r.piece === "dorsal.rail")
        .map((r) => r.matrix[1][1]),
    ).toEqual([1, 1, -1, -1]);
    doc.volumes[0].tiles.reverse();
    const again = compileAuthoredTemplatePlan(doc, { catalog });
    again.instances.reverse();
    applyOrbitalRoof(doc, again, pieces);
    expect(again.instances.filter(dorsal)).toEqual(panels);
  });

  it.each([
    "fed.s.wren",
    "fed.m.crest",
    "rj.m.marauder",
    "fed.m.wayfarer-fleet",
  ])(
    "covers each eligible square of %s exactly once at its original elevation",
    (id) => {
      const doc = prefabById(id)!;
      const plan = compileAuthoredTemplatePlan(doc, { catalog });
      const expected = new Set<string>();
      const preserved: AuthoredTemplateInstance[] = [];
      for (const row of plan.instances) {
        const match = /^(.+):tile(\d+):(-?\d+,-?\d+):roof$/.exec(row.object);
        const volume = match && doc.volumes.find((v) => v.id === match[1]);
        if (
          match &&
          ((volume?.kind === "hull" && volume.height === "deck") ||
            (volume?.kind === "plate" && volume.height === "wing")) &&
          !volume.tiles[Number(match[2])].bow &&
          row.piece.startsWith("roof.square.")
        ) {
          expected.add(
            `${volume.id}:${match[3]}:${row.matrix[2][3]}:${row.view}`,
          );
        } else preserved.push(row);
      }
      const before = JSON.stringify(preserved);
      applyOrbitalRoof(doc, plan, pieces);
      const panels = plan.instances.filter(dorsal);
      expect(panels.length).toBeGreaterThan(0);
      expect(panels.length).toBeLessThan(expected.size);
      expect(
        JSON.stringify(plan.instances.filter((r) => !dorsal(r))) === before,
      ).toBe(true);
      for (const row of panels) {
        const m = row.matrix;
        const x = m[0][3] + Math.min(m[0][0], 0);
        const y = m[1][3] + Math.min(m[1][1], 0);
        expect(m[0][0] * m[1][1]).toBeGreaterThan(0);
        for (let i = x; i < x + Math.abs(m[0][0]); i++)
          for (let j = y; j < y + Math.abs(m[1][1]); j++) {
            const key = `${row.object.split(":dorsal:")[0]}:${i},${j}:${m[2][3]}:${row.view}`;
            expect(expected.delete(key), key).toBe(true);
          }
      }
      expect(expected.size).toBe(0);
    },
  );

  it("leaves incomplete kits alone and keeps intermediate decks free of projections", () => {
    const doc = blankShipPrefab("test.cap", "Cap");
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    const roof = plan.instances.find((r) => r.role === "roof")!;
    roof.piece = "roof.square.fan";
    const before = structuredClone(plan.instances);
    const partial = new Map(pieces);
    partial.delete("dorsal.rail");
    applyOrbitalRoof(doc, plan, partial);
    expect(plan.instances).toEqual(before);
    applyOrbitalRoof(doc, plan, pieces, true);
    expect(roof.piece).toBe("roof.square.light");
    expect(plan.instances.some(dorsal)).toBe(false);
  });
});
