import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { weaponFeel } from "@sidereal/content/weapon-feel";
import type { WeaponLights } from "@sidereal/content/weapon-lights";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createItemLight } from "./item-light";
import { createLampLight } from "./lamp-light";

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  vi.spyOn(engine, "getDeltaTime").mockReturnValue(1000 / 24);
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
const tick = (frames = 1) => {
  for (let i = 0; i < frames; i++)
    scene.onBeforeRenderObservable.notifyObservers(scene);
};
const lights: WeaponLights = {
  rest: { emit: 0.5 },
  clips: {
    fire: {
      emit: [
        [0, 0.5],
        [1, 2],
        [6, 0.5],
      ],
    },
    reload: {
      emit: [
        [0, 0.5],
        [2, 0.1],
        [10, 0.5],
      ],
    },
  },
  heat: { perShot: 0.5, coolS: 2, showAt: 0.4 },
};
/** One gun: a coil (authored at 3), a barrel, and plain metal. */
function gun(name: string) {
  const root = new TransformNode(name, scene);
  const slot = (id: string, intensity: number) => {
    const mesh = new Mesh(id, scene);
    mesh.parent = root;
    const material = new PBRMaterial(`slot:${id}@orion`, scene);
    material.emissiveIntensity = intensity;
    mesh.material = material;
    return material;
  };
  return {
    root,
    coil: slot("emit_a", 3),
    barrel: slot("heat", 2),
    metal: slot("metal", 1),
  };
}

it("lights each lamp by its own keys, from the accepted shot on", () => {
  const g = gun("a"),
    other = gun("b"),
    lamp = createLampLight(scene, lights);
  lamp.bind(g.root);
  expect(g.coil.emissiveIntensity).toBeCloseTo(1.5);
  expect(g.barrel.emissiveIntensity).toBe(0);
  lamp.play("fire");
  tick();
  expect(g.coil.emissiveIntensity).toBeCloseTo(6);
  // The next shot starts the keys again, whatever the last one was doing.
  tick(2);
  lamp.play("fire");
  expect(g.coil.emissiveIntensity).toBeCloseTo(1.5);
  tick();
  expect(g.coil.emissiveIntensity).toBeCloseTo(6);
  expect(g.barrel.emissiveIntensity).toBeGreaterThan(1);
  tick(120);
  expect(g.coil.emissiveIntensity).toBeCloseTo(1.5);
  expect(g.barrel.emissiveIntensity).toBe(0);
  expect(g.metal.emissiveIntensity).toBe(1);
  expect(other.coil.emissiveIntensity).toBe(3);
});

it("shows a spent magazine until the reload, and stays lit after it", () => {
  const g = gun("a"),
    lamp = createLampLight(scene, lights);
  lamp.bind(g.root);
  lamp.setEmpty(true);
  tick();
  expect(g.coil.emissiveIntensity).toBeLessThan(0.3);
  lamp.play("reload");
  tick(20);
  // The server still says empty until its own reload time is up.
  lamp.setEmpty(true);
  tick();
  expect(g.coil.emissiveIntensity).toBeCloseTo(1.5);
  lamp.setEmpty(false);
  lamp.setEmpty(true);
  tick();
  expect(g.coil.emissiveIntensity).toBeLessThan(0.3);
});

it("goes on through a change of detail level, and is the only light on its gun", () => {
  const near = gun("near"),
    far = gun("far"),
    lamp = createLampLight(scene, lights);
  lamp.bind(near.root);
  const plain = createItemLight(scene, () => near.root);
  plain.shot(weaponFeel("plasma.pistol"));
  lamp.play("fire");
  lamp.bind(far.root);
  tick();
  expect(far.coil.emissiveIntensity).toBeCloseTo(6);
  expect(near.coil.emissiveIntensity).toBeCloseTo(1.5);
  lamp.dispose();
  plain.dispose();
});

it("shows an unlit lamp as dark glass, also after the item is repainted", () => {
  const g = gun("a"),
    lamp = createLampLight(scene, lights);
  const paint = (color: Color3) => {
    g.coil.albedoColor = color;
    g.coil.emissiveColor = color;
  };
  paint(new Color3(1, 0, 0.5));
  lamp.bind(g.root);
  expect(g.coil.albedoColor.r).toBeCloseTo(0.1);
  expect(g.coil.emissiveColor.r).toBe(1);
  paint(new Color3(0, 1, 0));
  tick();
  expect(g.coil.albedoColor.asArray()).toEqual([0, 0.1, 0]);
  expect(g.metal.albedoColor.r).toBe(1);
  lamp.dispose();
});
