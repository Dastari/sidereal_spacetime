import { Material } from "@babylonjs/core/Materials/material";
import type { MaterialPluginManager } from "@babylonjs/core/Materials/materialPluginManager";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { Plane } from "@babylonjs/core/Maths/math.plane";
import type { BoundingBox } from "@babylonjs/core/Culling/boundingBox";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TemporalInstanceAttributes } from "./temporal-instance-attributes";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { PBRMetallicRoughnessMaterial } from "@babylonjs/core/Materials/PBR/pbrMetallicRoughnessMaterial";
import { PBRSpecularGlossinessMaterial } from "@babylonjs/core/Materials/PBR/pbrSpecularGlossinessMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { PBRClearCoatConfiguration } from "@babylonjs/core/Materials/PBR/pbrClearCoatConfiguration";
import { PBRAnisotropicConfiguration } from "@babylonjs/core/Materials/PBR/pbrAnisotropicConfiguration";
import { PBRBRDFConfiguration } from "@babylonjs/core/Materials/PBR/pbrBRDFConfiguration";
import { PBRIridescenceConfiguration } from "@babylonjs/core/Materials/PBR/pbrIridescenceConfiguration";
import { PBRSheenConfiguration } from "@babylonjs/core/Materials/PBR/pbrSheenConfiguration";
import { PBRSubSurfaceConfiguration } from "@babylonjs/core/Materials/PBR/pbrSubSurfaceConfiguration";
import { DetailMapConfiguration } from "@babylonjs/core/Materials/material.detailMapConfiguration";

type RenderListCallback = NonNullable<
  RenderTargetTexture["getCustomRenderList"]
>;
const rigidMaterials = new Set<Function>([
  PBRMaterial,
  PBRMetallicRoughnessMaterial,
  PBRSpecularGlossinessMaterial,
  StandardMaterial,
]);
const rigidPlugins = new Set<Function>([
  PBRClearCoatConfiguration,
  PBRAnisotropicConfiguration,
  PBRBRDFConfiguration,
  PBRIridescenceConfiguration,
  PBRSheenConfiguration,
  PBRSubSurfaceConfiguration,
  DetailMapConfiguration,
  TemporalInstanceAttributes,
]);

export function hasRigidMaterial(material: Material | null): boolean {
  if (!material) return false;
  if (typeof material.customShaderNameResolve === "function") return false;
  if (material.constructor === MultiMaterial) {
    const subMaterials = (
      material as Material & { subMaterials: (Material | null)[] }
    ).subMaterials;
    for (let i = 0; i < subMaterials.length; i++)
      if (!hasRigidMaterial(subMaterials[i])) return false;
    return true;
  }
  if (!rigidMaterials.has(material.constructor)) return false;
  // Pinned Babylon 9.25 inspection boundary: unknown plugins may displace vertices.
  // Never mutate this registry or infer geometry bounds from shader names alone.
  const manager = (
    material as Material & { pluginManager?: MaterialPluginManager }
  ).pluginManager;
  if (!manager) return true;
  const plugins = manager._plugins;
  for (let i = 0; i < plugins.length; i++)
    if (!rigidPlugins.has(plugins[i].constructor)) return false;
  return true;
}

function hasConservativeRigidBounds(mesh: AbstractMesh): boolean {
  const source =
    (mesh as AbstractMesh & { sourceMesh?: AbstractMesh }).sourceMesh ?? mesh;
  return (
    !mesh.alwaysSelectAsActiveMesh &&
    !(source as AbstractMesh & { ignoreCameraMaxZ?: boolean })
      .ignoreCameraMaxZ &&
    !mesh.doNotSyncBoundingInfo &&
    !source.doNotSyncBoundingInfo &&
    !mesh.getBoundingInfo().isLocked &&
    !source.getBoundingInfo().isLocked &&
    !mesh.hasThinInstances &&
    !source.hasThinInstances &&
    !source.skeleton &&
    !source.morphTargetManager &&
    !source.bakedVertexAnimationManager &&
    hasRigidMaterial(mesh.material)
  );
}

function finitePlanes(planes: Plane[] | null | undefined): planes is Plane[] {
  if (!planes || planes.length !== 6) return false;
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    if (
      !Number.isFinite(p.normal.x) ||
      !Number.isFinite(p.normal.y) ||
      !Number.isFinite(p.normal.z) ||
      !Number.isFinite(p.d)
    )
      return false;
  }
  return true;
}

