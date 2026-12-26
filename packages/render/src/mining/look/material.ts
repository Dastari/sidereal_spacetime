import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../../mesh-roles";
import { applySurfaceFinish } from "../../molded-plastic";
import type { RockSkin } from "./rock";

const SKIN = "rockSkin",
  VEIN = "rockVein",
  VEIN_SKIN = "rockVeinSkin",
  HEAT = "rockHeat",
  /** Seconds until a cut has a third of its heat left. */
  COOLING_S = 1.7;
/** One material for every rock: what a place is made of stands in its corners, and a fine grain is worked
 * out in the shader. No texture. */
const VARYINGS = [
  ["vRockSkin", 4],
  // Place in the rock, and how much it glows.
  ["vStoneAt", 4],
  // Colour of the vein, and metres to its edge: more than 0 in it.
  ["vRockVein", 4],
  ["vRockVeinSkin", 4],
  // How the rock is turned: its x axis in the picture.
  ["vRockTurn", 3],
  // Heat of the cut when the rock was made, and when that was.
  ["vRockHeat", 2],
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
    attributes.push(SKIN, VEIN, VEIN_SKIN, HEAT);
  }
  /** Seconds on the clock by which cuts cool. */
  now = 0;
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "rockClock", size: 4, type: "vec4" }],
      fragment:
        language === ShaderLanguage.GLSL ? "uniform vec4 rockClock;" : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat4("rockClock", this.now, 0, 0, 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${SKIN}: vec4f;\nattribute ${VEIN}: vec4f;\nattribute ${VEIN_SKIN}: vec4f;\nattribute ${HEAT}: vec2f;\n${VARYINGS.map(([n, k]) => `varying ${n}: vec${k}f;`).join("\n")}`
          : `attribute vec4 ${SKIN}; attribute vec4 ${VEIN}; attribute vec4 ${VEIN_SKIN}; attribute vec2 ${HEAT}; ${VARYINGS.map(([n, k]) => `varying vec${k} ${n};`).join(" ")}`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vRockSkin=vertexInputs.${SKIN};vertexOutputs.vStoneAt=vec4f(positionUpdated,vertexInputs.color.a);vertexOutputs.vRockVein=vertexInputs.${VEIN};vertexOutputs.vRockVeinSkin=vertexInputs.${VEIN_SKIN};vertexOutputs.vRockTurn=(finalWorld*vec4f(1.0,0.0,0.0,0.0)).xyz;vertexOutputs.vRockHeat=vertexInputs.${HEAT};`
          : `vRockSkin=${SKIN};vStoneAt=vec4(positionUpdated,color.a);vRockVein=${VEIN};vRockVeinSkin=${VEIN_SKIN};vRockTurn=(finalWorld*vec4(1.0,0.0,0.0,0.0)).xyz;vRockHeat=${HEAT};`,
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
        // How much of a pixel is ore; the block that asks for metal and roughness reads it too.
        ${gpu ? "var<private> rockOre: f32;" : "float rockOre;"}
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
        // A vein is a bundle of strands, aslant, with rock between them. rockL: metres from one to the next.
        ${set(f, "rockL", `max(${input}vRockSkin.z,0.2)`)}
        ${set(f, "rockC", `cos(${input}vRockSkin.w)`)}
        ${set(f, "rockSn", `sin(${input}vRockSkin.w)`)}
        ${set(v4, "rockSwell", "rockGrain(rockP/(rockL*2.4)+7.3)")}
        ${set(v3, "rockQ", `${v3}((rockP.x*rockC+rockP.z*rockSn)/(3.2*rockL),rockP.y/(1.5*rockL),(rockP.z*rockC-rockP.x*rockSn)/rockL)`)}
        rockQ=rockQ+0.8*(rockSwell.w-0.5)*${v3}(0.3,0.5,1.0);
        ${set(v4, "rockN", "rockGrain(rockQ)")}
        // The way uphill in the noise, in metres of the rock.
        ${set(v3, "rockUp", `${v3}(rockN.x*rockC/(3.2*rockL)-rockN.z*rockSn/rockL,rockN.y/(1.5*rockL),rockN.x*rockSn/(3.2*rockL)+rockN.z*rockC/rockL)`)}
        ${set(f, "rockField", `${input}vRockVein.w+(rockSwell.w-0.5)*0.7*rockL`)}
        ${set(f, "rockStrand", "rockL*0.3*smoothstep(0.28,0.8,rockSwell.w)*smoothstep(-0.3*rockL,0.8*rockL,rockField)-abs(rockN.w-0.5)/max(length(rockUp),0.16/rockL)")}
        ${set(f, "rockEdge", "min(rockField,rockStrand)")}
        // Never softer than the triangles are wide.
        ${set(f, "rockSoft", "clamp(fwidth(rockEdge)*0.8,0.02,0.6)")}
        rockOre=smoothstep(-rockSoft,rockSoft,rockEdge);
        // A dark line around the vein, as if it were let into the rock.
        ${set(f, "rockLine", "(1.0-rockOre)*smoothstep(-0.32,-0.02,rockEdge)")}
        // From afar the grain is finer than a pixel and goes away.
        ${set(f, "rockNear", "1.0-smoothstep(0.1,0.3,rockPx)")}
        ${set(f, "rockFine", "1.0-smoothstep(0.035,0.1,rockPx)")}
        ${set(v4, "rockA", "rockGrain(rockP*1.7)")}
        ${set(v4, "rockB", "rockGrain(rockP*5.9)")}
        // Large rocks have a coarser relief as well.
        ${set(f, "rockWide", "smoothstep(1.5,4.0,rockL)*(1.0-smoothstep(0.35,1.1,rockPx))")}
        ${set(v4, "rockE", "rockGrain(rockP*0.36+3.1)")}
        ${set(f, "rockH", "0.5+0.62*(rockA.w-0.5)*rockNear+0.38*(rockB.w-0.5)*rockFine+0.5*(rockE.w-0.5)*rockWide")}
        ${set(v3, "rockS", "(rockA.xyz*0.5*rockNear+rockB.xyz*0.3*rockFine+rockE.xyz*0.75*rockWide)*(1.0-0.7*rockOre)")}
        // The slope lies in the rock; the rock is turned about the upright.
        // Ore stands out of the rock as a ridge, or lies in it as a groove, with an edge of its own.
        ${set(v3, "rockSide", "normalize(rockUp+0.00001)*sign(rockN.w-0.5)")}
        rockS=rockS-rockSide*rockOre*sign(${input}vRockVeinSkin.w)*(0.75+1.1*(1.0-smoothstep(0.0,0.09*rockL,rockEdge)))*(1.0-smoothstep(0.1*rockL,0.4*rockL,rockPx));
        ${set(v3, "rockT", `${input}vRockTurn`)}
        rockS=${v3}(rockS.x*rockT.x-rockS.z*rockT.z,rockS.y,rockS.x*rockT.z+rockS.z*rockT.x);
        normalW=normalize(normalW-0.42*(rockS-normalW*dot(rockS,normalW)));
        surfaceAlbedo=surfaceAlbedo*(0.62+0.76*rockH)*(1.0-0.6*rockLine);
        surfaceAlbedo=mix(surfaceAlbedo,${input}vRockVein.xyz*0.4,0.4*smoothstep(-0.3*rockL,0.0,rockEdge));
        // Each stretch of a strand has a tone of its own, like crystals side by side.
        surfaceAlbedo=mix(surfaceAlbedo,${input}vRockVein.xyz*(0.55+0.35*rockH+0.65*rockDot(floor(rockQ*${v3}(9.0,2.0,2.0)))),rockOre);`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `metallicRoughness=mix(${input}vRockSkin.xy,${input}vRockVeinSkin.xy,rockOre);
        metallicRoughness.y=clamp(metallicRoughness.y,0.05,1.0);`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        // A fresh cut is white-hot, then orange, then dark red, and then one sees what lies there.
        ${set(f, "rockHot", `clamp(${input}vRockHeat.x,0.0,1.0)*exp(-max(0.0,${gpu ? "uniforms." : ""}rockClock.x-${input}vRockHeat.y)/${COOLING_S.toFixed(1)})`)}
        ${set(v3, "rockFire", `mix(${v3}(0.55,0.02,0.0),${v3}(1.0,0.42,0.07),smoothstep(0.05,0.7,rockHot))`)}
        finalEmissive=finalEmissive+surfaceAlbedo*max(${input}vStoneAt.w,rockOre*${input}vRockVeinSkin.z)+rockFire*rockHot*(1.2+2.6*rockHot);`,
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
  material.maxSimultaneousLights = 6;
  const grain = new RockGrain(material);
  return Object.assign(material, {
    /** Cuts cool while this clock runs. */
    setClock(seconds: number) {
      grain.now = seconds;
    },
  });
}
/** `madeAt`: the clock of the material when its cuts were as hot as `data.heat` says. */
export function rockMesh(data: RockSkin, material: PBRMaterial, madeAt = 0) {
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
  mesh.setVerticesData(SKIN, data.skin, false, 4);
  mesh.setVerticesData(VEIN, data.vein, false, 4);
  mesh.setVerticesData(VEIN_SKIN, data.veinSkin, false, 4);
  const heat = new Float32Array(2 * data.heat.length);
  data.heat.forEach((hot, i) => heat.set([hot, madeAt], 2 * i));
  mesh.setVerticesData(HEAT, heat, false, 2);
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.isPickable = false;
  return mesh;
}
