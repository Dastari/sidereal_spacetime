import { setupCrewMaterials } from "./crew-material-setup";
import { scaleCrewEmission } from "./crew-recolor";
import { STUDY_EMISSIVE_SCALE } from "./crew-study-materials";
import { setPbrLightBudget, GAME_PBR_LIGHT_LIMIT } from "../pbr-light-budget";
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  CREW_EMISSIVE_INTENSITY,
  type createVoxelCrewVisual,
} from "./voxel-crew";
import {
  applyMoldedFinishToMeshes,
  moldedFinishEnabled,
} from "../molded-plastic";
import type { VisorEvent } from "./crew-visor";
import { createStudyCrewOutfit } from "./crew-study-outfit";

type VoxelCrew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;

/**
 * Prepare every crew material (body, head kit, armour, held items) for the game lights:
 * - finish: the shared molded-plastic family of each slot (cloth body suit, moulded armour and
 *   helmets, rubber grips, real metal only on metal slots; see molded-plastic.ts);
 * - scale study emission by 0.9/6 using its original exported strength;
 * - request the hardware-bounded crew light budget; game ordering protects key/fill/rim
 *   before local room lamps for both existing and late-loaded parts.
 * Idempotent.
 */
export const CREW_MAX_LIGHTS = GAME_PBR_LIGHT_LIMIT;
const tonedMaterials = new WeakMap<PBRMaterial, boolean>();
export function toneCrewEmissive(meshes: readonly AbstractMesh[]) {
  const finishOn = moldedFinishEnabled();
  const materials = new Set<PBRMaterial>();
  const pendingMeshes: AbstractMesh[] = [];
  for (const mesh of meshes) {
    const material = mesh.material;
    const list =
      material instanceof MultiMaterial ? material.subMaterials : [material];
    let needs = false;
    for (const m of list) {
      if (m instanceof PBRMaterial && tonedMaterials.get(m) !== finishOn) {
        materials.add(m);
        needs = true;
      }
    }
    if (needs) pendingMeshes.push(mesh);
  }
  if (!materials.size) return;
  setupCrewMaterials(materials, () => {
    applyMoldedFinishToMeshes(pendingMeshes);
    for (const m of materials) {
      if (m.metadata?.studyExportedEmissiveStrength !== undefined)
        scaleCrewEmission(m, STUDY_EMISSIVE_SCALE);
      else if (m.emissiveIntensity > CREW_EMISSIVE_INTENSITY)
        m.emissiveIntensity = CREW_EMISSIVE_INTENSITY;
      setPbrLightBudget(m, CREW_MAX_LIGHTS);
      tonedMaterials.set(m, finishOn);
    }
  });
}

/**
 * Keeps a crew's head, outfit and armour in step with the character's appearance and equipped
 * inventory. Each change loads only the parts that differ; stale async loads are discarded.
 */
export function createVoxelCrewOutfit(
  scene: Scene,
  crew: VoxelCrew,
  options: {
    onChange?: () => void;
    onFrame?: () => void;
    onVisor?: (event: VisorEvent) => void;
    /** Skip WebGPU prewarm and readiness probes for hidden temporary fitting rigs. */
    skipPrewarm?: boolean;
  } = {},
) {
  return createStudyCrewOutfit(scene, crew, options);
}
