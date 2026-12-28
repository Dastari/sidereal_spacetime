import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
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
