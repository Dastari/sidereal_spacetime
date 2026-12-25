import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Constants } from "@babylonjs/core/Engines/constants";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "./mesh-roles";

/** One skill at work on a body (the `visible_ability_cues` row). */
export interface AbilityCueState {
  key: string;
  characterId: string;
  ability: string;
}
/** Every skill that others can see has its own ring at the feet, wider than the medkit's. */
export const CUE_RINGS: Readonly<
  Record<string, { color: string; diameterM: number }>
> = {
  brace: { color: "#38a8ff", diameterM: 1.3 },
  "slow-dose": { color: "#2ff0a4", diameterM: 1.45 },
  "jury-rig": { color: "#ff9a2e", diameterM: 1.6 },
  "map-swap": { color: "#b58cff", diameterM: 1.75 },
};
function glowMaterial(scene: Scene, name: string, color: string) {
  const material = new StandardMaterial(name, scene);
  material.disableLighting = true;
  material.backFaceCulling = false;
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = Color3.FromHexString(color).toLinearSpace();
  return material;
}

/** Shows everyone who sees the body which skill works on it, for as long as the server says so. */
export function createAbilityFx(
  scene: Scene,
  shipRoot: TransformNode,
  options: {
    bodyOf: (characterId: string) => { root: TransformNode } | undefined;
    reducedMotion: () => boolean;
    onMesh?: (mesh: AbstractMesh) => void;
  },
) {
  const live = new Map<string, { ring: Mesh; characterId: string }>(),
    materials = new Map<string, StandardMaterial>();
  const place = (entry: { ring: Mesh; characterId: string }) => {
    const root = options.bodyOf(entry.characterId)?.root,
      shown = !!root && !root.isDisposed() && root.isEnabled();
    entry.ring.setEnabled(shown);
    if (!shown) return;
    entry.ring.position.copyFrom(root.position);
    entry.ring.position.y += 0.06;
    entry.ring.scaling.setAll(
      options.reducedMotion()
        ? 1
        : 1 + 0.05 * Math.sin((performance.now() / 400) * Math.PI),
    );
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    for (const entry of live.values()) place(entry);
  });
  return {
    sync(cues: readonly AbilityCueState[]) {
      const current = new Set(cues.map((cue) => cue.key));
      for (const [key, { ring }] of live)
        if (!current.has(key)) {
          ring.dispose();
          live.delete(key);
        }
      for (const { key, ability, characterId } of cues) {
        const look = CUE_RINGS[ability];
        if (!look || live.has(key)) continue;
        let material = materials.get(ability);
        if (!material)
          materials.set(
            ability,
            (material = glowMaterial(scene, "ability-" + ability, look.color)),
          );
        const ring = CreateTorus(
          "ability-ring",
          { diameter: look.diameterM, thickness: 0.045, tessellation: 40 },
          scene,
        );
        ring.parent = shipRoot;
        ring.material = material;
        ring.isPickable = false;
        setMeshRole(ring, "effect");
        options.onMesh?.(ring);
        const entry = { ring, characterId };
        live.set(key, entry);
        place(entry);
      }
    },
    get count() {
      return live.size;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const { ring } of live.values()) ring.dispose();
      live.clear();
      for (const material of materials.values()) material.dispose();
    },
  };
}

/** A damaged part: its object id in the ship, and how well it still works, from 0 to 1. */
export interface FaultState {
  id: string;
  performance: number;
}
/** Fault Finder: damaged parts of the ship shine through walls, red when they are nearly gone. */
export function createFaultGlow(
  scene: Scene,
  shipRoot: TransformNode,
  boundsOf: (id: string) =>
    | {
        min: readonly number[];
        max: readonly number[];
      }
    | undefined,
  reducedMotion: () => boolean,
) {
  const live = new Map<string, { box: Mesh; severe: boolean }>(),
    materials = new Map<boolean, StandardMaterial>();
  const materialOf = (severe: boolean) => {
    let material = materials.get(severe);
    if (!material) {
      material = glowMaterial(
        scene,
        "fault-glow",
        severe ? "#ff3b30" : "#ffa21f",
      );
      material.alpha = 0.3;
      material.disableDepthWrite = true;
      // Drawn over the walls that stand in front of it.
      material.depthFunction = Constants.ALWAYS;
      materials.set(severe, material);
    }
    return material;
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!live.size) return;
    const alpha = reducedMotion()
      ? 0.3
      : 0.27 + 0.11 * Math.sin((performance.now() / 600) * Math.PI);
    for (const material of materials.values()) material.alpha = alpha;
  });
  return {
    sync(faults: readonly FaultState[]) {
      const current = new Map(
        faults.map((fault) => [fault.id, fault.performance <= 0.25]),
      );
      for (const [id, { box, severe }] of live)
        if (current.get(id) !== severe) {
          box.dispose();
          live.delete(id);
        }
      for (const [id, severe] of current) {
        const at = !live.has(id) && boundsOf(id);
        if (!at) continue;
        const box = CreateBox("fault-glow", { size: 1 }, scene),
          mid = (i: number) => (at.min[i]! + at.max[i]!) / 2,
          size = (i: number) => Math.max(0.1, at.max[i]! - at.min[i]!);
        box.position.set(mid(0), mid(1), mid(2));
        box.scaling.set(size(0), size(1), size(2));
        box.parent = shipRoot;
        box.material = materialOf(severe);
        box.isPickable = false;
        setMeshRole(box, "effect");
        live.set(id, { box, severe });
      }
    },
    get count() {
      return live.size;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const { box } of live.values()) box.dispose();
      live.clear();
      for (const material of materials.values()) material.dispose();
    },
  };
}