function isFiniteMatrix(matrix: Matrix): boolean {
  const arr = matrix.asArray();
  for (let i = 0; i < arr.length; i++)
    if (!Number.isFinite(arr[i])) return false;
  return true;
}

function hasFiniteWorldVertices(box: BoundingBox): boolean {
  const vertices = box.vectorsWorld;
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z))
      return false;
  }
  return true;
}

function worldBoxTouchesPlanes(box: BoundingBox, planes: Plane[]): boolean {
  const vertices = box.vectorsWorld;
  const vLen = vertices.length;
  for (let p = 0; p < planes.length; p++) {
    const plane = planes[p];
    let any = false;
    for (let i = 0; i < vLen; i++) {
      if (plane.dotCoordinate(vertices[i]) >= -1e-4) {
        any = true;
        break;
      }
    }
    if (!any) return false;
  }
  return true;
}

function touchesFrustum(mesh: AbstractMesh, planes: Plane[]): boolean {
  if (!hasConservativeRigidBounds(mesh)) return true;
  if (!isFiniteMatrix(mesh.computeWorldMatrix())) return true;
  const box = mesh.getBoundingInfo().boundingBox;
  if (!hasFiniteWorldVertices(box)) return true;
  return worldBoxTouchesPlanes(box, planes);
}

/** The pinned helper's translucent and mixed caches are live, including instances.
 * Unknown adapters/bounds fail open. Read the current camera rather than the scene
 * frustum: an earlier shadow target can have installed different planes. */
export function createTransmissionVisibilityTest(
  scene: Scene,
  target: RenderTargetTexture,
  candidates: () => Iterable<AbstractMesh> | null,
): () => boolean {
  const planes = Frustum.GetPlanes(scene.getTransformMatrix());
  return () => {
    const camera = target.activeCamera ?? scene.activeCamera;
    const meshes = candidates();
    if (!camera || !meshes || scene.skipFrustumClipping) return true;
    camera.getViewMatrix();
    camera.getProjectionMatrix();
    Frustum.GetPlanesToRef(camera.getTransformationMatrix(), planes);
    if (!finitePlanes(planes)) return true;
    for (const mesh of meshes) {
      if (
        mesh.isDisposed() ||
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        mesh.visibility <= 0 ||
        !(mesh.layerMask & camera.layerMask)
      )
        continue;
      // Cache membership comes from the helper's own adapter classification.
      // Do not reclassify or mutate mixed submeshes here.
      if (touchesFrustum(mesh, planes)) return true;
    }
    return false;
  };
}

type ScreenBox = { minX: number; maxX: number; minY: number; maxY: number };
type SamplePlane = { x: number; y: number; z: number; d: number };
type ThinGlassSampling = { depth: number; texels: number };

function writeSamplePlanes(
  box: ScreenBox,
  transform: Matrix,
  out: SamplePlane[],
): void {
  const m = transform.asArray();
  const p0 = out[0];
  p0.x = m[0] - box.minX * m[3];
  p0.y = m[4] - box.minX * m[7];
  p0.z = m[8] - box.minX * m[11];
  p0.d = m[12] - box.minX * m[15];
  const p1 = out[1];
  p1.x = box.maxX * m[3] - m[0];
  p1.y = box.maxX * m[7] - m[4];
  p1.z = box.maxX * m[11] - m[8];
  p1.d = box.maxX * m[15] - m[12];
  const p2 = out[2];
  p2.x = m[1] - box.minY * m[3];
  p2.y = m[5] - box.minY * m[7];
  p2.z = m[9] - box.minY * m[11];
  p2.d = m[13] - box.minY * m[15];
  const p3 = out[3];
  p3.x = box.maxY * m[3] - m[1];
  p3.y = box.maxY * m[7] - m[5];
  p3.z = box.maxY * m[11] - m[9];
  p3.d = box.maxY * m[15] - m[13];
}

function intersectsSamples(box: BoundingBox, planes: SamplePlane[]): boolean {
  const min = box.minimumWorld,
    max = box.maximumWorld;
  // Positive support vertex of the world AABB: if even this is outside one
  // sample plane, no point of the mesh can contribute. No opaque projection,
  // division, allocation or transform/material revalidation is needed.
  for (let i = 0; i < 4; i++) {
    const p = planes[i];
    if (
      p.x * (p.x >= 0 ? max.x : min.x) +
        p.y * (p.y >= 0 ? max.y : min.y) +
        p.z * (p.z >= 0 ? max.z : min.z) +
        p.d <
      -1e-4
    )
      return false;
  }
  return true;
}

