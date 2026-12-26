/**
 * Rocks belong to the place where they lie: in a dark area they are colder and darker, their edges catch the
 * light of the sky, a strike lights the side that faces it, and thin cracks glow in some of them. In open
 * space nothing of this is there. All rocks of a scene share it.
 */
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";

type Three = [number, number, number];
export interface RockPlace {
  /** 0 to 1: how much of all this is there. */
  share: number;
  /** Light of the sky that comes up behind them. */
  rim: Three;
  /** The strike: scene metres from the ship, and its light. */
  strikeAt: Three;
  strike: Three;
  /** Rocks are heavy stone: fog lies behind them and at their foot, only thin wisps cross them, and a
   * strike throws their shadow into the fog. The proposed rocks (`mining/look`) turn it on. */
  heavy: boolean;
}
const all = new WeakMap<Scene, RockPlace>();
export function rockPlace(scene: Scene): RockPlace {
  let place = all.get(scene);
  if (!place)
    all.set(
      scene,
      (place = {
        ...{ share: 0, rim: [0, 0, 0] },
        ...{ strikeAt: [0, 0, 0], strike: [0, 0, 0] },
        heavy: false,
      }),
    );
  return place;
}
/** How rocks look in a dark area, whatever their shape: what is left of their own colour, and how
 * strongly the light of the sky shows on their edges and in their cracks. */
export const ROCK_PLACE_LOOK = {
  tint: [0.5, 0.72, 0.7] as Three,
  edge: 1.9,
  cracks: 2.3,
};
const NAMES = ["rockRim", "rockStrikeAt", "rockStrike"];

export class RockPlaceLight extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, "RockPlaceLight", 193, {}, true, true);
    this.doNotSerialize = true;
  }
  override getClassName() {
    return "RockPlaceLight";
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: NAMES.map((name) => ({ name, size: 4, type: "vec4" })),
      fragment:
        language === ShaderLanguage.GLSL
          ? NAMES.map((n) => `uniform vec4 ${n};`).join("\n")
          : "",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const { share, rim, strikeAt, strike } = rockPlace(scene);
    buffer.updateFloat4("rockRim", ...rim, share);
    buffer.updateFloat4("rockStrikeAt", ...strikeAt, 0);
    buffer.updateFloat4("rockStrike", ...strike, 0);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL,
      three = gpu ? "vec3f" : "vec3",
      four = gpu ? "vec4f" : "vec4",
      out = gpu ? "vertexOutputs." : "",
      varying = gpu ? "varying vRockAt: vec4f;" : "varying vec4 vRockAt;";
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        // The place on the rock, and a number of its own: about one in three has cracks that glow.
        CUSTOM_VERTEX_MAIN_END: `${out}vRockAt=${four}(positionUpdated,fract(length((finalWorld*${four}(1.0,0.0,0.0,0.0)).xyz)*7.31));`,
      };
    if (type !== "fragment") return null;
    const { tint, edge, cracks } = ROCK_PLACE_LOOK,
      n = (x: number) => x.toFixed(3);
    const u = gpu ? "uniforms." : "",
      v = gpu ? "fragmentInputs." : "",
      f1 = gpu ? "let" : "float",
      f3 = gpu ? "let" : "vec3";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
if (${u}rockRim.w > 0.001) {
  ${f3} rockAt = ${v}vRockAt.xyz * 1.15 + ${v}vRockAt.w * 5.0;
  // Straight pieces that break at an angle, as stone does.
  ${f3} rockBend = abs(fract(rockAt.yzx * 1.7) - 0.5) * 0.42 + abs(fract(rockAt.zxy * 4.3 + 0.3) - 0.5) * 0.17;
  ${f3} rockWave = abs(fract(rockAt + rockBend) - 0.5);
  ${f1} rockLine = min(rockWave.x, rockWave.z + 0.012);
  ${f1} rockCrack = smoothstep(0.017, 0.004, rockLine) * step(${v}vRockAt.w, 0.34) * smoothstep(0.2, 0.9, sin(rockAt.x * 4.1 + rockAt.z * 3.3));
  ${f1} rockEdge = pow(1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0), 2.5);
  ${f3} rockWay = ${u}rockStrikeAt.xyz - ${v}vPositionW;
  ${f1} rockFar = dot(rockWay, rockWay);
  ${f1} rockLit = max(0.0, dot(normalW, rockWay * ${gpu ? "inverseSqrt" : "inversesqrt"}(max(rockFar, 1.0)))) / (1.0 + rockFar / 9000.0);
  ${f3} rockHere = color.rgb * ${three}(${tint.map(n).join(", ")}) + ${u}rockRim.rgb * (rockEdge * ${n(edge)} + rockCrack * ${n(cracks)}) + ${u}rockStrike.rgb * rockLit * (0.35 + color.rgb * 2.0);
  color = ${four}(mix(color.rgb, rockHere, ${u}rockRim.w), color.a);
}`,
    };
  }
}
