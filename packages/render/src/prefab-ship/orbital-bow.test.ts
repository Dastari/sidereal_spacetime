import { describe, expect, it } from "vitest";
import { withBow } from "@sidereal/content/bow-profiles";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { compileAuthoredTemplatePlan } from "@sidereal/sim/authored-template-plan";
import { applyOrbitalBow, bridgeRake, rakeBridgeGeometry } from "./orbital-bow";

const catalog = defaultPrefabComponentCatalog();
const pieces = new Map(
  ["bow.glass", "bow.armor", "bow.joint"].map((id) => [id, true]),
);
function study(id: string) {
  const doc = structuredClone(prefabById(id)!);
  const plan = compileAuthoredTemplatePlan(doc, { catalog });
  return { doc, plan };
}

describe("Orbital bow tiles", () => {
  it("fills Crest's exact canopy runs and keys both turns in each view", () => {
    const { doc, plan } = study("fed.m.crest");
    const original = JSON.stringify(doc);
    applyOrbitalBow(doc, plan, pieces);
    expect(JSON.stringify(doc)).toBe(original);
    expect(
      plan.retainedLegacyPieces.some((id) => id.startsWith("canopy.")),
    ).toBe(false);
    for (const view of ["deck", "flight"]) {
      const rows = plan.instances.filter((r) => r.view === view);
      const panes = rows.filter((r) => r.piece === "bow.glass");
      expect(panes).toHaveLength(14);
      expect(rows.filter((r) => r.piece === "bow.armor")).toHaveLength(2);
      const keys = rows.filter((r) => r.piece === "bow.joint");
      expect(
        keys.map(({ matrix: m }) => [
          m[0][3] + m[0][0] / 2,
          m[1][3] + m[1][0] / 2,
        ]),
      ).toEqual([
        [24, 4],
        [24, 6],
      ]);
      let [x, y] = [20, 0];
      for (const { matrix: m } of panes) {
        expect(m[0][3]).toBeCloseTo(x);
        expect(m[1][3]).toBeCloseTo(y);
        expect(m[2][2]).toBe(
          (view === "deck" ? G.deck.shellCutTexels : G.deck.roofTexels) * TEXEL,
        );
        expect(Math.hypot(m[0][0], m[1][0])).toBeGreaterThan(0.9);
        x += m[0][0];
        y += m[1][0];
      }
      expect(x).toBeCloseTo(20);
      expect(y).toBeCloseTo(10);
    }
  });
  it("keys each inboard fitting to its own raked pane and omits them in flight", () => {
    const { doc, plan } = study("fed.m.crest");
    const lining = ["bow.repeater", "bow.demister", "bow.access"];
    const all = new Map(pieces);
    for (const id of lining) all.set(id, true);
    applyOrbitalBow(doc, plan, all);
    const fittings = plan.instances.filter((row) => lining.includes(row.piece));
    expect(fittings).toHaveLength(14);
    expect(new Set(fittings.map((r) => r.piece))).toEqual(new Set(lining));
    expect(new Set(fittings.map((r) => r.object)).size).toBe(fittings.length);
    for (const f of fittings) {
      expect(f.view).toBe("deck");
      const pane = plan.instances.find(
        (r) => r.object + ":lining" === f.object,
      );
      expect(pane?.piece).toBe("bow.glass");
      expect(pane?.matrix).toEqual(f.matrix);
    }
  });
  it("preserves the keel, pitch and clipping of legacy Wren r9's forward plates", () => {
    const doc = structuredClone(prefabById("fed.s.wren")!);
    doc.revision = 9;
    doc.volumes[0]!.tiles = doc.volumes[0]!.tiles.map((t) =>
      t.x >= 9 ? withBow(t, (t.x - 8) as 1 | 2 | 3) : t,
    );
    doc.edges = doc.edges.filter((e) => e.id !== "canopy-bow");
    doc.mounts = doc.mounts.map((m) =>
      m.id === "helm" ? { ...m, at: [9, 3] as [number, number] } : m,
    );
    const plan = compileAuthoredTemplatePlan(doc, { catalog });
    const pitched = plan.instances.filter(
      (r) => r.verticalProfile && r.piece.startsWith("hull.straight."),
    );
    const before = pitched.map((row) => ({ ...row, piece: "bow.armor" }));
    expect(pitched.length).toBeGreaterThan(0);
    applyOrbitalBow(doc, plan, pieces);
    expect(plan.instances.filter((r) => r.piece === "bow.armor")).toEqual(
      before,
    );
  });
  it("leaves the original glazing intact for incomplete kits and upright canopies", () => {
    const { doc, plan } = study("fed.m.crest");
    const before = structuredClone(plan);
    applyOrbitalBow(doc, plan, new Map([["bow.glass", true]]));
    expect(plan).toEqual(before);
    const upright = {
      ...doc,
      edges: doc.edges.map((e) =>
        e.type === "canopy" ? { ...e, type: "canopy.upright" as const } : e,
      ),
    };
    const native = compileAuthoredTemplatePlan(upright, { catalog });
    const unmodified = structuredClone(native);
    applyOrbitalBow(upright, native, pieces);
    expect(native).toEqual(unmodified);
  });
});

it("sweeps upper panes and their roof edge together without moving the sill", () => {
  const { doc } = study("fed.m.crest");
  const profile = bridgeRake(doc)!;
  expect(profile.start).toBe(20);
  const single = bridgeRake(doc, true)!;
  expect(single.start).toBe(profile.start);
  expect(single.fraction * (24 - single.start)).toBeCloseTo(0.9);
  const { height } = profile;
  const g = rakeBridgeGeometry(
    {
      positions: [0, 0, -24, 0, height, -24, 0, height, -20, 0, height, -24],
      normals: Array(4).fill([0, 0, -1]).flat(),
      indices: [0, 1, 2],
      tangents: Array(4).fill([1, 0, 0, 1]).flat(),
    },
    profile,
    0,
  );
  expect(g.positions.slice(0, 3)).toEqual([0, 0, -24]);
  expect(g.positions[5]).toBeCloseTo(-21.8);
  expect(g.positions[8]).toBe(-20);
  expect(g.positions[11]).toBe(g.positions[5]);
  expect(g.tangents?.slice(0, 4)).toEqual([1, 0, 0, 1]);
});