function writeProjectedBox(
  box: BoundingBox,
  transform: Matrix,
  expansion: number,
  out: ScreenBox,
): boolean {
  const min = box.minimumWorld,
    max = box.maximumWorld;
  const m = transform.asArray();
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  const minExX = min.x - expansion,
    maxExX = max.x + expansion;
  const minExY = min.y - expansion,
    maxExY = max.y + expansion;
  const minExZ = min.z - expansion,
    maxExZ = max.z + expansion;
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? maxExX : minExX;
    const y = i & 2 ? maxExY : minExY;
    const z = i & 4 ? maxExZ : minExZ;
    const w = x * m[3] + y * m[7] + z * m[11] + m[15];
    const clipZ = x * m[2] + y * m[6] + z * m[10] + m[14];
    // A box crossing the eye/near plane has no finite conservative projected box.
    if (!(w > 1e-4) || clipZ < -w) return false;
    const sx = (x * m[0] + y * m[4] + z * m[8] + m[12]) / w;
    const sy = (x * m[1] + y * m[5] + z * m[9] + m[13]) / w;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(clipZ))
      return false;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  out.minX = minX;
  out.maxX = maxX;
  out.minY = minY;
  out.maxY = maxY;
  return true;
}

function flatNormals(mesh: AbstractMesh): boolean {
  const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  const indices = mesh.getIndices();
  if (!normals || !indices || indices.length % 3) return false;
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const nx = normals[i0];
    const ny = normals[i0 + 1];
    const nz = normals[i0 + 2];
    if (!(nx * nx + ny * ny + nz * nz > 0)) return false;
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz))
      return false;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    if (
      nx !== normals[i1] ||
      nx !== normals[i2] ||
      ny !== normals[i1 + 1] ||
      ny !== normals[i2 + 1] ||
      nz !== normals[i1 + 2] ||
      nz !== normals[i2 + 2]
    )
      return false;
  }
  return true;
}

function thinGlassSampling(
  mesh: AbstractMesh,
  target: RenderTargetTexture,
  out: ThinGlassSampling,
): boolean {
  const material = mesh.material;
  // Flat per-triangle normals have zero normal derivatives, including the
  // extrapolated helper lanes at an edge. This bounds specular-AA roughness
  // without disabling it. Curved/normal-mapped or unknown surfaces fail open.
  if (material?.constructor !== PBRMaterial) return false;
  const pbr = material as PBRMaterial,
    sub = pbr.subSurface;
  if (
    !sub.isRefractionEnabled ||
    sub.refractionTexture !== target ||
    sub.useThicknessAsDepth ||
    pbr.fillMode !== Material.TriangleFillMode ||
    pbr.bumpTexture ||
    pbr.anisotropy.isEnabled ||
    pbr.detailMap.isEnabled ||
    pbr.metallicTexture ||
    pbr.microSurfaceTexture ||
    pbr.reflectivityTexture ||
    !(pbr.roughness !== null && pbr.roughness >= 0 && pbr.roughness <= 1) ||
    target.isCube ||
    target.constructor !== RenderTargetTexture ||
    target.getRefractionTextureMatrix !==
      RenderTargetTexture.prototype.getRefractionTextureMatrix ||
    target.getReflectionTextureMatrix !==
      RenderTargetTexture.prototype.getReflectionTextureMatrix ||
    target.coordinatesMode !== Texture.PROJECTION_MODE ||
    target.lodLevelInAlpha ||
    !(target.lodGenerationScale > 0) ||
    !Number.isFinite(target.lodGenerationScale) ||
    !(target.lodGenerationOffset <= 0) ||
    !Number.isFinite(target.lodGenerationOffset)
  )
    return false;
  // pbrSubSurfaceConfiguration.bindForSubMesh uses depth || 1. Refract's
  // normalized direction has length <=1, including total internal reflection.
  const depth = (target as RenderTargetTexture & { depth?: number }).depth || 1;
  const ior =
    sub.maximumThickness !== sub.minimumThickness
      ? sub.volumeIndexOfRefraction
      : sub.indexOfRefraction;
  if (!Number.isFinite(depth) || !Number.isFinite(ior) || ior <= 0)
    return false;
  // Pinned pbrBlockSubSurface/pbrIBLFunctions: alphaG=r²+0.0005, then
  // blend toward zero using the effective IOR. Keep the full support of both
  // trilinear mip levels, including each mip's box reduction and bilinear taps.
  const alpha =
    (pbr.roughness! ** 2 + 0.0005) *
    (1 - Math.min(1, Math.max(0, 3 / ior - 2)));
  const width = target.getSize().width;
  const rawLod = target.linearSpecularLOD
    ? Math.log2(width) * alpha
    : Math.log2(width * alpha);
  const lod = Math.max(
    0,
    rawLod * target.lodGenerationScale + target.lodGenerationOffset,
  );
  const texels = 1.5 * 2 ** Math.ceil(lod) + 0.5;
  if (!Number.isFinite(texels)) return false;
  // Run the vertex normal scan only after all cheaper material/target checks pass.
  if (!flatNormals(mesh)) return false;
  out.depth = Math.abs(depth);
  out.texels = texels;
  return true;
}

