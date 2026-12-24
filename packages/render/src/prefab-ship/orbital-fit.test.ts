import { describe, it, expect } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { gunzipSync } from "node:zlib";
import { findCoplanarOverlaps } from "./coplanar";
import { fleetAsset } from "./fleet-test-assets";
import { fleetUrl } from "./fleet-components";
import { loadVerifiedGlbGeometry } from "./glb-library";
import { manifest } from "./orbital-kit";
import { transformPoint } from "./frames";
import { fitBedEnds, machineFit, headroom, wallAllowance } from "./orbital-fit";
import catalogue from "../../../../assets/runtime/ship-components/r004/manifest.json";
import { MEDICAL_MINT } from "@sidereal/content/station-medical-mark";
import content from "@sidereal/content/ship-components.v1.json";

it.each(["module.crew-bunk.sm", "prop.props_quarters.bunk_bed"])(
  "separates the actual end boards and corner posts on %s",
  async (id) => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      scene.useRightHandedSystem = true;
      const { sha256 } = manifest.pieces.find((p) => p.id === id)!;
      const bytes = gunzipSync(
        new Uint8Array(await fleetAsset(fleetUrl(sha256)).arrayBuffer()),
      );
      const { primitives } = await loadVerifiedGlbGeometry(
        scene,
        id,
        bytes,
        sha256,
      );
      const panels = primitives
        .filter((p) => p.material === "primary" || p.material === "trim")
        .map((p) => ({
          ...p,
          source: p.material,
          positions: Array.from(p.positions),
        }));
      const conflicts = () =>
        findCoplanarOverlaps(panels, { exposedOnly: false });
      expect(conflicts().length).toBeGreaterThan(0);
      const board = panels.find((p) => p.material === "primary")!;
      board.positions = fitBedEnds(id, board.positions);
      expect(conflicts()).toEqual([]);
    } finally {
      engine.dispose();
    }
  },
);

it("draws the medical bed at the size of its place, with the mark and no cross", async () => {
  const id = "prop.props_quarters.bed_single",
    engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const { sha256 } = manifest.pieces.find((p) => p.id === id)!;
    const bytes = gunzipSync(
      new Uint8Array(await fleetAsset(fleetUrl(sha256)).arrayBuffer()),
    );
    const { primitives, bounds } = await loadVerifiedGlbGeometry(
      scene,
      id,
      bytes,
      sha256,
    );
    const [x, y, z, a, b, c] = bounds;
    expect(y).toBeCloseTo(0);
    expect(b).toBeCloseTo(0.592, 2);
    for (const [lo, hi, half] of [
      [x, a, 1],
      [z, c, 0.55],
    ] as const) {
      expect(lo).toBeCloseTo(-half, 1);
      expect(hi).toBeCloseTo(half, 1);
    }
    // The cover ends where people lie: packages/sim/src/prefab-seats.ts.
    const top = (material: string) => {
      const { positions } = primitives.find((p) => p.material === material)!;
      return Math.max(...Array.from(positions).filter((_, i) => i % 3 === 1));
    };
    expect(top("med_15867a")).toBeCloseTo(0.496, 2);
    // Two strokes and a diamond in the mint of the approved mark, lying on the cover.
    const mint = `med_${MEDICAL_MINT.slice(1)}`,
      mark = primitives.find((p) => p.material === mint)!;
    expect(mark.indices.length / 3).toBe(6);
    expect(top(mint)).toBeGreaterThan(top("med_15867a"));
  } finally {
    engine.dispose();
  }
});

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
