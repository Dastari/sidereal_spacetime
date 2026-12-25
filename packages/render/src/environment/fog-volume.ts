import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type {
  BackgroundField,
  SpaceRegion,
} from "@sidereal/sim/space-background";
import { setMeshRole } from "../mesh-roles";
import type { LampFog } from "../ship-lamps/types";

// The deck camera stays above XY. Submit strata from bottom to top with
// depth testing so a hull occludes distant vapour while nearby vapour veils it.
const vertexSource = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec3 radii;
varying vec3 local;
varying vec3 metres;
void main(){
 local=position;
 metres=position*radii;
 gl_Position=worldViewProjection*vec4(metres,1.);
}`;
const fragmentSource = `
precision highp float;
uniform sampler2D turbulence;
uniform float age;
uniform vec3 hue;
uniform vec3 eye;
varying vec3 local;
varying vec3 metres;
void main(){
 float edge=1.-smoothstep(.57,1.,dot(local,local));
 vec2 uv=metres.xz*.0012+metres.y*vec2(.00052,-.0011);
 float a=texture2D(turbulence,uv+vec2(.0009*age,0.)).r;
 float b=texture2D(turbulence,uv*2.83+vec2(.17,.001*age)).r;
 float c=texture2D(turbulence,uv*8.37-vec2(.0006*age,.24)).r;
 float density=smoothstep(.16,.83,.61*a+.28*b+.11*c);
 float fade=smoothstep(1.,12.,length(eye-metres));
 gl_FragColor=vec4(hue*(.65+.53*density),edge*fade*(.025+.21*density));
}`;
function createBank(scene: Scene, parent: TransformNode) {
  const mesh = setMeshRole(new Mesh("nebula-bank", scene), "environment");
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  const positions: number[] = [],
    indices: number[] = [];
  for (const height of [
    -0.67, -0.32, -0.13, -0.04, 0.012, 0.045, 0.14, 0.33, 0.67,
  ]) {
    const i = positions.length / 3;
    positions.push(-1, height, -1, 1, height, -1, 1, height, 1, -1, height, 1);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  mesh.setVerticesData("position", positions);
  mesh.setIndices(indices);
  const material = new ShaderMaterial(
    "nebula-density",
    scene,
    { vertexSource, fragmentSource },
    {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "age", "radii", "hue", "eye"],
      samplers: ["turbulence"],
      needAlphaBlending: true,
    },
  );
  const noise = new Uint8Array(32 * 32 * 4);
  let seed = 3257;
  for (let i = 0; i < noise.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
    noise[i + 3] = 255;
  }
  const map = RawTexture.CreateRGBATexture(
    noise,
    32,
    32,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE,
  );
  map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
  material.setTexture("turbulence", map);
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  mesh.material = material;
  const eye = new Vector3();
  return { mesh, material, eye, radii: new Vector3(), hue: new Vector3() };
}
export function createFogVolume(scene: Scene, parent: TransformNode) {
  let candidates: BackgroundField[] = [];
  let bank: ReturnType<typeof createBank> | undefined;
  const here = { density: 0, colour: [1, 1, 1] as [number, number, number] };
  return {
    /** The fog round the ship, for light that shines in it. Linear colour. */
    here: here as LampFog,
    setRegion(region?: SpaceRegion) {
      candidates = (
        region?.zones?.filter((z) => !z.root) ??
        region?.fields ??
        []
      )
        .filter(
          (f) =>
            f.shape === "ellipsoid" &&
            (f.backgroundId === "veil-expanse" ||
              f.backgroundId === "ash-belt"),
        )
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    },
    update(x: number, y: number, age: number) {
      const field = candidates.find(
        (f) =>
          Math.hypot(
            (f.x - x) / (f.width / 2 + 320),
            (f.y - y) / (f.length / 2 + 320),
            f.height / (f.depth / 2 + 320),
          ) < 1,
      );
      here.density = 0;
      if (!field) {
        bank?.mesh.setEnabled(false);
        return;
      }
      bank ??= createBank(scene, parent);
      const { mesh, material, eye, radii, hue } = bank;
      mesh.setEnabled(true);
      mesh.position.set(field.x - x, field.height, y - field.y);
      eye
        .copyFrom(scene.activeCamera?.globalPosition ?? Vector3.ZeroReadOnly)
        .subtractInPlace(mesh.position);
      material.setVector3("eye", eye);
      material.setFloat("age", age);
      // Both uniforms are single vec3s. WebGPU requires stride metadata
      // only for actual uniform arrays, which these shaders never declare.
      radii.set(field.width * 0.5, field.depth * 0.5, field.length * 0.5);
      if (field.backgroundId === "ash-belt") hue.set(0.41, 0.37, 0.25);
      else hue.set(0.29, 0.54, 0.63);
      const far =
        ((field.x - x) / radii.x) ** 2 +
        (field.height / radii.y) ** 2 +
        ((field.y - y) / radii.z) ** 2;
      const edge = Math.max(0, Math.min(1, (1 - far) / 0.43));
      here.density = 0.6 * edge * edge * (3 - 2 * edge);
      hue.asArray().forEach((part, i) => (here.colour[i] = part ** 2.2));
      material.setVector3("radii", radii);
      material.setVector3("hue", hue);
    },
    dispose() {
      bank?.mesh.dispose(false, true);
      bank = undefined;
    },
  };
}
