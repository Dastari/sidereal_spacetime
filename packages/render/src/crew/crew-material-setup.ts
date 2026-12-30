import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";

/**
 * Babylon walks every submesh in the scene on each PBR setter. Until the
 * first isReadyForSubMesh builds the uniform layout there are no compiled
 * defines to invalidate. As in pbr-light-budget, leave prepared materials
 * alone and restore the field directly (the public setter itself scans).
 * Only for synchronous property writes, never mesh readiness or rendering.
 */
export function setupCrewMaterials(
  materials: Iterable<Material>,
  setup: () => void,
) {
  const blocked = [];
  try {
    for (const material of materials) {
      if (!(material instanceof PBRMaterial) || material.isFrozen) continue;
      const raw = material as unknown as {
        _blockDirtyMechanism: boolean;
        _uniformBufferLayoutBuilt: boolean;
        _activeEffect?: unknown;
      };
      if (
        raw._blockDirtyMechanism === false &&
        raw._uniformBufferLayoutBuilt === false &&
        !raw._activeEffect
      ) {
        blocked.push(raw);
        raw._blockDirtyMechanism = true;
      }
    }
    setup();
  } finally {
    for (const raw of blocked) raw._blockDirtyMechanism = false;
  }
}
