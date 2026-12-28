/** A piece that is cut out of something drawn: it stays in the light and the glow of its source. */
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

interface GlowList {
  hasMesh(mesh: Mesh): boolean;
  addIncludedOnlyMesh(mesh: Mesh): void;
  removeIncludedOnlyMesh(mesh: Mesh): void;
}
/** Tells how to take it out of the lists again. */
export function litLike(part: Mesh, source: Mesh, glows = false) {
  const scene = part.getScene(),
    undo: (() => void)[] = [];
  part.receiveShadows = true;
  part.isPickable = false;
  part.layerMask = source.layerMask;
  // Drawn models are wound the other way than what is built here: seen from behind it would be dark.
  part.sideOrientation = source.sideOrientation;
  for (const light of scene.lights)
    for (const field of ["includedOnlyMeshes", "excludedMeshes"] as const)
      if (light[field].includes(source)) {
        // Not through the setter, which looks through every mesh of the scene.
        Array.prototype.push.call(light[field], part);
        undo.push(() => {
          const at = light[field].indexOf(part);
          if (at >= 0) Array.prototype.splice.call(light[field], at, 1);
        });
      }
  part._resyncLightSources();
  if (glows)
    for (const layer of scene.effectLayers ?? []) {
      const list = layer as unknown as GlowList;
      if (!("addIncludedOnlyMesh" in layer) || !list.hasMesh(source)) continue;
      list.addIncludedOnlyMesh(part);
      undo.push(() => list.removeIncludedOnlyMesh(part));
    }
  return () => {
    for (const back of undo) back();
  };
}
