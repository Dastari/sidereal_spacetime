import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { Scene } from "@babylonjs/core/scene";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { useNativeShaders } from "../native-shaders";
/** Bounded local visibility/facing irradiance reflected by receiving basalt albedo.
 * The calibrated gain preserves near-vent response without treating rock as an emitter. */
export class NativeLavaSpillPlugin extends MaterialPluginBase {
  age = 0;
  enabled = true;
  constructor(material: PBRMaterial) {
    super(material, "NativeLavaSpill", 180, {}, true, true);
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return "NativeLavaSpill";
  }
  override getAttributes(attributes: string[]) {
    attributes.push("nativeLavaRadiance");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "nativeLavaPulse", size: 1, type: "float" }],
      fragment:
        language === ShaderLanguage.WGSL
          ? ""
          : "uniform float nativeLavaPulse;",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat(
      "nativeLavaPulse",
      this.enabled ? 0.9 + 0.1 * Math.sin(this.age * 0.6) : 0,
    );
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute nativeLavaRadiance: vec3f;\nvarying vNativeLavaRadiance: vec3f;"
          : "attribute vec3 nativeLavaRadiance; varying vec3 vNativeLavaRadiance;",
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vNativeLavaRadiance=vertexInputs.nativeLavaRadiance;"
          : "vNativeLavaRadiance=nativeLavaRadiance;",
      };
    if (type === "fragment")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: gpu
          ? "varying vNativeLavaRadiance: vec3f;"
          : "varying vec3 vNativeLavaRadiance;",
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: gpu
          ? "finalDiffuse+=max(vec3f(0.0),fragmentInputs.vNativeLavaRadiance)*uniforms.nativeLavaPulse*surfaceAlbedo*3.0;"
          : "finalDiffuse+=max(vec3(0.0),vNativeLavaRadiance)*nativeLavaPulse*surfaceAlbedo*3.0;",
      };
    return null;
  }
}
export function createNativeBasaltMaterial(scene: Scene, name: string) {
  const material = new PBRMaterial(name, scene, !useNativeShaders(scene));
  material.metallic = 0.18;
  material.roughness = 0.34;
  material.directIntensity = 1.45;
  material.environmentIntensity = 0.85;
  material.specularIntensity = 1.1;
  material.maxSimultaneousLights = 4;
  material.clearCoat.isEnabled = true;
  material.clearCoat.intensity = 0.12;
  material.clearCoat.roughness = 0.27;
  return { material, spill: new NativeLavaSpillPlugin(material) };
}
