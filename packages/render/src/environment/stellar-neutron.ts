import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { quadVertexWGSL, nearestWGSL } from "./stellar-parts";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { StarLook } from "@sidereal/content/stars";
import { noise } from "./shaders";
import { nearest, planeFor, quadVertex, type StarPart } from "./stellar-parts";

/** The star itself is tiny; its light, its field and its beams reach this many of its radii. */
export const NEUTRON_REACH = 16;
export const BEAM_LENGTH = 34;
/** Seconds for a whole turn of the beams. Two beams: one passes every 4.5 s, a slow sweep and no flicker. */
export const PULSAR_TURN_S = 9;
/** It turns about a leaning axis, and its poles lean away from that. */
const AXIS = new Vector3(0.28, 0.9, 0.34).normalize(),
  LEAN = Vector3.Cross(Vector3.Up(), AXIS).normalize(),
  spin = new Quaternion();
/** How the field and the beams stand after `time` seconds; the beams go along its own up and down. */
export function magnetTurn(time: number, pulsar: boolean, to: Quaternion) {
  Quaternion.RotationAxisToRef(
    AXIS,
    ((time % PULSAR_TURN_S) / PULSAR_TURN_S) * Math.PI * 2,
    spin,
  );
  return spin.multiplyToRef(
    Quaternion.RotationAxis(LEAN, Math.acos(AXIS.y) + (pulsar ? 0.95 : 0.35)),
    to,
  );
}

