import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { StarLook } from "@sidereal/content/stars";
import { surfaceVertex } from "./shaders";

/** Half of the picture of a star too far away to be a disc, pixels. */
const GLINT = 22;
/** Unresolved stellar light remains a small point at astronomical distances.
 * The native photosphere retains its authored radius; this optical glow lives
 * along the same camera ray inside the far plane, never in authority state. */
export function createDistantStar(scene: Scene, bodyId: string) {
  const mesh = CreatePlane(`distant-star:${bodyId}`, { size: 2 }, scene);
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  mesh.metadata = {
    role: "effect",
    bodyId,
    partId: `${bodyId}:distant-light`,
    trianglePlacementRanges: [
      { firstTriangle: 0, triangleCount: 2, partId: `${bodyId}:distant-light` },
    ],
  };
  const material = new ShaderMaterial(
    `distant-star:${bodyId}`,
    scene,
    useNativeShaders(scene)
      ? { vertexSource: wgsl.surfaceVertex, fragmentSource: fragmentSourceWGSL }
      : {
          vertexSource: surfaceVertex,
          // A burning point in a small halo of its own colour, with four short rays.
          fragmentSource: `precision highp float; varying vec2 vUV;
uniform vec3 core;
uniform vec3 corona;
uniform float shown;
void main(){
 vec2 p=(vUV-.5)*2.;float r=length(p);
 vec2 a=abs(p);
 float point=exp(-r*r*190.)*1.7;
 float halo=exp(-r*7.5)*.62;
 float ray=exp(-min(a.x,a.y)*34.)*exp(-max(a.x,a.y)*4.6)*.5;
 float end=1.-smoothstep(.55,1.,r);
 gl_FragColor=vec4((core*point+corona*(halo+ray))*end*shown,1.);
}`,
        },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "uv"],
      uniforms: ["world", "viewProjection", "core", "corona", "shown"],
      needAlphaBlending: true,
    },
  );
  material.alphaMode = Constants.ALPHA_ADD;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  mesh.material = material;
  mesh.setEnabled(false);
  const core = new Vector3(1, 0.93, 0.55),
    corona = new Vector3(1, 0.52, 0.09);
  material.setVector3("core", core).setVector3("corona", corona);
  return {
    mesh,
    colour(look: Pick<StarLook, "core" | "corona">) {
      Vector3.FromArrayToRef(look.core, 0, core);
      Vector3.FromArrayToRef(look.corona, 0, corona);
    },
    update(position: Vector3, camera: Vector3, projectedRadius: number) {
      const direction = position.subtract(camera);
      const distance = direction.length();
      // It fades while the disc grows out of it.
      const shown = Math.min(1, Math.max(0, (7 - projectedRadius) / 5));
      const enabled = shown > 0 && distance > 0;
      mesh.setEnabled(enabled);
      if (!enabled) return;
      const depth = Math.min(
        distance,
        (scene.activeCamera?.maxZ ?? 1600) * 0.85,
      );
      mesh.position.copyFrom(camera.add(direction.scale(depth / distance)));
      const pixelSize =
        (2 * depth * Math.tan((scene.activeCamera?.fov ?? 0.5) / 2)) /
        scene.getEngine().getRenderHeight();
      mesh.scaling.setAll(pixelSize * GLINT);
      material.setFloat("shown", shown);
    },
    dispose() {
      mesh.dispose();
      material.dispose();
    },
  };
}

const fragmentSourceWGSL = /* wgsl */ `
varying vUV: vec2f;
uniform core: vec3f;
uniform corona: vec3f;
uniform shown: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 2.;
  let r = length(p);
  let a = abs(p);
  let point = exp(-r * r * 190.) * 1.7;
  let halo = exp(-r * 7.5) * .62;
  let ray = exp(-min(a.x, a.y) * 34.) * exp(-max(a.x, a.y) * 4.6) * .5;
  let end = 1. - smoothstep(.55, 1., r);
  fragmentOutputs.color = vec4f((uniforms.core * point + uniforms.corona * (halo + ray)) * end * uniforms.shown, 1.);
}
`;
