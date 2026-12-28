import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import "@babylonjs/core/Meshes/instancedMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { FRAME, HANGAR_PLATE, PLATFORM } from "./character-stage-layout";

/** The painting, hung so far back that the stage camera sees it exactly as painted. */
export function createHangarPlate(
  scene: Scene,
  settled: (failed?: string) => void,
) {
  const depth = 50;
  const { width, height, vanishX, horizonY, focal, eyeHeight, url } =
    HANGAR_PLATE;
  const unit = depth / focal;
  const mesh = CreatePlane(
    "hangar-plate",
    {
      width: width * unit,
      height: height * unit,
      sideOrientation: Mesh.DOUBLESIDE,
    },
    scene,
  );
  mesh.position.set(
    (width / 2 - vanishX) * unit,
    eyeHeight + (horizonY - height / 2) * unit,
    -depth,
  );
  // Seen from +Z in a right-handed scene the plane already reads left to right.
  // Turning it to face the camera would mirror the painting.
  mesh.isPickable = false;
  const texture = new Texture(url, scene, {
    noMipmap: false,
    onLoad: () => settled(),
    onError: (message) => settled(message ?? "The hangar image did not load"),
  });
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  const material = new StandardMaterial("hangar-plate", scene);
  material.disableLighting = true;
  material.emissiveTexture = texture;
  material.diffuseColor = material.specularColor = Color3.Black();
  material.disableDepthWrite = true;
  // Shown exactly as painted, whatever grading the characters get.
  material.imageProcessingConfiguration = new ImageProcessingConfiguration();
  mesh.material = material;
  mesh.freezeWorldMatrix();
  return { mesh, texture };
}

/** Eight flat faces around a profile of [radius, height] pairs, one face towards the viewer. */
function octagon(
  profile: readonly (readonly [number, number])[],
  positions: number[],
  indices: number[],
) {
  const corner = (r: number, y: number, i: number) => {
    const a = ((i + 0.5) * Math.PI) / 4;
    return [r * Math.sin(a), y, r * Math.cos(a)];
  };
  for (let i = 0; i + 1 < profile.length; i++)
    for (let side = 0; side < 8; side++) {
      const [r0, y0] = profile[i],
        [r1, y1] = profile[i + 1];
      const at = positions.length / 3;
      positions.push(
        ...corner(r0, y0, side - 1),
        ...corner(r0, y0, side),
        ...corner(r1, y1, side),
        ...corner(r1, y1, side - 1),
      );
      indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    }
}
function box(
  centre: readonly [number, number, number],
  size: readonly [number, number, number],
  angle: number,
  positions: number[],
  indices: number[],
) {
  const [w, h, d] = size.map((v) => v / 2);
  const c = Math.min(w, h, d) * 0.32;
  const s = Math.sin(angle),
    k = Math.cos(angle);
  const add = (points: number[][]) => {
    const at = positions.length / 3;
    for (const [x, y, z] of points)
      positions.push(
        centre[0] + x * k + z * s,
        centre[1] + y,
        centre[2] - x * s + z * k,
      );
    for (let i = 2; i < points.length; i++)
      indices.push(at, at + i - 1, at + i);
  };
  // Outer face with a bevel to each neighbour, then the sides and the top.
  add([
    [-w + c, -h, d],
    [w - c, -h, d],
    [w - c, h - c, d],
    [-w + c, h - c, d],
  ]);
  add([
    [-w + c, h - c, d],
    [w - c, h - c, d],
    [w - c, h, d - c],
    [-w + c, h, d - c],
  ]);
  add([
    [w - c, -h, d],
    [w, -h, d - c],
    [w, h, d - c],
    [w - c, h - c, d],
  ]);
  add([
    [-w, -h, d - c],
    [-w + c, -h, d],
    [-w + c, h - c, d],
    [-w, h, d - c],
  ]);
  add([
    [w, -h, d - c],
    [w, -h, -d],
    [w, h, -d],
    [w, h, d - c],
  ]);
  add([
    [-w, -h, -d],
    [-w, -h, d - c],
    [-w, h, d - c],
    [-w, h, -d],
  ]);
  add([
    [-w, h, d - c],
    [w, h, d - c],
    [w, h, -d],
    [-w, h, -d],
  ]);
}
function flatMesh(
  name: string,
  scene: Scene,
  positions: number[],
  indices: number[],
) {
  const data = new VertexData();
  // The builders wind anticlockwise as seen from outside in right-handed space.
  data.positions = positions;
  data.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, {
    useRightHandedSystem: true,
  });
  data.normals = normals;
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.isPickable = false;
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
/** Grounding under a platform: a contact shadow, the light spilling from its edge
 * and a soft reflection, all laid over the painted floor. */