function fillGlassSampleBoxes(
  scene: Scene,
  target: RenderTargetTexture,
  candidates: Iterable<AbstractMesh> | null,
  boxes: ScreenBox[],
  samplingScratch: ThinGlassSampling,
): number {
  const camera = target.activeCamera ?? scene.activeCamera;
  // Scene transform here is ObjectRenderer's installed target transform.
  // A custom capture camera or viewport could use different glass coordinates.
  if (
    !camera ||
    scene.getEngine().snapshotRendering ||
    camera !== scene.activeCamera ||
    !candidates ||
    !target.ignoreCameraViewport ||
    camera.viewport.x !== 0 ||
    camera.viewport.y !== 0 ||
    camera.viewport.width !== 1 ||
    camera.viewport.height !== 1
  )
    return -1;
  const transform = scene.getTransformMatrix();
  const size = target.getSize();
  if (!(size.width > 0 && size.height > 0)) return -1;
  let count = 0;
  for (const mesh of candidates) {
    if (
      mesh.isDisposed() ||
      !mesh.isEnabled() ||
      !mesh.isVisible ||
      mesh.visibility <= 0 ||
      !(mesh.layerMask & camera.layerMask) ||
      !touchesFrustum(mesh, scene.frustumPlanes)
    )
      continue;
    if (!hasConservativeRigidBounds(mesh)) return -1;
    if (!thinGlassSampling(mesh, target, samplingScratch)) return -1;
    let box = boxes[count];
    if (!box) {
      box = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
      boxes[count] = box;
    }
    if (
      !writeProjectedBox(
        mesh.getBoundingInfo().boundingBox,
        transform,
        samplingScratch.depth,
        box,
      )
    )
      return -1;
    // The bound includes mip filtering, MSAA coverage and rounding. Mips
    // are still generated unchanged. Repeat/mirror wrap across an edge can sample
    // the opposite edge, so retain the full list in that case.
    const padX = (2 * samplingScratch.texels) / size.width;
    const padY = (2 * samplingScratch.texels) / size.height;
    box.minX -= padX;
    box.maxX += padX;
    box.minY -= padY;
    box.maxY += padY;
    if (
      (target.wrapU !== Texture.CLAMP_ADDRESSMODE &&
        (box.minX < -1 || box.maxX > 1)) ||
      (target.wrapV !== Texture.CLAMP_ADDRESSMODE &&
        (box.minY < -1 || box.maxY > 1))
    )
      return -1;
    count++;
  }
  return count;
}

/** Only the helper-owned opaque target uses this callback. ObjectRenderer installs
 * that target's camera/frustum before calling it. Reuse admission while the
 * actual frustum, input list, visibility and rigid bounds remain unchanged. */
