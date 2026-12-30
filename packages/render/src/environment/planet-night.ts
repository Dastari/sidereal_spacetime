/**
 * The night side of a planet. Its ground is lit from above like the ships, whichever side its star is on, and
 * its many materials stay as they are: one soft shade lies in front of it, turned towards the nearest star. The day
 * side is not touched, so it is as colourful as the planet was made.
 */
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { APPEAR_STEPS, leaveOutDots } from "../appear-fade";
import { useNativeShaders } from "../native-shaders";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";

/** The star stands so high over the plane, or from above exactly half of every planet would be dark. */
const LIFT = 0.75;
/** How many radii in front of the middle it lies: before mountains and clouds. */
const BEFORE = 1.35;
/** The shade reaches out to here, over what stands on the ground at the edge. */
const REACH = 1.2;
/** Radii that the ground fills all round. The moons of loose plates are less than round, and the shade would be seen
 * beside them. */
const WHOLE = 1.05,
  BROKEN: Readonly<Record<string, number>> = {
    "crystal-moon-1-r010": 0.92,
    "crystal-moon-2-r010": 0.84,
  };

export const planetNightVertex = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 viewProjection;
uniform mat4 world;
varying vec3 vOff;
void main(){
 vOff=mat3(world)*position/length(world[0].xyz);
 gl_Position=viewProjection*world*vec4(position,1.);
}`;
export const planetNightFragment = /* glsl */ `
precision highp float;
varying vec3 vOff;
uniform vec3 toStar;
uniform vec3 toEye;
uniform float dark;
uniform float whole;
uniform float steps;
void main(){
 // The same dots as the planet that it lies in front of.
 ${leaveOutDots("steps", ShaderLanguage.GLSL)}
 float r=length(vOff);
 vec3 n=vOff+toEye*sqrt(max(0.,1.-r*r));
 float day=dot(n/max(1.,r),toStar);
 float night=1.-smoothstep(-.52,.28,day);
 // The rim stays readable before dark space.
 vec3 rim=vec3(.05,.09,.17)*smoothstep(.84,1.,r)*(1.-smoothstep(1.,1.1,r));
 gl_FragColor=vec4(vec3(.006,.010,.030)+rim,dark*night*(1.-smoothstep(whole,whole*1.14,r)));
}`;

interface Place {
  readonly x: number;
  readonly y: number;
}
/** Towards the nearest star, seen from a body, in the space of the picture. False without one. */
export function towardsStar(
  body: Place,
  bodies: readonly (Place & { readonly kind: string })[],
  out: Vector3,
) {
  let near = Infinity;
  for (const star of bodies) {
    if (star.kind !== "star") continue;
    const x = star.x - body.x,
      y = star.y - body.y,
      far = Math.hypot(x, y);
    if (far > 0 && far < near) {
      near = far;
      out.set(x / far, LIFT, -y / far);
    }
  }
  if (near === Infinity) return false;
  out.normalize();
  return true;
}

/** Below `planet`, which stands where the planet is, is as large as its radius and turns about its axis. */
export function createPlanetNight(
  scene: Scene,
  name: string,
  planet: TransformNode,
  /** Lava, crystals and lights on it are seen at night. */
  glows = false,
  appearance = "",
) {
  const mesh = CreatePlane(name + ":night", { size: 2 * REACH }, scene);
  setMeshRole(mesh, "planet");
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  mesh.parent = planet;
  mesh.setEnabled(false);
  const material = new ShaderMaterial(
    name + ":night",
    scene,
    useNativeShaders(scene)
      ? planetNightVertexWGSL
      : {
          vertexSource: planetNightVertex,
          fragmentSource: planetNightFragment,
        },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: [
        ...["world", "viewProjection", "toStar", "toEye", "dark", "whole"],
        "steps",
      ],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  mesh.material = material;
  material.onBindObservable.add(() =>
    material
      .getEffect()
      ?.setFloat("steps", (planet.getWorldMatrix().m[15]! - 1) * APPEAR_STEPS),
  );
  material.setFloat("dark", glows ? 0.64 : 0.82);
  material.setFloat("whole", BROKEN[appearance] ?? WHOLE);
  const star = new Vector3(0, 1, 0),
    eye = new Vector3(),
    savedPos = new Vector3(),
    savedScale = new Vector3(),
    savedEye = new Vector3(),
    tempEye = new Vector3();
  material.setVector3("toStar", star).setVector3("toEye", eye);
  let aimed = false;
  mesh.metadata = {
    ...(mesh.metadata ?? {}),
    planetNight: {
      /** Temporarily re-aim the shade plane for an offscreen target camera. */
      aim(camera: Vector3) {
        if (!mesh.isEnabled(false)) return false;
        const scale = Math.max(1e-6, planet.scaling.x);
        camera.subtractToRef(planet.position, tempEye);
        const far = tempEye.length() / scale;
        if (far <= 2) return false;
        savedPos.copyFrom(mesh.position);
        savedScale.copyFrom(mesh.scaling);
        savedEye.copyFrom(eye);
        eye.copyFrom(tempEye).normalize();
        eye.scaleToRef(BEFORE, mesh.position);
        mesh.scaling.setAll((far - BEFORE) / Math.sqrt(far * far - 1));
        aimed = true;
        return true;
      },
      restore() {
        if (!aimed) return;
        aimed = false;
        mesh.position.copyFrom(savedPos);
        mesh.scaling.copyFrom(savedScale);
        eye.copyFrom(savedEye);
      },
    },
  };
  return {
    mesh,
    /** Its own copy, for the air round the planet. */
    star,
    /** `light`: from `towardsStar`; undefined leaves the planet as it is. */
    update(camera: Vector3, light: Vector3 | undefined) {
      camera.subtractToRef(planet.position, eye);
      const far = eye.length() / planet.scaling.x,
        on = !!light && far > 2;
      if (mesh.isEnabled(false) !== on) mesh.setEnabled(on);
      if (!on) return;
      star.copyFrom(light);
      eye.normalize();
      // What always faces the camera does not turn with its parent, nor does its place.
      eye.scaleToRef(BEFORE, mesh.position);
      // Nearer to the eye it covers the same part of the picture when it is smaller.
      mesh.scaling.setAll((far - BEFORE) / Math.sqrt(far * far - 1));
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

const planetNightVertexWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
uniform viewProjection: mat4x4f;
uniform world: mat4x4f;
varying vOff: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vOff = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position / length(uniforms.world[0].xyz);
  vertexOutputs.position = uniforms.viewProjection * uniforms.world * vec4f(vertexInputs.position, 1.);
}`,
  fragmentSource: /* wgsl */ `
varying vOff: vec3f;
uniform toStar: vec3f;
uniform toEye: vec3f;
uniform dark: f32;
uniform whole: f32;
uniform steps: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  ${leaveOutDots("uniforms.steps", ShaderLanguage.WGSL)}
  let r = length(fragmentInputs.vOff);
  let n = fragmentInputs.vOff + uniforms.toEye * sqrt(max(0., 1. - r * r));
  let day = dot(n / max(1., r), uniforms.toStar);
  let night = 1. - smoothstep(-.52, .28, day);
  let rim = vec3f(.05, .09, .17) * smoothstep(.84, 1., r) * (1. - smoothstep(1., 1.1, r));
  fragmentOutputs.color = vec4f(vec3f(.006, .010, .030) + rim, uniforms.dark * night * (1. - smoothstep(uniforms.whole, uniforms.whole * 1.14, r)));
}`,
};
