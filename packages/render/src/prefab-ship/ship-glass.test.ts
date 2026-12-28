import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { configureShipGlass, prepareShipGlass } from "./ship-glass";

test("no window of a ship asks for a second picture of the whole scene, also when Blender numbered its glass", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  configureShipGlass(scene);
  const bends = (name: string) => {
    const glass = new PBRMaterial(name, scene);
    glass.alpha = 0.4;
    glass.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    glass.subSurface.isRefractionEnabled = true;
    glass.subSurface.minimumThickness = 0;
    glass.subSurface.maximumThickness = 0;
    prepareShipGlass(glass);
    return glass.subSurface.isRefractionEnabled;
  };
  expect(["glass_canopy", "glass_dark", "glass_dark.001"].map(bends)).toEqual([
    false,
    false,
    false,
  ]);
  expect(bends("glass_lens")).toBe(true);
  engine.dispose();
});
