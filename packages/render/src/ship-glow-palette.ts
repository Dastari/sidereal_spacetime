import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

/** One texel for each rigid emitter, addressed at its centre by every vertex
 * of that emitter. Store the profile's actual mask output, including HDR.
 * Moving parts, alpha-tested and textured emitters keep their own draws. */
export function glowPalette(layer: GlowLayer, sources: readonly Mesh[]) {
  const data = new Float32Array(sources.length * 4);
  const color = new Color4();
  function sample() {
    let changed = false;
    for (let i = 0; i < sources.length; i++) {
      const m = sources[i];
      color.set(0, 0, 0, 1);
      if (!m.isDisposed() && m.material && m.subMeshes?.length)
        layer.customEmissiveColorSelector?.(
          m,
          m.subMeshes[0],
          m.material,
          color,
        );
      const offset = i * 4;
      if (
        data[offset] !== Math.fround(color.r) ||
        data[offset + 1] !== Math.fround(color.g) ||
        data[offset + 2] !== Math.fround(color.b) ||
        data[offset + 3] !== Math.fround(color.a)
      ) {
        color.toArray(data, offset);
        changed = true;
      }
    }
    return changed;
  }
  sample();
  const texture = RawTexture.CreateRGBATexture(
    data,
    sources.length,
    1,
    sources[0].getScene(),
    false,
    false,
    Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    Constants.TEXTURETYPE_FLOAT,
  );
  texture.gammaSpace = true;
  const observer = layer.mainTexture.onBeforeRenderObservable.add(() => {
    if (sample()) texture.update(data);
  });
  return {
    texture,
    dispose() {
      layer.mainTexture.onBeforeRenderObservable.remove(observer);
      texture.dispose();
    },
  };
}
