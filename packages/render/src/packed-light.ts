/**
 * Baked light in four bytes for each point: a colour from 0 to 1 and, in the
 * fourth byte, how bright it is as a power of two. Plain bytes cannot hold it,
 * as a lamp makes its wall twelve times as bright as white. The strongest part
 * of a colour is right to a quarter of a hundredth, from 0.001 to 60. A fourth
 * byte of 255 is a plain colour, so meshes of both kinds share a material.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";

const NAME = "PackedLight",
  /** Steps of the fourth byte in one doubling. */
  STEPS = 16,
  /** Doublings below 1 at which the fourth byte starts. */
  LOW = 10,
  MOST = 254,
  /** So that light that was packed before gets the same bytes again. */
  ROUND = 1e-4;

const scaleOf = (step: number) => 2 ** (step / STEPS - LOW);

/** Four numbers a point in, four bytes out. The fourth number is not kept. */
export function packLight(colors: ArrayLike<number>) {
  const out = new Uint8Array(colors.length);
  for (let i = 0; i < colors.length; i += 4)
    packLightAt(out, i, colors[i]!, colors[i + 1]!, colors[i + 2]!);
  return out;
}

/** The same conversion for one corner during incremental geometry packing. */
export function packLightAt(
  out: Uint8Array,
  i: number,
  r: number,
  g: number,
  b: number,
) {
  const most = Math.max(r, g, b),
    step =
      most > 0
        ? Math.max(
            0,
            Math.min(MOST, Math.ceil((Math.log2(most) + LOW) * STEPS - ROUND)),
          )
        : 0,
    part = 255 / scaleOf(step);
  out[i] = Math.max(0, Math.min(255, Math.round(r * part)));
  out[i + 1] = Math.max(0, Math.min(255, Math.round(g * part)));
  out[i + 2] = Math.max(0, Math.min(255, Math.round(b * part)));
  out[i + 3] = step;
}

/** Numbers as a mesh hands them out, 0 to 1, back to the light they stand for. */
export function unpackLight(colors: ArrayLike<number>) {
  const out = new Float32Array(colors.length);
  for (let i = 0; i < colors.length; i += 4) {
    const step = Math.round(colors[i + 3]! * 255),
      scale = step > MOST ? 1 : scaleOf(step);
    for (let k = 0; k < 3; k++) out[i + k] = colors[i + k]! * scale;
    out[i + 3] = 1;
  }
  return out;
}

const reads = new WeakSet<Material>();
/** The code is always present, so all meshes of a material share one shader. */
class PackedLight extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, NAME, 302);
    this.doNotSerialize = true;
    this._enable(true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return NAME;
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    if (type !== "vertex") return null;
    const scale = `exp2(colorUpdated.a * ${(255 / STEPS).toFixed(4)} - ${LOW}.0)`,
      plain = `colorUpdated.a > ${((MOST + 0.5) / 255).toFixed(6)}`;
    return {
      CUSTOM_VERTEX_MAIN_END:
        language === ShaderLanguage.WGSL
          ? `
#ifdef VERTEXCOLOR
vertexOutputs.vColor = vec4f(vertexOutputs.vColor.rgb * select(${scale}, 1.0, ${plain}), vertexOutputs.vColor.a);
#endif
`
          : `
#ifdef VERTEXCOLOR
vColor.rgb *= ${plain} ? 1.0 : ${scale};
#endif
`,
    };
  }
}

/** Lets a material draw meshes with packed light, beside all others. */
export function readsPackedLight<T extends Material>(material: T): T {
  if (!reads.has(material)) {
    reads.add(material);
    new PackedLight(material);
  }
  return material;
}
export const canReadPackedLight = (material: Material) => reads.has(material);
