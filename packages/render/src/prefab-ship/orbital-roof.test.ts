import { describe, expect, it } from "vitest";
import { EDITABLE_PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import {
  fullCells,
  placedTilePolygon,
} from "@sidereal/content/construction-grammar";
import { blankShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileAuthoredTemplatePlan,
  type AuthoredTemplateInstance,
} from "@sidereal/sim/authored-template-plan";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { fleetRoof } from "./fleet-components";
import { applyOrbitalRoof } from "./orbital-roof";
import { every } from "@sidereal/content/test-every";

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

  it("covers each eligible square of every ship exactly once at its original elevation", () =>
    every(
      EDITABLE_PREFAB_SHIPS.map((ship) => ship.id),
      (id) => {
        const doc = prefabById(id)!;
        const plan = compileAuthoredTemplatePlan(doc, { catalog });
        const expected = new Set<string>();
        const preserved: AuthoredTemplateInstance[] = [];
        for (const row of plan.instances) {
          const match = /^(.+):tile(\d+):(-?\d+,-?\d+):roof$/.exec(row.object);
          const volume = match && doc.volumes.find((v) => v.id === match[1]);
          const tile = volume && match && volume.tiles[Number(match[2])];
          if (
            match &&
            volume &&
            tile &&
            !tile.bow &&
            row.piece.startsWith("roof.") &&
            fullCells({ outer: placedTilePolygon(tile), holes: [] }).some(
              ([x, y]) => match[3] === x + "," + y,
            )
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
    ));

  it("rebuilds a notched custom extension without filling the notch or skylight", () => {
    const doc = blankShipPrefab("user.hull", "Personal hull");
    const hull = doc.volumes[0];
    const layout = () => {
      const plan = compileAuthoredTemplatePlan(doc, { catalog });
      applyOrbitalRoof(doc, plan, fleetRoof);
      const occupied = new Set<string>();
      for (const { matrix: m } of plan.instances.filter(dorsal)) {
        const x = m[0][3] + Math.min(0, m[0][0]),
          y = m[1][3] + Math.min(0, m[1][1]);
        for (let i = x; i < x + Math.abs(m[0][0]); i++)
          for (let j = y; j < y + Math.abs(m[1][1]); j++)
            occupied.add(i + "," + j);
      }
      return occupied;
    };
    const before = layout();
    for (let x = -4; x < 0; x++)
      for (let y = 0; y < 3; y++)
        if (x !== -2 || y !== 2)
          hull.tiles.push({ shape: "square", rot: 0, reflected: false, x, y });
    doc.skylights.push({ id: "sun", at: [-3, 1], size: [1, 1] });
    const after = layout();
    expect(after).toEqual(
      new Set([
        ...before,
        ...hull.tiles
          .filter((t) => t.x < 0 && (t.x !== -3 || t.y !== 1))
          .map((t) => t.x + "," + t.y),
      ]),
    );
    expect(after.has("-2,2")).toBe(false);
    expect(after.has("-3,1")).toBe(false);

    // A reflected half-turn puts the quarter circle's centre at (8,4).
    // Only three, three and two whole cells fit inside its curved outline.
    hull.tiles.push({ shape: "arc4", rot: 2, reflected: true, x: 8, y: 0 });
    expect(layout()).toEqual(
      new Set([
        ...after,
        "8,3",
        "9,3",
        "10,3",
        "8,2",
        "9,2",
        "10,2",
        "8,1",
        "9,1",
      ]),
    );
  });
  it("keeps the Marauder registry visible between raised fittings", () => {
    const doc = prefabById("rj.m.marauder")!;
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    const { decals } = dressShip(doc, { catalog });
    applyOrbitalRoof(doc, plan, fleetRoof, false, decals);
    const fittings = plan.instances.filter(dorsal);
    expect(fittings.some((row) => row.piece === "dorsal.salvage")).toBe(true);
    const [a, , b] = decals.find(
      (d) => d.kind === "number" && d.normal[2] === 1,
    )!.corners;
    for (const { matrix: m, piece } of fittings) {
      expect(fleetRoof.has(piece)).toBe(true);
      if (Math.abs(m[2][3] - a[2]) >= 0.2) continue;
      const x = m[0][3] + Math.min(0, m[0][0]);
      const y = m[1][3] + Math.min(0, m[1][1]);
      expect(
        x >= b[0] ||
          y >= b[1] ||
          x + Math.abs(m[0][0]) <= a[0] ||
          y + Math.abs(m[1][1]) <= a[1],
      ).toBe(true);
    }
  });
  it("gives an industrial refit shorter service bays with outboard heat exchangers", () => {
    const doc = blankShipPrefab("test.frame", "Frame");
    doc.theme = "industrial";
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    applyOrbitalRoof(doc, plan, fleetRoof);
    expect(
      plan.instances.filter((r) => r.piece === "dorsal.radiator"),
    ).toHaveLength(4);
  });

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
