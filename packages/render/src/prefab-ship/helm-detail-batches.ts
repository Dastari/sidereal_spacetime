import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { moldedLightRig } from "../molded-plastic";
import { shipBatchesEnabled } from "./ship-palette";
import { hasShipFinishes } from "./ship-finishes";

// Glow's explicit render list can still need the original surface when a
// material has no compatible glow proxy (for example an access indicator).
const hidden = new WeakSet<AbstractMesh>();
export const inHelmBatch = (mesh: AbstractMesh) => hidden.has(mesh);
/** Drawn in a mesh of all lamps for good (surface/lamp-batch.ts); the glow still asks the original. */
export const hideInBatch = (mesh: AbstractMesh) => void hidden.add(mesh);

/** Whether a part stands, points or is sized otherwise than at the last call. */
function moved(
  { position, rotation, rotationQuaternion, scaling }: Mesh,
  last: Float64Array,
) {
  const turn = rotationQuaternion ?? rotation,
    w = rotationQuaternion ? rotationQuaternion.w : 2;
  if (
    last[0] === position.x &&
    last[1] === position.y &&
    last[2] === position.z &&
    last[3] === turn.x &&
    last[4] === turn.y &&
    last[5] === turn.z &&
    last[6] === w &&
    last[7] === scaling.x &&
    last[8] === scaling.y &&
    last[9] === scaling.z
  )
    return false;
  last[0] = position.x;
  last[1] = position.y;
  last[2] = position.z;
  last[3] = turn.x;
  last[4] = turn.y;
  last[5] = turn.z;
  last[6] = w;
  last[7] = scaling.x;
  last[8] = scaling.y;
  last[9] = scaling.z;
  return true;
}

/** Whether no corner of a box lies further than `reach` from where another pose puts it. */
function within(
  min: readonly number[],
  max: readonly number[],
  a: Matrix,
  b: Matrix,
  reach: number,
) {
  const m = a.m,
    n = b.m,
    d0 = m[0] - n[0],
    d1 = m[1] - n[1],
    d2 = m[2] - n[2],
    d4 = m[4] - n[4],
    d5 = m[5] - n[5],
    d6 = m[6] - n[6],
    d8 = m[8] - n[8],
    d9 = m[9] - n[9],
    d10 = m[10] - n[10],
    d12 = m[12] - n[12],
    d13 = m[13] - n[13],
    d14 = m[14] - n[14],
    limit = reach * reach,
    minX = min[0],
    minY = min[1],
    minZ = min[2],
    maxX = max[0],
    maxY = max[1],
    maxZ = max[2];
  for (let corner = 0; corner < 8; corner++) {
    const x = corner & 1 ? maxX : minX,
      y = corner & 2 ? maxY : minY,
      z = corner & 4 ? maxZ : minZ;
    const ox = x * d0 + y * d4 + z * d8 + d12,
      oy = x * d1 + y * d5 + z * d9 + d13,
      oz = x * d2 + y * d6 + z * d10 + d14;
    if (!(ox * ox + oy * oy + oz * oz <= limit)) return false;
  }
  return true;
}

