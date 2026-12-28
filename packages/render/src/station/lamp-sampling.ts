import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";

/** The station paint and lamp tables share nearest UVs. Paint alpha says whether
 * the lamp can contribute. The conditional read needs no derivatives or mips. */
export class StationLamps extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, "StationLamps", 303);
    this.doNotSerialize = true;
    this._enable(true);
  }
  override getClassName() {
    return "StationLamps";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getCustomCode(type: string, language = ShaderLanguage.GLSL) {
    if (type !== "fragment") return null;
    const wgsl = language === ShaderLanguage.WGSL;
    return {
      // Replace only Babylon's emissive fetch. Keep its colour conversion and gain.
      "!(?:var emissiveColorTex: vec3f|vec3 emissiveColorTex)=TEXRD\\(emissiveSampler,[^;]+;": `
#ifdef ALBEDO
${wgsl ? "var emissiveColorTex = vec3f(0.0);" : "vec3 emissiveColorTex = vec3(0.0);"}
if (albedoTexture.a > 0.5) {
  emissiveColorTex = ${
    wgsl
      ? "textureSampleLevel(emissiveSampler, emissiveSamplerSampler, fragmentInputs.vEmissiveUV + uvOffset, 0.0)"
      : "texture2DLodEXT(emissiveSampler, vEmissiveUV + uvOffset, 0.0)"
  }.rgb;
}
#else
$0
#endif
`,
    };
  }
}
