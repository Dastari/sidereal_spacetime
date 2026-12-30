import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import "../gltf2-loader";

export interface Piece {
  /** Of the material in the file. */
  paint: string;
  positions: number[];
  normals: number[];
  /** One brightness for each corner. */
  shades: number[];
  /** Red, green, blue and 1 for each corner, of a file that has its colours itself. */
  colors: number[];
  indices: number[];
}
/** Points `indices` to the side that the scene shows, after a turn that mirrors. */
function flip(indices: number[]) {
  for (let i = 0; i < indices.length; i += 3)
    [indices[i], indices[i + 1]] = [indices[i + 1]!, indices[i]!];
  return indices;
}
/** The objects of a file of `scripts/art_library/mining` or `chests.py`, with every corner where the game puts it. */
export async function loadPieces(scene: Scene, file: string | Uint8Array) {
  const asset = await LoadAssetContainerAsync(file, scene, {
      pluginExtension: ".glb",
    }),
    pieces = new Map<string, Piece[]>();
  for (const mesh of asset.meshes) {
    const found = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!found) continue;
    const world = mesh.computeWorldMatrix(true),
      m = world.m,
      normal = mesh.getVerticesData(VertexBuffer.NormalKind)!,
      colour = mesh.getVerticesData(VertexBuffer.ColorKind),
      stride = colour ? colour.length / (found.length / 3) : 0,
      piece: Piece = {
        paint: mesh.material?.name ?? "",
        positions: [],
        normals: [],
        shades: [],
        colors: [],
        indices: [...mesh.getIndices()!],
      };
    if (world.determinant() > 0) flip(piece.indices);
    for (let i = 0; i < found.length; i += 3) {
      const [x, y, z] = [found[i]!, found[i + 1]!, found[i + 2]!],
        [a, b, c] = [normal[i]!, normal[i + 1]!, normal[i + 2]!];
      for (let k = 0; k < 3; k++) {
        piece.positions.push(
          x * m[k]! + y * m[4 + k]! + z * m[8 + k]! + m[12 + k]!,
        );
        piece.normals.push(a * m[k]! + b * m[4 + k]! + c * m[8 + k]!);
      }
      const at = (i / 3) * stride;
      piece.shades.push(colour ? colour[at]! * 2 : 1);
      for (let k = 0; k < 3; k++) piece.colors.push(colour?.[at + k] ?? 1);
      piece.colors.push(1);
    }
    // What glows is an object of its own beside the rest: Blender writes a number after its name.
    const name = mesh.name.split(/_primitive|\.\d/)[0]!;
    pieces.set(name, [...(pieces.get(name) ?? []), piece]);
  }
  asset.dispose();
  return pieces;
}
