import { PerformanceConfigurator } from "@babylonjs/core/Engines/performanceConfigurator";
import { expect, it } from "vitest";
import {
  NullEngine,
  Scene,
  ArcRotateCamera,
  Vector3,
  Matrix,
  Effect,
  Color3,
  TransformNode,
} from "@babylonjs/core";
import {
  PLANET_STYLES,
  defaultPlanetEffects,
} from "@sidereal/content/environment";
import {
  createPlanetAtmosphere,
  createNativePlanetAtmosphere,
} from "./planet-atmosphere";

function createTestEngine() {
  // NullEngine calls its base constructor without WebGL options; initialize the
  // tracked shared scratch matrices just as the real large-world engine does.
  PerformanceConfigurator.SetMatrixPrecision(true);
  return new NullEngine({
    renderWidth: 1574,
    renderHeight: 907,
    textureSize: 64,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
    useHighPrecisionMatrix: true,
  });
}

it("keeps the native limb on one texture-free depth-tested plane per body", () => {
  const engine = createTestEngine();
  const scene = new Scene(engine);
  try {
    for (const style of PLANET_STYLES) {
      const { mesh, material } = createNativePlanetAtmosphere(
        scene,
        style,
        style,
        defaultPlanetEffects(style).atmosphere,
      );
      const { floats } = material.serialize();
      expect(mesh.getTotalIndices()).toBe(6);
      expect(mesh.isPickable).toBe(false);
      expect(material.disableDepthWrite).toBe(true);
      expect(material.getActiveTextures()).toEqual([]);
      expect(floats.radius).toBeGreaterThanOrEqual(1);
      expect(floats.radius).toBeLessThan(1.1);
      // A close camera shrinks the projected shell. Its outermost haze
      // still fades before it could clip at the edge of the quad.
      const halfWidth = mesh.getBoundingInfo().boundingBox.extendSize.x;
      expect((halfWidth * Math.sqrt(0.8)) / floats.radius).toBeGreaterThan(
        1.135 + floats.spread * 0.128,
      );
      expect(floats.strength).toBeGreaterThan(0);
      expect(floats.strength).toBeLessThanOrEqual(1);
      if (style === "desert") {
        expect(floats.radius).toBeLessThan(1.02);
        expect(floats.spread).toBeGreaterThan(0.5);
        expect(floats.haze).toBeLessThan(0.9);
      }
      if (style === "toxic") {
        expect(floats.haze).toBeGreaterThan(0.9);
        expect(floats.spread).toBeGreaterThan(1);
      }
      if (style === "rock") expect(floats.strength).toBeGreaterThan(0.3);
      if (style === "toxic" || style === "ice" || style === "rock")
        expect(floats.spread).toBeGreaterThan(0);
      if (style === "moon")
        expect(floats).toMatchObject({ radius: 1, strength: 0.1, haze: 0 });
      mesh.dispose();
      material.dispose();
    }
    expect(scene.meshes).toHaveLength(0);
    const off = createNativePlanetAtmosphere(scene, "off", "rock", 0);
    expect(off.material.serialize().floats.strength).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it("keeps the atmosphere centered while orbiting a distant parented planet", () => {
  const engine = createTestEngine();
  const scene = new Scene(engine, { useFloatingOrigin: true });
  const center = new Vector3(24701760.125, -85, -8321590.375);
  const root = new TransformNode("body", scene);
  root.position.copyFrom(center);
  root.scaling.setAll(36);
  const camera = new ArcRotateCamera("observe", 0.4, 0.955, 180, center, scene);
  camera.fov = 0.5;
  camera.minZ = 0.1;
  camera.maxZ = 1600;
  const sun = Vector3.Up();
  const halo = createPlanetAtmosphere(scene, "test", 1, Color3.White(), 1, sun);
  const uploadedSun = Vector3.Zero();
  halo.mesh.parent = root;
  const uploaded = new Map<string, Matrix>();
  const effect = Object.create(Effect.prototype) as Effect;
  Object.assign(effect, {
    setVector3(key: string, value: Vector3) {
      if (key === "lightDirection") uploadedSun.copyFrom(value);
    },
    _pipelineContext: new Proxy(
      {},
      {
        get: (_target, name) =>
          name === "setMatrix"
            ? (key: string, m: Matrix) =>
                uploaded.set(
                  key,
                  Matrix.FromArray(new Float32Array(m.asArray())),
                )
            : () => {},
      },
    ),
  });
  try {
    for (let step = 0; step < 40; step++) {
      camera.alpha = step * 0.17;
      sun.set(Math.cos(step), Math.sin(step), 0);
      scene.render();
      scene.resetCachedMaterial();
      halo.material.bind(halo.mesh.computeWorldMatrix(true), halo.mesh, effect);
      expect(uploadedSun.asArray()).toEqual(sun.asArray());
      const projection =
        uploaded.get("worldViewProjection") ??
        uploaded.get("world")!.multiply(uploaded.get("viewProjection")!);
      const actual = Vector3.TransformCoordinates(Vector3.Zero(), projection);
      expect(Math.hypot(actual.x, actual.y)).toBeLessThan(0.0001);
    }
  } finally {
    halo.material.dispose();
    scene.dispose();
    engine.dispose();
  }
});
