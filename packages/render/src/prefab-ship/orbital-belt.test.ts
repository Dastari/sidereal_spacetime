import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { applyOrbitalBelt, lineCabins } from "./orbital-belt";

const catalog = defaultPrefabComponentCatalog();
const kit = new Map([["dorsal.sump", true]]);
it.each(["fed.s.wren", "fed.m.crest", "rj.m.marauder"])(
  "keeps each undertray inside existing shell bays on %s",
  (id) => {
    const doc = prefabById(id)!;
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    const panels = () =>
      plan.instances.filter((r) => r.piece === "dorsal.sump");
    applyOrbitalBelt(doc, plan, kit, 1);
    expect(panels()).toHaveLength(0);
    applyOrbitalBelt(doc, plan, kit);
    expect(panels().length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const panel of panels()) {
      const [x, y, z] = panel.matrix;
      expect(x[0] * y[1] * z[2]).toBeGreaterThan(0);
      const volume = doc.volumes.find((v) =>
        panel.object.startsWith(v.id + ":sump:"),
      )!;
      const b = y[3] + Math.min(0, y[1]);
      for (
        let a = x[3] + Math.min(0, x[0]);
        a < x[3] + Math.max(0, x[0]);
        a++
      ) {
        const i = volume.tiles.findIndex(
          (t) => t.x === a && t.y === b && t.shape === "square" && !t.bow,
        );
        const match = volume.id + ":tile" + i + ":" + a + "," + b + ":base";
        const base = plan.instances.find((r) => r.object === match)!;
        expect(base.matrix[2][3]).toBeCloseTo(z[3] + 0.063);
        expect(seen.has(match)).toBe(false);
        seen.add(match);
      }
    }
  },
);

it("uses plain returns on both clipped wing roots without stripping the adjacent main hull", () => {
  const doc = prefabById("fed.s.wren")!;
  const plan = compileAuthoredTemplatePlan(doc, { catalog });
  const pieces = new Map([
    ["belt.navy", true],
    ["belt.cassette", true],
  ]);
  applyOrbitalBelt(doc, plan, pieces);
  for (const region of ["wing-s", "wing-p"]) {
    const root = plan.instances.find(
      (r) =>
        r.region === region &&
        r.object.includes(":edge1:") &&
        (r.clipPlanes?.length ?? 0) >= 3,
    );
    expect(root?.piece).toBe("belt.navy");
  }
  expect(
    plan.instances.some(
      (r) => r.region === "hull" && r.piece === "belt.cassette",
    ),
  ).toBe(true);
});

it("seals both low Wren wing roots in the cabin without closing the hatch or changing the exterior", () => {
  const plan = compileAuthoredTemplatePlan(prefabById("fed.s.wren")!, {
    catalog,
    nativeAccess: true,
  });
  const exterior = () => plan.instances.filter((r) => r.view !== "deck");
  const flight = structuredClone(exterior());
  const panels = () =>
    plan.instances.filter(
      (r) =>
        r.region === "hull" &&
        r.view === "deck" &&
        r.piece.startsWith("hull.straight.") &&
        r.matrix[0][0] !== 0,
    );
  expect(panels().some((r) => r.matrix[2][3] === 1.75)).toBe(true);
  lineCabins(plan);
  expect(exterior()).toEqual(flight);
  for (const y of [0, 7]) {
    const side = panels().filter((r) => r.matrix[1][3] === y);
    expect(new Set(side.map((r) => r.matrix[0][3])).size).toBe(
      y === 0 ? 8 : 10,
    );
    for (const r of side) {
      expect(r.matrix[2]).toEqual([0, 0, 2, 0]);
      if (!y) expect([5, 6]).not.toContain(r.matrix[0][3]);
    }
  }
});

it("closes tall side pod roots up to their roofs and preserves adjacent airlock openings", () => {
  const doc = structuredClone(prefabById("fed.s.wren")!);
  for (const wing of doc.volumes.slice(1)) {
    wing.kind = "hull";
    wing.height = "pod";
  }
  const plan = compileAuthoredTemplatePlan(doc, {
    catalog,
    nativeAccess: true,
  });
  const exterior = () => plan.instances.filter((r) => r.view !== "deck");
  const flight = structuredClone(exterior());
  lineCabins(plan);
  expect(exterior()).toEqual(flight);
  for (const y of [0, 7]) {
    const panels = plan.instances.filter(
      (r) =>
        r.region === "hull" &&
        r.view === "deck" &&
        r.piece.startsWith("hull.straight.") &&
        r.matrix[1][3] === y &&
        r.matrix[0][0] !== 0,
    );
    for (let x = 0; x < 7; x++) {
      const at = panels.filter(
        ({ matrix: [a] }) => Math.floor(a[3] + a[0] * 0.5) === x,
      );
      if (y === 0 && x >= 5) expect(at).toHaveLength(0);
      else {
        expect(at).toHaveLength(1);
        expect(at[0].matrix[2]).toEqual([0, 0, x >= 5 ? 2 : 2.4375, 0]);
      }
    }
  }
});
