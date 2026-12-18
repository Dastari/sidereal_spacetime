import { copyCabinBounce } from "./prefab-ship/orbital-bounce";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Light } from "@babylonjs/core/Lights/light";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { isCabinVisual } from "./cabin-visibility";
import { protectPbrLight } from "./pbr-light-budget";

// Babylon cameras use the low 28 bits. Do not change camera visibility or
// allocate a second shadow map for a roof only hidden by the cutaway.
const COVERED = 0x10000000;
export function cabinReceiver(m: AbstractMesh) {
  return (
    !!m.metadata?.sheltered ||
    isCabinVisual(m) ||
    ["floor", "wall", "cargo"].includes(m.metadata?.role) ||
    m.name.startsWith("prefab-doors:") ||
    m.name.includes(":batch:deck|")
  );
}

export function cabinLighting(scene: Scene, exterior: readonly Light[]) {
  const fill = new HemisphericLight("cabin-ceiling", Vector3.Up(), scene);
  fill.includeOnlyWithLayerMask = COVERED;
  fill.intensity = 1.48;
  fill.diffuse = new Color3(0.86, 0.91, 1);
  fill.specular = Color3.Black();
  fill.groundColor = new Color3(0.23, 0.26, 0.33);
  protectPbrLight(fill, 0);
  for (const light of exterior) light.excludeWithLayerMask |= COVERED;
  let deck: AbstractMesh[] = [],
    crew: AbstractMesh[] = [];
  const covered = new Set<AbstractMesh>();
  // Trim, emissive inserts and door paints can also belong to a different
  // vessel. Split only shared receivers, once per deck load. Equipment still
  // drives the source colours and power, even while its cabin copy is frozen.
  const copies = new Map<PBRMaterial, PBRMaterial>();
  const originals = new Map<AbstractMesh, PBRMaterial>();
  function separate(receivers: Set<AbstractMesh>) {
    const outside = new Set(
      scene.meshes.filter((m) => !receivers.has(m)).map((m) => m.material),
    );
    for (const mesh of receivers) {
      if (mesh instanceof InstancedMesh) continue;
      const source = mesh.material;
      if (
        !(source instanceof PBRMaterial) ||
        originals.has(mesh) ||
        !outside.has(source)
      )
        continue;
      let copy = copies.get(source);
      if (!copy) {
        copy = source.clone(source.name);
        copy.albedoColor = source.albedoColor;
        copy.emissiveColor = source.emissiveColor;
        copies.set(source, copy);
      }
      copyCabinBounce(mesh, source, copy);
      originals.set(mesh, source);
      mesh.material = copy;
    }
  }
  function release() {
    for (const [mesh, source] of originals)
      if (!mesh.isDisposed() && mesh.material === copies.get(source))
        mesh.material = source;
    originals.clear();
    for (const [source, copy] of copies) {
      const shared = source.getActiveTextures();
      for (const texture of copy.getActiveTextures())
        if (!shared.includes(texture) && texture !== scene.environmentTexture)
          texture.dispose();
      copy.dispose(false, false);
    }
    copies.clear();
  }
  scene.onBeforeRenderObservable.add(() => {
    if (!visible) return;
    for (const [source, copy] of copies) {
      if (
        copy.emissiveIntensity !== source.emissiveIntensity ||
        copy.alpha !== source.alpha
      ) {
        if (copy.isFrozen) copy.unfreeze();
        copy.emissiveIntensity = source.emissiveIntensity;
        copy.alpha = source.alpha;
      }
    }
  });
  const finish = new Map<PBRMaterial, { environment: number; coat: boolean }>();
  let visible = false,
    dirty = true;
  function update(next: boolean) {
    if (!dirty && next === visible) return;
    dirty = false;
    visible = next;
    const receivers = new Set(
      next
        ? [...deck, ...crew].filter((m) => !m.isDisposed() && m.layerMask !== 0)
        : [],
    );
    // Hardware instances draw with their source material and light list.
    for (const m of receivers)
      if (m instanceof InstancedMesh) receivers.add(m.sourceMesh);
    if (next) separate(receivers);
    const materials = new Set<PBRMaterial>();
    for (const m of receivers) {
      if (!covered.has(m)) {
        m.layerMask |= COVERED;
        m._resyncLightSources();
        covered.add(m);
      }
      if (m.material instanceof PBRMaterial) materials.add(m.material);
    }
    for (const m of covered)
      if (!receivers.has(m)) {
        if (!m.isDisposed()) {
          m.layerMask &= ~COVERED;
          m._resyncLightSources();
        }
        covered.delete(m);
      }
    for (const [m, base] of finish)
      if (!materials.has(m)) {
        if (scene.materials.includes(m)) {
          if (m.isFrozen) m.unfreeze();
          m.environmentIntensity = base.environment;
          m.clearCoat.isEnabled = base.coat;
        }
        finish.delete(m);
      }
    for (const m of materials) {
      if (
        !finish.has(m) ||
        m.environmentIntensity !== 0 ||
        m.clearCoat.isEnabled
      )
        finish.set(m, {
          environment: m.environmentIntensity,
          coat: m.clearCoat.isEnabled,
        });
      if (m.isFrozen) m.unfreeze();
      m.environmentIntensity = 0;
      // The studio clear-coat pass blacks out covered PBR surfaces on
      // both backends. Keep the underlying polymer and its local highlights.
      m.clearCoat.isEnabled = false;
    }
  }
  return {
    structure(meshes: AbstractMesh[]) {
      release();
      deck = meshes.filter(cabinReceiver);
      dirty = true;
    },
    actors(meshes: AbstractMesh[]) {
      crew = meshes;
      dirty = true;
    },
    refresh() {
      // F3 just reapplied the preferred finish, including an explicit OFF.
      for (const m of finish.keys())
        if (m.metadata?.moldedFinish) finish.delete(m);
      dirty = true;
    },
    update,
  };
}
