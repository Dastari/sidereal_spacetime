import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { PLATFORM } from "./character-stage-layout";

// Keep the top at the layout's foot plane. Only the thin housing hangs below it.
const { radius, height } = PLATFORM;
const depth = radius * 0.122;
const segments = 120;
type Profile = readonly (readonly [
  radiusFraction: number,
  y: number,
  brightness?: number,
])[];
type Arc = (
  profile: Profile,
  count?: number,
  gap?: number,
  dim?: (index: number) => number,
) => void;

/** Revolve a cross-section, sharing vertices along each arc but keeping crisp bevels. */
function discMesh(name: string, scene: Scene, build: (arc: Arc) => void) {
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [];
  build((profile, count = 1, gap = 0, dim = () => 1) => {
    const steps = Math.ceil(segments / count);
    for (let section = 0; section < count; section++) {
      const value = dim(section);
      for (let row = 1; row < profile.length; row++) {
        for (let i = 0; i <= steps; i++) {
          const angle =
            ((section + gap / 2 + (i / steps) * (1 - gap)) * 2 * Math.PI) /
            count;
          const x = Math.sin(angle) * radius,
            z = Math.cos(angle) * radius;
          const at = positions.length / 3;
          for (const [r, y, brightness = 1] of [
            profile[row - 1],
            profile[row],
          ]) {
            positions.push(r * x, y, r * z);
            const level = value * brightness;
            colors.push(level, level, level, 1);
          }
          if (i) indices.push(at - 2, at, at + 1, at - 2, at + 1, at - 1);
        }
      }
    }
  });
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  if (colors.some((v) => v !== 1)) data.colors = colors;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, {
    useRightHandedSystem: true,
  });
  data.normals = normals;
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
  mesh.setEnabled(false);
  return mesh;
}

const discVertex = `precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
varying vec4 vClip;
void main() {
  vUV = uv;
  vClip = worldViewProjection * vec4(position, 1.0);
  gl_Position = vClip;
}`;
/** A dial of 24 long marks and 72 short ones, outside the luminous rim. */
const floorFragment = `precision highp float;
varying vec2 vUV;
varying vec4 vClip;
uniform float time;
uniform float lit;
uniform float shown;
uniform float reflective;
uniform vec2 texel;
uniform sampler2D mirror;
void main() {
  vec2 p = (vUV - .5) * 4.2;
  float r = length(p);
  float edge = r - 1.0;
  float shadow = (1.0 - smoothstep(-.05, .36, edge)) * .84;
  float spill = exp(-abs(edge)*7.);
  vec3 light = vec3(.02, .28, .96) * spill * lit;
  float turn = atan(p.y, p.x) / 6.2831853 - time * .012;
  float dial = abs(fract(turn * 96. + .5) - .5);
  float major = 1. - step(.11, abs(fract(turn * 24. + .5) - .5));
  float ticks = (1. - smoothstep(.027, .105, dial))
    * (1. - smoothstep(.016, .029 + major * .042, abs(r - 1.116))) * (.42 + major * .58);
  float rail = exp(-abs(r - 1.10) * 115.) * .5;
  light += vec3(.19, .84, 1.) * (ticks + rail) * lit;
  vec2 at = vClip.xy / vClip.w * .5 + .5;
  vec4 image = vec4(0.0);
  // Stretch the reflection towards the viewer.
  for (int i = 0; i < 7; i++) {
    float s = float(i) - 3.0;
    image += texture2D(mirror, at + vec2(texel.x * s * .5, texel.y * s * 1.8));
  }
  image /= 7.0;
  float fade = 1.0 - smoothstep(.0, 1.0, edge);
  float mirrorAlpha = image.a * reflective * .34 * fade;
  float rim = 1.0 - smoothstep(.8, 1.1, length(p) / 2.0);
  float alpha = max(shadow, mirrorAlpha) * rim * shown;
  vec3 color = (image.rgb * mirrorAlpha + light * rim * .8) * shown;
  gl_FragColor = vec4(color, alpha);
}`;
export function createStageSet(scene: Scene, mirror: BaseTexture) {
  const bottom = height - depth;
  const body = discMesh("platform-body", scene, (arc) => {
    arc([
      [0.91, bottom],
      [0.98, bottom + 0.009],
      [1, bottom + 0.02],
      [1, height - 0.021],
      [0.98, height - 0.006],
      [0.96, height - 0.004],
      [0.86, height - 0.004],
      [0.82, height],
      [0, height],
    ]);
  });
  const metal = new PBRMaterial("platform-metal", scene);
  metal.albedoColor = Color3.FromHexString("#17406b").toLinearSpace();
  metal.emissiveColor = new Color3(0.016, 0.068, 0.139);
  metal.metallic = 0.45;
  metal.roughness = 0.5;
  body.material = metal;
  body.receiveShadows = true;
  const strip = discMesh("platform-light", scene, (arc) => {
    // The outer lip stays continuous. The inner arcs and side windows move together.
    arc([
      [0.993, height - 0.011],
      [0.977, height],
      [0.966, height],
    ]);
    arc(
      [
        [0.91, height],
        [0.89, height],
      ],
      8,
      0.085,
    );
    arc(
      [
        [0.705, height + 0.001],
        [0.695, height + 0.001],
      ],
      1,
      0,
      () => 0.32,
    );
    arc(
      [
        [1.002, bottom + 0.032],
        [1.002, bottom + 0.049],
      ],
      27,
      0.26,
      (i) => (i % 3 === 0 ? 1 : 0.36),
    );
  });

  // A soft pool of light on the deck and a tapering projection under a free slot.
  const projector = discMesh("platform-projector", scene, (arc) => {
    arc([
      [0.86, height + 0.002, 0],
      [0.48, height + 0.002, 0.19],
      [0.2, height + 0.002, 0.68],
      [0, height + 0.002, 1],
    ]);
    arc([
      [0.23, height + 0.003, 0.2],
      [0.36, height + 0.32, 0.065],
      [0.56, height + 0.75, 0],
    ]);
  });
  const floorMaterial = () => {
    const m = new ShaderMaterial(
      "platform-floor-light",
      scene,
      useNativeShaders(scene)
        ? floorFragmentWGSL
        : { vertexSource: discVertex, fragmentSource: floorFragment },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position", "uv"],
        uniforms: [
          "worldViewProjection",
          "lit",
          "time",
          "shown",
          "reflective",
          "texel",
        ],
        samplers: ["mirror"],
        needAlphaBlending: true,
      },
    );
    m.setTexture("mirror", mirror);
    m.setVector2("texel", { x: 1 / 480, y: 1 / 270 } as never);
    m.setFloat("reflective", 1);
    m.disableDepthWrite = true;
    m.backFaceCulling = false;
    m.alphaMode = Constants.ALPHA_PREMULTIPLIED;
    return m;
  };
  const createPlatform = () => {
    const root = new TransformNode("platform", scene);
    const part = body.createInstance(body.name);
    part.parent = root;
    part.isPickable = false;
    const light = strip.clone("platform-light", root);
    light.setEnabled(true);
    const glow = new StandardMaterial("platform-light", scene);
    glow.disableLighting = true;
    glow.diffuseColor = glow.specularColor = Color3.Black();
    glow.backFaceCulling = false;
    light.material = glow;
    const projection = projector.clone("platform-projector", root);
    const pool = glow.clone("platform-projection");
    pool.disableDepthWrite = true;
    pool.alphaMode = Constants.ALPHA_ADD;
    pool.alpha = 0.76;
    pool.emissiveColor = new Color3(0.08, 0.8, 1);
    projection.material = pool;
    const floor = CreateGround(
      "platform-floor-light",
      { width: radius * 4.2, height: radius * 4.2 },
      scene,
    );
    floor.position.y = bottom - 0.002;
    floor.parent = root;
    floor.isPickable = false;
    const floorLight = floorMaterial();
    floor.material = floorLight;
    return {
      root,
      parts: [part],
      light,
      floor,
      set(focus: number, occupied: number, shown: number, time = 0) {
        root.setEnabled(shown > 0.01);
        // Everyone's platform is lit; the centre burns brighter, an empty one stays dim.
        const power =
          (0.72 +
            occupied * 0.11 +
            focus * 0.29 +
            0.06 * Math.sin(time * 2.2)) *
          shown;
        floorLight.setFloat("time", time);
        light.rotation.y = time * 0.34;
        projection.setEnabled(!occupied);
        pool.alpha = power * 0.82;
        glow.emissiveColor.set(
          0.22 * power,
          (0.78 + focus * 0.18) * power,
          1.18 * power,
        );
        floorLight.setFloat("lit", power);
        floorLight.setFloat("shown", shown);
      },
      reflect(on: boolean) {
        floorLight.setFloat("reflective", on ? 1 : 0);
      },
      dispose() {
        root.dispose();
        glow.dispose();
        pool.dispose();
        floorLight.dispose();
      },
    };
  };

  return { createPlatform };
}
export type StagePlatform = ReturnType<
  ReturnType<typeof createStageSet>["createPlatform"]