// The authored vertices already live in the flight bank. Apply the current
// joint-local matrix (including its pivot), never the moving world origin.
export function jointVertices(
  mesh: Mesh,
  sources: readonly Mesh[],
  normals: boolean,
  /** Send only what turned, and leave the bounds alone. For a mesh that is near,
   * where one small barrel may spin beside thirty guns at rest. */
  piecewise = false,
) {
  const positions = Float32Array.from(mesh.getVerticesData("position")!);
  const directions = normals
    ? Float32Array.from(mesh.getVerticesData("normal")!)
    : undefined;
  mesh.setVerticesData("position", positions, true);
  if (directions) mesh.setVerticesData("normal", directions, true);
  let start = 0;
  const parts = sources
    .map((source) => {
      const offset = start;
      start += source.getTotalVertices() * 3;
      const p = source.getVerticesData("position")!,
        min = [0, 1, 2].map((axis) => p[axis]),
        max = [...min];
      for (let i = 3; i < p.length; i++) {
        min[i % 3] = Math.min(min[i % 3], p[i]);
        max[i % 3] = Math.max(max[i % 3], p[i]);
      }
      return {
        source,
        offset,
        min,
        max,
        /** Left a little behind, because nobody can see so small a step. */
        behind: false,
        written: false,
        pose: Matrix.Zero(),
        /** Place, turn and size at the last look. */
        stand: new Float64Array(10).fill(NaN),
        p,
        n: normals ? source.getVerticesData("normal") : null,
      };
    })
    .filter((part) => part.source.metadata.orbitalJoint);
  // A flight joint spins about a point in the bank. Babylon composes
  // pivot * rotation * inverse pivot, then adds position. Keep both
  // translation steps separate so the Float32 rounding matches exactly.
  const turn = Matrix.Identity(),
    localPose = Matrix.Identity();
  function jointPose(source: Mesh) {
    const q = source.rotationQuaternion;
    if (
      q &&
      source.isUsingPostMultiplyPivotMatrix() &&
      source.scalingDeterminant === 1 &&
      source.scaling.equalsToFloats(1, 1, 1) &&
      !source.reIntegrateRotationIntoRotationQuaternion &&
      !source.isWorldMatrixFrozen &&
      !source.billboardMode &&
      !source.infiniteDistance &&
      !source.onAfterWorldMatrixUpdateObservable.hasObservers()
    ) {
      const pivot = source.getPivotMatrix(),
        m = pivot.m;
      Matrix.TranslationToRef(m[12], m[13], m[14], turn);
      if (pivot.equals(turn)) {
        q.toRotationMatrix(turn);
        pivot.multiplyToRef(turn, localPose);
        localPose.addTranslationFromFloats(-m[12], -m[13], -m[14]);
        localPose.addTranslationFromFloats(
          source.position.x,
          source.position.y,
          source.position.z,
        );
        return localPose;
      }
    }
    source.computeWorldMatrix();
    return source._localMatrix;
  }
  const engine = mesh.getEngine();
  const send = (kind: string, all: Float32Array, from: number, to: number) =>
    engine.updateDynamicVertexBuffer(
      mesh.getVertexBuffer(kind)!.getBuffer()!,
      all.subarray(from, to),
      from * 4,
      (to - from) * 4,
    );
  let slack = 0;
  /** `reach`: how far in metres a corner may stay behind. For a ship that is small in the picture. */
  return (reach = 0) => {
    let changed = false;
    const nearer = reach < slack;
    slack = reach;
    for (const part of parts) {
      const { source, offset, pose, stand, p, n } = part;
      if (nearer && part.behind) stand[0] = NaN;
      // Nearly every joint rests. Ten numbers say so; its matrix costs ten times as much.
      if (!moved(source, stand)) continue;
      // A later pick can still read the source in this same render ID.
      if (
        source._currentRenderId === source.getScene().getRenderId() &&
        !source._isSynchronized()
      )
        source.markAsDirty();
      const local = jointPose(source);
      if (pose.equals(local)) continue;
      part.behind =
        part.written &&
        reach > 0 &&
        within(part.min, part.max, local, pose, reach);
      if (part.behind) continue;
      part.written = true;
      pose.copyFrom(local);
      changed = true;
      const m = pose.m,
        m0 = m[0],
        m1 = m[1],
        m2 = m[2],
        m4 = m[4],
        m5 = m[5],
        m6 = m[6],
        m8 = m[8],
        m9 = m[9],
        m10 = m[10],
        m12 = m[12],
        m13 = m[13],
        m14 = m[14];
      if (directions && n) {
        for (let i = 0; i < p.length; i += 3) {
          const j = offset + i,
            px = p[i],
            py = p[i + 1],
            pz = p[i + 2],
            nx = n[i],
            ny = n[i + 1],
            nz = n[i + 2];
          positions[j] = px * m0 + py * m4 + pz * m8 + m12;
          positions[j + 1] = px * m1 + py * m5 + pz * m9 + m13;
          positions[j + 2] = px * m2 + py * m6 + pz * m10 + m14;
          directions[j] = nx * m0 + ny * m4 + nz * m8;
          directions[j + 1] = nx * m1 + ny * m5 + nz * m9;
          directions[j + 2] = nx * m2 + ny * m6 + nz * m10;
        }
      } else {
        for (let i = 0; i < p.length; i += 3) {
          const j = offset + i,
            px = p[i],
            py = p[i + 1],
            pz = p[i + 2];
          positions[j] = px * m0 + py * m4 + pz * m8 + m12;
          positions[j + 1] = px * m1 + py * m5 + pz * m9 + m13;
          positions[j + 2] = px * m2 + py * m6 + pz * m10 + m14;
        }
      }
      if (!piecewise) continue;
      send("position", positions, offset, offset + p.length);
      if (directions) send("normal", directions, offset, offset + p.length);
    }
    if (!changed || piecewise) return changed;
    mesh.updateVerticesData("position", positions, true);
    if (directions) mesh.updateVerticesData("normal", directions);
    return changed;
  };
}

