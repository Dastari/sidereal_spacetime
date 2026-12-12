import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { orbitalSurface, panelUV } from "./orbital-surface";

it("keeps coating registration deterministic, inset and varied across a row", () => {
  const placement = (x: number) => [
    [1, 0, 0, x],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const corners = [0, 0, 1, 1];
  const uv = panelUV(corners, placement(0));
  expect(uv).toEqual(panelUV(corners, placement(0)));
  expect(Math.min(...uv)).toBeGreaterThan(0);
  expect(Math.max(...uv)).toBeLessThan(0.25);
  expect(
    new Set(
      Array.from({ length: 32 }, (_, i) =>
        panelUV(corners, placement(i)).join(),
      ),
    ).size,
  ).toBeGreaterThan(8);
  expect(corners).toEqual([0, 0, 1, 1]);
});

it("shares coating maps across batches, preserves unwrapped and signal materials", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const maps = new Uint8Array(512 * 512 * 12);
    const apply = orbitalSurface(scene, maps);
    const a = new PBRMaterial("primary", scene),
      b = new PBRMaterial("deck", scene);
    const mesh = new Mesh("deck", scene);
    apply(mesh, a);
    expect(a.bumpTexture).toBeNull();
    mesh.setVerticesData("uv", [0, 0, 1, 0, 0, 1]);
    apply(mesh, a);
    orbitalSurface(scene, maps)(mesh, b);
    expect(a.bumpTexture).toBeTruthy();
    expect(a.bumpTexture).toBe(b.bumpTexture);
    expect(a.albedoTexture).toBe(b.albedoTexture);
    expect(a.metallicTexture).toBe(b.metallicTexture);
    expect(a.useParallax).toBe(true);
    const signal = new PBRMaterial("emit_a", scene);
    apply(mesh, signal);
    expect(signal.bumpTexture).toBeNull();
    expect(() => orbitalSurface(scene, maps.subarray(1))).toThrow(/atlas/);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
