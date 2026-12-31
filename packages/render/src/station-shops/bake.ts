/** Turn a loaded model of many small meshes into one or two that share the
 * shop's two materials (#490). */
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createCompactMesh, pointsOf } from "../compact-geometry";
import { canReadPackedLight } from "../packed-light";
import { setMeshRole } from "../mesh-roles";
import { paintPart } from "../station-people/body-merge-core";

/** The space one good may fill: along the rack, up, and out from the wall. */
export type GoodsBox = readonly [number, number, number];

export interface Model {
  /** At most two: what is lit and what glows. Centred on the origin. */
  parts: Mesh[];
  size: GoodsBox;
}

/** Indoor light and picking, as the station's own rooms have them. */
const COVERED = 0x10000000;
export function dress(mesh: AbstractMesh) {
  mesh.layerMask |= COVERED;
  mesh.isPickable = false;
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  setMeshRole(mesh, "equipment");
}

export interface Finishes {
  lit: PBRMaterial;
  glow: PBRMaterial;
}
/** The points of a mesh, a skinned one as it stands at this moment. */
export function still(mesh: Mesh): VertexData {
  const data = pointsOf(mesh);
  if (!mesh.skeleton) return data;
  mesh.skeleton.prepare(true);
  data.positions = mesh.getPositionData(true, true);
  data.normals = mesh.getNormalsData(true, true);
  data.matricesIndices = data.matricesWeights = null;
  data.matricesIndicesExtra = data.matricesWeightsExtra = null;
  return data;
}
/** One mesh with its colour in its points, moved by `place`. */
export function painted(mesh: Mesh, data: VertexData, place: Matrix) {
  const material = mesh.material;
  const pbr = material instanceof PBRMaterial ? material : undefined;
  const shine = pbr?.emissiveColor.scale(pbr.emissiveIntensity);
  const glows = !!shine && Math.max(shine.r, shine.g, shine.b) > 0.2;
  const tint = glows
    ? shine
    : (pbr?.albedoColor ??
      // Without a material the points carry the whole colour.
      (data.colors ? Color3.White() : new Color3(0.4, 0.4, 0.4)));
  const built = paintPart({
    kind: glows ? "glow" : "lit",
    tint: [tint.r, tint.g, tint.b],
    glows,
    positions: data.positions!,
    normals: data.normals ?? null,
    colors: data.colors ?? null,
    indices: data.indices!,
    matrix: place.m,
  });
  const part = new VertexData();
  part.positions = Float32Array.from(built.positions);
  part.normals = Float32Array.from(built.normals);
  part.indices = built.indices;
  part.colors = built.colors;
  return { kind: built.kind, part };
}
/**
 * One item as one or two meshes that carry their colours in the points. The
 * item models have a material for every colour and no pictures, so all goods
 * can share two materials: a gun costs two draws instead of twelve.
 */
export function bake(
  name: string,
  meshes: readonly Mesh[],
  finishes: Finishes,
  scene: Scene,
  {
    profile = false,
    turned = false,
    origin,
  }: {
    profile?: boolean;
    /** Worn models look to the back of a shelf. */
    turned?: boolean;
    origin?: Matrix;
  } = {},
): Model {
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = min.scale(-1);
  for (const mesh of meshes) {
    mesh.computeWorldMatrix(true);
    const b = mesh.getBoundingInfo().boundingBox;
    min.minimizeInPlace(b.minimumWorld);
    max.maximizeInPlace(b.maximumWorld);
  }
  const size = max.subtract(min);
  // Handhelds point away from the model's own front; shoppers see their side.
  const side = profile && size.z > size.x;
  const home =
    origin ??
    Matrix.Translation(
      -(min.x + max.x) / 2,
      -(min.y + max.y) / 2,
      -(min.z + max.z) / 2,
    ).multiply(Matrix.RotationY(side ? Math.PI / 2 : turned ? Math.PI : 0));
  const groups = { lit: [] as VertexData[], glow: [] as VertexData[] };
  for (const mesh of meshes) {
    const data = still(mesh);
    if (!data.positions || !data.indices) continue;
    const { kind, part } = painted(
      mesh,
      data,
      mesh.getWorldMatrix().multiply(home),
    );
    groups[kind].push(part);
  }
  const parts = (["lit", "glow"] as const).flatMap((kind) => {
    const [first, ...rest] = groups[kind];
    if (!first) return [];
    const mesh = createCompactMesh(
      `${name}:${kind}`,
      scene,
      rest.length ? first.merge(rest, true) : first,
      { light: canReadPackedLight(finishes[kind]) ? "pack" : undefined },
    );
    mesh.material = finishes[kind];
    mesh.isVisible = false;
    dress(mesh);
    return [mesh];
  });
  return {
    parts,
    size: side ? [size.z, size.y, size.x] : [size.x, size.y, size.z],
  };
}