const own = /* glsl */ `
uniform vec3 eye;
uniform float time;
uniform vec3 body;
uniform vec3 core;
uniform vec3 corona;
`;
const ballVertex = /* glsl */ `
precision highp float;attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vP;varying vec3 vRel;
void main(){vP=position;vRel=mat3(world)*position/length(world[0].xyz);gl_Position=viewProjection*world*vec4(position,1.);}`;
const ballFragment = /* glsl */ `
precision highp float;varying vec3 vP;varying vec3 vRel;
uniform vec3 pole;
${own}${noise}
void main(){
 vec3 p=normalize(vP);
 float skin=noise3(p*7.+time*.12)*.6+noise3(p*19.-time*.2)*.4;
 float cap=smoothstep(.72,.97,abs(dot(p,pole)));
 float mu=clamp(dot(normalize(eye-vRel),normalize(vRel)),0.,1.);
 vec3 c=mix(body,core,clamp(.35+skin*.55+cap*.4,0.,1.));
 c*=.75+.45*skin+cap*.3;
 c=mix(c,corona*1.1,pow(1.-mu,3.)*.7);
 gl_FragColor=vec4(c,1.);
}`;
const haloFragment = /* glsl */ `
precision highp float;varying vec3 vRel;
${own}${noise}${nearest}
void main(){
 vec4 n=nearest(eye,vRel);float b=n.w;
 if(b>${NEUTRON_REACH.toFixed(1)}||b<.9)discard;
 float h=b-1.;
 float soft=noise3(n.xyz*3.+time*.05);
 float light=exp(-h*3.2)*.6+exp(-h*.62)*(.2+.16*soft)+exp(-h*.24)*.055;
 light*=1.-smoothstep(${(NEUTRON_REACH * 0.6).toFixed(1)},${NEUTRON_REACH.toFixed(1)},b);
 gl_FragColor=vec4(mix(corona,core,exp(-h*1.5)*.8)*light,1.);
}`;
/** Bands that turn their broad side to the camera: uv.x runs along, uv.y across; uv2 is kind and number. */
const bandVertex = /* glsl */ `
precision highp float;
attribute vec3 position;attribute vec3 normal;attribute vec2 uv;attribute vec2 uv2;
uniform mat4 world;
uniform mat4 viewProjection;
uniform vec3 eye;
uniform float thin;
varying vec4 vBand;varying float vFar;
void main(){
 float size=length(world[0].xyz);
 vec3 rel=mat3(world)*position/size,along=normalize(mat3(world)*normal);
 vec3 side=cross(along,normalize(eye-rel));
 float wide=uv2.x<.5?.045:.05+.17*uv.x;
 // Never thinner than about a pixel and a half, only weaker.
 float least=thin*length(eye-rel);vFar=min(1.,wide/least);
 rel+=side/max(length(side),.04)*uv.y*max(wide,least);
 vBand=vec4(uv,uv2);
 gl_Position=viewProjection*vec4(world[3].xyz+rel*size,1.);
}`;
const bandFragment = /* glsl */ `
precision highp float;varying vec4 vBand;varying float vFar;
${own}${noise}
void main(){
 float s=vBand.x,x=1.-vBand.y*vBand.y;vec3 c;float light;
 if(vBand.z<.5){
  // A line of the field, with charges that run along it from pole to pole.
  float ends=exp(-min(s,1.-s)*9.);
  float run=fract(s*2.-time*.16+vBand.w*7.31);
  float spark=exp(-pow((run-.5)*9.,2.));
  // No two lines are as strong, they breathe slowly, and far out they are lost.
  float breath=.55+.45*sin(time*.35+vBand.w*40.);
  float out_=1.-.8*smoothstep(.12,.5,min(s,1.-s));
  light=(.06+.5*fract(vBand.w*5.7)*breath)*out_+ends*.4+spark*.45*out_;c=mix(corona,core,clamp(ends*.6+spark*.5,0.,1.));
 }else{
  // Matter that falls in on a spiral, thinner and hotter the nearer it comes: s is 1 far out.
  float knot=noise3(vec3(s*15.+time*.75,vBand.w*17.,vBand.y*.9));
  float fine=noise3(vec3(s*47.+time*1.7,vBand.w*5.,vBand.y*2.));
  light=smoothstep(.4,.78,knot*.7+fine*.3)*(1.-smoothstep(.45,1.,s))*(.5+1.2*exp(-s*4.));
  // Far out it still glows red like iron, at the star it is as hot as the star.
  c=mix(vec3(1.,.3,.05),core,smoothstep(.42,.04,s));
 }
 gl_FragColor=vec4(c*light*x*vFar,1.);
}`;
const beamVertex = /* glsl */ `
precision highp float;
attribute vec3 position;attribute vec2 uv;
uniform mat4 world;
uniform mat4 viewProjection;
uniform vec3 eye;
varying vec3 vBeam;varying float vFacing;
void main(){
 float size=length(world[0].xyz);
 vec3 along=normalize(mat3(world)*vec3(0.,position.y<0.?-1.:1.,0.));
 float s=uv.x;
 vec3 rel=along*s*${BEAM_LENGTH.toFixed(1)},side=cross(along,normalize(eye-rel));
 vFacing=length(side);
 // Distance from the middle and width go on their own: a share of the width would bend in every triangle.
 float wide=.8+s*7.;
 rel+=side/max(vFacing,.05)*uv.y*wide;
 vBeam=vec3(s,uv.y*wide,wide);
 gl_Position=viewProjection*vec4(world[3].xyz+rel*size,1.);
}`;
const beamFragment = /* glsl */ `
precision highp float;varying vec3 vBeam;varying float vFacing;
${own}${noise}
void main(){
 float s=vBeam.x,x=abs(vBeam.y)/vBeam.z;
 float soft=pow(max(0.,1.-x),2.2),middle=exp(-x*x*26.);
 float fade=exp(-s*2.6)*(1.-smoothstep(.55,1.,s))*smoothstep(0.,.035,s);
 float drift=.85+.3*noise3(vec3(s*9.-time*.8,2.,4.));
 // Looking into the beam it is only a soft light, never a flash.
 float side=smoothstep(.02,.5,vFacing);
 gl_FragColor=vec4((corona*soft*1.05+core*middle*.75)*fade*drift*side,1.);
}`;

