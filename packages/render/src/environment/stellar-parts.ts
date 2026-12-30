import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";

/** What every kind of star is made of. The middle is at zero and its radius is one. */
export interface StarPart {
  root: TransformNode;
  meshes: Mesh[];
  materials: ShaderMaterial[];
  /** `eye` and `ship`: the camera and the own ship seen from the middle of the star, in its radii. `pixels`: half its
   * size. */
  update(time: number, eye: Vector3, pixels: number, ship: Vector3): void;
}
/** The sky as it is now, for a star that bends it: its pictures and tints for a shader with `skyPlates`. */
export interface StarSky {
  cube?(): BaseTexture | undefined;
  bind(material: ShaderMaterial): void;
}
/** A plane that looks at the camera; `vRel` is its place seen from the star, in radii. */
export const quadVertex = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
uniform float radius;
uniform vec3 eye;
/** So many times farther from the eye than the middle of the star, and as much larger: it looks the same. */
uniform float planeDepth;
varying vec3 vRel;
void main(){
 vRel=mat3(world)*position/radius;
 vec3 cameraPosition=world[3].xyz+eye*radius,at=(world*vec4(position,1.)).xyz;
 gl_Position=viewProjection*vec4(cameraPosition+(at-cameraPosition)*planeDepth,1.);
 // The far end of the view does not cut it off.
 gl_Position.z=min(gl_Position.z,gl_Position.w*.9999);
}`;
/** What the ray through a pixel passes nearest to: exact from every camera, also from close by. */
export const nearest = /* glsl */ `
vec4 nearest(vec3 eye,vec3 at){
 vec3 d=normalize(at-eye);float along=-dot(eye,d);
 vec3 q=eye+d*along;float b=length(q);
 return vec4(q/max(b,.0001),along>0.?b:1e3);
}`;
/** How much larger a plane through the middle must be, so that light up to `reach` fits on it. */
export function planeFor(reach: number, eye: Vector3) {
  const away = Math.max(eye.length(), reach * 1.05);
  return away / Math.sqrt(away * away - reach * reach);
}

export const quadVertexWGSL = /* wgsl */ `
attribute position: vec3f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform radius: f32;
uniform eye: vec3f;
uniform planeDepth: f32;
varying vRel: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vRel = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position / uniforms.radius;
  let cameraPosition = uniforms.world[3].xyz + uniforms.eye * uniforms.radius;
  let at = (uniforms.world * vec4f(vertexInputs.position, 1.)).xyz;
  var place: vec4f = uniforms.viewProjection * vec4f(cameraPosition + (at - cameraPosition) * uniforms.planeDepth, 1.);
  place.z = min(place.z, place.w * .9999);
  vertexOutputs.position = place;
}
`;

export const nearestWGSL = /* wgsl */ `
fn nearest(eye: vec3f, at: vec3f) -> vec4f {
  let d = normalize(at - eye);
  let along = -dot(eye, d);
  let q = eye + d * along;
  let b = length(q);
  return vec4f(q / max(b, .0001), select(1e3, b, along > 0.));
}
`;
