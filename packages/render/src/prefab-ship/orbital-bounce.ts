import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Playback } from "../orbital-motion";

const receivers = new WeakSet<AbstractMesh>();
// Use the existing four vertex colour channels for cool, warm, monitor and
// ambient visibility. The independent supply/display envelopes are uniforms.
// This keeps the bake valid across a hit, brownout or dark computer.
export class CabinBounce extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    readonly controls: Playback,
  ) {
    super(material, "CabinBounce", 186, { CABIN_BOUNCE: false }, true, true);
    this.doNotSerialize = true;
    material.metadata = { ...material.metadata, mutableMaterial: true };
  }
  override getClassName() {
    return "CabinBounce";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(
    defines: MaterialDefines & { CABIN_BOUNCE?: boolean },
    _scene: unknown,
    mesh: AbstractMesh,
  ) {
    defines.CABIN_BOUNCE = receivers.has(mesh);
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [
        { name: "cabinWarm", size: 3, type: "vec3" },
        { name: "cabinCool", size: 3, type: "vec3" },
        { name: "cabinDisplay", size: 1, type: "float" },
      ],
      vertex:
        language === ShaderLanguage.GLSL
          ? "uniform vec3 cabinWarm, cabinCool; uniform float cabinDisplay;"
          : "",
    };
  }
  warm: readonly number[] = [0, 0, 0];
  cool: readonly number[] = [0, 0, 0];
  override bindForSubMesh(buffer: UniformBuffer) {
    const c = this.controls;
    const power = c.state === "off" ? 0 : (c.supply ?? 1);
    buffer.updateFloat3(
      "cabinWarm",
      this.warm[0] * power,
      this.warm[1] * power,
      this.warm[2] * power,
    );
    buffer.updateFloat3(
      "cabinCool",
      this.cool[0] * power,
      this.cool[1] * power,
      this.cool[2] * power,
    );
    buffer.updateFloat(
      "cabinDisplay",
      c.state === "off" ? 0 : (c.display ?? power),
    );
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL;
    const u = wgsl ? "uniforms." : "",
      v = wgsl ? "vertexOutputs." : "",
      f = wgsl ? "fragmentInputs." : "";
    const varying = wgsl
      ? "varying vCabinLight: vec3f;"
      : "varying vec3 vCabinLight;";
    const guard = (code: string) =>
      `#if defined(CABIN_BOUNCE) && defined(VERTEXCOLOR)\n${code}\n#endif\n`;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: guard(varying),
        CUSTOM_VERTEX_MAIN_END: guard(`
        ${v}vColor = ${wgsl ? "vec4f" : "vec4"}(colorUpdated.aaa,1.0);
        ${v}vCabinLight = colorUpdated.r * ${u}cabinCool + colorUpdated.g * ${u}cabinWarm +
          colorUpdated.b * ${u}cabinDisplay * ${wgsl ? "vec3f" : "vec3"}(0.02,0.56,1.0);`),
      };
    if (type === "fragment")
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: guard(varying),
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: guard(
          `finalEmissive += ${f}vCabinLight * surfaceAlbedo;`,
        ),
      };
    return null;
  }
}
const plugins = new WeakMap<PBRMaterial, CabinBounce>();
export function bindCabinBounce(
  mesh: AbstractMesh,
  material: PBRMaterial,
  controls: Playback,
  warm: readonly number[],
  cool: readonly number[],
) {
  receivers.add(mesh);
  let plugin = plugins.get(material);
  if (!plugin) {
    plugin = new CabinBounce(material, controls);
    plugins.set(material, plugin);
  }
  plugin.warm = warm;
  plugin.cool = cool;
}

// PBR receivers keep their baked weights. A palette switch only changes the
// light colours, and never walks or reuploads the static vertex buffers.
export function tintCabinBounce(
  material: PBRMaterial,
  warm: readonly number[],
  cool: readonly number[],
) {
  const plugin = plugins.get(material);
  if (plugin) {
    plugin.warm = warm;
    plugin.cool = cool;
  }
}
