import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { createStaticAsteroidInstances } from "./asteroid-instances";
import type { RockGeometry } from "./asteroid-crystal";
import { buildAsteroid } from "./asteroid-voxel";

export function asteroidMaterial(scene: Scene) {
  const material = new StandardMaterial("asteroid-basalt", scene);
  material.specularColor = new Color3(0.09, 0.085, 0.11);
  material.specularPower = 18;
  return material;
}
export function asteroidMesh(data: RockGeometry, material: StandardMaterial) {
  const mesh = setMeshRole(
    new Mesh("voxel-asteroid", material.getScene()),
    "environment",
  );
  const geometry = new VertexData();
  geometry.positions = data.positions;
  geometry.indices = data.indices;
  geometry.normals = data.normals;
  geometry.colors = data.colors;
  geometry.applyToMesh(mesh);
  mesh.material = material;
  return mesh;
}

// Lazy, per-scene, shared by the entire field. Even on long flights only
// eight silhouettes x four resolutions x two looks exist. Bodies keep independent poses.
export function createAsteroidField(
  root: TransformNode,
  useInstances: boolean,
) {
  const scene = root.getScene();
  let material: StandardMaterial | undefined;
  const cache = new Map<
    string,
    (name: string, parent: TransformNode) => TransformNode
  >();
  return (
    body: { id: string; seed: number; radius: number; appearance?: string },
    lod: 0 | 1 | 2,
  ) => {
    // Public visible vein appearance (stone, iron, copper, ice, or crystal).
    // Never projects unrolled loot or damage masks.
    const mineral =
      body.appearance === "ice" ||
      body.appearance === "iron" ||
      body.appearance === "copper" ||
      body.appearance === "crystal"
        ? body.appearance
        : "none";
    const seed = Math.imul(body.seed ^ (body.seed >>> 16), 0x9e3779b1) >>> 29;
    const resolution =
      lod === 2 ? 8 : lod === 1 ? 14 : body.radius < 8 ? 20 : 32;
    const key = `${mineral}-${resolution * 8 + seed}`;
    let create = cache.get(key);
    if (!create) {
      const source = new TransformNode("asteroid-source-" + key, scene);
      source.parent = root;
      const mesh = asteroidMesh(
        buildAsteroid({
          seed,
          resolution,
          mineral,
          shape: (
            [
              "cratered",
              "boulder",
              "binary",
              "ridge",
              "boulder",
              "dumbbell",
              "cratered",
              "ridge",
            ] as const
          )[seed],
        }),
        (material ??= asteroidMaterial(scene)),
      );
      mesh.parent = source;
      source.setEnabled(false);
      create =
        (useInstances ? createStaticAsteroidInstances(source) : undefined) ??
        ((name, parent) => {
          const clone = source.clone(name, parent);
          if (!clone) throw new Error("Asteroid clone failed");
          clone.setEnabled(true);
          return clone;
        });
      cache.set(key, create);
    }
    const node = create("physical-asteroid-" + body.id, root);
    node.scaling.setAll(body.radius);
    return node;
  };
}

// Studio context only. Keep the shattering sample and its drift path free
// of the surrounding field. All centres remain on the same XY plane.
export function rubbleContacts(seed: number) {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const contacts: {
    id: string;
    seed: number;
    x: number;
    y: number;
    radius: number;
    heading: number;
  }[] = [];
  for (let i = 0; i < 160 && contacts.length < 43; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 0.047 + 0.232 * random() ** 3;
    const distance = 2.16 + radius + random() * 1.49;
    const x = Math.cos(angle) * distance,
      y = Math.sin(angle) * distance;
    if (
      contacts.some(
        (p) => Math.hypot(p.x - x, p.y - y) < radius + p.radius + 0.055,
      )
    )
      continue;
    contacts.push({
      id: "debris-" + i,
      seed: state,
      x,
      y,
      radius,
      heading: random() * Math.PI * 2,
    });
  }
  return contacts;
}
