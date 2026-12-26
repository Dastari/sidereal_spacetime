import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../../mesh-roles";
import { applySurfaceFinish } from "../../molded-plastic";
import type { RockSkin } from "./rock";

const ATTRIBUTE = "rockSkin";
/** One material for every rock: what a place is made of stands in its corners, and a fine grain is worked
 * out in the shader. No texture. */
class RockGrain extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, "RockGrain", 191, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "RockGrain";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push(ATTRIBUTE);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${ATTRIBUTE}: vec3f;\nvarying vRockSkin: vec3f;\nvarying vRockAt: vec3f;\nvarying vRockGlow: f32;`
          : `attribute vec3 ${ATTRIBUTE}; varying vec3 vRockSkin; varying vec3 vRockAt; varying float vRockGlow;`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vRockSkin=vertexInputs.${ATTRIBUTE};vertexOutputs.vRockAt=positionUpdated;vertexOutputs.vRockGlow=vertexInputs.color.a;`
          : `vRockSkin=${ATTRIBUTE};vRockAt=positionUpdated;vRockGlow=color.a;`,
      };
    if (type !== "fragment") return null;
    const [f, v3] = gpu ? ["f32", "vec3f"] : ["float", "vec3"],
      set = (kind: string, name: string, value: string) =>
        gpu ? `var ${name}: ${kind}=${value};` : `${kind} ${name}=${value};`,
      input = gpu ? "fragmentInputs." : "",
      ddx = gpu ? "dpdx" : "dFdx",
      ddy = gpu ? "dpdy" : "dFdy",
      fn = (name: string, kind: string, body: string) =>
        gpu
          ? `fn ${name}(p: vec3f) -> ${kind} {${body}}`
          : `${kind} ${name}(vec3 p){${body}}`;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        ${
          gpu
            ? "varying vRockSkin: vec3f;\nvarying vRockAt: vec3f;\nvarying vRockGlow: f32;"
            : "varying vec3 vRockSkin; varying vec3 vRockAt; varying float vRockGlow;"
        }
        ${fn(
          "rockDot",
          f,
          `${set(v3, "q", `fract(p*${v3}(0.1031,0.1030,0.0973))`)} q=q+dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);`,
        )}
        ${fn(
          "rockGrain",
          f,
          `${set(v3, "i", "floor(p)")} ${set(v3, "u", "fract(p)")} u=u*u*(3.0-2.0*u);
           ${gpu ? "let o=vec2f(0.0,1.0);" : "const vec2 o=vec2(0.0,1.0);"}
           return mix(mix(mix(rockDot(i+o.xxx),rockDot(i+o.yxx),u.x),mix(rockDot(i+o.xyx),rockDot(i+o.yyx),u.x),u.y),
             mix(mix(rockDot(i+o.xxy),rockDot(i+o.yxy),u.x),mix(rockDot(i+o.xyy),rockDot(i+o.yyy),u.x),u.y),u.z);`,
        )}`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${set(v3, "rockP", `${input}vRockAt`)}
        ${set(f, "rockPx", `length(fwidth(rockP))`)}
        // From afar the grain is finer than a pixel and goes away.
        ${set(f, "rockNear", `${input}vRockSkin.z*(1.0-smoothstep(0.12,0.5,rockPx))`)}
        ${set(f, "rockA", "rockGrain(rockP*2.3)")}
        ${set(f, "rockB", "rockGrain(rockP*7.1)")}
        ${set(f, "rockH", "0.65*rockA+0.35*rockB")}
        ${set(v3, "rockDx", `${ddx}(${input}vPositionW)`)}
        ${set(v3, "rockDy", `${ddy}(${input}vPositionW)`)}
        ${set(v3, "rockU", "cross(rockDy,normalW)")}
        ${set(v3, "rockV", "cross(normalW,rockDx)")}
        ${set(f, "rockD", "dot(rockDx,rockU)")}
        ${set(v3, "rockG", `sign(rockD)*(${ddx}(rockH)*rockU+${ddy}(rockH)*rockV)`)}
        normalW=normalize(abs(rockD)*normalW-0.2*rockNear*rockG);
        surfaceAlbedo=surfaceAlbedo*mix(1.0,0.62+0.76*rockH,rockNear);`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: gpu
        ? "metallicRoughness=vec2f(fragmentInputs.vRockSkin.x,clamp(fragmentInputs.vRockSkin.y,0.05,1.0));"
        : "metallicRoughness=vec2(vRockSkin.x,clamp(vRockSkin.y,0.05,1.0));",
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive=finalEmissive+surfaceAlbedo*${input}vRockGlow;`,
    };
  }
}
export function rockMaterial(scene: Scene) {
  const material = new PBRMaterial("rock", scene);
  material.albedoColor = Color3.White();
  applySurfaceFinish(material, "metal");
  material.metallic = 1;
  material.roughness = 1;
  material.specularIntensity = 1;
  new RockGrain(material);
  return material;
}
export function rockMesh(data: RockSkin, material: PBRMaterial) {
  const mesh = setMeshRole(
      new Mesh("rock", material.getScene()),
      "environment",
    ),
    geometry = new VertexData();
  Object.assign(geometry, {
    positions: data.positions,
    normals: data.normals,
    indices: data.indices,
    colors: data.colors,
  });
  geometry.applyToMesh(mesh);
  mesh.setVerticesData(ATTRIBUTE, data.skin, false, 3);
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.isPickable = false;
  return mesh;
}
