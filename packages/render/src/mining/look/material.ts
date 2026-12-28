import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Buffer, VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../../mesh-roles";
import { canAppear } from "../../appear-fade";
import { alwaysOpens } from "../../see-player";
import { applySurfaceFinish } from "../../molded-plastic";
import { ROCK_PLACE_LOOK, rockPlace } from "../../environment/rock-place";
import { CORNER, CORNER_BYTES, PACK, packRock, type PackedRock } from "./job";
import type { RockSkin } from "./rock";

const SKIN = "rockSkin",
  VEIN = "rockVein",
  VEIN_SKIN = "rockVeinSkin",
  LINES = "rockLines",
  HEAT = "rockHeat";
/** Seconds until a cut has a third of its heat left. */
export const COOLING_S = 1.7;
/** One material for every rock: what a place is made of stands in its corners, and a fine grain is worked
 * out in the shader. No texture. */
const VARYINGS = [
  ["vRockSkin", 4],
  // Place in the rock, and how much it glows.
  ["vStoneAt", 4],
  // Colour of the ore, and how wide its seams are.
  ["vRockVein", 4],
  ["vRockVeinSkin", 4],
  // How the rock is turned: its x axis in the picture.
  ["vRockTurn", 3],
  // Heat of the cut when the rock was made, when that was, and metres to the main and the side crack.
  ["vRockHeat", 4],
] as const;
/** As `packRock` lays them down. */
const ATTRIBUTES = [
  [SKIN, 4],
  [VEIN, 4],
  [VEIN_SKIN, 4],
  [LINES, 2],
  [HEAT, 2],
] as const;
/** The place where the rocks lie (`rock-place.ts`): how much of it and its light, the strike, and the light of that. */
const PLACE = [
  "rockClock",
  "placeSky",
  "placeStrikeAt",
  "placeStrike",
  "rockOpen",
  "rockAim",
];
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
    attributes.push(...ATTRIBUTES.map(([name]) => name));
  }
  /** Seconds on the clock by which cuts cool. */
  now = 0;
  /** What the lamps that lie on it have lost of their light, 0 to 1. */
  lost = 0;
  /** Where it opens and how far, metres in the scene: nothing is drawn inside of that. */
  open = { x: 0, z: 0, radius: 0 };
  /** Where a scanner or a mining laser points, metres in the scene: ore glints there. */
  aim = { x: 0, z: 0, radius: 0, strength: 0 };
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: PLACE.map((name) => ({ name, size: 4, type: "vec4" })),
      fragment:
        language === ShaderLanguage.GLSL
          ? PLACE.map((name) => `uniform vec4 ${name};`).join("\n")
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const { share, rim, strikeAt, strike } = rockPlace(scene);
    buffer.updateFloat4("rockClock", this.now, this.lost, 0, 0);
    // In the shader a place is counted from the eye.
    const { open, aim } = this,
      eye = scene.floatingOriginOffset;
    buffer.updateFloat4(
      "rockOpen",
      open.x - eye.x,
      open.z - eye.z,
      open.radius,
      0,
    );
    buffer.updateFloat4(
      "rockAim",
      aim.x - eye.x,
      aim.z - eye.z,
      aim.radius,
      aim.strength,
    );
    buffer.updateFloat4("placeSky", ...rim, share);
    buffer.updateFloat4(
      "placeStrikeAt",
      strikeAt[0] - eye.x,
      0,
      strikeAt[2] - eye.z,
      0,
    );
    buffer.updateFloat4("placeStrike", ...strike, 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex") {
      const a = gpu ? "vertexInputs." : "",
        o = gpu ? "vertexOutputs." : "",
        [two, three, four] = gpu
          ? ["vec2f", "vec3f", "vec4f"]
          : ["vec2", "vec3", "vec4"];
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? [
              ...ATTRIBUTES.map(([n, k]) => `attribute ${n}: vec${k}f;`),
              ...VARYINGS.map(([n, k]) => `varying ${n}: vec${k}f;`),
            ].join("\n")
          : [
              ...ATTRIBUTES.map(([n, k]) => `attribute vec${k} ${n};`),
              ...VARYINGS.map(([n, k]) => `varying vec${k} ${n};`),
            ].join(" "),
        // Colours come as roots (`packRock`). A mesh without any is no rock, but must not fail.
        CUSTOM_VERTEX_MAIN_END: `
          ${o}vStoneAt=${four}(positionUpdated,0.0);
#ifdef VERTEXCOLOR
          ${o}vColor=${four}(${a}color.rgb*${a}color.rgb*${PACK.colour.toFixed(1)},1.0);
          ${o}vStoneAt.w=${a}color.a*${a}color.a*${PACK.colour.toFixed(1)};
#endif
          ${o}vRockSkin=${a}${SKIN};
          ${o}vRockVein=${four}(${a}${VEIN}.rgb*${a}${VEIN}.rgb,${a}${VEIN}.w)*${four}(${three}(${PACK.colour.toFixed(1)}),${PACK.wide.toFixed(1)});
          ${o}vRockVeinSkin=${a}${VEIN_SKIN}*${four}(1.0,1.0,${PACK.glow.toFixed(1)},2.0)-${four}(0.0,0.0,0.0,1.0);
          ${o}vRockTurn=normalize((finalWorld*${four}(1.0,0.0,0.0,0.0)).xyz);
          ${o}vRockHeat=${four}(${a}${HEAT},${two}(${a}${LINES})*${PACK.lines.toFixed(1)});`,
      };
    }
    if (type !== "fragment") return null;
    const [f, v3, v4] = gpu
        ? ["f32", "vec3f", "vec4f"]
        : ["float", "vec3", "vec4"],
      set = (kind: string, name: string, value: string) =>
        gpu ? `var ${name}: ${kind}=${value};` : `${kind} ${name}=${value};`,
      input = gpu ? "fragmentInputs." : "",
      uniform = gpu ? "uniforms." : "",
      [ddx, ddy] = gpu ? ["dpdx", "dpdy"] : ["dFdx", "dFdy"],
      { edge } = ROCK_PLACE_LOOK,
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
        )}
        // The nearest of uneven crystals about 1 wide: how sharp its edge is here, and a number of its own.
        ${fn(
          "rockShard",
          v4,
          `${set(v3, "i", "floor(p-0.5)")} ${set(f, "one", "9.0")} ${set(f, "two", "9.0")} ${set(v3, "who", "i")}
           for(${gpu ? "var n: i32=0" : "int n=0"};n<8;n++){
             ${set(v3, "c", `i+${v3}(${f}(n&1),${f}((n>>1)&1),${f}((n>>2)&1))`)}
             ${set(v3, "o", `c+0.2+0.6*${v3}(rockDot(c+0.5),rockDot(c+19.5),rockDot(c+37.5))-p`)}
             ${set(f, "d", "dot(o,o)")}
             if(d<one){two=one;one=d;who=c;}else if(d<two){two=d;}
           }
           return ${v4}(rockDot(who+7.5),rockDot(who+3.5),rockDot(who+13.5),sqrt(two)-sqrt(one));`,
        )}`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        // The high part of a large rock opens round the ship, with an edge of fine dots.
        if(${uniform}rockOpen.z>0.0){
          ${set(f, "openAt", `distance(${input}vPositionW.xz,${uniform}rockOpen.xy)`)}
          ${set(f, "openDot", `length(fract(${gpu ? "fragmentInputs.position" : "gl_FragCoord"}.xy/5.0)-0.5)*1.42`)}
          if(openDot<clamp((${uniform}rockOpen.z-openAt)/7.0,0.0,1.001)){discard;}
        }
        ${set(v3, "rockP", `${input}vStoneAt.xyz`)}
        ${set(f, "rockPx", `length(fwidth(rockP))`)}
        // From afar the grain is finer than a pixel and goes away.
        ${set(f, "rockNear", "1.0-smoothstep(0.14,0.42,rockPx)")}
        ${set(f, "rockFine", "1.0-smoothstep(0.05,0.16,rockPx)")}
        ${set(f, "rockU", `max(${input}vRockSkin.w,0.05)`)}
        ${set(f, "rockBig", "smoothstep(0.3,0.7,rockU)*(1.0-smoothstep(0.35,1.1,rockPx))")}
        // Noise lies in a grid; turned and bent, one does not see it.
        ${set(v3, "rockV", `${v3}(dot(rockP,${v3}(0.72,0.61,0.33)),dot(rockP,${v3}(-0.64,0.41,0.65)),dot(rockP,${v3}(0.26,-0.68,0.69)))`)}
        // The coarse crystals use the first two grains even beyond rockNear.
        // The last grain and grit affect only the finest relief.
        ${set(v4, "rockE", `${v4}(0.0)`)}
        ${set(v4, "rockA", `${v4}(0.0)`)}
        ${set(v4, "rockB", `${v4}(0.0)`)}
        ${set(f, "rockGrit", "0.0")}
        if(rockNear>0.0||rockBig>0.0){
          rockE=rockGrain(rockP.zxy*0.27+3.1);
          rockA=rockGrain(rockV*2.3+1.7*rockE.xyz);
        }
        if(rockFine>0.0){
          rockB=rockGrain(rockV.zxy*7.9+rockA.xyz*0.8);
          rockGrit=rockDot(floor(rockV*21.0+rockB.xyz));
        }
        // Half the width of a main seam, how wide the ore is here, and the ragged line of the cracks.
        ${set(f, "rockWide", `${input}vRockVein.w`)}
        ${set(v4, "rockJ", "rockGrain(rockP/(rockU*3.2)+7.3)")}
        ${set(v4, "rockK", `${v4}(0.0)`)}
        if(rockWide>0.0){rockK=rockGrain(rockP/(rockU*13.0)+3.9);}
        ${set(f, "rockMain", `abs(${input}vRockHeat.z+(rockJ.w-0.5)*1.3*rockU)`)}
        ${set(f, "rockSide", `abs(${input}vRockHeat.w-(rockJ.w-0.5)*1.0*rockU)`)}
        ${set(f, "rockSwell", "rockU*max(rockWide,0.0)*(0.35+1.3*rockK.w)")}
        ${set(f, "rockEdge", `max(rockSwell-rockMain,rockSwell*0.62*${input}vRockSkin.z-rockSide-0.02*rockU)`)}
        // Never softer than the triangles are wide.
        ${set(f, "rockSoft", "clamp(fwidth(rockEdge)*0.7,0.012,0.5)")}
        ${set(f, "rockSeam", "smoothstep(-rockSoft,rockSoft,rockEdge)*smoothstep(0.03,0.14,rockWide)")}
        rockOre=rockSeam;
        // The crack goes on as a dark line where there is no ore, and lies dark along the ore.
        ${set(f, "rockGap", `min(rockMain,rockSide+(1.0-${input}vRockSkin.z)*3.0*rockU)`)}
        ${set(f, "rockLine", `(1.0-rockOre)*step(0.001,abs(${input}vRockHeat.z)+abs(${input}vRockHeat.w))*max(0.8*(1.0-smoothstep(0.1*rockU,0.75*rockU,rockGap)),smoothstep(-0.7*rockU,-0.05*rockU,rockEdge)*smoothstep(0.03,0.14,rockWide))`)}
        // Large rocks have a coarser relief as well.
        ${set(v4, "rockG", `${v4}(0.0)`)}
        if(rockBig>0.0){rockG=rockShard(rockV.zxy*0.21+0.9*(rockE.w-0.5)+0.25*(rockA.w-0.5)+2.5);}
        ${set(f, "rockH", "0.5+0.26*(rockA.w-0.5)*rockNear+(0.45*(rockB.w-0.5)+0.3*(rockGrit-0.5))*rockFine+0.22*(rockG.x-0.5)*rockBig")}
        // Stone is chipped: small faces, each a little out of true, with a fine grain on them.
        ${set(v4, "rockD", `${v4}(0.0)`)}
        if(rockNear>0.0){rockD=rockShard(rockV*0.62+0.8*(rockA.w-0.5)+0.1*rockA.yzx);}
        ${set(v4, "rockF", `${v4}(0.0)`)}
        if(rockFine>0.0){rockF=rockShard(rockV.yzx*2.1+0.7*(rockB.w-0.5)+5.5);}
        ${set(v3, "rockS", "((rockD.xyz-0.5)*0.95*rockNear+(rockF.xyz-0.5)*0.75*rockFine+rockB.xyz*0.3*rockFine+(rockG.xyz-0.5)*0.75*rockBig)*(1.0-0.85*rockOre)")}
        ${set(v4, "rockC", `${v4}(0.5,0.5,0.5,0.3)`)}
        ${set(f, "rockSharp", "(1.0-smoothstep(0.3*rockU,1.1*rockU,rockPx))*smoothstep(0.12*rockU,0.6*rockU,rockSwell)")}
        if(rockOre>0.01&&rockSharp>0.0){rockC=rockShard(${v3}(dot(rockP,${v3}(0.8,0.5,0.33)),dot(rockP,${v3}(-0.6,0.75,0.28))*0.5,dot(rockP,${v3}(0.11,-0.42,0.9)))/(rockU*0.8)+1.4*rockJ.xyz);}
        // In a hairline, and from afar, one sees no single crystals.
        ${set(f, "rockId", "mix(0.5,rockC.x,rockSharp)")}
        // Light catches the edges of the crystals.
        ${set(f, "rockGlint", "(1.0-smoothstep(0.03,0.16,rockC.w))*rockSharp*rockOre")}
        rockS=rockS+rockOre*rockSharp*2.4*(rockC.xyz-0.5);
        // The slope lies in the rock; the rock is turned about the upright.
        ${set(v3, "rockT", `${input}vRockTurn`)}
        rockS=${v3}(rockS.x*rockT.x-rockS.z*rockT.z,rockS.y,rockS.x*rockT.z+rockS.z*rockT.x);
        // Ore stands out of the rock as a ridge, or lies in it as a groove, with an edge of its own.
        ${set(f, "rockRim", "rockSeam*(1.0-smoothstep(0.0,0.38*rockU,rockEdge))")}
        ${set(v3, "rockDx", `${ddx}(${input}vPositionW)`)}
        ${set(v3, "rockDy", `${ddy}(${input}vPositionW)`)}
        ${set(v3, "rockR1", "cross(rockDy,normalW)")}
        ${set(v3, "rockR2", "cross(normalW,rockDx)")}
        ${set(f, "rockDet", "dot(rockDx,rockR1)")}
        ${set(v3, "rockUp", `(${ddx}(rockEdge)*rockR1+${ddy}(rockEdge)*rockR2)*sign(rockDet)`)}
        rockS=rockS+rockUp/max(length(rockUp),0.000001)*rockRim*rockSharp*2.0*sign(${input}vRockVeinSkin.w);
        normalW=normalize(normalW-0.42*(rockS-normalW*dot(rockS,normalW)));
        surfaceAlbedo=surfaceAlbedo*(0.62+0.76*rockH)*(1.0+0.24*(rockD.x-0.5)*rockNear)*(1.0-0.78*rockLine);
        // Metal shines at its edges; glass is deep in the middle.
        surfaceAlbedo=mix(surfaceAlbedo,${input}vRockVein.xyz*(0.22+1.05*rockId*rockId+0.25*rockH)*(1.0+0.8*rockRim*${input}vRockVeinSkin.x),rockOre);
        surfaceAlbedo=mix(surfaceAlbedo,0.35+0.65*${input}vRockVein.xyz,rockGlint*0.3*rockC.y);
        rockLit=rockOre*${input}vRockVeinSkin.z*(0.12+1.9*rockId*rockId*rockId)*smoothstep(0.0,0.9*rockU,rockEdge+0.25*rockU);
        // In a dark area pale stone and ice are darker.
        surfaceAlbedo=surfaceAlbedo*mix(${v3}(1.0),${v3}(0.8,0.86,0.86)/(1.0+7.0*dot(surfaceAlbedo,${v3}(0.33))),${uniform}placeSky.w);
        // While a strike shines near by, only its light counts: one side bright, the other black.
        ${set(v3, "placeGap", `${uniform}placeStrikeAt.xyz-${input}vPositionW`)}
        // Counted along the plane, from a strike 200 m high, so that it is the same however far away one looks.
        placeGap.y=200.0;
        ${set(f, "placeNow", `min(1.0,2.6*max(${uniform}placeStrike.x,max(${uniform}placeStrike.y,${uniform}placeStrike.z)))/(1.0+dot(placeGap,placeGap)*dot(placeGap,placeGap)/400000000.0)`)}
        surfaceAlbedo=surfaceAlbedo*(1.0-0.42*placeNow);`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `metallicRoughness=mix(${input}vRockSkin.xy,${input}vRockVeinSkin.xy,rockOre);
        metallicRoughness.y=clamp(metallicRoughness.y,0.05,1.0);`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        // A fresh cut is white-hot, then orange, then dark red, and then one sees what lies there.
        ${set(f, "rockHot", `clamp(${input}vRockHeat.x,0.0,1.0)*exp(-max(0.0,${uniform}rockClock.x-${input}vRockHeat.y)/${COOLING_S.toFixed(1)})`)}
        ${set(v3, "rockFire", `mix(${v3}(0.55,0.02,0.0),${v3}(1.0,0.42,0.07),smoothstep(0.05,0.7,rockHot))`)}
        finalEmissive=finalEmissive+surfaceAlbedo*max(${input}vStoneAt.w*(1.0-${uniform}rockClock.y),rockLit)+rockFire*rockHot*(1.2+2.6*rockHot);
        // In open space the side to the sun stands out early from the black; its dark side stays as it is.
        finalDiffuse=finalDiffuse*(1.0+0.4*(1.0-${uniform}placeSky.w));
        // Pointed at, the ore glints: a gleam runs over the seams, single crystals flash, and a little light
        // lies on the stone beside them, so that the kind of ore is seen from afar.
        ${set(v3, "aimWay", `${input}vPositionW-${v3}(${uniform}rockAim.x,0.0,${uniform}rockAim.y)`)}
        ${set(f, "aimOn", `${uniform}rockAim.w*(1.0-smoothstep(${uniform}rockAim.z*0.9,${uniform}rockAim.z+0.001,length(aimWay.xz)))`)}
        if(aimOn>0.001){
          ${set(v3, "aimOre", `${input}vRockVein.xyz/max(0.05,max(${input}vRockVein.x,max(${input}vRockVein.y,${input}vRockVein.z)))`)}
          ${set(f, "aimWave", `pow(0.5+0.5*sin(${uniform}rockClock.x*2.6-(aimWay.x+aimWay.z)*4.0/max(1.0,${uniform}rockAim.z)),4.0)`)}
          ${set(f, "aimFlash", `pow(0.5+0.5*sin(${uniform}rockClock.x*3.4+rockId*37.0),16.0)*rockSharp`)}
          ${set(f, "aimBeside", "exp(min(0.0,rockEdge)/(0.9*rockU))*smoothstep(0.1*rockU,0.5*rockU,rockSwell)")}
          finalEmissive=finalEmissive+aimOn*aimOre*(rockOre*(0.22+0.75*aimWave+1.6*aimFlash)+(1.0-rockOre)*aimBeside*(0.05+0.13*aimWave));
        }
        // The light of the place: the sky behind the rock on its edges, a strike on the side that faces it,
        // and the seams, which shine so weakly that one sees it only here.
        if(${uniform}placeSky.w>0.001){
          // Heavy stone before a bright fog: one side takes its light, the other stays black. The top catches
          // a little of the sky and the edges none, or the rock would look like a bubble.
          ${set(f, "placeSide", `smoothstep(0.1,1.0,0.12+dot(normalW,${v3}(-0.74,0.22,-0.64)))`)}
          ${set(f, "placeTop", "smoothstep(0.1,1.0,normalW.y)")}
          ${set(f, "placeEdge", "pow(1.0-clamp(abs(dot(normalW,viewDirectionW)),0.0,1.0),4.0)*(0.14+0.86*placeSide)*(1.0-0.4*placeNow)")}
          ${set(v3, "placeWay", `${uniform}placeStrikeAt.xyz-${input}vPositionW`)}
          // A crack below the ships would light only the side that nobody sees: its light comes from beside the rock.
          placeWay.y=0.35*length(placeWay.xz);
          ${set(f, "placeFar", "dot(placeWay,placeWay)")}
          ${set(f, "placeLit", `max(0.0,dot(normalW,placeWay*${gpu ? "inverseSqrt" : "inversesqrt"}(max(placeFar,1.0))))/(1.0+placeFar/9000.0)`)}
          ${set(v3, "placeOre", `${input}vRockVein.xyz/max(0.05,max(${input}vRockVein.x,max(${input}vRockVein.y,${input}vRockVein.z)))`)}
          finalEmissive=finalEmissive+${uniform}placeSky.w*(${uniform}placeSky.xyz*placeEdge*${edge.toFixed(2)}*0.95
            +mix(${uniform}placeSky.xyz,${v3}(dot(${uniform}placeSky.xyz,${v3}(0.3,0.6,0.1))),0.85)*surfaceAlbedo*(0.4+6.0*placeSide*(1.0-0.75*placeNow)+3.4*placeTop+2.6*placeNow)
            +${uniform}placeStrike.xyz*placeLit*placeLit*(0.12+120.0*surfaceAlbedo)
            +placeOre*rockOre*(0.02+0.55*${input}vRockVeinSkin.z)*(0.3+1.4*rockId*rockId));
        }`,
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
  // The sun gives a rock its volume; the light from all around flattens it.
  material.directIntensity = 1.4;
  material.environmentIntensity = 0.55;
  material.maxSimultaneousLights = 6;
  const grain = new RockGrain(material);
  return Object.assign(material, {
    /** Cuts cool while this clock runs. */
    setClock(seconds: number) {
      grain.now = seconds;
    },
    /** The light of the lamps on it, 0 to 1: the power of a works sags. */
    setLamps(light: number) {
      grain.lost = 1 - light;
    },
    /** For the high part of a large rock: open round this place in the scene. */
    setOpen(x: number, z: number, radius: number) {
      grain.open = { x, z, radius };
    },
    /** The rock at this place in the scene is scanned or cut: its ore glints, `strength` 0 to 1. */
    setAim(x: number, z: number, radius: number, strength: number) {
      grain.aim = { x, z, radius, strength };
    },
  });
}
const NAMES: Record<keyof typeof CORNER, string> = {
    ...{ position: VertexBuffer.PositionKind, normal: VertexBuffer.NormalKind },
    ...{ color: VertexBuffer.ColorKind, skin: SKIN, vein: VEIN },
    ...{ veinSkin: VEIN_SKIN, lines: LINES },
  },
  TYPES = {
    float: VertexBuffer.FLOAT,
    byte: VertexBuffer.BYTE,
    short: VertexBuffer.SHORT,
    "unsigned byte": VertexBuffer.UNSIGNED_BYTE,
    "unsigned short": VertexBuffer.UNSIGNED_SHORT,
  };
/** `madeAt`: the clock of the material when its cuts were as hot as the heat of `data` says. */
export function rockMesh(
  data: RockSkin | PackedRock,
  material: PBRMaterial,
  madeAt = 0,
) {
  const rock = "asked" in data ? packRock(data, madeAt) : data,
    engine = material.getScene().getEngine(),
    mesh = setMeshRole(new Mesh("rock", material.getScene()), "environment"),
    corners = new Buffer(
      engine,
      rock.corners,
      false,
      CORNER_BYTES,
      false,
      false,
      true,
    );
  for (const [name, [byteOffset, size, type]] of Object.entries(CORNER))
    mesh.setVerticesBuffer(
      new VertexBuffer(engine, corners, NAMES[name as keyof typeof CORNER], {
        ...{ offset: byteOffset, stride: CORNER_BYTES, useBytes: true, size },
        ...{ type: TYPES[type], normalized: type !== "float" },
      }),
    );
  // Without it the shader reads 0, which is cold.
  if (rock.heat) mesh.setVerticesData(HEAT, rock.heat, false, 2);
  mesh.setIndices(rock.indices);
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.isPickable = false;
  // A rock over somebody opens round them.
  alwaysOpens(canAppear(mesh));
  return mesh;
}

const looks = new WeakMap<Scene, ReturnType<typeof createRockLook>>();
function createRockLook(scene: Scene) {
  const stone = rockMaterial(scene),
    /** For what stands higher than the ships on a large rock with a cut in it. */
    lid = rockMaterial(scene);
  let now = 0;
  return {
    stone,
    lid,
    /** Seconds; cuts cool by it. */
    get now() {
      return now;
    },
    setClock(seconds: number) {
      now = seconds;
      stone.setClock(seconds);
      lid.setClock(seconds);
    },
    setAim(...aim: Parameters<typeof stone.setAim>) {
      stone.setAim(...aim);
      lid.setAim(...aim);
    },
  };
}
/** The materials that all rocks of a scene share. */
export function rockLookOf(scene: Scene) {
  let look = looks.get(scene);
  if (!look) looks.set(scene, (look = createRockLook(scene)));
  return look;
}
