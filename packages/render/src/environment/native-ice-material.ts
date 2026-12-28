import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { createIceMaterial } from "./ice-material";
import { useNativeShaders } from "../native-shaders";
const clamp = (v: number) =>
  Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
/** Light-driven local wrap/scatter budget. No transmission claim or added light. */
export function nativeColdResponse(
  depth: number,
  thin: number,
  nv: number,
  nl: number,
  shadow: number,
  intensity: number,
  snow: boolean,
) {
  const d = clamp(depth),
    t = clamp(thin),
    light = Math.max(
      0,
      Math.min(3, Number.isFinite(intensity) ? intensity : 0),
    );
  const wrap = clamp((nl + 0.4) / 1.4),
    rim = Math.pow(1 - clamp(nv), 3),
    contact = clamp(shadow);
  return snow
    ? Math.min(0.48, 0.18 * light * wrap * contact)
    : Math.min(
        0.45,
        light *
          (1 - d) *
          (0.1 * wrap * contact + 0.16 * rim * t + 0.08 * clamp(-nl) * t),
      );
}
class NativeColdPlugin extends MaterialPluginBase {
  private readonly direction = new Vector3(0.6, 1, -0.45).normalize();
  constructor(
    material: PBRMaterial,
    private readonly snow: boolean,
  ) {
    super(material, "NativeColdFinish", 190, {}, true, true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return "NativeColdFinish";
  }
  override getAttributes(attributes: string[]) {
    attributes.push("nativeOptics");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "nativeSunDirection", size: 3, type: "vec3" },
        { name: "nativeSunIntensity", size: 1, type: "float" },
        { name: "nativeSnow", size: 1, type: "float" },
      ],
      fragment:
        language === ShaderLanguage.WGSL
          ? ""
          : "uniform vec3 nativeSunDirection; uniform float nativeSunIntensity; uniform float nativeSnow;",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const light = ["planet-hero-key", "exterior-key", "preview-sun"]
      .map((name) => scene.getLightByName(name))
      .find((l) => l?.isEnabled()) as DirectionalLight | undefined;
    if (light?.direction)
      this.direction.copyFrom(light.direction).scaleInPlace(-1).normalize();
    buffer.updateVector3("nativeSunDirection", this.direction);
    buffer.updateFloat(
      "nativeSunIntensity",
      scene.lightsEnabled ? Math.min(3, light?.intensity ?? 0) : 0,
    );
    buffer.updateFloat("nativeSnow", this.snow ? 1 : 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute nativeOptics: vec2f;\nvarying vNativeOptics: vec2f;"
          : "attribute vec2 nativeOptics; varying vec2 vNativeOptics;",
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vNativeOptics=clamp(vertexInputs.nativeOptics,vec2f(0.0),vec2f(1.0));"
          : "vNativeOptics=clamp(nativeOptics,0.0,1.0);",
      };
    const scalar = gpu ? "let" : "float",
      vec = gpu ? "vec3f" : "vec3",
      u = gpu ? "uniforms." : "",
      v = gpu ? "fragmentInputs." : "";
    if (type === "fragment")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: gpu
          ? "varying vNativeOptics: vec2f;"
          : "varying vec2 vNativeOptics;",
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
#ifndef UNLIT
 ${scalar} ncNL=dot(normalW,normalize(${u}nativeSunDirection));
 ${scalar} ncNV=clamp(dot(normalW,viewDirectionW),0.0,1.0);
 ${scalar} ncWrap=clamp((ncNL+0.4)/1.4,0.0,1.0);
 ${scalar} ncShadow=${gpu ? "select(0.0,clamp(aggShadow,0.0,1.0),numLights>0.0)" : "numLights>0.0?clamp(aggShadow,0.0,1.0):0.0"};
 ${scalar} ncRim=pow(1.0-ncNV,3.0);
 ${scalar} ncDepth=${v}vNativeOptics.x;
 ${scalar} ncThin=${v}vNativeOptics.y;
 if(${u}nativeSnow>0.5){
  ${scalar} ncSnow=min(0.48,0.18*${u}nativeSunIntensity*ncWrap*ncShadow);
  finalDiffuse+=surfaceAlbedo*${vec}(0.87,0.94,1.0)*ncSnow;
 }else{
  ${scalar} ncScatter=min(0.45,${u}nativeSunIntensity*(1.0-ncDepth)*(0.10*ncWrap*ncShadow+0.16*ncRim*ncThin+0.08*max(0.0,-ncNL)*ncThin));
  finalDiffuse+=${vec}(0.018,0.45,1.0)*ncScatter;
 }
#endif
`,
      };
    return null;
  }
}
/** Draft native finish; leaves accepted live procedural materials unchanged. */
export function createNativeIceFinish(
  scene: Scene,
  name: string,
  snow: boolean,
) {
  const material = snow
    ? new PBRMaterial(name, scene, !useNativeShaders(scene))
    : createIceMaterial(scene, name);
  material.roughness = snow ? 0.83 : 0.15;
  material.directIntensity = snow ? 1.6 : 1.45;
  material.environmentIntensity = snow ? 0.7 : 1.1;
  material.specularIntensity = snow ? 0.25 : 1.5;
  if (!snow) {
    material.clearCoat.intensity = 0.42;
    material.clearCoat.roughness = 0.1;
  }
  material.maxSimultaneousLights = 4;
  new NativeColdPlugin(material, snow);
  return material;
}