function rigid(m: Mesh) {
  return (
    m.scaling.equalsToFloats(1, 1, 1) &&
    (m.metadata.orbitalJoint ||
      (m.position.equalsToFloats(0, 0, 0) &&
        !m.rotationQuaternion &&
        m.rotation.equalsToFloats(0, 0, 0) &&
        !m.isUsingPivotMatrix()))
  );
}

/** Guns, dishes and other machines outside that turn, and the lamps on them. The rounds
 * of a magazine lose triangles and what a loader brings grows: those stay apart. */
const turns = ({ metadata }: Mesh) =>
  !!(
    metadata?.gunLamp ||
    (metadata?.orbitalJoint && !/^(stock|load)/.test(metadata.orbitalJoint))
  ) &&
  /^module\./.test(metadata.authoredStudy?.placementRanges?.[0]?.piece ?? "");

// Keep the same light receivers, culling and PBR response. Orbital paint can
// share the actual material and its authored UVs. Plain finishes instead use
// linear vertex colour plus one roughness/metalness and HDR texel per source.
function compatible(mesh: Mesh, bank: TransformNode, near: boolean) {
  const meta = mesh.metadata,
    m = mesh.material;
  if (
    !meta ||
    meta.driveSource ||
    !(
      (meta.authoredStudy && mesh.parent === bank) ||
      meta.shipSurfaceCharts ||
      meta.authoredAccessDoor
    ) ||
    !mesh.parent ||
    // The outside is prepared while somebody still walks inside.
    !mesh.isEnabled(!near) ||
    !mesh.isVisible ||
    !mesh.layerMask ||
    !rigid(mesh) ||
    mesh.visibility !== 1 ||
    mesh.hasVertexAlpha ||
    mesh.hasThinInstances ||
    mesh.instances?.length ||
    mesh.skeleton ||
    mesh.morphTargetManager ||
    mesh.animations.length ||
    mesh.billboardMode !== 0 ||
    mesh.bakedVertexAnimationManager ||
    mesh.renderOutline ||
    mesh.renderOverlay ||
    mesh.subMeshes?.length !== 1 ||
    !mesh.isVerticesDataPresent("normal") ||
    mesh.isVerticesDataPresent("tangent") ||
    (mesh.isVerticesDataPresent("color") &&
      mesh.getVertexBuffer("color")?.getSize() !== 4) ||
    !(m instanceof PBRMaterial) ||
    m.alpha !== 1 ||
    m.clipPlane ||
    m.subSurface.isRefractionEnabled ||
    m.needAlphaBlendingForMesh(mesh) ||
    m.needAlphaTestingForMesh(mesh) ||
    m.disableDepthWrite ||
    m.stencil.enabled ||
    m.fillMode !== 0 ||
    m.zOffset ||
    m.zOffsetUnits ||
    m.emissiveTexture ||
    m.metallic === null ||
    m.roughness === null
  )
    return;
  // Its finishes are on the vertices, so only meshes with this same material fit.
  const solid = hasShipFinishes(m);
  const mapped = !!m.albedoTexture;
  if (
    m
      .getActiveTextures()
      .some(
        (t) =>
          t !== m.reflectionTexture &&
          t !== mesh.getScene().environmentTexture &&
          !(
            mapped &&
            (t === m.albedoTexture ||
              t === m.bumpTexture ||
              t === m.metallicTexture)
          ),
      )
  )
    return;
  if (
    mapped &&
    (!mesh.isVerticesDataPresent("uv") ||
      !meta.paintSpans ||
      !m.albedoColor.equalsFloats(1, 1, 1))
  )
    return;
  return JSON.stringify([
    mesh.parent.uniqueId,
    mesh.layerMask,
    mesh.renderingGroupId,
    mesh.sideOrientation,
    mesh.receiveShadows,
    mesh.lightSources.map((l) => l.uniqueId),
    m.backFaceCulling,
    m.cullBackFaces,
    m.twoSidedLighting,
    m.transparencyMode,
    m.depthFunction,
    m.unlit,
    m.maxSimultaneousLights,
    m.directIntensity,
    m.environmentIntensity,
    m.specularIntensity,
    m.indexOfRefraction,
    m.clearCoat.isEnabled && [m.clearCoat.intensity, m.clearCoat.roughness],
    m.reflectionTexture?.getInternalTexture()?.uniqueId ??
      m.reflectionTexture?.uniqueId,
    solid && m.uniqueId,
    mapped && [
      m.albedoTexture?.uniqueId,
      m.bumpTexture?.uniqueId,
      m.metallicTexture?.uniqueId,
      m.roughness,
      m.metallic,
    ],
  ]);
}