export function createTransmissionCaptureFilter(
  scene: Scene,
  previous: RenderListCallback | null,
  capture?: {
    target: RenderTargetTexture;
    candidates: () => Iterable<AbstractMesh> | null;
  },
  cacheEnabled: () => boolean = () => true,
): RenderListCallback {
  const filtered: AbstractMesh[] = [];
  const inputs: unknown[] = [];
  const rigid: boolean[] = [];
  const boxPool: ScreenBox[] = [];
  const samplePool: SamplePlane[][] = [];
  const samplingScratch: ThinGlassSampling = { depth: 0, texels: 0 };
  let valid = false,
    changed = true,
    cursor = 0;
  const read = (value: unknown) => {
    if (!Object.is(inputs[cursor], value)) {
      inputs[cursor] = value;
      changed = true;
    }
    cursor++;
  };
  return function (this: unknown, face, renderList, renderListLength) {
    const selected =
      previous?.call(this, face, renderList, renderListLength) ?? null;
    const list = selected ?? renderList;
    const planes = scene.frustumPlanes;
    if (!list || scene.skipFrustumClipping || !finitePlanes(planes)) {
      valid = false;
      return selected;
    }
    const length = selected
      ? selected.length
      : Math.min(list.length, Math.max(0, renderListLength));
    const sampleCount = capture
      ? fillGlassSampleBoxes(
          scene,
          capture.target,
          capture.candidates(),
          boxPool,
          samplingScratch,
        )
      : -1;
    if (sampleCount > 0) {
      const transform = scene.getTransformMatrix();
      for (let i = 0; i < sampleCount; i++) {
        let entry = samplePool[i];
        if (!entry) {
          entry = [
            { x: 0, y: 0, z: 0, d: 0 },
            { x: 0, y: 0, z: 0, d: 0 },
            { x: 0, y: 0, z: 0, d: 0 },
            { x: 0, y: 0, z: 0, d: 0 },
          ];
          samplePool[i] = entry;
        }
        writeSamplePlanes(boxPool[i], transform, entry);
      }
    }
    const hasSamples = sampleCount >= 0;
    const caching = cacheEnabled();
    if (caching) {
      cursor = 0;
      changed = !valid;
      read(face);
      read(length);
      read(!hasSamples);
      read(hasSamples ? sampleCount : 0);
      if (hasSamples) {
        for (let i = 0; i < sampleCount; i++) {
          const sample = samplePool[i];
          for (let j = 0; j < 4; j++) {
            const plane = sample[j];
            read(plane.x);
            read(plane.y);
            read(plane.z);
            read(plane.d);
          }
        }
      }
      for (let i = 0; i < 6; i++) {
        const plane = planes[i];
        read(plane.normal.x);
        read(plane.normal.y);
        read(plane.normal.z);
        read(plane.d);
      }
      // Comparing public values catches in-place list/geometry edits. It avoids
      // the per-frame vertex/plane filter and preserves upstream callback order.
      for (let i = 0; i < length; i++) {
        const mesh = list[i];
        read(mesh);
        const enabled = !!mesh && mesh.isEnabled() && mesh.isVisible;
        read(enabled);
        const isRigid = enabled && hasConservativeRigidBounds(mesh);
        rigid[i] = isRigid;
        read(isRigid);
        if (!isRigid) continue;
        const m = mesh.computeWorldMatrix().asArray();
        for (let j = 0; j < m.length; j++) read(m[j]);
        const box = mesh.getBoundingInfo().boundingBox;
        read(box.minimum.x);
        read(box.minimum.y);
        read(box.minimum.z);
        read(box.maximum.x);
        read(box.maximum.y);
        read(box.maximum.z);
      }
      if (inputs.length !== cursor) {
        inputs.length = cursor;
        changed = true;
      }
      if (!changed) return filtered;
    }
    valid = caching;
    filtered.length = 0;
    for (let i = 0; i < length; i++) {
      const mesh = list[i];
      if (!mesh || !mesh.isEnabled() || !mesh.isVisible) continue;
      // Preserve upstream visibility/material/mask handling for exceptional meshes.
      if (!(caching ? rigid[i] : hasConservativeRigidBounds(mesh))) {
        filtered.push(mesh);
        continue;
      }
      const matrix = mesh.computeWorldMatrix();
      if (!isFiniteMatrix(matrix)) {
        filtered.push(mesh);
        continue;
      }
      const box = mesh.getBoundingInfo().boundingBox;
      const finite = hasFiniteWorldVertices(box);
      // Sphere-first mesh.isInFrustum underbounds some mirrored/nonuniform scales.
      if (!finite) {
        filtered.push(mesh);
        continue;
      }
      if (worldBoxTouchesPlanes(box, planes)) {
        if (!hasSamples) {
          filtered.push(mesh);
        } else {
          for (let s = 0; s < sampleCount; s++) {
            if (intersectsSamples(box, samplePool[s])) {
              filtered.push(mesh);
              break;
            }
          }
        }
      }
    }
    return filtered;
  };
}
