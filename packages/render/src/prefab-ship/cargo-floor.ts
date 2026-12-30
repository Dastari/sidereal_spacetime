import { Constants } from "@babylonjs/core/Engines/constants";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { CARGO_GRID_STEP_M as step } from "@sidereal/content/cargo-containers";
import { G, TEXEL } from "@sidereal/content/construction-grammar";
import {
  prefabCargoGrids,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { setMeshRole } from "../mesh-roles";
import { keepForScene } from "../molded-plastic";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { prefabToShipLocal } from "./frames";
import type { AuthoredRange } from "./wayfarer-authored-study";

// Four edge bits select sixteen variants of one half-metre deck square.
// The same atlas covers narrow runs, corners and single-cell grids.
const tile = 64;
const size = tile * 4;
const textures = new WeakMap<Scene, RawTexture>();

function pigment(x: number, y: number, edges: number) {
  const dx = Math.abs(x - 31.5),
    dy = Math.abs(y - 31.5);
  const seam = 31.5 - Math.max(dx, dy);
  if (seam < 2) return 0x101827;
  const border = Math.min(
    edges & 1 ? x : tile,
    edges & 2 ? 63 - x : tile,
    edges & 4 ? y : tile,
    edges & 8 ? 63 - y : tile,
  );
  if (border < 13) {
    if (border === 2 || border === 12) return 0xffca49;
    return ((x + y) & 15) < 8 ? 0xf9ae26 : 0x202532;
  }
  // Chamfered slate steel, a recessed twist-lock socket and two brass dogs.
  if (dx + dy > 54) return 0x172232;
  if (seam === 2) return x === 2 || y === 2 ? 0x7891a8 : 0x27364a;
  if (seam === 3) return 0x33465e;
  const r2 = dx * dx + dy * dy;
  if (r2 < 64) {
    if (r2 > 49) return 0x182335;
    if (r2 > 30) return y < 32 ? 0x9ba9b3 : 0x526578;
    if (dy < 2 && dx > 2) return 0xf5b143;
    return 0x101b2b;
  }
  if (dx > 23 && dy > 23) return 0x8092a0;
  return 0x435972;
}

export function cargoPigments() {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const slot = Math.floor(x / tile) + 4 * Math.floor(y / tile);
      const rgb = pigment(x % tile, y % tile, slot);
      const i = (x + y * size) * 4;
      rgba[i] = rgb >> 16;
      rgba[i + 1] = rgb >> 8;
      rgba[i + 2] = rgb;
      rgba[i + 3] = 255;
    }
  return rgba;
}

function atlas(scene: Scene) {
  let texture = textures.get(scene);
  if (!texture) {
    texture = RawTexture.CreateRGBATexture(
      cargoPigments(),
      size,
      size,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE,
    );
    texture.name = "Cargo deck markings";
    texture.anisotropicFilteringLevel = 4;
    const end = keepForScene(texture);
    textures.set(scene, texture);
    scene.onDisposeObservable.addOnce(() => {
      end();
      textures.delete(scene);
    });
  }
  return texture;
}

/** One opaque deck batch, independent of changing container placements. */
export function attachCargoFloor(
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  deck: number,
  origin: readonly [number, number],
) {
  const grids = prefabCargoGrids(doc, deck);
  if (!grids.length) return;
  const data = new VertexData();
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    uvs: number[] = [];
  const ranges: AuthoredRange[] = [];
  // The authored floor rises 6 mm at its highest stud. Remain below shadows
  // and contact decals, which start at 12 mm.
  const z = (deck * G.deck.pitchTexels + G.deck.floorTopTexels) * TEXEL + 0.01;
  for (const {
    room,
    rect: [left, bottom, right, top],
  } of grids) {
    const start = indices.length;
    for (let y = bottom; y < top; y += step)
      for (let x = left; x < right; x += step) {
        const u = Number(x === left) + 2 * Number(x + step === right);
        const v = Number(y === bottom) + 2 * Number(y + step === top);
        const base = positions.length / 3;
        for (const [a, b] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          positions.push(
            ...prefabToShipLocal([x + a * step, y + b * step, z], origin),
          );
          normals.push(0, 1, 0);
          uvs.push((u + a) / 4, (v + b) / 4);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    ranges.push({
      object: room,
      piece: "floor.cargo",
      role: "floor",
      material: "cargo deck",
      indexStart: start,
      indexCount: indices.length - start,
    });
  }
  const scene = parent.getScene();
  const material = new PBRMaterial("cargo deck", scene);
  material.albedoTexture = atlas(scene);
  material.metallic = 0.21;
  material.roughness = 0.64;
  setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
  const mesh = new Mesh("cargo deck", scene);
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.metadata = {
    sheltered: true,
    authoredStudy: { placementRanges: ranges },
    roleRanges: [{ role: "floor", first: 0, count: indices.length }],
  };
  setMeshRole(mesh, "floor");
  mesh.material = material;
  mesh.onDisposeObservable.addOnce(() => material.dispose());
  data.positions = positions;
  data.indices = indices;
  data.normals = normals;
  data.uvs = uvs;
  data.applyToMesh(mesh);
  return mesh;
}
