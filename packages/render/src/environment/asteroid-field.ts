import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import { rockKind, rockResolution } from "@sidereal/sim/rock-pieces";
import { setMeshRole } from "../mesh-roles";
import { canAppear } from "../appear-fade";
import { alwaysOpens } from "../see-player";
import { createStaticAsteroidInstances } from "./asteroid-instances";
import type { RockGeometry } from "./asteroid-crystal";
import { RockPlaceLight } from "./rock-place";
import { asteroidMineral, buildAsteroid } from "./asteroid-voxel";

export function asteroidMaterial(scene: Scene) {
  const material = new StandardMaterial("asteroid-basalt", scene);
  material.specularColor = new Color3(0.09, 0.085, 0.11);
  material.specularPower = 18;
  new RockPlaceLight(material);
  return material;
}
export function asteroidMesh(data: RockGeometry, material: StandardMaterial) {
  const mesh = setMeshRole(
    new Mesh("voxel-asteroid", material.getScene()),
    "environment",
  );
  alwaysOpens(canAppear(mesh));
  const geometry = new VertexData();
  geometry.positions = data.positions;
  geometry.indices = data.indices;
  geometry.normals = data.normals;
  geometry.colors = data.colors;
  geometry.applyToMesh(mesh);
  mesh.material = material;
  return mesh;
}

/** Which of the few rocks a body is. The one a mining beam cuts is built from the same (`../mining`). */
export const rockRecipe = (body: { seed: number; appearance?: string }) => ({
  ...rockKind(body.seed),
  mineral: asteroidMineral(body.appearance),
});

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
    // Public visible vein appearance only. Never unrolled loot or damage masks.
    const { mineral, seed, shape } = rockRecipe(body);
    const resolution =
      lod === 2
        ? 8
        : lod === 1
          ? 14
          : // A massive rock has a picture of its own (`../mining/massive`); this one waits for it.
            Math.min(40, rockResolution(body.radius));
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
          shape,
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
