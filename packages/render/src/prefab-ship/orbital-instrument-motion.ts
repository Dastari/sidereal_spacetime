import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { Playback } from "../orbital-motion";
import type { Transfer } from "./orbital-print";

// One static attribute on the existing print batch. Match the artist's 128 px
// design grid (218 for the wide screens), including the atlas sampling inset.
// The decimal part staggers adjacent screens without duplicating artwork.
const profiles: Partial<Record<Transfer["art"], number>> = {
  scanner: 1,
  course: 2,
  capacitor: 2,
  pulse: 3,
  comms: 4,
  chart: 4,
  garden: 5,
  manifest: 5,
  security: 5,
  patient: 5,
};

export function instrumentCoordinates(prints: readonly Transfer[]) {
  if (!prints.some((p) => profiles[p.art])) return;
  return prints.flatMap((p) => {
    const wide = p.width > p.height * 1.3;
    const width = wide ? 218 : 128;
    const inset = (2 * width) / (wide ? 128 : 64);
    const id = profiles[p.art];
    const profile = id
      ? id + 0.08 + 0.8 * (Math.abs(p.x * 0.37 + p.y * 0.71) % 1)
      : 0;
    return [
      [inset, 124],
      [width - inset, 124],
      [width - inset, 4],
      [inset, 4],
    ].flatMap(([x, y]) => [x, y, profile, wide ? 1 : 0]);
  });
}

