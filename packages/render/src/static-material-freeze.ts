import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { Material } from "@babylonjs/core/Materials/material";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Light } from "@babylonjs/core/Lights/light";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { MaterialUseScan } from "./draw-mesh-candidates";

const staticRoles = new Set([
  "hull",
  "roof",
  "floor",
  "wall",
  "cargo",
  "equipment",
  "remote",
]);
export function isStaticMaterialUse(mesh: AbstractMesh) {
  const meta = mesh.metadata;
  if (!meta || meta.mutableMaterial) return false;
  const role = meta.role;
  return (
    (staticRoles.has(role) ||
      (role === "proxy" && meta.staticMaterial === true)) &&
    !mesh.skeleton &&
    !mesh.morphTargetManager &&
    !mesh.bakedVertexAnimationManager &&
    !mesh.animations.length
  );
}
/** `metadata.rests` on a material: its values never change once it is made, so
 * it may rest whatever it is laid on. Not for paint with a clock of its own. */
export function restsAlways(material: Material | null | undefined) {
  return material?.metadata?.rests === true;
}
const owners = new WeakMap<Scene, { invalidate(): void }>();
/** Call before a control changes material plugins or authored material state. */
export function invalidateStaticMaterials(scene: Scene) {
  owners.get(scene)?.invalidate();
}

function samePrefix(
  saved: readonly Light[],
  current: readonly Light[],
  count: number,
): boolean {
  if (saved.length !== count) return false;
  for (let i = 0; i < count; i++) if (saved[i] !== current[i]) return false;
  return true;
}

function effectiveLightCount(length: number, cap: number | undefined): number {
  const end = cap ?? 4;
  if (end >= length) return length;
  if (end > 0) return Math.trunc(end);
  if (end < 0) return Math.max(0, length + Math.trunc(end));
  return 0;
}

const stockStdTextures = StandardMaterial.prototype.getActiveTextures;
const stockPbrTextures = PBRBaseMaterial.prototype.getActiveTextures;

/** Babylon's stock freeze and unfreeze each call markDirty(false), which walks
 * every submesh of the scene. Do the same pass once for the whole group. Check
 * the actual material and context of each render pass, including hidden uses. */
function setFrozen(scene: Scene, changes: Set<Material>, frozen: boolean) {
  if (!changes.size) return;
  const method = frozen ? "freeze" : "unfreeze";
  for (const material of changes) {
    if (
      changes.size === 1 ||
      material[method] !== Material.prototype[method] ||
      material.markDirty !== Material.prototype.markDirty ||
      material.getScene() !== scene
    ) {
      changes.delete(material);
      material[method]();
    }
  }
  if (!changes.size) return;
  for (const mesh of scene.meshes) {
    if (!mesh.subMeshes) continue;
    for (const sub of mesh.subMeshes) {
      const wrappers = sub._drawWrappers;
      for (let pass = 0; pass < wrappers.length; pass++) {
        const wrapper = wrappers[pass];
        if (!wrapper) continue;
        const material = sub.getMaterial(true, pass);
        if (
          material &&
          changes.has(material) &&
          material._materialContext === wrapper.materialContext
        ) {
          wrapper._wasPreviouslyReady = false;
          wrapper._wasPreviouslyUsingInstances = null;
          wrapper._forceRebindOnNextCall = false;
        }
      }
    }
  }
  for (const material of changes) material.checkReadyOnlyOnce = frozen;
  changes.clear();
}
function isAnimatedTex(tex: unknown): boolean {
  if (!tex || typeof tex !== "object") return false;
  const t = tex as { animations?: unknown[]; getClassName?: () => string };
  return (
    (Array.isArray(t.animations) && t.animations.length > 0) ||
    t.getClassName?.() === "VideoTexture"
  );
}
function hasAnimatedTexture(
  material: StandardMaterial | PBRBaseMaterial,
): boolean {
  if (
    material instanceof PBRBaseMaterial &&
    material.getActiveTextures === stockPbrTextures
  ) {
    const p = material as PBRBaseMaterial & Record<string, unknown>;
    return (
      isAnimatedTex(p._albedoTexture) ||
      isAnimatedTex(p._ambientTexture) ||
      isAnimatedTex(p._opacityTexture) ||
      isAnimatedTex(p._reflectionTexture) ||
      isAnimatedTex(p._emissiveTexture) ||
      isAnimatedTex(p._reflectivityTexture) ||
      isAnimatedTex(p._metallicTexture) ||
      isAnimatedTex(p._microSurfaceTexture) ||
      isAnimatedTex(p._bumpTexture) ||
      isAnimatedTex(p._lightmapTexture) ||
      isAnimatedTex(p._refractionTexture)
    );
  }
  if (
    material instanceof StandardMaterial &&
    material.getActiveTextures === stockStdTextures
  ) {
    return (
      isAnimatedTex(material.diffuseTexture) ||
      isAnimatedTex(material.ambientTexture) ||
      isAnimatedTex(material.opacityTexture) ||
      isAnimatedTex(material.reflectionTexture) ||
      isAnimatedTex(material.emissiveTexture) ||
      isAnimatedTex(material.specularTexture) ||
      isAnimatedTex(material.bumpTexture) ||
      isAnimatedTex(material.lightmapTexture) ||
      isAnimatedTex(material.refractionTexture)
    );
  }
  const textures = material.getActiveTextures();
  for (let i = 0; i < textures.length; i++) {
    if (isAnimatedTex(textures[i])) return true;
  }
  return false;
}

