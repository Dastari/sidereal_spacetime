import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";

/** Lamps that pulse get a new strength in every frame. Babylon reads it at each
 * draw, but its setter also walks through every mesh of the scene to have the
 * shader checked again, which the strength is no part of. */
export function markPulsing(material: PBRMaterial) {
  if (!material.metadata?.mutableMaterial)
    material.metadata = { ...material.metadata, mutableMaterial: true };
}

/** It rests for a while and may be drawn with fixed values again. */
export function markSteady(material: PBRMaterial) {
  material.metadata = { ...material.metadata, mutableMaterial: false };
}

export function setGlowStrength(material: PBRMaterial, strength: number) {
  if (material.emissiveIntensity === strength) return;
  // A frozen material is drawn with its old values until it is marked.
  if (material.isFrozen) {
    material.emissiveIntensity = strength;
    return;
  }
  // Not `blockDirtyMechanism`: its setter marks everything when it is let go.
  const raw = material as unknown as { _blockDirtyMechanism: boolean },
    before = raw._blockDirtyMechanism;
  raw._blockDirtyMechanism = true;
  material.emissiveIntensity = strength;
  raw._blockDirtyMechanism = before;
}
