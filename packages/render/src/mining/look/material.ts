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

const SKIN = "rockSkin",
  VEIN = "rockVein",
  VEIN_SKIN = "rockVeinSkin";
/** One material for every rock: what a place is made of stands in its corners, and a fine grain is worked
 * out in the shader. No texture. */
const VARYINGS = [
  ["vRockSkin", 3],
  // Place in the rock, and how much it glows.
  ["vStoneAt", 4],
  // Colour of the vein, and metres to its edge: more than 0 in it.
  ["vRockVein", 4],
  ["vRockVeinSkin", 3],
  // How the rock is turned: its x axis in the picture.
  ["vRockTurn", 3],
] as const;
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
    attributes.push(SKIN, VEIN, VEIN_SKIN);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${SKIN}: vec3f;\nattribute ${VEIN}: vec4f;\nattribute ${VEIN_SKIN}: vec3f;\n${VARYINGS.map(([n, k]) => `varying ${n}: vec${k}f;`).join("\n")}`
          : `attribute vec3 ${SKIN}; attribute vec4 ${VEIN}; attribute vec3 ${VEIN_SKIN}; ${VARYINGS.map(([n, k]) => `varying vec${k} ${n};`).join(" ")}`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vRockSkin=vertexInputs.${SKIN};vertexOutputs.vStoneAt=vec4f(positionUpdated,vertexInputs.color.a);vertexOutputs.vRockVein=vertexInputs.${VEIN};vertexOutputs.vRockVeinSkin=vertexInputs.${VEIN_SKIN};vertexOutputs.vRockTurn=(finalWorld*vec4f(1.0,0.0,0.0,0.0)).xyz;`
          : `vRockSkin=${SKIN};vStoneAt=vec4(positionUpdated,color.a);vRockVein=${VEIN};vRockVeinSkin=${VEIN_SKIN};vRockTurn=(finalWorld*vec4(1.0,0.0,0.0,0.0)).xyz;`,
      };
    if (type !== "fragment") return null;
    const [f, v3, v4] = gpu
        ? ["f32", "vec3f", "vec4f"]
        : ["float", "vec3", "vec4"],
      set = (kind: string, name: string, value: string) =>
        gpu ? `var ${name}: ${kind}=${value};` : `${kind} ${name}=${value};`,
      input = gpu ? "fragmentInputs." : "",
      fn = (name: string, kind: string, body: string) =>
        gpu
          ? `fn ${name}(p: vec3f) -> ${kind} {${body}}`
          : `${kind} ${name}(vec3 p){${body}}`;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        ${VARYINGS.map(([n, k]) => (gpu ? `varying ${n}: vec${k}f;` : `varying vec${k} ${n};`)).join("\n")}
        ${fn(
          "rockDot",
          f,
          `${set(v3, "q", `fract(p*${v3}(0.1031,0.1030,0.0973))`)} q=q+dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);`,
        )}
        // Height of the grain, and which way it falls.
        ${fn(
          "rockGrain",
          v4,
          `${set(v3, "i", "floor(p)")} ${set(v3, "f", "fract(p)")}
           ${set(v3, "u", "f*f*(3.0-2.0*f)")} ${set(v3, "s", "6.0*f*(1.0-f)")}
           ${gpu ? "let o=vec2f(0.0,1.0);" : "const vec2 o=vec2(0.0,1.0);"}
           ${set(f, "a", "rockDot(i)")} ${set(f, "b", "rockDot(i+o.yxx)")} ${set(f, "c", "rockDot(i+o.xyx)")} ${set(f, "d", "rockDot(i+o.yyx)")}
           ${set(f, "e", "rockDot(i+o.xxy)")} ${set(f, "g", "rockDot(i+o.yxy)")} ${set(f, "h", "rockDot(i+o.xyy)")} ${set(f, "j", "rockDot(i+o.yyy)")}
           ${set(f, "low", "mix(mix(a,b,u.x),mix(c,d,u.x),u.y)")} ${set(f, "top", "mix(mix(e,g,u.x),mix(h,j,u.x),u.y)")}
           return ${v4}(s*${v3}(mix(mix(b-a,d-c,u.y),mix(g-e,j-h,u.y),u.z),
             mix(mix(c-a,d-b,u.x),mix(h-e,j-g,u.x),u.z),top-low),mix(low,top,u.z));`,
        )}`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        ${set(v3, "rockP", `${input}vStoneAt.xyz`)}
        ${set(f, "rockPx", `length(fwidth(rockP))`)}
        ${set(f, "rockEdge", `${input}vRockVein.w`)}
        // Never softer than the triangles are wide.
        ${set(f, "rockSoft", "clamp(fwidth(rockEdge)*0.8,0.02,0.6)")}
        ${set(f, "rockOre", "smoothstep(-rockSoft,rockSoft,rockEdge)")}
        // A dark line around the vein, as if it were let into the rock.
        ${set(f, "rockLine", "(1.0-rockOre)*smoothstep(-0.32,-0.02,rockEdge)")}
        // From afar the grain is finer than a pixel and goes away.
        ${set(f, "rockNear", `${input}vRockSkin.z*(1.0-smoothstep(0.1,0.3,rockPx))`)}
        ${set(f, "rockFine", `${input}vRockSkin.z*(1.0-smoothstep(0.035,0.1,rockPx))`)}
        ${set(v4, "rockA", "rockGrain(rockP*1.7)")}
        ${set(v4, "rockB", "rockGrain(rockP*5.9)")}
        ${set(f, "rockH", "0.5+0.62*(rockA.w-0.5)*rockNear+0.38*(rockB.w-0.5)*rockFine")}
        ${set(v3, "rockS", "(rockA.xyz*0.5*rockNear+rockB.xyz*0.3*rockFine)*(1.0-0.7*rockOre)")}
        // The slope lies in the rock; the rock is turned about the upright.
        ${set(v3, "rockT", `${input}vRockTurn`)}
        rockS=${v3}(rockS.x*rockT.x-rockS.z*rockT.z,rockS.y,rockS.x*rockT.z+rockS.z*rockT.x);
        normalW=normalize(normalW-0.42*(rockS-normalW*dot(rockS,normalW)));
        surfaceAlbedo=surfaceAlbedo*(0.62+0.76*rockH)*(1.0-0.6*rockLine);
        surfaceAlbedo=mix(surfaceAlbedo,${input}vRockVein.xyz*(0.72+0.5*rockH),rockOre);`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `metallicRoughness=mix(${input}vRockSkin.xy,${input}vRockVeinSkin.xy,smoothstep(-0.04,0.04,${input}vRockVein.w));
        metallicRoughness.y=clamp(metallicRoughness.y,0.05,1.0);`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `finalEmissive=finalEmissive+surfaceAlbedo*max(${input}vStoneAt.w,rockOre*${input}vRockVeinSkin.z);`,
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
  mesh.setVerticesData(SKIN, data.skin, false, 3);
  mesh.setVerticesData(VEIN, data.vein, false, 4);
  mesh.setVerticesData(VEIN_SKIN, data.veinSkin, false, 3);
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.isPickable = false;
  return mesh;
}
