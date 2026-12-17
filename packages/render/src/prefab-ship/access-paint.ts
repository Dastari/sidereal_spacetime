import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AssetContainer } from "@babylonjs/core/assetContainer";

/** Batch only the plain finish on a pinned rigid part, before the first
 * clone or instance. Navy housing has its own cutaway and relief rules.
 * Keep the indicator, metal and rubber in their original materials. */
export function batchAccessPaint(container: AssetContainer) {
  const groups = new Map<string, Mesh[]>();
  for (const mesh of container.meshes) {
    const mat = mesh.material;
    if (
      !(mesh instanceof Mesh) ||
      !(mat instanceof PBRMaterial) ||
      !/^access\.(white|grey|hazard|trim|red)$/.test(mat.name) ||
      !mesh.parent ||
      mesh.getChildren().length ||
      mesh.skeleton ||
      mesh.morphTargetManager ||
      mesh.animations.length ||
      mesh.hasInstances ||
      mesh.subMeshes.length !== 1 ||
      !mesh.getTotalIndices() ||
      mesh.isVerticesDataPresent("color") ||
      !mesh.isVerticesDataPresent("normal") ||
      mat.alpha !== 1 ||
      mat.needAlphaTesting() ||
      mat.needAlphaBlending() ||
      mat.getActiveTextures().length ||
      !mat.emissiveColor.equalsFloats(0, 0, 0)
    )
      continue;
    const key = JSON.stringify([
      mesh.parent.uniqueId,
      mesh.computeWorldMatrix(true).asArray(),
      mesh.sideOrientation,
      mesh.getVerticesDataKinds().sort(),
      mat.metallic,
      mat.roughness,
      mat.indexOfRefraction,
      mat.specularIntensity,
      mat.transparencyMode,
      mat.twoSidedLighting,
      mat.backFaceCulling,
      mat.unlit,
    ]);
    const group = groups.get(key) ?? [];
    group.push(mesh);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const first = group[0];
    const parts = group.map((mesh) => {
      const data = VertexData.ExtractFromMesh(mesh, true, true);
      const color = (mesh.material as PBRMaterial).albedoColor;
      const colors = new Float32Array(4 * mesh.getTotalVertices());
      for (let i = 0; i < colors.length; i += 4) {
        color.toArray(colors, i);
        colors[i + 3] = 1;
      }
      data.colors = colors;
      return data;
    });
    const paint = (first.material as PBRMaterial).clone("access.paint");
    paint.albedoColor.set(1, 1, 1);
    // The source is a detached container. Give it the new material's lifetime.
    paint.getScene().removeMaterial(paint);
    container.materials.push(paint);
    first.material = paint;
    first.makeGeometryUnique();
    parts[0].merge(parts.slice(1), true).applyToMesh(first);
    first.hasVertexAlpha = false;
    for (const part of group.slice(1)) {
      container.meshes.splice(container.meshes.indexOf(part), 1);
      part.dispose(false, false);
    }
  }
}
