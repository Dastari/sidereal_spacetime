import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { compactExterior, formationBank } from "./compact-exterior";

it("preserves paint and positions, switches with hysteresis and releases both tiers", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const root = new TransformNode("prototype", scene);
    const parts = Array.from({ length: 10 }, (_, i) => {
      const mesh = CreateBox("hull" + i, {}, scene);
      mesh.position.x = i * 2;
      mesh.parent = root;
      const m = new PBRMaterial("h" + i, scene);
      m.albedoColor.r = 0.4;
      if (i === 8) m.alpha = 0.5;
      if (i === 9) m.emissiveColor.g = 1;
      mesh.material = m;
      return { mesh };
    });
    const meshes = parts.map((p) => p.mesh);
    expect(compactExterior(meshes.slice(0, 7))).toBeUndefined();
    const sizes: number[] = [];
    const bank = formationBank(
      root,
      () => parts,
      (mesh) => ({ mesh }),
      (selected) => {
        sizes.push(selected.length);
      },
    );
    const ship = new TransformNode("ship", scene);
    const tier = bank.instance(ship, "w");
    tier.prepareFull(240);
    tier.prepareFull(200);
    expect(sizes).toEqual([10]);
    tier.prepareFull(180);
    tier.prepareFull(210);
    expect(sizes).toEqual([10, 3]);
    const compact = bank.sources[0];
    expect(compact.getTotalIndices()).toBe(8 * 36);
    expect(compact.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(14.5);
    expect(compact.getVerticesData("color")?.[0]).toBeCloseTo(0.4);
    tier.prepareFull(240);
    tier.prepareFull(161);
    expect(sizes).toEqual([10, 3]);
    tier.releaseFull();
    expect(ship.getChildren()).toHaveLength(0);
    bank.dispose();
    expect(compact.isDisposed()).toBe(true);
    expect(meshes.every((m) => !m.isDisposed())).toBe(true);
  } finally {
    engine.dispose();
  }
});