function bands(scene: Scene, name: string, tilt: Vector3) {
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    uvs2: number[] = [],
    indices: number[] = [];
  const band = (points: Vector3[], kind: number, id: number) => {
    const first = positions.length / 3,
      last = points.length - 1;
    points.forEach((p, i) => {
      const along = points[Math.min(last, i + 1)]!.subtract(
        points[Math.max(0, i - 1)]!,
      ).normalize();
      for (const side of [-1, 1]) {
        positions.push(p.x, p.y, p.z);
        normals.push(along.x, along.y, along.z);
        uvs.push(i / last, side);
        uvs2.push(kind, id);
      }
      if (i < last) {
        const v = first + i * 2;
        indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    });
  };
  // The field of a magnet: r = L·sin²θ, two shells of it.
  const FIELD = [
    { reach: 4.2, lines: 8 },
    { reach: 8.6, lines: 10 },
  ];
  for (const [shell, { reach, lines }] of FIELD.entries())
    for (let l = 0; l < lines; l++) {
      const turn = ((l + shell * 0.5) / lines) * Math.PI * 2,
        from = Math.asin(Math.sqrt(1 / reach)),
        steps = 40;
      band(
        Array.from({ length: steps + 1 }, (_, i) => {
          const a = from + ((Math.PI - 2 * from) * i) / steps,
            r = reach * Math.sin(a) ** 2;
          return new Vector3(
            r * Math.sin(a) * Math.cos(turn),
            r * Math.cos(a),
            r * Math.sin(a) * Math.sin(turn),
          );
        }),
        0,
        (l * 0.618 + shell * 0.37) % 1,
      );
    }
  const field = bandMesh(`${name}:field`);
  // Two thin arms of matter, in the plane of the turn and not of the field.
  const across = Vector3.Cross(tilt, Vector3.Forward()).normalize(),
    third = Vector3.Cross(tilt, across);
  for (let arm = 0; arm < 5; arm++)
    band(
      Array.from({ length: 81 }, (_, i) => {
        const s = i / 80,
          r = 1.02 + 11.5 * Math.pow(s, 1.35),
          a = (arm % 2) * Math.PI + arm * 0.16 + Math.log(1 + r) * 4.4,
          lift = (arm - 2) * 0.05 * r * 0.4;
        return across
          .scale(Math.cos(a) * r)
          .add(third.scale(Math.sin(a) * r))
          .add(tilt.scale(lift));
      }),
      1,
      arm / 5,
    );
  const matter = bandMesh(`${name}:matter`);
  function bandMesh(id: string) {
    const mesh = new Mesh(id, scene),
      data = new VertexData();
    Object.assign(data, {
      ...{ positions: [...positions], normals: [...normals] },
      ...{ uvs: [...uvs], uvs2: [...uvs2], indices: [...indices] },
    });
    data.applyToMesh(mesh);
    for (const list of [positions, normals, uvs, uvs2, indices])
      list.length = 0;
    return mesh;
  }
  return { field, matter };
}
function beamMesh(scene: Scene, name: string) {
  const positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [],
    STEPS = 8;
  for (const way of [-1, 1])
    for (let i = 0; i <= STEPS; i++) {
      const s = i / STEPS,
        v = positions.length / 3;
      for (const side of [-1, 1]) {
        positions.push(
          side * (1 + s),
          way * Math.max(0.01, s * BEAM_LENGTH),
          0,
        );
        uvs.push(s, side);
      }
      if (i < STEPS) indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  const mesh = new Mesh(name, scene),
    data = new VertexData();
  Object.assign(data, { positions, uvs, indices });
  data.applyToMesh(mesh);
  mesh.alwaysSelectAsActiveMesh = true;
  return mesh;
}

/** A neutron star: a tiny burning ball, the lines of its field and matter that falls in. A pulsar has
 * two beams beside that, which turn with it. */
export function createNeutronStar(
  scene: Scene,
  name: string,
  look: StarLook,
  options: { radius: number },
): StarPart {
  const root = new TransformNode(`${name}:turns`, scene),
    magnet = new TransformNode(`${name}:magnet`, scene),
    pulsar = look.sort === "pulsar";
  magnet.parent = root;
  const material = (
    id: string,
    vertexSource: string,
    fragmentSource: string,
    attributes: string[],
    adds = true,
  ) => {
    const made = new ShaderMaterial(
      `${name}:${id}`,
      scene,
      { vertexSource, fragmentSource },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes,
        uniforms: [
          ...["world", "viewProjection", "eye", "time", "radius", "thin"],
          "planeDepth",
          ...["pole", "body", "core", "corona"],
        ],
        needAlphaBlending: adds,
      },
    );
    for (const c of ["body", "core", "corona"] as const)
      made.setVector3(c, Vector3.FromArray(look[c]));
    made.setFloat("radius", options.radius).setFloat("planeDepth", 1);
    if (adds) {
      made.alphaMode = Constants.ALPHA_ADD;
      made.disableDepthWrite = true;
      made.backFaceCulling = false;
    }
    return made;
  };
  const ball = CreateSphere(
      `${name}:ball`,
      { diameter: 2, segments: 24 },
      scene,
    ),
    halo = CreatePlane(`${name}:halo`, { size: NEUTRON_REACH * 2 }, scene),
    { field, matter } = bands(scene, name, AXIS);
  ball.material = material(
    "ball-material",
    useNativeShaders(scene) ? ballVertexWGSL : ballVertex,
    useNativeShaders(scene) ? ballFragmentWGSL : ballFragment,
    ["position"],
    false,
  );
  (ball.material as ShaderMaterial).setVector3("pole", Vector3.Up());
  halo.material = material(
    "halo-material",
    useNativeShaders(scene) ? quadVertexWGSL : quadVertex,
    useNativeShaders(scene) ? haloFragmentWGSL : haloFragment,
    ["position"],
  );
  halo.billboardMode = Mesh.BILLBOARDMODE_ALL;
  const threads = material(
    "band-material",
    useNativeShaders(scene) ? bandVertexWGSL : bandVertex,
    useNativeShaders(scene) ? bandFragmentWGSL : bandFragment,
    [...["position", "normal", "uv", "uv2"]],
  );
  field.material = matter.material = threads;
  ball.parent = field.parent = magnet;
  matter.parent = root;
  const meshes = [ball, halo, field, matter],
    materials = [ball.material, halo.material, threads] as ShaderMaterial[];
  if (pulsar) {
    const beams = beamMesh(scene, `${name}:beams`);
    beams.material = material(
      "beam-material",
      useNativeShaders(scene) ? beamVertexWGSL : beamVertex,
      useNativeShaders(scene) ? beamFragmentWGSL : beamFragment,
      [...["position", "uv"]],
    );
    beams.parent = magnet;
    meshes.push(beams);
    materials.push(beams.material as ShaderMaterial);
  }
  const whole = (magnet.rotationQuaternion = new Quaternion());
  return {
    root,
    meshes,
    materials,
    update(time, eye, pixels) {
      magnetTurn(time, pulsar, whole);
      halo.scaling.setAll(planeFor(NEUTRON_REACH, eye));
      field.setEnabled(pixels > 1.2);
      matter.setEnabled(pixels > 0.8);
      // The width of a pixel and a half at a distance of one.
      threads.setFloat("thin", 0.75 / Math.max(1, pixels * eye.length()));
      for (const m of materials) {
        m.setFloat("time", time);
        m.setVector3("eye", eye);
      }
    },
  };
}

const ballVertexWGSL = /* wgsl */ `
attribute position: vec3f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
varying vP: vec3f;
varying vRel: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vP = vertexInputs.position;
  vertexOutputs.vRel = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position / length(uniforms.world[0].xyz);
  vertexOutputs.position = uniforms.viewProjection * uniforms.world * vec4f(vertexInputs.position, 1.);
}
`;

const ballFragmentWGSL = /* wgsl */ `
varying vP: vec3f;
varying vRel: vec3f;
uniform pole: vec3f;
uniform eye: vec3f;
uniform time: f32;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
${wgsl.noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = normalize(fragmentInputs.vP);
  let skin = noise3(p * 7. + uniforms.time * .12) * .6 + noise3(p * 19. - uniforms.time * .2) * .4;
  let cap = smoothstep(.72, .97, abs(dot(p, uniforms.pole)));
  let mu = clamp(dot(normalize(uniforms.eye - fragmentInputs.vRel), normalize(fragmentInputs.vRel)), 0., 1.);
  var c: vec3f = mix(uniforms.body, uniforms.core, clamp(.35 + skin * .55 + cap * .4, 0., 1.));
  c *= .75 + .45 * skin + cap * .3;
  c = mix(c, uniforms.corona * 1.1, pow(1. - mu, 3.) * .7);
  fragmentOutputs.color = vec4f(c, 1.);
}
`;

const haloFragmentWGSL = /* wgsl */ `
varying vRel: vec3f;
uniform eye: vec3f;
uniform time: f32;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
${wgsl.noise}
${nearestWGSL}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let n = nearest(uniforms.eye, fragmentInputs.vRel);
  let b = n.w;
  if (b > ${NEUTRON_REACH.toFixed(1)} || b < .9) { discard; }
  let h = b - 1.;
  let soft = noise3(n.xyz * 3. + uniforms.time * .05);
  var light: f32 = exp(-h * 3.2) * .6 + exp(-h * .62) * (.2 + .16 * soft) + exp(-h * .24) * .055;
  light *= 1. - smoothstep(${(NEUTRON_REACH * 0.6).toFixed(1)}, ${NEUTRON_REACH.toFixed(1)}, b);
  fragmentOutputs.color = vec4f(mix(uniforms.corona, uniforms.core, exp(-h * 1.5) * .8) * light, 1.);
}
`;

const bandVertexWGSL = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
attribute uv: vec2f;
attribute uv2: vec2f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform eye: vec3f;
uniform thin: f32;
varying vBand: vec4f;
varying vFar: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let size = length(uniforms.world[0].xyz);
  var rel: vec3f = mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.position / size;
  let along = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vertexInputs.normal);
  let side = cross(along, normalize(uniforms.eye - rel));
  let wide = select(.05 + .17 * vertexInputs.uv.x, .045, vertexInputs.uv2.x < .5);
  let least = uniforms.thin * length(uniforms.eye - rel);
  vertexOutputs.vFar = min(1., wide / least);
  rel += side / max(length(side), .04) * vertexInputs.uv.y * max(wide, least);
  vertexOutputs.vBand = vec4f(vertexInputs.uv, vertexInputs.uv2);
  vertexOutputs.position = uniforms.viewProjection * vec4f(uniforms.world[3].xyz + rel * size, 1.);
}
`;

const bandFragmentWGSL = /* wgsl */ `
varying vBand: vec4f;
varying vFar: f32;
uniform eye: vec3f;
uniform time: f32;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
${wgsl.noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let s = fragmentInputs.vBand.x;
  let x = 1. - fragmentInputs.vBand.y * fragmentInputs.vBand.y;
  var c: vec3f;
  var light: f32;
  if (fragmentInputs.vBand.z < .5) {
    let ends = exp(-min(s, 1. - s) * 9.);
    let run = fract(s * 2. - uniforms.time * .16 + fragmentInputs.vBand.w * 7.31);
    let spark = exp(-pow((run - .5) * 9., 2.));
    let breath = .55 + .45 * sin(uniforms.time * .35 + fragmentInputs.vBand.w * 40.);
    let out_ = 1. - .8 * smoothstep(.12, .5, min(s, 1. - s));
    light = (.06 + .5 * fract(fragmentInputs.vBand.w * 5.7) * breath) * out_ + ends * .4 + spark * .45 * out_;
    c = mix(uniforms.corona, uniforms.core, clamp(ends * .6 + spark * .5, 0., 1.));
  } else {
    let knot = noise3(vec3f(s * 15. + uniforms.time * .75, fragmentInputs.vBand.w * 17., fragmentInputs.vBand.y * .9));
    let fine = noise3(vec3f(s * 47. + uniforms.time * 1.7, fragmentInputs.vBand.w * 5., fragmentInputs.vBand.y * 2.));
    light = smoothstep(.4, .78, knot * .7 + fine * .3) * (1. - smoothstep(.45, 1., s)) * (.5 + 1.2 * exp(-s * 4.));
    c = mix(vec3f(1., .3, .05), uniforms.core, smoothstep(.42, .04, s));
  }
  fragmentOutputs.color = vec4f(c * light * x * fragmentInputs.vFar, 1.);
}
`;

const beamVertexWGSL = /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform eye: vec3f;
varying vBeam: vec3f;
varying vFacing: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let size = length(uniforms.world[0].xyz);
  let along = normalize(mat3x3f(uniforms.world[0].xyz, uniforms.world[1].xyz, uniforms.world[2].xyz) * vec3f(0., select(1., -1., vertexInputs.position.y < 0.), 0.));
  let s = vertexInputs.uv.x;
  var rel: vec3f = along * s * ${BEAM_LENGTH.toFixed(1)};
  let side = cross(along, normalize(uniforms.eye - rel));
  vertexOutputs.vFacing = length(side);
  let wide = .8 + s * 7.;
  rel += side / max(vertexOutputs.vFacing, .05) * vertexInputs.uv.y * wide;
  vertexOutputs.vBeam = vec3f(s, vertexInputs.uv.y * wide, wide);
  vertexOutputs.position = uniforms.viewProjection * vec4f(uniforms.world[3].xyz + rel * size, 1.);
}
`;

const beamFragmentWGSL = /* wgsl */ `
varying vBeam: vec3f;
varying vFacing: f32;
uniform eye: vec3f;
uniform time: f32;
uniform body: vec3f;
uniform core: vec3f;
uniform corona: vec3f;
${wgsl.noise}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let s = fragmentInputs.vBeam.x;
  let x = abs(fragmentInputs.vBeam.y) / fragmentInputs.vBeam.z;
  let soft = pow(max(0., 1. - x), 2.2);
  let middle = exp(-x * x * 26.);
  let fade = exp(-s * 2.6) * (1. - smoothstep(.55, 1., s)) * smoothstep(0., .035, s);
  let drift = .85 + .3 * noise3(vec3f(s * 9. - uniforms.time * .8, 2., 4.));
  let side = smoothstep(.02, .5, fragmentInputs.vFacing);
  fragmentOutputs.color = vec4f((uniforms.corona * soft * 1.05 + uniforms.core * middle * .75) * fade * drift * side, 1.);
}
`;
