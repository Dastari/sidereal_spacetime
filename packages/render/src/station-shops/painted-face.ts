import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { paintFacePlateGeometry } from "../station-people/body-merge-core";

/** A small picture, its rows in the order of its texture. */
export interface FacePicture {
  size: number;
  rgba: Uint8Array;
}

/**
 * The plate of a face with its picture in the points: a face is a few blocks of colour, and as such it can
 * be part of the body instead of a draw with a texture of its own. `plate`: rectangles of four points each.
 */
export function paintedFace(
  plate: VertexData,
  { size, rgba }: FacePicture,
  /** So much lighter than its picture: a finish with some metal in it gives back less light than skin. */
  lighter = 1,
): VertexData {
  const { positions: from, normals, uvs } = plate;
  if (!from || !normals || !uvs) throw Error("A face without its places");
  const built = paintFacePlateGeometry(from, normals, uvs, size, rgba, lighter);
  return Object.assign(new VertexData(), {
    positions: Array.from(built.positions),
    normals: Array.from(built.normals),
    colors: Array.from(built.colors),
    indices: Array.from(built.indices),
  });
}
