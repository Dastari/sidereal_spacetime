import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { setMeshRole } from "../mesh-roles";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Material } from "@babylonjs/core/Materials/material";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SurfaceGeometry } from "./planet-terrain";
import { hash } from "./voxel-planets";
export { sampleOceanGlints } from "./planet-glint-samples";
import { sampleOceanGlints } from "./planet-glint-samples";
export function createOceanGlints(
  scene: Scene,
  name: string,
  water: SurfaceGeometry,
  seed: number,
  preparedPoints?: ReturnType<typeof sampleOceanGlints>,
) {
  const points = preparedPoints ?? sampleOceanGlints(water, seed),
    mesh = new Mesh(name + "-water-glints", scene),
    data = new VertexData();
  setMeshRole(mesh, "planet");
  data.positions = points.flatMap((p) => p.position);
  data.normals = points.flatMap((p) => p.normal);
  data.indices = points.map((_, i) => i);
  data.applyToMesh(mesh);
  mesh.setVerticesData(
    "phase",
    points.map((p) => p.score * 18000),
    false,
    1,
  );
  const material = new ShaderMaterial(
    name + "-water-glint-material",
    scene,
    useNativeShaders(scene)
      ? nativeSource
      : {
          vertexSource: `precision highp float;attribute vec3 position;attribute vec3 normal;attribute float phase;uniform mat4 world;uniform mat4 worldViewProjection;varying vec3 vWorld;varying vec3 vNormal;varying float vPhase;void main(){vWorld=(world*vec4(position,1.)).xyz;vNormal=normalize(mat3(world)*normal);vPhase=phase;gl_Position=worldViewProjection*vec4(position,1.);
#ifndef FIXED_POINT_SIZE
gl_PointSize=2.;
#endif
}`,
          fragmentSource: `precision highp float;varying vec3 vWorld;varying vec3 vNormal;varying float vPhase;uniform vec3 cameraPosition;uniform vec3 lightDirection;uniform float time;uniform float sunIntensity;void main(){vec3 h=normalize(normalize(cameraPosition-vWorld)+lightDirection);float reflection=pow(max(dot(normalize(vNormal),h),0.),10.);float pulse=pow(.5+.5*sin(time*.6+vPhase),12.);
#ifdef FIXED_POINT_SIZE
float edge=1.35;
#else
float edge=1.-smoothstep(.25,1.,length(gl_PointCoord-.5)*2.);
#endif
gl_FragColor=vec4(.65,.92,1.,edge*reflection*(.12+.65*pulse)*clamp(sunIntensity/2.1,0.,2.));}`,
        },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "phase"],
      uniforms: [
        "world",
        "worldViewProjection",
        "cameraPosition",
        "lightDirection",
        "time",
        "sunIntensity",
      ],
      needAlphaBlending: true,
      // WebGPU rasterizes points at exactly 1 px and has no gl_PointSize/gl_PointCoord:
      // draw one pixel carrying the 2 px sprite's summed brightness instead.
      defines: scene.getEngine().isWebGPU ? ["FIXED_POINT_SIZE"] : [],
    },
  );
  material.fillMode = Material.PointFillMode;
  material.alphaMode = Constants.ALPHA_ADD;
  material.disableDepthWrite = true;
  material.setVector3("lightDirection", new Vector3(0.6, 1, -0.45).normalize());
  material.setVector3("cameraPosition", Vector3.Zero());
  material.setFloat("time", 0);
  material.setFloat("sunIntensity", 2.1);
  mesh.material = material;
  mesh.isPickable = false;
  mesh.metadata = {
    role: "planet",
    planetSparkles: true,
    count: points.length,
  };
  return { mesh, material };
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute phase: f32;
uniform world: mat4x4f;
uniform worldViewProjection: mat4x4f;
varying vWorld: vec3f;
varying vNormal: vec3f;
varying vPhase: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vWorld = (uniforms.world * vec4f(vertexInputs.position, 1.)).xyz;
  vertexOutputs.vNormal = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.normal);
  vertexOutputs.vPhase = vertexInputs.phase;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}`,
  fragmentSource: /* wgsl */ `
varying vWorld: vec3f;
varying vNormal: vec3f;
varying vPhase: f32;
uniform cameraPosition: vec3f;
uniform lightDirection: vec3f;
uniform time: f32;
uniform sunIntensity: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let h = normalize(normalize(uniforms.cameraPosition - fragmentInputs.vWorld) + uniforms.lightDirection);
  let reflection = pow(max(dot(normalize(fragmentInputs.vNormal), h), 0.), 10.);
  let pulse = pow(.5 + .5 * sin(uniforms.time * .6 + fragmentInputs.vPhase), 12.);
  let edge = 1.35;
  fragmentOutputs.color = vec4f(.65, .92, 1., edge * reflection * (.12 + .65 * pulse) * clamp(uniforms.sunIntensity / 2.1, 0., 2.));
}`,
};
