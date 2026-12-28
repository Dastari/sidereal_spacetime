import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { exteriorClothing } from "./crew-colour";
import { cabinLighting } from "../cabin-lighting";

describe("crew under the ceiling light", () => {
  it("grades the packed clothes alone, including a late change, then restores the exterior", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cabin = cabinLighting(scene, []);
    const piece = (name: string) => {
      const mesh = CreateBox(name, {}, scene);
      const material = new PBRMaterial(name, scene);
      mesh.material = material;
      return { mesh, material };
    };
    try {
      const shell = piece("crew.flightline");
      const other = [
        "crew.hair",
        "crew.skin",
        "crew.face",
        "crew.emit",
        "crew.visor",
        "wall",
      ].map(piece);
      const clothes = [shell.mesh, ...other.map(({ mesh }) => mesh)];
      const original = scene.imageProcessingConfiguration;
      const tint = shell.material.albedoColor.clone();
      const light = shell.material.emissiveColor.clone();
      cabin.actors(clothes);
      cabin.update(true);
      const grade = shell.material.imageProcessingConfiguration;
      expect(grade).not.toBe(original);
      expect(grade.colorCurves!.globalSaturation).toBeGreaterThan(0);
      expect(original.exposure).toBe(1);
      for (const { material } of other)
        expect(material.imageProcessingConfiguration).toBe(original);
      const full = grade.exposure;
      expect(full).toBeGreaterThan(1);
      cabin.dim(0.5);
      expect(grade.exposure).toBeLessThan(full);
      cabin.dim(1, 1);
      expect(grade.exposure).toBe(1);
      const boots = piece("crew.flightline");
      cabin.actors([...clothes, boots.mesh]);
      cabin.update(true);
      expect(boots.material.imageProcessingConfiguration).toBe(grade);
      cabin.dim(0);
      expect(grade.exposure).toBe(full);
      expect(shell.material.albedoColor).toEqual(tint);
      expect(shell.material.emissiveColor).toEqual(light);
      const check = vi.spyOn(shell.mesh, "isReady").mockImplementation(() => {
        expect(shell.material.imageProcessingConfiguration).toBe(original);
        return false;
      });
      expect(cabin.prepareOutside(shell.mesh)).toBe(true);
      expect(check).toHaveBeenCalledWith(true);
      expect(shell.material.imageProcessingConfiguration).toBe(grade);
      cabin.actors([boots.mesh]);
      cabin.update(true);
      expect(shell.material.imageProcessingConfiguration).toBe(original);
      cabin.update(false);
      expect(boots.material.imageProcessingConfiguration).toBe(original);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

it("keeps sun and shade on an EVA uniform and returns to it from a cabin", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const apply = exteriorClothing(scene);
    const cabin = cabinLighting(scene, []);
    const gear = [
      "crew.flightline",
      "crew.skin",
      "crew.hair",
      "crew.visor",
      "crew.emit",
    ].map((name) => {
      const material = new PBRMaterial(name, scene);
      const mesh = CreateBox(name, {}, scene);
      mesh.material = material;
      return { mesh, material };
    });
    const all = gear.map(({ mesh }) => mesh);
    const { material: suit } = gear[0]!;
    const dye = suit.albedoColor.clone(),
      direct = suit.directIntensity,
      reflection = suit.environmentIntensity;
    apply(all);
    const sun = suit.imageProcessingConfiguration;
    expect(sun).not.toBe(scene.imageProcessingConfiguration);
    expect(sun.colorCurves!.globalSaturation).toBeGreaterThan(0);
    expect(suit.albedoColor).toEqual(dye);
    expect(suit.directIntensity).toBe(direct);
    expect(suit.environmentIntensity).toBe(reflection);
    expect(suit.emissiveColor.toHexString()).toBe("#000000");
    expect(suit.fogEnabled).toBe(true);
    for (const { material } of gear.slice(1))
      expect(material.imageProcessingConfiguration).toBe(
        scene.imageProcessingConfiguration,
      );
    cabin.actors(all);
    cabin.update(true);
    const deck = suit.imageProcessingConfiguration;
    expect(deck).not.toBe(sun);
    apply(all);
    expect(suit.imageProcessingConfiguration).toBe(deck);
    cabin.update(false);
    expect(suit.imageProcessingConfiguration).toBe(sun);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