const HIDDEN_EVERY = 8;

/** Freeze only fully compiled static material uses. A material shared with any
 * animated, switchable or unclassified use remains live. Geometry is untouched. */
export function createStaticMaterialFreeze(
  scene: Scene,
  skipUndrawn: () => boolean = () => true,
  materialUses: () => readonly AbstractMesh[] = () => scene.meshes,
  materialUseScan?: (hidden: boolean) => MaterialUseScan | undefined,
) {
  type FreezeEntry = {
    material: Material;
    supported: boolean;
    epoch: number;
    eligible: boolean;
    ready: boolean;
    used: boolean;
    dirty: boolean;
    owned: boolean;
    disableLighting: boolean;
    maxLights: number | undefined;
    bindings: Set<SubMesh>;
    hasLights: boolean;
    hasFrameLights: boolean;
    lights: Light[];
  };
  const entries = new Map<Material, FreezeEntry>();
  const entryList: FreezeEntry[] = [];
  const parentEnabled = new Map<unknown, boolean>();
  let epoch = 0,
    disposed = false;
  const pendingFreeze: FreezeEntry[] = [];
  /** Materials that a hidden, live use keeps from freezing. Such uses are many and hardly ever change, so
   * they are looked at in every eighth frame and when the scene has another number of meshes. A use in
   * view is asked in every frame. */
  const vetoed = new Set<Material>();
  let meshesThen = -1;
  const changes = new Set<Material>();
  /** Passes of a use that still wait for their shader state, and the picture that last found them so. */
  const waiting = new WeakMap<DrawWrapper, number>();
  let sceneValuesInit = false;
  let prevLightsEnabled = false;
  let prevShadowsEnabled = false;
  let prevTexturesEnabled = false;
  let prevEnvIntensity = NaN;
  let prevEnvTexture: unknown = undefined;
  let prevAmbientR = NaN;
  let prevAmbientG = NaN;
  let prevAmbientB = NaN;
  const invalidate = () => {
    for (const entry of entryList) {
      if (entry.owned) {
        changes.add(entry.material);
        entry.owned = false;
      }
    }
    setFrozen(scene, changes, false);
    for (const entry of entryList) {
      // AssetContainer prototypes can be outside scene.meshes. Babylon's global
      // material dirty scan then visits instances, but their effects live here.
      for (const binding of entry.bindings)
        for (const wrapper of binding._drawWrappers)
          if (wrapper) {
            if (wrapper.defines && typeof wrapper.defines !== "string")
              wrapper.defines.markAllAsDirty();
            wrapper._wasPreviouslyReady = false;
            wrapper._forceRebindOnNextCall = true;
          }
    }
  };
  const before = scene.onBeforeRenderObservable.add(() => {
    epoch++;
    const lightsEnabled = scene.lightsEnabled;
    const shadowsEnabled = scene.shadowsEnabled;
    const texturesEnabled = scene.texturesEnabled;
    const envIntensity = scene.environmentIntensity;
    const envTexture = scene.environmentTexture;
    const ambientR = scene.ambientColor.r;
    const ambientG = scene.ambientColor.g;
    const ambientB = scene.ambientColor.b;
    if (
      !sceneValuesInit ||
      !Object.is(lightsEnabled, prevLightsEnabled) ||
      !Object.is(shadowsEnabled, prevShadowsEnabled) ||
      !Object.is(texturesEnabled, prevTexturesEnabled) ||
      !Object.is(envIntensity, prevEnvIntensity) ||
      !Object.is(envTexture, prevEnvTexture) ||
      !Object.is(ambientR, prevAmbientR) ||
      !Object.is(ambientG, prevAmbientG) ||
      !Object.is(ambientB, prevAmbientB)
    ) {
      invalidate();
      sceneValuesInit = true;
      prevLightsEnabled = lightsEnabled;
      prevShadowsEnabled = shadowsEnabled;
      prevTexturesEnabled = texturesEnabled;
      prevEnvIntensity = envIntensity;
      prevEnvTexture = envTexture;
      prevAmbientR = ambientR;
      prevAmbientG = ambientG;
      prevAmbientB = ambientB;
    }
    const hiddenToo =
      epoch % HIDDEN_EVERY === 1 || meshesThen !== scene.meshes.length;
    meshesThen = scene.meshes.length;
    const scan = materialUseScan?.(hiddenToo);
    if (hiddenToo) vetoed.clear();
    const uses = scan ? scan.meshes : materialUses();
    const useCount = scan ? scan.length : uses.length;
    const skipHidden = skipUndrawn();
    if (!scan && parentEnabled.size > 0) parentEnabled.clear();
    let lastParent: unknown = null;
    let lastParentEnabled = true;
    for (let m = 0; m < useCount; m++) {
      const mesh = uses[m];
      let eligible: boolean;
      let visible: boolean;
      if (scan) {
        eligible = scan.eligible[m];
        visible = scan.visible[m];
      } else {
        eligible = isStaticMaterialUse(mesh);
        visible = false;
        if (mesh.isVisible && mesh.visibility > 0 && mesh.isEnabled(false)) {
          const parent = mesh.parent;
          if (!parent) {
            visible = true;
          } else if (parent === lastParent) {
            visible = lastParentEnabled;
          } else {
            let cached = parentEnabled.get(parent);
            if (cached === undefined) {
              cached = parent.isEnabled();
              parentEnabled.set(parent, cached);
            }
            lastParent = parent;
            lastParentEnabled = cached;
            visible = cached;
          }
        }
      }
      // Static hidden banks have no binding to prepare. Keep exceptional hidden
      // uses in the veto scan: their animation can mutate a shared material.
      if (eligible && !visible && skipHidden) continue;
      const subMeshes = mesh.subMeshes;
      if (!subMeshes || !subMeshes.length) continue;
      if (scan && !visible) {
        for (let s = 0; s < subMeshes.length; s++) {
          const material = subMeshes[s].getMaterial();
          if (material && !restsAlways(material)) vetoed.add(material);
        }
        continue;
      }
      const isInstance =
        mesh.constructor !== Mesh && mesh instanceof InstancedMesh;
      for (let s = 0; s < subMeshes.length; s++) {
        const sub = subMeshes[s];
        const material = sub.getMaterial();
        if (!material) continue;
        const still = eligible || restsAlways(material);
        let entry = entries.get(material);
        if (!entry) {
          entry = {
            material,
            supported:
              material instanceof StandardMaterial ||
              material instanceof PBRBaseMaterial,
            epoch: 0,
            eligible: true,
            ready: true,
            used: false,
            dirty: false,
            owned: false,
            disableLighting: false,
            maxLights: undefined,
            bindings: new Set(),
            hasLights: false,
            hasFrameLights: false,
            lights: [],
          };
          entries.set(material, entry);
          entryList.push(entry);
        }
        if (entry.epoch !== epoch) {
          entry.epoch = epoch;
          entry.ready = false;
          entry.used = false;
          entry.dirty = false;
          if (entry.bindings.size > 0) entry.bindings.clear();
          entry.hasFrameLights = false;
          let elig =
            still &&
            entry.supported &&
            !material.animations?.length &&
            !material.metadata?.mutableMaterial;
          if (elig && !(entry.owned && material.isFrozen)) {
            elig = !hasAnimatedTexture(
              material as StandardMaterial | PBRBaseMaterial,
            );
          }
          entry.eligible = elig;
          if (elig) {
            const lit = material as Material & {
              maxSimultaneousLights?: number;
              disableLighting?: boolean;
            };
            entry.disableLighting = !!lit.disableLighting;
            entry.maxLights = entry.disableLighting
              ? 0
              : lit.maxSimultaneousLights;
          }
        } else if (!still) {
          entry.eligible = false;
        }
        const binding = isInstance
          ? (mesh.sourceMesh.subMeshes[sub._id] ?? sub)
          : sub;
        if (isInstance) entry.bindings.add(binding);
        if (!entry.eligible) continue;
        if (visible) {
          const currentLights = mesh.lightSources;
          const count =
            lightsEnabled && !entry.disableLighting
              ? effectiveLightCount(currentLights.length, entry.maxLights)
              : 0;
          if (!entry.hasFrameLights) {
            entry.hasFrameLights = true;
            // WebGL can skip binding frozen material uniforms on an adjacent
            // draw with the same effect. Never carry a previous receiver's UBO.
            if (
              !entry.hasLights ||
              !samePrefix(entry.lights, currentLights, count)
            ) {
              if (entry.owned && entry.hasLights) {
                changes.add(material);
                entry.owned = false;
              }
              entry.lights.length = count;
              for (let i = 0; i < count; i++)
                entry.lights[i] = currentLights[i];
              entry.hasLights = true;
            }
          } else if (!samePrefix(entry.lights, currentLights, count)) {
            entry.eligible = false;
            continue;
          }
          entry.used = true;
          // A new/off-screen copy has no ready draw wrapper yet. Babylon still
          // compiles that first use while the shared material is frozen.
          if (!entry.ready) entry.ready = !!binding.effect?.isReady();
          const wrappers = binding._drawWrappers;
          for (let w = 0; w < wrappers.length; w++) {
            const wrapper = wrappers[w];
            if (
              !wrapper?.defines ||
              typeof wrapper.defines === "string" ||
              !wrapper.defines.isDirty
            )
              continue;
            const found = waiting.get(wrapper);
            // Instances share the passes of their owner.
            if (found === epoch) continue;
            waiting.set(wrapper, epoch);
            // One picture with the paint awake puts every drawn use right. Who
            // still waits was not in it: a door outside the picture. It must
            // not keep all others awake, and does its own work when it is drawn.
            if (found === epoch - 1) {
              wrapper._wasPreviouslyReady = false;
              wrapper._forceRebindOnNextCall = true;
            } else entry.dirty = true;
          }
        }
      }
    }
    pendingFreeze.length = 0;
    let write = 0;
    for (let i = 0; i < entryList.length; i++) {
      const entry = entryList[i];
      const material = entry.material;
      if (vetoed.has(material)) entry.eligible = false;
      if (entry.owned && !material.isFrozen) entry.owned = false;
      if (
        entry.owned &&
        (entry.epoch !== epoch ||
          !entry.eligible ||
          !entry.ready ||
          entry.dirty)
      ) {
        changes.add(material);
        entry.owned = false;
      }
      if (entry.epoch !== epoch) {
        entry.lights.length = 0;
        entries.delete(material);
      } else {
        entryList[write++] = entry;
        if (
          entry.eligible &&
          entry.used &&
          entry.ready &&
          !entry.owned &&
          (!material.isFrozen || changes.has(material)) &&
          !entry.dirty
        ) {
          pendingFreeze.push(entry);
        }
      }
    }
    entryList.length = write;
    setFrozen(scene, changes, false);
  });
  const after = scene.onAfterRenderObservable.add(() => {
    for (let i = 0; i < pendingFreeze.length; i++) {
      const entry = pendingFreeze[i];
      const material = entry.material;
      if (
        entry.eligible &&
        entry.used &&
        entry.ready &&
        !entry.owned &&
        !material.isFrozen &&
        // Dirty uses need one normal frame to rebuild their shader state first.
        !entry.dirty
      ) {
        changes.add(material);
        entry.owned = true;
      }
    }
    setFrozen(scene, changes, true);
    pendingFreeze.length = 0;
  });
  const owner = { invalidate };
  owners.set(scene, owner);
  return {
    prepare() {
      scene.onBeforeRenderObservable.makeObserverBottomPriority(before);
    },
    invalidate,
    dispose() {
      if (disposed) return;
      disposed = true;
      invalidate();
      scene.onBeforeRenderObservable.remove(before);
      scene.onAfterRenderObservable.remove(after);
      for (let i = 0; i < entryList.length; i++) entryList[i].lights.length = 0;
      entryList.length = 0;
      entries.clear();
      parentEnabled.clear();
      if (owners.get(scene) === owner) owners.delete(scene);
    },
  };
}
