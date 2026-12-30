import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { useNativeShaders } from "./native-shaders";

import { ENTRY_BEAM_MS } from "@sidereal/sim/body";
export { ENTRY_BEAM_MS };

/** Optional envelope for a confined landing. All dimensions are in metres
 * relative to the accepted pose. Length is the half-extent along local Z. */
export interface BeamVolume {
  base: number;
  height: number;
  radius: number;
  length: number;
  fixed: boolean;
}
/** Same flight in both directions. The beam is established before the
 * slight compression and accelerated take-off. Distances are metres. */
export function entryPose(elapsed: number, arrival: boolean) {
  const t = Math.max(0, Math.min(1, elapsed / ENTRY_BEAM_MS));
  const phase = arrival ? 1 - t : t;
  const pull = Math.max(0, Math.min(1, (phase - 0.405) / 0.32));
  const snap = pull ** 3;
  const brace = Math.max(0, 1 - Math.abs(phase - 0.405) / 0.09);
  return {
    phase,
    lift: 3.8 * snap,
    stretch: 1 - 0.055 * brace + 0.32 * Math.sin(pull * Math.PI),
    width: 1 - 0.9999 * Math.min(1, snap * 1.45),
  };
}

const vertexSource = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 surface;
void main(){
 surface=vec2(uv.x,position.y+3.0);
 gl_Position=worldViewProjection*vec4(position,1.);
}`;
const fragmentSource = `precision highp float;
varying vec2 surface;
uniform float phase;
uniform float landing;
// Quantised trails use the same lane pattern as the hyperspace tunnel.
float hash31(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
float runs(vec2 p,float count,float seed,float lengthScale){
 float lane=floor(p.x*count);
 float h=hash31(vec3(lane,seed,1.));
 float u=(phase*(6.+h*4.)-p.y)*lengthScale+h*37.;
 float on=step(.67,hash31(vec3(floor(u),lane,seed)));
 float across=abs(fract(p.x*count)-.5);
 float tail=floor((1.-fract(u))*10.)*.1;
 return on*tail*tail*tail*(1.-smoothstep(.15,.4,across));
}
void main(){
 float y=surface.y;
 float heat=smoothstep(0.,.16,phase)*(1.-smoothstep(.74,1.,phase));
 float edge=smoothstep(-.2,.2,phase*8.-y)*(1.-smoothstep(3.4,6.,y));
 float flash=exp(-abs(phase-.595)*14.);
 float sweep=exp(-abs(y-3.*smoothstep(.38,.74,phase))*13.);
 float facets=pow(abs(2.*fract(surface.x*12.)-1.),16.);
 float rays=runs(surface,112.,2.,.84)+runs(surface,319.,11.,2.)*1.35;
 vec3 color=vec3(.05,.46,1.)*(.075+facets*.32+.24*flash)
  +vec3(.22,.98,1.)*(rays+sweep*.62+exp(-y*12.))
  +vec3(.55,.23,1.)*runs(surface,183.,23.,1.3);
 if(landing>.5){
  // The cabin column can be only a few pixels wide at ship overview.
  // Carry a broad luminous front from the top of the capsule to the deck.
  float age=1.-phase;
  float front=6.-6.35*smoothstep(0.,.49,age);
  heat=smoothstep(0.,.07,age)*(1.-smoothstep(.60,1.,age));
  edge=smoothstep(front-.6,front+.2,y);
  float band=exp(-abs(y-front)*2.);
  color=vec3(.035,.36,.83)*(.82+.30*facets)
   +vec3(.35,.88,1.)*(band+.36*runs(surface,18.,2.,.75)+.25*rays);
 }
 gl_FragColor=vec4(color,heat*edge);
}`;
/** The same beam for WebGPU without a translator. */
const wgsl = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform worldViewProjection: mat4x4f;
varying surface: vec2f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.surface = vec2f(vertexInputs.uv.x, vertexInputs.position.y + 3.0);
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying surface: vec2f;
uniform phase: f32;
uniform landing: f32;
fn hash31(at: vec3f) -> f32 {
  var p = fract(at * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
fn runs(p: vec2f, count: f32, seed: f32, lengthScale: f32) -> f32 {
  let lane = floor(p.x * count);
  let h = hash31(vec3f(lane, seed, 1.));
  let u = (uniforms.phase * (6. + h * 4.) - p.y) * lengthScale + h * 37.;
  let on = step(.67, hash31(vec3f(floor(u), lane, seed)));
  let across = abs(fract(p.x * count) - .5);
  let tail = floor((1. - fract(u)) * 10.) * .1;
  return on * tail * tail * tail * (1. - smoothstep(.15, .4, across));
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let surface = fragmentInputs.surface;
  let phase = uniforms.phase;
  let y = surface.y;
  var heat = smoothstep(0., .16, phase) * (1. - smoothstep(.74, 1., phase));
  var edge = smoothstep(-.2, .2, phase * 8. - y) * (1. - smoothstep(3.4, 6., y));
  let flash = exp(-abs(phase - .595) * 14.);
  let sweep = exp(-abs(y - 3. * smoothstep(.38, .74, phase)) * 13.);
  let facets = pow(abs(2. * fract(surface.x * 12.) - 1.), 16.);
  let rays = runs(surface, 112., 2., .84) + runs(surface, 319., 11., 2.) * 1.35;
  var color = vec3f(.05, .46, 1.) * (.075 + facets * .32 + .24 * flash)
    + vec3f(.22, .98, 1.) * (rays + sweep * .62 + exp(-y * 12.))
    + vec3f(.55, .23, 1.) * runs(surface, 183., 23., 1.3);
  if (uniforms.landing > .5) {
    let age = 1. - phase;
    let front = 6. - 6.35 * smoothstep(0., .49, age);
    heat = smoothstep(0., .07, age) * (1. - smoothstep(.60, 1., age));
    edge = smoothstep(front - .6, front + .2, y);
    let band = exp(-abs(y - front) * 2.);
    color = vec3f(.035, .36, .83) * (.82 + .30 * facets)
      + vec3f(.35, .88, 1.) * (band + .36 * runs(surface, 18., 2., .75) + .25 * rays);
  }
  fragmentOutputs.color = vec4f(color, heat * edge);
}`,
};

