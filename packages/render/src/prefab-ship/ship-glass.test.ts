import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { configureShipGlass, prepareShipGlass } from "./ship-glass";

let engine: NullEngine;
afterEach(() => engine.dispose());
function fixture() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  const pane = new PBRMaterial("glass_canopy", scene);
  pane.alpha = 0.5;
  pane.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  pane.subSurface.maximumThickness = 0;
  pane.subSurface.isRefractionEnabled = true;
  return { scene, pane };
}

it("composites only thin gameplay pane clones and preserves the imported source", () => {
  const { scene, pane } = fixture();
  configureShipGlass(scene);
  for (const name of ["glass_canopy", "glass_dark"]) {
    const placed = pane.clone(name);
    prepareShipGlass(placed);
    expect(placed.subSurface.isRefractionEnabled).toBe(false);
    expect(placed.alpha).toBe(0.5);
    expect(placed.needAlphaBlending()).toBe(true);
    expect(placed.albedoColor).toEqual(pane.albedoColor);
  }
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
});

it("preserves review scenes and the full refraction override", () => {
  const { scene, pane } = fixture();
  configureShipGlass(new Scene(engine));
  prepareShipGlass(pane);
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
  configureShipGlass(scene, new URLSearchParams("shipGlass=refractive"));
  prepareShipGlass(pane);
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
});

it("retains refraction for thick, opaque and unrelated glass", () => {
  const { scene, pane } = fixture();
  configureShipGlass(scene);
  pane.subSurface.maximumThickness = 0.2;
  prepareShipGlass(pane);
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
  pane.subSurface.maximumThickness = 0;
  pane.alpha = 1;
  prepareShipGlass(pane);
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
  pane.alpha = 0.5;
  pane.name = "other";
  prepareShipGlass(pane);
  expect(pane.subSurface.isRefractionEnabled).toBe(true);
});