function batch(sources: Mesh[], near = false) {
  const first = sources[0],
    scene = first.getScene(),
    parent = first.parent,
    mask = first.layerMask;
  const materials = sources.map((m) => m.material as PBRMaterial);
  const base = materials[0],
    mapped = !!base.albedoTexture,
    keep = mapped || hasShipFinishes(base);
  const mesh = new Mesh("helm-finishes", scene);
  mesh.parent = parent;
  // The light budget can reorder directional and hemispheric receivers
  // between staging and the first visible draw. Do not freeze that layout.
  mesh.metadata = {
    role: first.metadata.role,
    helmBatch: true,
    mutableMaterial: true,
  };
  mesh.isPickable = false;
  mesh.layerMask = 0;
  mesh.sideOrientation = first.sideOrientation;
  mesh.receiveShadows = first.receiveShadows;
  mesh.renderingGroupId = first.renderingGroupId;
  const originals = sources.map((source, i) => ({
    geometry: source.geometry,
    position: source.getVertexBuffer("position"),
    color: source.getVertexBuffer("color"),
    indices: source.getTotalIndices(),
    joint: source.metadata.orbitalJoint,
    metallic: materials[i].metallic,
    roughness: materials[i].roughness,
  }));
  const colors = materials.map((m) => m.albedoColor.clone());
  /** A lamp takes the colour of its glass along when it dims, so those of a dish or a shield never rest.
   * With lamps among the parts the colours are read anew like the light, else they are painted on the corners. */
  const lamps =
    !keep && materials.some((m) => !m.emissiveColor.equalsFloats(0, 0, 0));
  // VertexData.merge can extend the first index array in place. Leave every
  // original buffer intact for shadows, selection and returning to close view.
  const parts = sources.map((source, i) => {
    const data = new VertexData();
    data.positions = source.getVerticesData("position", true, true)!;
    data.normals = source.getVerticesData("normal", true, true)!;
    data.indices = source.getIndices(true, true)!;
    const count = source.getTotalVertices();
    const color = source.getVerticesData("color");
    const tint = lamps ? Color3.White() : colors[i];
    const values = new Float32Array(count * 4);
    const uv = new Float32Array(count * 2);
    for (let j = 0; j < count; j++) {
      values[j * 4] = tint.r * (color?.[j * 4] ?? 1);
      values[j * 4 + 1] = tint.g * (color?.[j * 4 + 1] ?? 1);
      values[j * 4 + 2] = tint.b * (color?.[j * 4 + 2] ?? 1);
      values[j * 4 + 3] = hasShipFinishes(base) ? (color?.[j * 4 + 3] ?? 1) : 1;
      uv[j * 2] = (i + 0.5) / sources.length;
      uv[j * 2 + 1] = 0.5;
    }
    data.colors = values;
    data.uvs = mapped ? source.getVerticesData("uv", true, true)! : uv;
    return data;
  });
  parts[0].merge(parts.slice(1), true).applyToMesh(mesh);
  mesh.hasVertexAlpha = false;
  const move = sources.some((m) => m.metadata.orbitalJoint)
    ? jointVertices(mesh, sources, true, near)
    : undefined;
  const finish = keep ? base : base.clone("helm-finish");
  mesh.material = finish;
  const textures: RawTexture[] = [];
  function texture(data: Float32Array) {
    const t = RawTexture.CreateRGBATexture(
      data,
      sources.length,
      1,
      scene,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      Constants.TEXTURETYPE_FLOAT,
    );
    t.gammaSpace = false;
    textures.push(t);
    return t;
  }
  /** One value of each paint, as one texel for each part. */
  function palette(read: (m: PBRMaterial, into: Color3) => void) {
    const data = new Float32Array(sources.length * 4).fill(1),
      now = new Color3();
    let shown: RawTexture | undefined;
    const sample = () => {
      let dirty = false;
      for (let i = 0; i < materials.length; i++) {
        read(materials[i], now);
        const j = i * 4,
          r = Math.fround(now.r),
          g = Math.fround(now.g),
          b = Math.fround(now.b);
        if (data[j] === r && data[j + 1] === g && data[j + 2] === b) continue;
        dirty = true;
        data[j] = r;
        data[j + 1] = g;
        data[j + 2] = b;
      }
      return dirty;
    };
    sample();
    return {
      make: () => (shown = texture(data)),
      refresh() {
        if (shown && sample()) shown.update(data);
      },
    };
  }
  // shipSystems still drives the original materials during a brownout or hit.
  const emission = palette((m, c) =>
      m.emissiveColor.scaleToRef(m.emissiveIntensity, c),
    ),
    paint = palette((m, c) => c.copyFrom(m.albedoColor));
  if (!keep) {
    // Babylon clones restore hot swapping. A previous light layout can have
    // different uniform sizes and shadow samplers after a camera change.
    finish.allowShaderHotSwapping = false;
    finish.unfreeze();
    if (finish.reflectionTexture !== base.reflectionTexture)
      finish.reflectionTexture?.dispose();
    finish.reflectionTexture = base.reflectionTexture;
    finish.albedoColor.set(1, 1, 1);
    if (
      materials.some(
        (m) => m.metallic !== base.metallic || m.roughness !== base.roughness,
      )
    ) {
      finish.metallicTexture = texture(
        Float32Array.from(
          materials.flatMap((m) => [1, m.roughness!, m.metallic!, 1]),
        ),
      );
      finish.useRoughnessFromMetallicTextureAlpha = false;
      finish.useRoughnessFromMetallicTextureGreen = true;
      finish.useMetallnessFromMetallicTextureBlue = true;
      finish.metallic = finish.roughness = 1;
    }
    if (lamps) {
      finish.albedoTexture = paint.make();
      finish.emissiveTexture = emission.make();
      finish.emissiveIntensity = 1;
      finish.emissiveColor.set(1, 1, 1);
    }
  }
  // The guns of a ship stand all over it, and turn beyond the bounds they had at rest.
  if (near) mesh.alwaysSelectAsActiveMesh = true;
  moldedLightRig(scene).include([mesh]);
  const local = first.lightSources.filter(
    (l) =>
      l.includedOnlyMeshes.includes(first) &&
      !l.includedOnlyMeshes.includes(mesh),
  );
  for (const l of local) l.includedOnlyMeshes.push(mesh);
  let active = false;
  function swap(next: boolean) {
    if (active === next) return;
    active = next;
    for (const m of sources) {
      if (active) hidden.add(m);
      else hidden.delete(m);
      if (!m.isDisposed()) m.layerMask = active ? 0 : mask;
    }
    mesh.layerMask = active ? mask : 0;
  }
  return {
    /** `reach`: see `jointVertices`. */
    update(enabled: boolean, reach = 0) {
      // One parent for all: ask it once, and each part only for itself.
      if (!enabled || !parent?.isEnabled()) return swap(false);
      const lights = mesh.lightSources;
      for (let i = 0; i < sources.length; i++) {
        const s = sources[i],
          m = materials[i];
        if (
          s.isDisposed() ||
          !s.isEnabled(false) ||
          !s.isVisible ||
          s.visibility !== 1 ||
          s.renderOutline ||
          s.renderOverlay ||
          s.material !== m ||
          s.geometry !== originals[i].geometry ||
          s.getVertexBuffer("position") !== originals[i].position ||
          s.getVertexBuffer("color") !== originals[i].color ||
          s.getTotalIndices() !== originals[i].indices ||
          s.metadata?.orbitalJoint !== originals[i].joint ||
          m.metallic !== originals[i].metallic ||
          m.roughness !== originals[i].roughness ||
          m.clipPlane ||
          s.parent !== parent ||
          !rigid(s) ||
          m.alpha !== 1 ||
          (!lamps && !m.albedoColor.equals(colors[i])) ||
          s.lightSources.length !== lights.length ||
          (!finish.emissiveTexture && !m.emissiveColor.equalsFloats(0, 0, 0))
        )
          return swap(false);
        for (let j = 0; j < lights.length; j++)
          if (lights[j] !== s.lightSources[j]) return swap(false);
      }
      paint.refresh();
      emission.refresh();
      move?.(reach);
      return swap(active || mesh.isReady(true));
    },
    dispose() {
      swap(false);
      for (const l of local) {
        const i = l.includedOnlyMeshes.indexOf(mesh);
        if (i >= 0) l.includedOnlyMeshes.splice(i, 1);
      }
      mesh.dispose();
      if (!keep) finish.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

/** Camera-only replacements. Original meshes retain their pick/lighting
 * identity. Disable a whole group when any source no longer matches. */
export function helmBatches(root: TransformNode, bank: TransformNode) {
  return batches(root, bank, false);
}

/** The outside of an own ship, among the views of it. */
export const flightBank = (root: TransformNode) =>
  root.getChildTransformNodes(
    false,
    (n) =>
      n.name.startsWith("authored-template:") && n.name.endsWith(":flight"),
  )[0];

/** Every gun on the outside of a ship has up to six meshes: what turns, what recoils, and
 * lamps of a few triangles. Drawn as one mesh for all solid parts and one for all lamps. */
export function turningBatches(bank: TransformNode) {
  return batches(bank, bank, true);
}

function batches(root: TransformNode, bank: TransformNode, near: boolean) {
  const scene = root.getScene(),
    caps = scene.getEngine().getCaps();
  if (!shipBatchesEnabled(scene) || !caps.textureFloat) return;
  const groups = new Map<string, Mesh[]>();
  for (const mesh of root.getChildMeshes()) {
    if (!(mesh instanceof Mesh) || turns(mesh) !== near) continue;
    const key = compatible(mesh, bank, near);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(mesh);
    groups.set(key, group);
  }
  const made = [...groups.values()]
    .filter(
      (group) =>
        group.length > 1 &&
        group.length <= caps.maxTextureSize &&
        group.reduce((n, m) => n + m.getTotalVertices(), 0) < 60000,
    )
    .map((group) => batch(group, near));
  return {
    update(enabled: boolean, reach = 0) {
      for (const b of made) b.update(enabled, reach);
    },
    dispose() {
      for (const b of made) b.dispose();
    },
  };
}