// UVs, ink and mipmaps stay immutable during playback. The shader only touches
// lit glass. Safety labels, backplates and vent inserts remain printed metal.
export class InstrumentMotion extends MaterialPluginBase {
  private cycles = 0;
  private power = 1;
  constructor(material: StandardMaterial) {
    super(material, "OrbitalInstruments", 185, {}, true, true);
    this.doNotSerialize = true;
    material.metadata = { ...material.metadata, mutableMaterial: true };
  }
  override isCompatible(language: ShaderLanguage) {
    return language === ShaderLanguage.GLSL || language === ShaderLanguage.WGSL;
  }
  override getClassName() {
    return "OrbitalInstruments";
  }
  advance(delta: number, controls: Playback) {
    this.power =
      controls.state === "off"
        ? 0
        : controls.state === "overload"
          ? 2
          : (controls.display ?? 1);
    if (!controls.paused && this.power)
      this.cycles =
        (this.cycles +
          Math.min(0.1, Math.max(0, delta)) *
            (this.power === 2 ? 0.94 : 0.39)) %
        1;
  }
  override getAttributes(attributes: string[]) {
    attributes.push("instrumentFace");
  }
  override getUniforms(language = ShaderLanguage.GLSL) {
    return {
      ubo: [{ name: "instrumentClock", size: 2, type: "vec2" }],
      fragment:
        language === ShaderLanguage.WGSL ? "" : "uniform vec2 instrumentClock;",
    };
  }
  override bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat2("instrumentClock", this.cycles, this.power);
  }
  override getCustomCode(
    type: string,
    language = ShaderLanguage.GLSL,
  ): Record<string, string> | null {
    const gpu = language === ShaderLanguage.WGSL;
    if (type === "vertex")
      return {
        CUSTOM_VERTEX_DEFINITIONS: gpu
          ? "attribute instrumentFace: vec4f;\nvarying vInstrumentFace: vec4f;"
          : "attribute vec4 instrumentFace; varying vec4 vInstrumentFace;",
        CUSTOM_VERTEX_MAIN_END: gpu
          ? "vertexOutputs.vInstrumentFace=vertexInputs.instrumentFace;"
          : "vInstrumentFace=instrumentFace;",
      };
    if (type !== "fragment") return null;
    const local = gpu ? "let" : "float",
      pair = gpu ? "vec2f" : "vec2",
      triple = gpu ? "vec3f" : "vec3";
    const declarePair = gpu ? "let" : "vec2";
    const clock = gpu ? "uniforms.instrumentClock" : "instrumentClock";
    const face = gpu ? "fragmentInputs.vInstrumentFace" : "vInstrumentFace";
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gpu
        ? "varying vInstrumentFace: vec4f;"
        : "varying vec4 vInstrumentFace;",
      CUSTOM_FRAGMENT_BEFORE_FOG: `
      if (${face}.z > 0.5) {
        ${gpu ? "var" : "vec3"} screenInk = color.rgb;
        ${declarePair} xy = ${face}.xy;
        ${local} wide = ${face}.w;
        ${local} id = floor(${face}.z);
        ${local} phase = fract(${clock}.x + ${face}.z);
        if (${clock}.y <= 0.0) {
          screenInk = ${triple}(0.024,0.046,0.098) + 0.034 * (1.0-xy.y/128.0);
        } else {
          // Invert the transform of the compact dial above its diagnostics.
          ${declarePair} p = mix((xy-${pair}(14.0,2.0))/0.78,xy,wide)-64.0;
          ${local} radius = length(p);
          ${gpu ? "var" : "float"} trace = 0.0;
          ${local} alpha = phase * 6.2831853;
          if (id < 2.5) {
            ${declarePair} ray = ${pair}(cos(alpha),sin(alpha));
            ${local} head = dot(ray,p);
            ${local} side = dot(${pair}(-ray.y,ray.x),p);
            if (id < 1.5) {
              ${local} beam = 1.0-smoothstep(0.8,3.8,abs(side));
              ${local} fan = smoothstep(-22.0,0.0,side)*step(side,0.0);
              trace = (beam+0.33*fan)*step(0.0,head)*(1.0-smoothstep(38.0,42.0,radius));
            } else {
              trace = (1.0-smoothstep(2.0,5.5,abs(radius-36.0)))*smoothstep(0.8,0.995,head/max(1.0,radius));
            }
          } else if (id < 3.5) {
            trace = (1.0-smoothstep(1.0,6.0,abs(p.x+52.0-104.0*phase)))*smoothstep(9.0,15.0,p.y)*(1.0-smoothstep(38.0,43.0,p.y));
          } else if (id < 4.5) {
            trace = (1.0-phase)*(1.0-smoothstep(1.0,5.0,abs(radius-12.0-39.0*phase)));
          } else {
            trace = 0.65*(1.0-smoothstep(1.0,6.0,abs(p.y+42.0-84.0*phase)))*(1.0-smoothstep(36.0,44.0,abs(p.x)));
          }
          // A chasing cursor picks out the individual telemetry bars.
          ${declarePair} bar = mix((xy-${pair}(16.0,103.0))/${pair}(6.0,8.0),(xy-${pair}(135.0,84.0))/${pair}(11.0,21.0),wide);
          ${local} cursor = step(abs(bar.y),1.0)*step(abs(bar.x-floor(fract(phase*2.0)*7.0)),0.41);
          ${local} strength = dot(screenInk,${triple}(0.25,0.55,0.20));
          if (${clock}.y > 1.5) {
            screenInk = ${triple}(1.43,0.29+0.12*cos(2.0*alpha),0.09)*strength;
            // Keep the overload legible without relying only on the hue.
            if (xy.y < 15.0 || xy.y > 113.0) {
              ${local} stripe = step(0.48,fract((xy.x-xy.y)/18.0-phase));
              screenInk = mix(${triple}(0.10,0.024,0.019),${triple}(1.0,0.72,0.14),stripe);
            }
          }
          ${gpu ? "var" : "vec3"} phosphor = mix(${triple}(0.42,0.91,1.0),screenInk,0.28);
          if (${clock}.y > 1.5) { phosphor = ${triple}(1.0,0.66,0.19); }
          screenInk += phosphor * (trace + cursor*strength*0.86);
          screenInk *= min(1.0, ${clock}.y);
          // Low supply retains a readable dial with a steady amber warning rail.
          if (${clock}.y < 0.5 && xy.y < 14.0) {
            ${local} hatch = step(0.42, fract((xy.x-xy.y)/16.0));
            screenInk = mix(${triple}(0.10,0.05,0.01),${triple}(0.98,0.46,0.04),hatch);
          }
        }
        color = ${gpu ? "vec4f" : "vec4"}(screenInk,color.a);
      }`,
    };
  }
}
