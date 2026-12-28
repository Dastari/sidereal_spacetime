/**
 * The name a player gave a ship, on its hull. All ships of a design share their marks, with the
 * design's name on them; a ship with a name of its own leaves those out and has one mesh with
 * every place its name stands at, and one small texture with the word. Presentation only.
 */
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Constants } from "@babylonjs/core/Engines/constants";
import { shipName } from "@sidereal/content/display-names";
import { drawTextMask, TEXT_FILL } from "./decal-art";
import { moldedLightRig } from "../molded-plastic";
import { decalMaterial } from "./decals";

const WIDTH = 512,
  HEIGHT = 64;

/** Whether this mesh is a mark with the ship's name (`buildDecals`). */
export const isNameMark = (mesh: Mesh) => mesh.metadata?.nameMark === true;

/** The name to paint instead of the design's, if the ship has one of its own. */
export function ownName(
  displayName: string | undefined,
  design: { id: string; name: string; markings?: { own?: true } },
): string | undefined {
  const name = displayName?.trim();
  if (design.markings?.own) return name || undefined;
  return name && name !== design.name && name !== shipName(design)
    ? name
    : undefined;
}

/** The part of the drawn word that fills a mark this many times as wide as high. */
export function nameWindow(
  drawn: { size: number; width: number },
  aspect: number,
) {
  const high = Math.max(
    drawn.size / TEXT_FILL.high,
    drawn.width / TEXT_FILL.wide / aspect,
  );
  return { u: (high * aspect) / WIDTH, v: high / HEIGHT };
}

export interface NameBoard {
  mesh: Mesh;
  /** Draws another word into the same texture. */
  write(name: string): void;
  dispose(): void;
}

export function createNameBoard(
  parent: TransformNode,
  marks: readonly Mesh[],
  name: string,
): NameBoard | undefined {
  if (!marks.length) return;
  const scene = parent.getScene(),
    id = `${parent.name}:name`,
    aspects: number[] = [],
    data = new VertexData(),
    positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  // One mesh may show several names (`buildDecals`), each of four corners.
  const places = marks.flatMap((mark) =>
    Array.from({ length: mark.getTotalVertices() / 4 }, (_, k) => ({
      mark,
      first: 4 * k,
    })),
  );
  places.forEach(({ mark, first }, i) => {
    const world = mark.computeWorldMatrix(true),
      at = mark.getVerticesData(VertexBuffer.PositionKind)!,
      facing = mark.getVerticesData(VertexBuffer.NormalKind)!,
      paint = mark.getVerticesData(VertexBuffer.ColorKind),
      [r, g, b] = (mark.material as PBRMaterial).albedoColor
        .asArray()
        .map((c, k) => c * (paint?.[first * 4 + k] ?? 1)) as [
        number,
        number,
        number,
      ],
      corners = [0, 1, 2, 3].map((k) =>
        Vector3.TransformCoordinates(
          Vector3.FromArray(at, (first + k) * 3),
          world,
        ),
      );
    for (let k = 0; k < 4; k++) {
      positions.push(...corners[k].asArray());
      normals.push(
        ...Vector3.TransformNormal(
          Vector3.FromArray(facing, (first + k) * 3),
          world,
        )
          .normalize()
          .asArray(),
      );
      colors.push(r, g, b, 1);
    }
    aspects.push(
      Vector3.Distance(corners[0], corners[1]) /
        Vector3.Distance(corners[0], corners[3]),
    );
    indices.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
  });
  const texture = new DynamicTexture(
    id,
    { width: WIDTH, height: HEIGHT },
    scene,
    true,
  );
  texture.hasAlpha = true;
  // A mark that is less wide shows more above and below the word, which is clear.
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const design = marks[0].material as PBRMaterial,
    material = decalMaterial(id, scene, texture);
  material.metallicF0Factor = design.metallicF0Factor;
  material.useRadianceOverAlpha = design.useRadianceOverAlpha;
  material.useSpecularOverAlpha = design.useSpecularOverAlpha;
  material.directIntensity = 0.6;
  material.allowShaderHotSwapping = false;
  const mesh = new Mesh(id, scene);
  Object.assign(data, { positions, normals, colors, indices });
  data.uvs = new Array(places.length * 8).fill(0);
  data.applyToMesh(mesh, true);
  mesh.hasVertexAlpha = false;
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.material = material;
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.metadata = { role: "remote" };
  moldedLightRig(scene).include([mesh]);
  let written: string | undefined;
  const board: NameBoard = {
    mesh,
    write(name) {
      if (name === written) return;
      written = name;
      const drawn = drawTextMask(
        texture.getContext() as unknown as CanvasRenderingContext2D,
        WIDTH,
        HEIGHT,
        name,
      );
      texture.update(true);
      mesh.updateVerticesData(
        VertexBuffer.UVKind,
        aspects.flatMap((aspect) => {
          const { u, v } = nameWindow(drawn, aspect),
            [l, r, b, t] = [0.5 - u / 2, 0.5 + u / 2, 0.5 - v / 2, 0.5 + v / 2];
          return [l, b, r, b, r, t, l, t];
        }),
      );
    },
    dispose() {
      if (!mesh.isDisposed()) mesh.dispose();
      material.dispose();
      texture.dispose();
    },
  };
  board.write(name);
  return board;
}