const floorFragment = `precision highp float;
varying vec2 vUV;
varying vec4 vClip;
uniform float lit;
uniform float shown;
uniform float reflective;
uniform vec2 texel;
uniform sampler2D mirror;
float octagon(vec2 p) {
  p = abs(p);
  return max(max(p.x, p.y), (p.x + p.y) * .70710678);
}
void main() {
  vec2 p = (vUV - .5) * 2.0 * 2.1;
  float edge = octagon(p) - .924;
  float shadow = (1.0 - smoothstep(-.05, .34, edge)) * .82;
  float spill = exp(-max(edge, 0.0) * 4.6) * step(-.12, edge);
  float wide = exp(-max(edge, 0.0) * 1.7) * .34;
  vec3 light = vec3(.05, .36, 1.0) * (spill * .55 + wide) * lit;
  vec2 at = vClip.xy / vClip.w * .5 + .5;
  vec4 image = vec4(0.0);
  // The painted floor is brushed: it stretches reflections towards the viewer.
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
/** The lit glass behind the centre character. */
const screenFragment = `precision highp float;
varying vec2 vUV;
uniform float shown;
uniform float time;
void main() {
  vec2 p = vUV;
  float side = min(p.x, 1.0 - p.x);
  float glow = exp(-side * 9.0) * .28 + exp(-p.y * 3.2) * .5 + .15;
  float scan = .93 + .07 * sin(p.y * 520.0);
  float sweep = exp(-abs(fract(p.y * .5 - time * .045) - .5) * 60.0) * .07;
  float corner = smoothstep(0.0, .035, side) * smoothstep(0.0, .02, min(p.y, 1.0 - p.y));
  vec3 color = mix(vec3(.02, .16, .62), vec3(.08, .56, 1.0), glow);
  float alpha = clamp(glow * scan + sweep, 0.0, .72) * corner * shown * .74;
  gl_FragColor = vec4(color * alpha, alpha * .62);
}`;

/** Platforms, floor light and the glass panel. The caller owns the scene. */
export function createStageSet(scene: Scene, mirror: BaseTexture) {
  const { radius, height } = PLATFORM;
  const metal = new PBRMaterial("platform-metal", scene);
  metal.albedoColor = Color3.FromHexString("#39406a").toLinearSpace();
  metal.metallic = 0.55;
  metal.roughness = 0.42;
  metal.backFaceCulling = false;
  metal.twoSidedLighting = true;
  const trim = metal.clone("platform-trim");
  trim.albedoColor = Color3.FromHexString("#7a80aa").toLinearSpace();
  trim.roughness = 0.5;
  const deck = metal.clone("platform-deck");
  deck.albedoColor = Color3.FromHexString("#2a3160").toLinearSpace();
  deck.roughness = 0.3;

  const build = (
    name: string,
    material: PBRMaterial,
    fill: (positions: number[], indices: number[]) => void,
  ) => {
    const positions: number[] = [],
      indices: number[] = [];
    fill(positions, indices);
    const mesh = flatMesh(name, scene, positions, indices);
    mesh.material = material;
    mesh.receiveShadows = true;
    mesh.setEnabled(false);
    return mesh;
  };
  const r = radius,
    h = height;
  const sources = [
    build("platform-body", metal, (p, i) => {
      octagon(
        [
          [r * 0.97, 0],
          [r * 0.97, 0.05],
          [r * 0.93, 0.066],
          [r * 0.9, 0.07],
          [r * 0.9, 0.1],
          [r * 0.96, 0.112],
          [r * 0.97, 0.12],
          [r * 0.97, h - 0.024],
          [r * 0.93, h],
          [r * 0.86, h],
          [r * 0.86, h - 0.012],
        ],
        p,
        i,
      );
    }),
    build("platform-deck", deck, (p, i) => {
      octagon(
        [
          [r * 0.8, h - 0.012],
          [r * 0.8, h - 0.002],
          [r * 0.55, h - 0.002],
          [r * 0.545, h - 0.008],
          [r * 0.53, h - 0.008],
          [r * 0.525, h - 0.002],
          [0.001, h - 0.002],
        ],
        p,
        i,
      );
    }),
    build("platform-trim", trim, (p, i) => {
      for (let corner = 0; corner < 8; corner++) {
        const a = ((corner + 0.5) * Math.PI) / 4;
        const d = r * 0.945;
        box(
          [Math.sin(a) * d, 0.127, Math.cos(a) * d],
          [0.15, 0.254, 0.085],
          a,
          p,
          i,
        );
        box(
          [Math.sin(a) * d * 1.035, 0.035, Math.cos(a) * d * 1.035],
          [0.2, 0.07, 0.09],
          a,
          p,
          i,
        );
      }
    }),
  ];
  const strip = build("platform-light", metal, (p, i) => {
    octagon(
      [
        [r * 0.855, h - 0.006],
        [r * 0.805, h - 0.006],
      ],
      p,
      i,
    );
    octagon(
      [
        [r * 0.905, 0.074],
        [r * 0.905, 0.097],
      ],
      p,
      i,
    );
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
    const parts = sources.map((source) => {
      const part = source.createInstance(source.name);
      part.parent = root;
      part.isPickable = false;
      return part;
    });
    const light = strip.clone("platform-light", root);
    light.setEnabled(true);
    const glow = new StandardMaterial("platform-light", scene);
    glow.disableLighting = true;
    glow.diffuseColor = glow.specularColor = Color3.Black();
    glow.backFaceCulling = false;
    light.material = glow;
    const floor = CreateGround(
      "platform-floor-light",
      { width: r * 4.2, height: r * 4.2 },
      scene,
    );
    floor.position.y = 0.002;
    floor.parent = root;
    floor.isPickable = false;
    const floorLight = floorMaterial();
    floor.material = floorLight;
    return {
      root,
      parts,
      light,
      floor,
      set(focus: number, occupied: number, shown: number) {
        root.setEnabled(shown > 0.01);
        // Everyone's platform is lit; the centre burns brighter, an empty one stays dim.
        const power = (0.24 + occupied * 0.52 + focus * 0.34) * shown;
        glow.emissiveColor.set(0.5 * power, 0.82 * power, 1.2 * power);
        floorLight.setFloat("lit", power);
        floorLight.setFloat("shown", shown);
      },
      reflect(on: boolean) {
        floorLight.setFloat("reflective", on ? 1 : 0);
      },
      dispose() {
        root.dispose();
        glow.dispose();
        floorLight.dispose();
      },
    };
  };

  const screen = CreatePlane(
    "character-frame-glass",
    { width: FRAME.width, height: FRAME.top - FRAME.bottom },
    scene,
  );
  screen.isPickable = false;
  const glass = new ShaderMaterial(
    "character-frame-glass",
    scene,
    useNativeShaders(scene)
      ? screenFragmentWGSL
      : { vertexSource: discVertex, fragmentSource: screenFragment },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "shown", "time"],
      needAlphaBlending: true,
    },
  );
  glass.setFloat("shown", 1);
  glass.setFloat("time", 0);
  glass.backFaceCulling = false;
  glass.disableDepthWrite = true;
  glass.alphaMode = Constants.ALPHA_PREMULTIPLIED;
  screen.material = glass;
  return { createPlatform, screen, glass };
}
export type StagePlatform = ReturnType<
  ReturnType<typeof createStageSet>["createPlatform"]
>;

const screenFragmentWGSL = {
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
uniform shown: f32;
uniform time: f32;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = fragmentInputs.vUV;
  let side = min(p.x, 1.0 - p.x);
  let glow = exp(-side * 9.0) * .28 + exp(-p.y * 3.2) * .5 + .15;
  let scan = .93 + .07 * sin(p.y * 520.0);
  let sweep = exp(-abs(fract(p.y * .5 - uniforms.time * .045) - .5) * 60.0) * .07;
  let corner = smoothstep(0.0, .035, side) * smoothstep(0.0, .02, min(p.y, 1.0 - p.y));
  var color: vec3f = mix(vec3f(.02, .16, .62), vec3f(.08, .56, 1.0), glow);
  let alpha = clamp(glow * scan + sweep, 0.0, .72) * corner * uniforms.shown * .74;
  fragmentOutputs.color = vec4f(color * alpha, alpha * .62);
}`,
};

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
uniform lit: f32;
uniform shown: f32;
uniform reflective: f32;
uniform texel: vec2f;
var mirrorSampler: sampler;
var mirror: texture_2d<f32>;
fn octagon(pIn: vec2f) -> f32 {
  var p = pIn;
  p = abs(p);
  return max(max(p.x, p.y), (p.x + p.y) * .70710678);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = (fragmentInputs.vUV - .5) * 2.0 * 2.1;
  let edge = octagon(p) - .924;
  let shadow = (1.0 - smoothstep(-.05, .34, edge)) * .82;
  let spill = exp(-max(edge, 0.0) * 4.6) * step(-.12, edge);
  let wide = exp(-max(edge, 0.0) * 1.7) * .34;
  let light = vec3f(.05, .36, 1.0) * (spill * .55 + wide) * uniforms.lit;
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
