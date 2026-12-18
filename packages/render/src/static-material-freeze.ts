import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { Material } from "@babylonjs/core/Materials/material";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Light } from "@babylonjs/core/Lights/light";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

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
  return (
    (staticRoles.has(mesh.metadata?.role) ||
      (mesh.metadata?.role === "proxy" &&
        mesh.metadata.staticMaterial === true)) &&
    !mesh.skeleton &&
    !mesh.morphTargetManager &&
    !mesh.bakedVertexAnimationManager &&
    !mesh.animations.length &&
    !mesh.metadata?.mutableMaterial
  );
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

function hasAnimatedTexture(
  material: StandardMaterial | PBRBaseMaterial,
): boolean {
  const textures = material.getActiveTextures();
  for (let i = 0; i < textures.length; i++) {
    const texture = textures[i];
    if (
      texture.animations.length > 0 ||
      texture.getClassName() === "VideoTexture"
    )
      return true;
  }
  return false;
}

/** Freeze only fully compiled static material uses. A material shared with any
 * animated, switchable or unclassified use remains live. Geometry is untouched. */
export function createStaticMaterialFreeze(
  scene: Scene,
  skipUndrawn: () => boolean = () => true,
  materialUses: () => readonly AbstractMesh[] = () => scene.meshes,
) {
  const entries = new Map<
    Material,
    {
      epoch: number;
      eligible: boolean;
      ready: boolean;
      used: boolean;
      dirty: boolean;
      owned: boolean;
      bindings: Set<SubMesh>;
      hasLights: boolean;
      hasFrameLights: boolean;
      lights: Light[];
    }
  >();
  let epoch = 0,
    disposed = false;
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
    for (const [material, entry] of entries) {
      if (entry.owned) {
        material.unfreeze();
        entry.owned = false;
      }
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
    const uses = materialUses();
    for (let m = 0; m < uses.length; m++) {
      const mesh = uses[m];
      const eligible = isStaticMaterialUse(mesh);
      const visible = mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0;
      // Static hidden banks have no binding to prepare. Keep exceptional hidden
      // uses in the veto scan: their animation can mutate a shared material.
      if (eligible && !visible && skipUndrawn()) continue;
      const subMeshes = mesh.subMeshes;
      if (!subMeshes || !subMeshes.length) continue;
      const isInstance = mesh instanceof InstancedMesh;
      for (let s = 0; s < subMeshes.length; s++) {
        const sub = subMeshes[s];
        const material = sub.getMaterial();
        if (!material) continue;
        let entry = entries.get(material);
        if (!entry) {
          entry = {
            epoch: 0,
            eligible: true,
            ready: true,
            used: false,
            dirty: false,
            owned: false,
            bindings: new Set(),
            hasLights: false,
            hasFrameLights: false,
            lights: [],
          };
          entries.set(material, entry);
        }
        if (entry.epoch !== epoch) {
          entry.epoch = epoch;
          entry.ready = false;
          entry.used = false;
          entry.dirty = false;
          entry.bindings.clear();
          entry.hasFrameLights = false;
          entry.eligible =
            !!eligible &&
            (material instanceof StandardMaterial ||
              material instanceof PBRBaseMaterial) &&
            !material.animations?.length &&
            !material.metadata?.mutableMaterial &&
            ((entry.owned && material.isFrozen) ||
              !hasAnimatedTexture(material));
        }
        entry.eligible &&= !!eligible;
        const binding = isInstance
          ? (mesh.sourceMesh.subMeshes[sub._id] ?? sub)
          : sub;
        if (isInstance) entry.bindings.add(binding);
        if (visible) {
          const lit = material as Material & {
            maxSimultaneousLights?: number;
            disableLighting?: boolean;
          };
          const currentLights = mesh.lightSources;
          const count =
            lightsEnabled && !lit.disableLighting
              ? effectiveLightCount(
                  currentLights.length,
                  lit.maxSimultaneousLights,
                )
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
                material.unfreeze();
                entry.owned = false;
              }
              entry.lights.length = count;
              for (let i = 0; i < count; i++)
                entry.lights[i] = currentLights[i];
              entry.hasLights = true;
            }
          } else if (!samePrefix(entry.lights, currentLights, count)) {
            entry.eligible = false;
          }
          entry.used = true;
          // A new/off-screen copy has no ready draw wrapper yet. Babylon still
          // compiles that first use while the shared material is frozen.
          entry.ready ||= !!binding.effect?.isReady();
          const wrappers = binding._drawWrappers;
          for (let w = 0; w < wrappers.length; w++) {
            const wrapper = wrappers[w];
            if (wrapper?.defines && typeof wrapper.defines !== "string")
              entry.dirty ||= wrapper.defines.isDirty;
          }
        }
      }
    }
    for (const [material, entry] of entries) {
      if (entry.owned && !material.isFrozen) entry.owned = false;
      if (
        entry.owned &&
        (entry.epoch !== epoch ||
          !entry.eligible ||
          !entry.ready ||
          entry.dirty)
      ) {
        material.unfreeze();
        entry.owned = false;
      }
      if (entry.epoch !== epoch) {
        entry.lights.length = 0;
        entries.delete(material);
      }
    }
  });
  const after = scene.onAfterRenderObservable.add(() => {
    for (const [material, entry] of entries)
      if (
        entry.eligible &&
        entry.used &&
        entry.ready &&
        !entry.owned &&
        !material.isFrozen
      ) {
        // Dirty uses need one normal frame to rebuild their shader state first.
        if (entry.dirty) continue;
        material.freeze();
        entry.owned = true;
      }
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
      for (const entry of entries.values()) entry.lights.length = 0;
      entries.clear();
      if (owners.get(scene) === owner) owners.delete(scene);
    },
  };
}
