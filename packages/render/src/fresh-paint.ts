/**
 * (#3028) Each setting of a paint makes Babylon look through every part of every mesh for draws that have to be prepared
 * again. A paint nothing was ever drawn with has none, but whoever builds a new crew member, door or screen sets a
 * dozen of them, and in a station that was a search of two thousand meshes for each.
 */
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";

type Dirt = (defines: MaterialDefines) => void;
interface Paint {
  _drawCacheVersion: number;
  _uniformBufferLayoutBuilt: boolean;
  _markAllSubMeshesAsDirty(what: Dirt): void;
}
const done = new WeakSet<object>();

function skip(prototype: object, none: (paint: Paint) => boolean) {
  if (done.has(prototype)) return;
  done.add(prototype);
  const paint = prototype as Paint,
    search = paint._markAllSubMeshesAsDirty;
  // Another version of Babylon may do it in another way.
  if (typeof search !== "function") return;
  paint._markAllSubMeshesAsDirty = function (this: Paint, what) {
    if (none(this)) this._drawCacheVersion++;
    else search.call(this, what);
  };
}

/** For all scenes of the page. */
export function skipSearchForFreshPaint() {
  // Both build the layout of their numbers as the very first thing when a part asks whether it can be drawn, and
  // Babylon forgets all draws of a paint before it takes a layout back.
  const fresh = (paint: Paint) => paint._uniformBufferLayoutBuilt === false;
  skip(PBRBaseMaterial.prototype, fresh);
  skip(StandardMaterial.prototype, fresh);
  // Its switches are a text, which never gets old.
  skip(ShaderMaterial.prototype, () => true);
}