interface PreparedBeam {
  column: Mesh;
  material: ShaderMaterial;
  inUse: boolean;
}
const preparedBeams = new WeakMap<Scene, PreparedBeam>();

function createBeamResources(scene: Scene) {
  const column = CreateCylinder(
    "entry-transit",
    { height: 6, diameter: 1.16, tessellation: 48, cap: 0 },
    scene,
  );
  column.isPickable = false;
  const native = useNativeShaders(scene);
  const material = new ShaderMaterial(
    "entry-transit",
    scene,
    native ? wgsl : { vertexSource, fragmentSource },
    {
      shaderLanguage: native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "phase", "landing"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  material.setFloat("phase", 0);
  material.setFloat("landing", 0);
  column.material = material;
  return { column, material };
}

/** Pre-create and compile the departure column mesh and shader before the first
 * press so frame 0 of the beam incurs no shader compile or geometry upload. */
export function prepareEntryBeam(scene: Scene): Promise<void> {
  let entry = preparedBeams.get(scene);
  if (!entry || entry.column.isDisposed()) {
    const { column, material } = createBeamResources(scene);
    column.setEnabled(false);
    entry = { column, material, inUse: false };
    preparedBeams.set(scene, entry);
    scene.onDisposeObservable.addOnce(() => preparedBeams.delete(scene));
  }
  return entry.material.forceCompilationAsync(entry.column).catch(() => {});
}

/** A depth-tested volume in the subject's own coordinate frame. No mutation
 * survives the draw pass, so the camera, controls and simulation use the deck pose. */
export function createEntryBeam(
  subject: TransformNode,
  arrival: boolean,
  volume?: BeamVolume,
) {
  const scene = subject.getScene();
  const pooled = !arrival && !volume ? preparedBeams.get(scene) : undefined;
  const reuse = !!pooled && !pooled.inUse && !pooled.column.isDisposed();
  let column: Mesh;
  let material: ShaderMaterial;
  if (reuse && pooled) {
    pooled.inUse = true;
    column = pooled.column;
    material = pooled.material;
    column.scaling.set(1, 1, 1);
    column.rotation.set(0, 0, 0);
    material.setFloat("phase", 0);
    material.setFloat("landing", 0);
    column.setEnabled(true);
  } else {
    ({ column, material } = createBeamResources(scene));
  }
  column.parent = subject.parent;
  if (volume)
    column.scaling.set(
      volume.radius / 0.58,
      volume.height / 6,
      volume.length / 0.58,
    );
  material.setFloat("landing", arrival && volume ? 1 : 0);
  const scale = subject.scaling.clone();
  let start: number | undefined,
    elapsed = 0,
    returning = false,
    released = false;
  function dispose() {
    if (released) return;
    released = true;
    if (reuse && pooled && !scene.isDisposed && !column.isDisposed()) {
      column.setEnabled(false);
      column.parent = null;
      material.setFloat("phase", 0);
      material.setFloat("landing", 0);
      pooled.inUse = false;
      return;
    }
    column.dispose();
    material.dispose();
  }
  return {
    column,
    dispose,
    /** Hold the last picture only once the full departure has been drawn. */
    get departed() {
      return !arrival && !returning && elapsed >= ENTRY_BEAM_MS;
    },
    /** Retrace only the part of the departure that was actually shown. */
    reverse() {
      if (arrival || returning) return;
      returning = true;
      start = undefined;
    },
    draw(now: number, render: () => void, startedAt?: number) {
      if (released || subject.isDisposed()) {
        dispose();
        render();
        return false;
      }
      // A spectator may first see a landing halfway through it.
      start ??= returning ? now + elapsed : (startedAt ?? now);
      // Keep the beam clock monotonic: a late or jittered frame never jumps
      // backward and never stretches the departure past ENTRY_BEAM_MS.
      elapsed = returning
        ? Math.max(0, Math.min(elapsed, start - now))
        : Math.min(ENTRY_BEAM_MS, Math.max(elapsed, now - start));
      if (
        (arrival && elapsed >= ENTRY_BEAM_MS) ||
        (returning && elapsed <= 0)
      ) {
        dispose();
        render();
        return false;
      }
      const pose = entryPose(elapsed, arrival);
      column.position.copyFrom(subject.position);
      column.position.y += volume ? volume.base + volume.height / 2 : 3;
      if (volume) column.rotation.y = subject.rotation.y;
      material.setFloat("phase", pose.phase);
      const y = subject.position.y;
      scale.copyFrom(subject.scaling);
      if (volume) {
        if (!volume.fixed) {
          // Fold into the top of the occupied space. As the feet descend
          // the head remains below its normal height, even under a roof.
          const pull = Math.min(0.9999, pose.lift / 3.8);
          const stretch = Math.min(1 - pull, pose.stretch);
          subject.position.y +=
            volume.base * (1 - stretch) + volume.height * pull;
          subject.scaling.set(
            scale.x * pose.width,
            scale.y * stretch,
            scale.z * pose.width,
          );
        }
      } else {
        subject.position.y += pose.lift;
        subject.scaling.set(
          scale.x * pose.width,
          scale.y * pose.stretch,
          scale.z * pose.width,
        );
      }
      try {
        render();
      } finally {
        subject.position.y = y;
        subject.scaling.copyFrom(scale);
      }
      return true;
    },
  };
}
