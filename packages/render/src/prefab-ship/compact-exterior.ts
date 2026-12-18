import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { moldedLightRig } from "../molded-plastic";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3, Matrix } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Constants } from "@babylonjs/core/Engines/constants";

/** Preserve the native silhouette and painted surfaces in formation view.
 * Only static opaque paint is baked. Retain glass, lamps, masks and overlays
 * as individual sources. Never sample a private deck or an instance pose. */
export function compactExterior(meshes: readonly Mesh[]) {
  const batches: Mesh[] = [];
  let vertices = 0,
    indices = 0;
  for (const mesh of meshes) {
    const m = mesh.material;
    if (
      !(m instanceof PBRMaterial) ||
      m.alpha < 1 ||
      m.needAlphaBlendingForMesh(mesh) ||
      m.needAlphaTesting() ||
      m.emissiveTexture ||
      m.emissiveColor.r + m.emissiveColor.g + m.emissiveColor.b > 0.001 ||
      mesh.hasVertexAlpha ||
      mesh.subMeshes.length !== 1 ||
      !mesh.getTotalIndices() ||
      !mesh.isVerticesDataPresent("normal") ||
      !mesh.isVerticesDataPresent("position")
    )
      continue;
    batches.push(mesh);
    vertices += mesh.getTotalVertices();
    indices += mesh.getTotalIndices();
  }
  if (batches.length < 8 || vertices > 580000) return;
  const positions = new Float32Array(vertices * 3),
    normals = new Float32Array(vertices * 3),
    colors = new Float32Array(vertices * 4),
    triangles = new Uint32Array(indices);
  let base = 0,
    offset = 0;
  const v = Vector3.Zero(),
    normal = Matrix.Identity();
  for (const mesh of batches) {
    const mat = mesh.material as PBRMaterial;
    const tint = mat.albedoColor,
      pos = mesh.getVerticesData("position"),
      n = mesh.getVerticesData("normal"),
      paint = mesh.getVerticesData("color"),
      idx = mesh.getIndices();
    if (
      !pos ||
      !n ||
      !idx ||
      (paint && paint.length !== mesh.getTotalVertices() * 4)
    )
      return;
    const world = mesh.computeWorldMatrix(true);
    world.toNormalMatrix(normal);
    for (let i = 0; i < mesh.getTotalVertices(); i++) {
      const j = 3 * i,
        k = 4 * i,
        p = 3 * (base + i),
        c = 4 * (base + i);
      Vector3.TransformCoordinatesFromFloatsToRef(
        pos[j],
        pos[j + 1],
        pos[j + 2],
        world,
        v,
      );
      v.toArray(positions, p);
      Vector3.TransformNormalFromFloatsToRef(
        n[j],
        n[j + 1],
        n[j + 2],
        normal,
        v,
      );
      v.normalize().toArray(normals, p);
      colors[c] = tint.r * (paint?.[k] ?? 1);
      colors[c + 1] = tint.g * (paint?.[k + 1] ?? 1);
      colors[c + 2] = tint.b * (paint?.[k + 2] ?? 1);
      colors[c + 3] = 1;
    }
    const ccw =
      (mesh.sideOrientation ===
        Constants.MATERIAL_CounterClockWiseSideOrientation) !==
      world.determinant() < 0;
    for (let i = 0; i < idx.length; i += 3) {
      triangles[offset++] = base + idx[i];
      triangles[offset++] = base + idx[i + (ccw ? 1 : 2)];
      triangles[offset++] = base + idx[i + (ccw ? 2 : 1)];
    }
    base += mesh.getTotalVertices();
  }
  const scene = batches[0].getScene();
  const mesh = new Mesh(batches[0].name + ":formation", scene);
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.colors = colors;
  data.indices = triangles;
  data.applyToMesh(mesh);
  mesh.sideOrientation = Constants.MATERIAL_CounterClockWiseSideOrientation;
  mesh.isVisible = false;
  mesh.isPickable = false;
  mesh.hasVertexAlpha = false;
  mesh.metadata = { role: "remote" };
  const finish = new PBRMaterial("formation-paint", scene);
  finish.albedoColor = Color3.White();
  finish.metallic = 0.24;
  finish.roughness = 0.62;
  mesh.material = finish;
  return { mesh, replaced: new Set(batches) };
}

/** All consumers of one exterior share one merged source. Door nodes live
 * directly under full and stay independent of this distance switch. */
export function formationBank<T extends { mesh: Mesh }>(
  root: TransformNode,
  read: () => T[] | undefined,
  part: (mesh: Mesh) => T,
  instantiate: (parts: T[], parent: TransformNode, id: string) => void,
) {
  const scene = root.getScene(),
    sources: Mesh[] = [];
  let formation: T[] | undefined;
  const compactParts = (parts: T[]) => {
    if (formation) return formation;
    const result = compactExterior(parts.map((p) => p.mesh));
    if (!result) return (formation = parts);
    result.mesh.parent = root;
    sources.push(result.mesh);
    formation = [
      part(result.mesh),
      ...parts.filter((p) => !result.replaced.has(p.mesh)),
    ];
    moldedLightRig(scene).include(sources);
    return formation;
  };
  return {
    sources,
    instance(full: TransformNode, shipId: string) {
      let close: TransformNode | undefined, distant: TransformNode | undefined;
      let compact = false;
      return {
        prepareFull(px = Infinity) {
          const parts = read();
          if (!parts || full.isDisposed()) return;
          const next = px < (compact ? 230 : 195);
          if (next === compact && (next ? distant : close)) return;
          compact = next;
          if (next && !distant) {
            distant = new TransformNode(full.name + ":formation", scene);
            distant.parent = full;
            instantiate(compactParts(parts), distant, shipId);
          }
          if (!next && !close) {
            close = new TransformNode(full.name + ":close", scene);
            close.parent = full;
            instantiate(parts, close, shipId);
          }
          distant?.setEnabled(next);
          close?.setEnabled(!next);
        },
        releaseFull() {
          close?.dispose();
          distant?.dispose();
          close = distant = undefined;
          compact = false;
        },
      };
    },
    dispose() {
      for (const source of sources) source.dispose(false, true);
      sources.length = 0;
      formation = undefined;
    },
  };
}
