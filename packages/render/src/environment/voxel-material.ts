import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Scene } from "@babylonjs/core/scene";
export function voxelPlanetMaterial(scene: Scene, name: string, cloud = false) {
  const mat = new ShaderMaterial(
    name,
    scene,
    useNativeShaders(scene)
      ? nativeSource
      : {
          vertexSource: `
precision highp float;
attribute vec3 position;attribute vec3 normal;attribute vec4 color;
uniform mat4 world;uniform mat4 worldViewProjection;
varying vec3 vNormal;varying vec3 vRadial;varying vec3 vWorld;varying vec4 vColor;
void main(){vNormal=normalize(mat3(world)*normal);vRadial=normalize(mat3(world)*position);vColor=color;vWorld=(world*vec4(position,1.)).xyz;gl_Position=worldViewProjection*vec4(position,1.);}
`,
          fragmentSource: `
precision highp float;
varying vec3 vNormal;varying vec3 vRadial;varying vec3 vWorld;varying vec4 vColor;
uniform vec3 cameraPosition;uniform float cloud;uniform float emission;
void main(){
 vec3 light=normalize(vec3(-.65,.7,-.45));
 float globe=dot(vRadial,light),face=dot(vNormal,light);
 float daylight=smoothstep(-.2,.5,globe);
 float shade=(.14+daylight*.69)*(.73+max(face,0.)*.37);
 vec3 color=vColor.rgb*shade;
 color+=vColor.rgb*vec3(.19,.16,.36)*(1.-daylight);
 float rim=pow(1.-max(dot(vRadial,normalize(cameraPosition-vWorld)),0.),4.);
 color+=vec3(.17,.32,.7)*rim*daylight*.3;
 color+=vColor.rgb*vColor.a*emission;
 gl_FragColor=vec4(color,1.);
}`,
        },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "normal", "color"],
      uniforms: [
        "world",
        "worldViewProjection",
        "cameraPosition",
        "cloud",
        "emission",
      ],
    },
  );
  mat.setFloat("cloud", cloud ? 1 : 0);
  mat.setFloat("emission", 0);
  return mat;
}

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute color: vec4f;
uniform world: mat4x4f;
uniform worldViewProjection: mat4x4f;
varying vNormal: vec3f;
varying vRadial: vec3f;
varying vWorld: vec3f;
varying vColor: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vNormal = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.normal);
  vertexOutputs.vRadial = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position);
  vertexOutputs.vColor = vertexInputs.color;
  vertexOutputs.vWorld = (uniforms.world * vec4f(vertexInputs.position, 1.)).xyz;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.);
}`,
  fragmentSource: /* wgsl */ `
varying vNormal: vec3f;
varying vRadial: vec3f;
varying vWorld: vec3f;
varying vColor: vec4f;
uniform cameraPosition: vec3f;
uniform cloud: f32;
uniform emission: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let light = normalize(vec3f(-.65, .7, -.45));
  let globe = dot(fragmentInputs.vRadial, light);
  let face = dot(fragmentInputs.vNormal, light);
  let daylight = smoothstep(-.2, .5, globe);
  let shade = (.14 + daylight * .69) * (.73 + max(face, 0.) * .37);
  var color: vec3f = fragmentInputs.vColor.rgb * shade;
  color += fragmentInputs.vColor.rgb * vec3f(.19, .16, .36) * (1. - daylight);
  let rim = pow(1. - max(dot(fragmentInputs.vRadial, normalize(uniforms.cameraPosition - fragmentInputs.vWorld)), 0.), 4.);
  color += vec3f(.17, .32, .7) * rim * daylight * .3;
  color += fragmentInputs.vColor.rgb * fragmentInputs.vColor.a * uniforms.emission;
  fragmentOutputs.color = vec4f(color, 1.);
}`,
};