>;

const floorFragmentWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform worldViewProjection: mat4x4f;
varying vUV: vec2f;
varying vClip: vec4f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vUV = vertexInputs.uv;
  vertexOutputs.vClip = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
  vertexOutputs.position = vertexOutputs.vClip;
}`,
  fragmentSource: /* wgsl */ `
varying vUV: vec2f;
varying vClip: vec4f;
uniform time: f32;
uniform lit: f32;
uniform shown: f32;
uniform reflective: f32;
uniform texel: vec2f;
var mirrorSampler: sampler;
var mirror: texture_2d<f32>;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 4.2;
  let r = length(p);
  let edge = r - 1.0;
  let shadow = (1.0 - smoothstep(-.05, .36, edge)) * .84;
  let spill = exp(-abs(edge)*7.);
  var light = vec3f(.02, .28, .96) * spill * uniforms.lit;
  let turn = atan2(p.y, p.x) / 6.2831853 - uniforms.time * .012;
  let dial = abs(fract(turn * 96. + .5) - .5);
  let major = 1. - step(.11, abs(fract(turn * 24. + .5) - .5));
  let ticks = (1. - smoothstep(.027, .105, dial))
    * (1. - smoothstep(.016, .029 + major * .042, abs(r - 1.116))) * (.42 + major * .58);
  let rail = exp(-abs(r - 1.10) * 115.) * .5;
  light += vec3f(.19, .84, 1.) * (ticks + rail) * uniforms.lit;
  let at = fragmentInputs.vClip.xy / fragmentInputs.vClip.w * .5 + .5;
  var image: vec4f = vec4f(0.0);
  for (var i: i32 = 0; i < 7; i++) {
    let s = f32(i) - 3.0;
    image += textureSample(mirror, mirrorSampler, at + vec2f(uniforms.texel.x * s * .5, uniforms.texel.y * s * 1.8));
  }
  image /= 7.0;
  let fade = 1.0 - smoothstep(.0, 1.0, edge);
  let mirrorAlpha = image.a * uniforms.reflective * .34 * fade;
  let rim = 1.0 - smoothstep(.8, 1.1, length(p) / 2.0);
  let alpha = max(shadow, mirrorAlpha) * rim * uniforms.shown;
  var color: vec3f = (image.rgb * mirrorAlpha + light * rim * .8) * uniforms.shown;
  fragmentOutputs.color = vec4f(color, alpha);
}`,
};
