/** What the worker needs to draw a ship from above: copies of the buffers that its meshes keep anyway. */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { inHelmBatch } from "../prefab-ship/helm-detail-batches";
import type { MapAttribute, MapMesh } from "./raster";

type Paint = Material & {
  albedoColor?: Color3;
  diffuseColor?: Color3;
  emissiveColor?: Color3;
  emissiveIntensity?: number;
  albedoTexture?: BaseTexture | null;
  diffuseTexture?: BaseTexture | null;
};

/** Leaves the buffer of the engine alone. Packed numbers are read in the worker. */
function copy(mesh: Mesh, kind: string): MapAttribute | undefined {
  const buffer = mesh.getVertexBuffer(kind),
    raw = buffer?.getData();
  if (!buffer || !raw) return;
  if (Array.isArray(raw))
    return { data: new Float32Array(mesh.getVerticesData(kind)!) };
  return {
    data: ArrayBuffer.isView(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice()
      : new Uint8Array(raw.slice(0)),
    format: [
      buffer.getSize(),
      buffer.type,
      buffer.byteOffset,
      buffer.byteStride,
      buffer.normalized,
      mesh.getTotalVertices(),
    ],
  };
}
const PART = /^(?:mount|propulsion|core):(.+)$/;
/** The part of the plan that a mesh, or a stretch of it, belongs to. */
export const partOf = (name: string | undefined) => {
  const id = name && PART.exec(name)?.[1];
  return id ? "mount:" + id : undefined;
};

/** One mesh, or nothing when it is no solid thing of the ship. `numbers`: the parts, counted from 1. */
export function mapMesh(
  mesh: AbstractMesh,
  root: Matrix,
  numbers: ReadonlyMap<string, number>,
): MapMesh | undefined {
  if (!(mesh instanceof Mesh) || !mesh.getTotalIndices()) return;
  const material = mesh.material as Paint | null;
  if (!material || mesh.visibility <= 0 || !mesh.isVisible) return;
  // Black copies for the glow, and boxes that nobody sees.
  if (
    mesh.metadata?.role === "proxy" ||
    mesh.metadata?.drivePalette ||
    // Lamps of the engines are drawn together elsewhere, but these know whose they are.
    (!mesh.layerMask &&
      !inHelmBatch(mesh) &&
      !mesh.metadata?.authoredStudy?.placementRanges)
  )
    return;
  const map = material.albedoTexture ?? material.diffuseTexture;
  // Letters and signs lie on the plates; without their picture they would be bare boards.
  if (map && material.needAlphaBlending()) return;
  const solid = material.alpha * mesh.visibility;
  if (solid < 0.05 || mesh.metadata?.role === "effect") return;
  const points = copy(mesh, "position"),
    indices = mesh.getIndices();
  if (!points || !indices) return;
  const world = mesh.computeWorldMatrix(true),
    matrices: Float32Array[] = [],
    into = (m: Matrix) => m.multiply(root).asArray();
  if (mesh.hasThinInstances)
    for (const m of mesh.thinInstanceGetWorldMatrices())
      matrices.push(Float32Array.from(into(m.multiply(world))));
  else matrices.push(Float32Array.from(into(world)));
  if (!matrices.length) return;
  const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      | readonly { object: string; indexStart: number; indexCount: number }[]
      | undefined,
    drive = mesh.metadata?.driveSource as string | undefined,
    door = mesh.metadata?.authoredAccessDoor as { id: string } | undefined,
    whole =
      (drive && "mount:" + drive.replace(/^mount-/, "")) ??
      (door && "mount:" + door.id) ??
      partOf(/(?:mount|propulsion|core):[\w.-]+/.exec(mesh.name)?.[0]);
  const list: [number, number, number][] = [];
  if (ranges?.length)
    for (const r of ranges) {
      const part = numbers.get(partOf(r.object) ?? "");
      if (part) list.push([r.indexStart, r.indexCount, part]);
    }
  else if (whole && numbers.has(whole))
    list.push([0, indices.length, numbers.get(whole)!]);
  list.sort((a, b) => a[0] - b[0]);
  const base = material.albedoColor ?? material.diffuseColor,
    lamp = material.emissiveColor,
    strength = Math.min(1, material.emissiveIntensity ?? 1),
    colors = copy(mesh, "color"),
    // The marks painted on a dark floor are in a picture that stays behind.
    plain = map && !colors ? 0.1 : 1;
  return {
    points,
    colors,
    indices:
      indices instanceof Uint16Array
        ? indices.slice()
        : Uint32Array.from(indices),
    matrices,
    tint: [
      (base?.r ?? 0.5) * plain,
      (base?.g ?? 0.5) * plain,
      (base?.b ?? 0.5) * plain,
    ],
    glow: [
      (lamp?.r ?? 0) * strength,
      (lamp?.g ?? 0) * strength,
      (lamp?.b ?? 0) * strength,
    ],
    solid,
    ranges: list,
  };
}
export const buffersOf = ({ points, colors, indices }: MapMesh) =>
  [points.data.buffer, colors?.data.buffer, indices.buffer].filter(
    (b): b is ArrayBuffer => !!b,
  );
/** From the world into the frame of the ship. */
export const intoShip = (root: TransformNode) =>
  Matrix.Invert(root.computeWorldMatrix(true));
