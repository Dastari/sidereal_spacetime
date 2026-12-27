/**
 * The night side of a planet. Its ground is lit from above like the ships, whichever side its star is on, and
 * its many materials stay as they are: one soft shade lies in front of it, turned towards the nearest star.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";

/** The star stands so high over the plane, or from above exactly half of every planet would be dark. */
const LIFT = 0.75;
/** How many radii in front of the middle it lies: before mountains and clouds. */
const BEFORE = 1.35;
/** The shade reaches out to here, over what stands on the ground at the edge. */
const REACH = 1.25;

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
void main(){
 float r=length(vOff);
 vec3 n=vOff+toEye*sqrt(max(0.,1.-r*r));
 float day=dot(n/max(1.,r),toStar);
 float night=1.-smoothstep(-.42,.42,day);
 gl_FragColor=vec4(.006,.010,.030,.84*night*(1.-smoothstep(1.02,${REACH.toFixed(2)},r)));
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
    { vertexSource: planetNightVertex, fragmentSource: planetNightFragment },
    {
      attributes: ["position"],
      uniforms: ["world", "viewProjection", "toStar", "toEye"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  mesh.material = material;
  const star = new Vector3(0, 1, 0),
    eye = new Vector3(),
    turn = new Matrix();
  material.setVector3("toStar", star).setVector3("toEye", eye);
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
      Matrix.RotationYToRef(-planet.rotation.y, turn);
      Vector3.TransformNormalToRef(eye, turn, mesh.position);
      mesh.position.scaleInPlace(BEFORE);
      // Nearer to the eye it covers the same part of the picture when it is smaller.
      mesh.scaling.setAll((far - BEFORE) / Math.sqrt(far * far - 1));
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}
