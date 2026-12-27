import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createPlanetNight, towardsStar } from "./planet-night";

it("a planet has its light from the nearest star of its system", () => {
  const out = new Vector3(),
    planet = { x: 100, y: 0, kind: "planet" };
  expect(towardsStar(planet, [planet], out)).toBe(false);
  const west = { x: -900, y: 0, kind: "star" },
    north = { x: 100, y: 5000, kind: "star" };
  expect(towardsStar(planet, [north, west, planet], out)).toBe(true);
  expect(out.x).toBeLessThan(-0.7);
  expect(out.z).toBeCloseTo(0);
  // North of the system is away from the eye in the picture: -Z.
  towardsStar(planet, [north], out);
  expect(out.z).toBeLessThan(-0.7);
});

it("the night lies before the planet however it has turned, and not before one that fills the picture", () => {
  const scene = new Scene(new NullEngine()),
    planet = new TransformNode("planet", scene),
    night = createPlanetNight(scene, "planet", planet),
    light = new Vector3(1, 1, 0).normalize();
  planet.position.set(40, -160, 10);
  planet.scaling.setAll(50);
  planet.rotation.y = 1.1;
  const eye = new Vector3(300, 500, 80);
  night.update(eye, light);
  expect(night.mesh.isEnabled(false)).toBe(true);
  new FreeCamera("eye", eye, scene).setTarget(planet.position);
  scene.updateTransformMatrix(true);
  night.mesh.computeWorldMatrix(true);
  const at = night.mesh.getAbsolutePosition().subtract(planet.position),
    to = eye.subtract(planet.position);
  expect(Vector3.Dot(at, to) / at.length() / to.length()).toBeCloseTo(1);
  expect(at.length()).toBeGreaterThan(50);
  night.update(planet.position.add(new Vector3(0, 80, 0)), light);
  expect(night.mesh.isEnabled(false)).toBe(false);
  scene.dispose();
});
