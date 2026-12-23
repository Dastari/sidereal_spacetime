import { helmBatches } from "./helm-detail-batches";
import { applySurfaceFinish } from "../molded-plastic";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { PaintBatch } from "./distant-hull";
import { reliefMesh, scheduleBake } from "./compact-exterior";
import { usesStructuralDetail } from "./structural-detail";

/** Only rigid vertex-painted structure in one authored flight bank.
 * The joints, glazing, hatch leaves and powered materials keep their own
 * geometry. A disabled bank can safely be prepared while still on deck. */
function rigidPaint(mesh: Mesh): PaintBatch | undefined {
  const meta = mesh.metadata,
    m = mesh.material;
  if (
    meta?.role !== "hull" ||
    (!meta.paintSpans?.length && !meta.shipStructure) ||
    meta.orbitalJoint ||
    !meta.authoredStudy?.placementRanges?.every((p: { piece: string }) =>
      /^(hull|post|floor|roof|dorsal)\./.test(p.piece),
    ) ||
    !mesh.isEnabled(false) ||
    !mesh.isVisible ||
    mesh.visibility !== 1 ||
    mesh.hasVertexAlpha ||
    mesh.hasThinInstances ||
    !mesh.position.equalsToFloats(0, 0, 0) ||
    !mesh.scaling.equalsToFloats(1, 1, 1) ||
    !mesh.rotation.equalsToFloats(0, 0, 0) ||
    mesh.rotationQuaternion ||
    mesh.isUsingPivotMatrix() ||
    !(m instanceof PBRMaterial) ||
    m.alpha !== 1 ||
    // Dorsal paint shares a neutral surface grain map. Bake the underlying
    // faction colour as in compactExterior, never arbitrary textured art.
    (m.albedoTexture &&
      (m.albedoTexture.name !== "Orbital/pigment" ||
        !meta.authoredStudy.placementRanges.every((p: { piece: string }) =>
          p.piece.startsWith("dorsal."),
        ))) ||
    m.emissiveTexture ||
    !m.albedoColor.equalsFloats(1, 1, 1) ||
    !m.emissiveColor.equalsFloats(0, 0, 0) ||
    m.needAlphaBlendingForMesh(mesh) ||
    m.needAlphaTesting()
  )
    return;
  const positions = mesh.getVerticesData("position"),
    colors = mesh.getVerticesData("color"),
    indices = mesh.getIndices();
  if (
    !positions ||
    !colors ||
    !indices ||
    colors.length !== mesh.getTotalVertices() * 4
  )
    return;
  return { positions, colors, indices };
}

export function helmDetail(
  root: TransformNode,
  register: (mesh: Mesh, finish: PBRMaterial) => void,
) {
  const scene = root.getScene();
  if (!usesStructuralDetail(scene) || typeof Worker === "undefined") return;
  const bank = root.getChildTransformNodes(
    false,
    (n) =>
      n.name.startsWith("authored-template:") && n.name.endsWith(":flight"),
  )[0];
  if (!bank) return;
  const sources: Mesh[] = [],
    batches: PaintBatch[] = [];
  let loX = Infinity,
    hiX = -Infinity,
    loZ = Infinity,
    hiZ = -Infinity,
    count = 0;
  for (const mesh of bank.getChildMeshes(true)) {
    if (!(mesh instanceof Mesh)) continue;
    const batch = rigidPaint(mesh);
    if (!batch) continue;
    const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
    loX = Math.min(loX, minimum.x);
    hiX = Math.max(hiX, maximum.x);
    loZ = Math.min(loZ, minimum.z);
    hiZ = Math.max(hiZ, maximum.z);
    sources.push(mesh);
    batches.push(batch);
    count += mesh.getTotalVertices();
  }
  if (
    !sources.length ||
    count > 580000 ||
    batches.reduce((n, p) => n + p.indices.length, 0) < 60000
  )
    return;
  const extent = Math.max(hiX - loX, hiZ - loZ);
  let finishes: ReturnType<typeof helmBatches>;
  // Pump after shipSystems has updated independent bearings, recoil and lamps.
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (active) finishes?.update(true);
  });
  let reduced: Mesh | undefined,
    active = false,
    cancel: (() => void) | undefined,
    disposed = false;
  return {
    sources: new Set(sources),
    get active() {
      return active;
    },
    update(pixelsPerMetre: number) {
      const small = pixelsPerMetre * extent < (active ? 330 : 275);
      if (small && !cancel) {
        cancel = scheduleBake(batches, (data) => {
          if (!data || disposed || bank.isDisposed() || scene.isDisposed)
            return;
          const { mesh } = reliefMesh(bank, data);
          const finish = mesh.material as PBRMaterial;
          finish.metallic = 0;
          finish.roughness = 0.36;
          applySurfaceFinish(finish, "plastic-light");
          reduced = mesh;
          mesh.metadata = { role: "hull", helmDetail: true };
          mesh.receiveShadows = true;
          mesh.setEnabled(false);
          mesh.isVisible = true;
          register(mesh, finish);
        });
      }
      if (!reduced || small === active) return false;
      if (
        small &&
        (!reduced.isReady(true) ||
          sources.some((m) => !m.isEnabled() || !m.isVisible))
      )
        return false;
      for (const source of sources) source.setEnabled(!small);
      reduced.setEnabled(small);
      active = small;
      if (small) finishes ??= helmBatches(root, bank);
      else finishes?.update(false);
      return true;
    },
    dispose() {
      disposed = true;
      scene.onBeforeRenderObservable.remove(observer);
      finishes?.dispose();
      cancel?.();
      if (active)
        for (const source of sources)
          if (!source.isDisposed()) source.setEnabled(true);
      reduced?.dispose(false, true);
    },
  };
}
