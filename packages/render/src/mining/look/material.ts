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
  // Colour of the ore, and how wide its seams are; less than 0: grains of it.
  ["vRockVein", 4],
  ["vRockVeinSkin", 4],
  // How the rock is turned: its x axis in the picture.
  ["vRockTurn", 3],
  // Heat of the cut when the rock was made, when that was, and metres to the main and the side crack.
  ["vRockHeat", 4],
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
          ? `attribute ${SKIN}: vec4f;\nattribute ${VEIN}: vec4f;\nattribute ${VEIN_SKIN}: vec4f;\nattribute ${HEAT}: vec4f;\n${VARYINGS.map(([n, k]) => `varying ${n}: vec${k}f;`).join("\n")}`
          : `attribute vec4 ${SKIN}; attribute vec4 ${VEIN}; attribute vec4 ${VEIN_SKIN}; attribute vec4 ${HEAT}; ${VARYINGS.map(([n, k]) => `varying vec${k} ${n};`).join(" ")}`,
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
        ${gpu ? "var<private> rockOre: f32; var<private> rockLit: f32;" : "float rockOre; float rockLit;"}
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
        // From afar the grain is finer than a pixel and goes away.
        ${set(f, "rockNear", "1.0-smoothstep(0.1,0.3,rockPx)")}
        ${set(f, "rockFine", "1.0-smoothstep(0.035,0.1,rockPx)")}
        ${set(v4, "rockA", "rockGrain(rockP*1.7)")}
        ${set(v4, "rockB", "rockGrain(rockP*5.9)")}
        // Half the width of a main seam, how wide the ore is here, and the ragged line of the cracks.
        ${set(f, "rockU", `max(${input}vRockSkin.w,0.05)`)}
        ${set(f, "rockWide", `${input}vRockVein.w`)}
        ${set(v4, "rockJ", "rockGrain(rockP/(rockU*3.2)+7.3)")}
        ${set(v4, "rockK", "rockGrain(rockP/(rockU*13.0)+3.9)")}
        ${set(f, "rockMain", `abs(${input}vRockHeat.z+(rockJ.w-0.5)*1.3*rockU)`)}
        ${set(f, "rockSide", `abs(${input}vRockHeat.w-(rockJ.w-0.5)*1.0*rockU)`)}
        ${set(f, "rockSwell", "rockU*max(rockWide,0.0)*(0.35+1.3*rockK.w)")}
        ${set(f, "rockEdge", `max(rockSwell-rockMain,rockSwell*0.62*${input}vRockSkin.z-rockSide-0.02*rockU)`)}
        // Never softer than the triangles are wide.
        ${set(f, "rockSoft", "clamp(fwidth(rockEdge)*0.7,0.012,0.5)")}
        ${set(f, "rockSeam", "smoothstep(-rockSoft,rockSoft,rockEdge)*smoothstep(0.03,0.14,rockWide)")}
        // Grains of another ore, one in a few of the cubes of 0.9 m.
        ${set(v3, "rockG", "floor(rockP*1.1)")}
        ${set(f, "rockSpeck", `(1.0-smoothstep(0.17,0.24,length(fract(rockP*1.1)-0.3-0.4*${v3}(rockDot(rockG+0.5),rockDot(rockG+17.5),rockDot(rockG+31.5)))))*step(1.0+0.34*rockWide,rockDot(rockG+5.5))*step(rockWide,-0.02)`)}
        rockOre=max(rockSeam,rockSpeck);
        // The crack goes on as a dark line where there is no ore, and lies dark along the ore.
        ${set(f, "rockGap", `min(rockMain,rockSide+(1.0-${input}vRockSkin.z)*3.0*rockU)`)}
        ${set(f, "rockLine", `(1.0-rockOre)*step(0.001,abs(${input}vRockHeat.z)+abs(${input}vRockHeat.w))*max(0.8*(1.0-smoothstep(0.1*rockU,0.75*rockU,rockGap)),smoothstep(-0.7*rockU,-0.05*rockU,rockEdge)*smoothstep(0.03,0.14,rockWide))`)}
        // Large rocks have a coarser relief as well.
        ${set(f, "rockBig", "smoothstep(0.3,0.7,rockU)*(1.0-smoothstep(0.35,1.1,rockPx))")}
        ${set(v4, "rockE", "rockGrain(rockP*0.36+3.1)")}
        ${set(f, "rockH", "0.5+0.62*(rockA.w-0.5)*rockNear+0.38*(rockB.w-0.5)*rockFine+0.5*(rockE.w-0.5)*rockBig")}
        ${set(v3, "rockS", "(rockA.xyz*0.5*rockNear+rockB.xyz*0.3*rockFine+rockE.xyz*0.75*rockBig)*(1.0-0.8*rockOre)")}
        // The ore is grown together from long crystals, each turned its own way.
        ${set(v3, "rockQ", `floor(${v3}(dot(rockP,${v3}(0.8,0.5,0.33))/0.9,dot(rockP,${v3}(-0.6,0.75,0.28))/2.2,dot(rockP,${v3}(0.11,-0.42,0.9))/0.9)/(rockU*0.9)+0.6*rockJ.w)`)}
        ${set(f, "rockId", "rockDot(rockQ+0.5)")}
        ${set(f, "rockSharp", "1.0-smoothstep(0.35*rockU,1.3*rockU,rockPx)")}
        rockS=rockS+rockOre*rockSharp*1.9*(${v3}(rockId,rockDot(rockQ+11.5),rockDot(rockQ+23.5))-0.5);
        // The slope lies in the rock; the rock is turned about the upright.
        ${set(v3, "rockT", `${input}vRockTurn`)}
        rockS=${v3}(rockS.x*rockT.x-rockS.z*rockT.z,rockS.y,rockS.x*rockT.z+rockS.z*rockT.x);
        // Ore stands out of the rock as a ridge, or lies in it as a groove, with an edge of its own.
        ${set(f, "rockRim", "rockSeam*(1.0-smoothstep(0.0,0.38*rockU,rockEdge))")}
        ${set(v3, "rockDx", `dFdx(${input}vPositionW)`)}
        ${set(v3, "rockDy", `dFdy(${input}vPositionW)`)}
        ${set(v3, "rockR1", "cross(rockDy,normalW)")}
        ${set(v3, "rockR2", "cross(normalW,rockDx)")}
        ${set(f, "rockDet", "dot(rockDx,rockR1)")}
        ${set(v3, "rockUp", "(dFdx(rockEdge)*rockR1+dFdy(rockEdge)*rockR2)*sign(rockDet)")}
        rockS=rockS+rockUp/max(length(rockUp),0.000001)*rockRim*rockSharp*2.0*sign(${input}vRockVeinSkin.w);
        normalW=normalize(normalW-0.42*(rockS-normalW*dot(rockS,normalW)));
        surfaceAlbedo=surfaceAlbedo*(0.62+0.76*rockH)*(1.0-0.78*rockLine);
        // Metal shines at its edges; glass is deep in the middle.
        surfaceAlbedo=mix(surfaceAlbedo,${input}vRockVein.xyz*(0.45+0.75*rockId+0.2*rockH)*(1.0+0.9*rockRim*${input}vRockVeinSkin.x),rockOre);
        rockLit=rockOre*${input}vRockVeinSkin.z*(0.25+1.3*rockId)*smoothstep(0.0,0.9*rockU,rockEdge+0.25*rockU);`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `metallicRoughness=mix(${input}vRockSkin.xy,${input}vRockVeinSkin.xy,rockOre);
        metallicRoughness.y=clamp(metallicRoughness.y,0.05,1.0);`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        // A fresh cut is white-hot, then orange, then dark red, and then one sees what lies there.
        ${set(f, "rockHot", `clamp(${input}vRockHeat.x,0.0,1.0)*exp(-max(0.0,${gpu ? "uniforms." : ""}rockClock.x-${input}vRockHeat.y)/${COOLING_S.toFixed(1)})`)}
        ${set(v3, "rockFire", `mix(${v3}(0.55,0.02,0.0),${v3}(1.0,0.42,0.07),smoothstep(0.05,0.7,rockHot))`)}
        finalEmissive=finalEmissive+surfaceAlbedo*max(${input}vStoneAt.w,rockLit)+rockFire*rockHot*(1.2+2.6*rockHot);`,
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
  const heat = new Float32Array(4 * data.heat.length);
  data.heat.forEach((hot, i) =>
    heat.set([hot, madeAt, data.lines[2 * i]!, data.lines[2 * i + 1]!], 4 * i),
  );
  mesh.setVerticesData(HEAT, heat, false, 4);
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.isPickable = false;
  return mesh;
}
