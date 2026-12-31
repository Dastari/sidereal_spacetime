import { Material } from "@babylonjs/core/Materials/material";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";

type Mark = (this: Internals, change: (defines: unknown) => void) => void;
type Internals = Material & {
  _uniformBufferLayoutBuilt?: boolean;
  _activeEffect?: unknown;
  _drawCacheVersion: number;
};
let stock: Mark | undefined;

/**
 * Setting a property of a material makes Babylon look through every part of every mesh in the scene
 * for shaders to check again. A new material gets five to twenty properties before anything wears
 * it, so a room with new screens and doors walked a whole station hundreds of times for nothing.
 *
 * PBR and standard materials build their buffer layout on the first check for a mesh, before any
 * mesh keeps shader settings for them; a plugin that asks for a new layout clears those settings.
 * Without a layout there is nothing to mark.
 *
 * Shader materials, like those of the station screens, are never marked at all: they put their
 * settings together anew at each check and leave them as plain text. Other kinds keep the full walk.
 */
export function quietFreshMaterials() {
  if (stock) return;
  const proto = Material.prototype as unknown as {
    _markAllSubMeshesAsDirty: Mark;
  };
  const walk = (stock = proto._markAllSubMeshesAsDirty);
  proto._markAllSubMeshesAsDirty = function (change) {
    if (
      this instanceof ShaderMaterial ||
      (this._uniformBufferLayoutBuilt === false &&
        !this._activeEffect &&
        (this instanceof PBRBaseMaterial || this instanceof StandardMaterial))
    )
      this._drawCacheVersion++;
    else walk.call(this, change);
  };
}
