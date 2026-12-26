/** The cones of the lamps, as they show in fog and dust: three thin fans for each lamp, one draw call for
 * all. Rocks and hulls throw their shadows into them. */
import { Constants } from "@babylonjs/core/Engines/constants";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { MOST_LAMPS } from "./choose";
import { lampHaze, lampShader } from "./shader";

/** Fans of one lamp: how far above and below its middle they lie, as a share of the outer angle. */
const LEVELS = [-0.42, 0, 0.42];
/** Dust beside the lamp is seen this far, metres. */
const CLEAR_M = 48;

class LampFans extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, "ShipLampFans", 304, { LAMP_FANS: true }, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "ShipLampFans";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override prepareDefines(defines: MaterialDefines) {
    defines.LAMP_FANS = true;
  }
  override getAttributes(attributes: string[]) {
    attributes.push("lampFan");
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL,
      u = gpu ? "scene." : "",
      v3 = gpu ? "vec3f" : "vec3",
      set = (kind: string, name: string, to: string) =>
        gpu ? `let ${name} = ${to};` : `${kind} ${name} = ${to};`;
    if (type === "vertex") {
      const fan = gpu ? "vertexInputs.lampFan" : "lampFan";
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute lampFan: vec4f;\nvarying vLampFan: f32;"
          : "attribute vec4 lampFan;\nvarying float vLampFan;",
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
${set("int", "fanLamp", `${gpu ? "i32" : "int"}(${fan}.x + 0.5)`)}
${set("vec4", "fanAt", `${u}lampsAt[fanLamp]`)}
${set("vec4", "fanWay", `${u}lampsWay[fanLamp]`)}
${set("float", "fanOpen", "sqrt(max(0.0, 1.0 - fanWay.w * fanWay.w)) / max(0.15, fanWay.w)")}
${set("vec3", "fanSide", `normalize(${v3}(fanWay.z, 0.0, -fanWay.x))`)}
${set("vec3", "fanUp", "cross(fanWay.xyz, fanSide)")}
${set("float", "fanLit", `step(${fan}.x + 0.5, ${u}lampsCount.x)`)}
// Without fog nothing is seen of a cone after this many metres: no pixels are spent there.
${set("float", "fanEnd", `min(fanAt.w, ${CLEAR_M.toFixed(1)} + fanAt.w * min(1.0, ${u}lampsFog.w * 20.0))`)}
${set("float", "fanFar", `fanEnd * ${fan}.y * fanLit`)}
worldPos = ${gpu ? "vec4f" : "vec4"}(fanAt.xyz + (fanWay.xyz + (fanSide * ${fan}.z + fanUp * ${fan}.w) * fanOpen) * fanFar, 1.0);
`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vLampFan = vertexInputs.lampFan.x;"
          : "vLampFan = lampFan.x;",
      };
    }
    if (type !== "fragment") return null;
    const at = gpu ? "fragmentInputs.vPositionW" : "vPositionW",
      lamp = gpu ? "fragmentInputs.vLampFan" : "vLampFan";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `${gpu ? "varying vLampFan: f32;" : "varying float vLampFan;"}
${lampShader(gpu)}
${lampHaze(gpu)}`,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `color = ${gpu ? "vec4f" : "vec4"}(lampHaze(${gpu ? "i32" : "int"}(${lamp} + 0.5), ${at}) * ${(1 / LEVELS.length).toFixed(4)}, 1.0);`,
    };
  }
}

export function createLampFans(scene: Scene) {
  const mesh = setMeshRole(new Mesh("ship-lamp-fans", scene), "effect"),
    fans: number[] = [],
    indices: number[] = [];
  for (let lamp = 0; lamp < MOST_LAMPS; lamp++)
    for (const level of LEVELS) {
      const i = fans.length / 4;
      fans.push(lamp, 0, 0, 0);
      for (const across of [-1, -0.5, 0, 0.5, 1])
        fans.push(lamp, 1, across, level);
      for (let k = 1; k < 5; k++) indices.push(i, i + k, i + k + 1);
    }
  mesh.setVerticesData("position", new Float32Array((fans.length / 4) * 3));
  mesh.setVerticesData("lampFan", Float32Array.from(fans), false, 4);
  mesh.setIndices(indices);
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  const material = new StandardMaterial("ship-lamp-fans", scene);
  material.disableLighting = true;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.alphaMode = Constants.ALPHA_ONEONE;
  material.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
  mesh.material = material;
  new LampFans(material);
  // Over the fog of an area (1), or that would cover them.
  mesh.alphaIndex = 2;
  mesh.setEnabled(false);
  return mesh;
}
