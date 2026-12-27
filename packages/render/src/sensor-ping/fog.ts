/**
 * How the fog answers a sensor ping: banks and wisps light up from inside along the front and glow on behind it,
 * and the front pushes the smoke a little. It only adds light to what is there. The fog gets no thinner, so
 * nothing shows through that was hidden. Each shader of the fog takes the same few lines from here.
 */
import type { Scene } from "@babylonjs/core/scene";
import { AFTERGLOW_S, MOST_PINGS } from "./wave";

export const PING_FOG_UNIFORMS = ["pingWave", "pingFade", "pingHue"] as const;
/** `at`: metres from the ship in the plane, x to the right and z to the south. */
export const PING_FOG_GLSL = /* glsl */ `
uniform vec4 pingWave[${MOST_PINGS}]; // where it was sent, from the ship, its front, metres that glow behind it
uniform vec4 pingFade[${MOST_PINGS}]; // light of the front, light behind it, metres it pushes, how wide it is
uniform vec4 pingHue; // its colour, and how many there are
/** x: light. yz: how far the smoke is pushed away, metres. */
vec3 pingFog(vec2 at){
 vec3 sum=vec3(0.);
 for(int i=0;i<${MOST_PINGS};i++){
  if(float(i)>=pingHue.w)break;
  vec2 d=at-pingWave[i].xy;
  float r=max(length(d),.01),x=(r-pingWave[i].z)/pingFade[i].w;
  float front=exp(-x*x),behind=x<0.?exp(x*pingFade[i].w/pingWave[i].w):0.;
  sum.x+=pingFade[i].x*front+pingFade[i].y*behind;
  sum.yz+=d/r*pingFade[i].z*(front+.45*behind)*smoothstep(0.,30.,r);
 }
 return sum;
}`;

export interface PingFog {
  wave: number[];
  fade: number[];
  hue: [number, number, number, number];
}
const all = new WeakMap<Scene, PingFog>();
export function pingFogOf(scene: Scene): PingFog {
  let fog = all.get(scene);
  if (!fog)
    all.set(
      scene,
      (fog = {
        wave: new Array<number>(MOST_PINGS * 4).fill(0),
        fade: new Array<number>(MOST_PINGS * 4).fill(0),
        hue: [0, 0, 0, 0],
      }),
    );
  return fog;
}
/** Metres that glow behind a front of this speed. */
export const glowM = (speedMs: number) => Math.max(20, speedMs * AFTERGLOW_S);

/** A material or an effect. */
interface Takes {
  setArray4(name: string, value: number[]): unknown;
}
export function bindPingFog(
  to: Takes,
  scene: Scene,
  setHue: (x: number, y: number, z: number, w: number) => unknown,
) {
  const { wave, fade, hue } = pingFogOf(scene);
  setHue(...hue);
  to.setArray4("pingWave", wave);
  to.setArray4("pingFade", fade);
}
