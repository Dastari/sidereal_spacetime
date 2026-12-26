/**
 * What makes the sign material a display: a page that has just changed comes on from one side, and
 * the arrows of a way out light up one after the other. All of it is worked out in the shader from
 * three numbers of each vertex (`SignQuads.display`), so a running arrow costs no upload. The code
 * is always in the material: an alarm never waits for a shader.
 */
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Scene } from "@babylonjs/core/scene";

const NAME = "SignDisplay";
export const DISPLAY_ATTRIBUTE = "signDisplay";
/** From one edge of a panel to the other, seconds. */
export const PAGE_CHANGE_S = 0.45;
/** One light runs along a row of arrows in this time: far below three flashes a second. */
export const ARROW_ROUND_S = 1.5;
/** An arrow between two lights. It never goes out. */
const ARROW_REST = 0.3;

export class SignDisplay extends MaterialPluginBase {
  seconds = 0;
  still = false;
  constructor(
    material: Material,
    /** Seconds until the light comes by again, and how bright an arrow is before that. */
    private readonly round = ARROW_ROUND_S,
    private readonly rest = ARROW_REST,
  ) {
    super(material, NAME, 210);
    this.doNotSerialize = true;
    this._enable(true);
  }
  override getClassName() {
    return NAME;
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getAttributes(attributes: string[]) {
    attributes.push(DISPLAY_ATTRIBUTE);
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "signNow", size: 4, type: "vec4" }],
      fragment: language === ShaderLanguage.GLSL ? "uniform vec4 signNow;" : "",
    };
  }
  override bindForSubMesh(
    buffer: UniformBuffer,
    _scene: Scene,
    _engine: AbstractEngine,
  ) {
    const { seconds, still, round, rest } = this;
    buffer.updateFloat4("signNow", seconds, still ? 1 : 0, 1 / round, rest);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? `attribute ${DISPLAY_ATTRIBUTE}: vec3f;\nvarying vSign: vec3f;`
          : `attribute vec3 ${DISPLAY_ATTRIBUTE}; varying vec3 vSign;`,
        CUSTOM_VERTEX_MAIN_END: gpu
          ? `vertexOutputs.vSign=vertexInputs.${DISPLAY_ATTRIBUTE};`
          : `vSign=${DISPLAY_ATTRIBUTE};`,
      };
    if (type !== "fragment") return null;
    const now = gpu ? "uniforms.signNow" : "signNow",
      at = gpu ? "fragmentInputs.vSign" : "vSign",
      num = gpu ? "let" : "float",
      three = gpu ? "vec3f" : "vec3";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vSign: vec3f;"
        : "varying vec3 vSign;",
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        // The empty corners round a letter hide nothing: a panel writes depth.
        if(color.a<0.02){discard;}
        ${num} signFront=(${now}.x-${at}.y)*${(1 / PAGE_CHANGE_S).toFixed(4)}+${now}.y*1000.0;
        ${num} signOn=step(${at}.x,signFront);
        ${num} signEdge=signOn*(1.0-smoothstep(0.0,0.07,signFront-${at}.x))*step(signFront,1.07);
        ${num} signTurn=fract(${now}.x*${now}.z-${at}.z);
        ${num} signGlow=mix(mix(1.0,${now}.w,smoothstep(0.05,0.8,signTurn)),1.0,${now}.y);
        color=vec4${gpu ? "f" : ""}(mix(${three}(0.02,0.028,0.045),color.rgb,signOn)+${three}(0.75,0.85,1.0)*signEdge*0.55,color.a*mix(1.0,signGlow,step(-0.5,${at}.z)));
      `,
    };
  }
}
