import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { setMeshRole } from "../mesh-roles";

export const DISTANT_STAR_COUNT = 8192;
/** Half-length of a full transit streak on the 600 m star sphere. */
export const STAR_STREAK_LENGTH = 14;
export interface DistantStar {
  direction: readonly [number, number, number];
  angularRadius: number;
  color: readonly [number, number, number];
}

/** Immutable astronomical decoration; camera/viewport/time never enter its identity. */
export function distantStarCatalog(
  count = DISTANT_STAR_COUNT,
  seed = 117,
): DistantStar[] {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 16384 ||
    !Number.isSafeInteger(seed)
  )
    throw Error("Invalid distant-star catalogue");
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const phase = random() * Math.PI * 2;
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.25 + random() * 0.5)) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = phase + i * Math.PI * (3 - Math.sqrt(5)) + (random() - 0.5) * 0.3;
    const brightness = 0.45 + Math.pow(random(), 2) * 0.95;
    const warm = random();
    // Most are nearly white; some are clearly blue and some orange or red, the bright ones most.
    const tint: readonly [number, number, number] =
      warm < 0.14
        ? [0.42, 0.62, 1.1]
        : warm > 0.95
          ? [1.05, 0.38, 0.22]
          : warm > 0.84
            ? [1.08, 0.7, 0.34]
            : [0.76 + warm * 0.24, 0.88, 1 - warm * 0.18];
    return {
      direction: [r * Math.cos(a), y, r * Math.sin(a)] as const,
      angularRadius: 0.00045 + Math.pow(random(), 3) * 0.0011,
      color: [
        brightness * tint[0],
        brightness * tint[1],
        brightness * tint[2],
      ] as const,
    };
  });
}

/** Background depth, never the finite sphere depth: distant bodies stay in front. */
export const backgroundDepth = /* glsl */ `
#ifdef USE_REVERSE_DEPTHBUFFER
 #ifdef IS_NDC_HALF_ZRANGE
  gl_Position.z=0.;
 #else
  gl_Position.z=-gl_Position.w;
 #endif
#else
 gl_Position.z=gl_Position.w;
#endif
`;

export const starfieldVertex = /* glsl */ `
precision highp float;
attribute vec3 position;attribute vec2 uv;attribute vec4 color;attribute vec3 starCenter;
uniform mat4 world;uniform mat4 viewProjection;uniform vec4 starStreak;
uniform vec4 starMouth;uniform vec4 starLens;uniform vec3 cameraFromShip;
varying vec2 vUV;varying vec4 vColor;
/** Where the star at n is seen when a mass at c bends its light: pushed away from it. */
vec3 bent(vec3 n,vec3 c,float ring){
 float a=acos(clamp(dot(n,c),-1.,1.));
 vec3 away=n-c*dot(n,c);float l=length(away);
 if(l<1e-4)return n;
 float seen=(a+sqrt(a*a+4.*ring*ring))*.5;
 return c*cos(seen)+away/l*sin(seen);
}
void main(){
 vUV=uv;vColor=color;
 vec3 p=position;
 if(starLens.z>0.){
  // A jump: mouth from the camera and its radius; rings in radians, x mouth, y ship.
  vec3 n=normalize(starCenter);float far=length(starMouth.xyz);
  vec3 c=starMouth.xyz/max(far,.001);
  if(starLens.y>0.)n=bent(n,normalize(-cameraFromShip),starLens.y);
  if(starLens.x>0.)n=bent(n,c,starLens.x);
  bool inside=far<starMouth.w||dot(n,c)>sqrt(max(0.,1.-pow(starMouth.w/max(far,.001),2.)));
  float shown=inside==(starLens.w>.5)?1.:0.;
  p=n*600.+(position-starCenter);vColor.rgb*=shown*starLens.z;
 }
 if(starStreak.w>0.){
  vec3 n=normalize(starCenter);
  vec3 along=starStreak.xyz-n*dot(starStreak.xyz,n);
  p+=along*sign(dot(position-starCenter,along))*starStreak.w;
 }
 gl_Position=viewProjection*world*vec4(p,1.);
 ${backgroundDepth}
}
`;
export const starfieldFragment = /* glsl */ `
precision highp float;varying vec2 vUV;varying vec4 vColor;
void main(){
 vec2 q=vUV*2.-1.;float r=length(q);
 float aa=max(fwidth(r),.035);
 float coverage=(1.-smoothstep(1.-aa,1.+aa,r))*exp(-r*r*1.8);
 gl_FragColor=vec4(vColor.rgb,coverage);
}
`;

/** One mesh, one unlit material, no lights/textures/ambient animation. */
export function createDistantStarfield(scene: Scene, parent?: TransformNode) {
  const data = new VertexData();
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [],
    centers: number[] = [],
    indices: number[] = [];
  for (const star of distantStarCatalog()) {
    const n = Vector3.FromArray(star.direction);
    const axis = Math.abs(n.y) > 0.98 ? Vector3.Right() : Vector3.Up();
    const u = Vector3.Cross(axis, n).normalize();
    const v = Vector3.Cross(n, u).normalize();
    const base = positions.length / 3;
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const p = n
        .add(u.scale(x * star.angularRadius))
        .add(v.scale(y * star.angularRadius));
      positions.push(p.x * 600, p.y * 600, p.z * 600);
      uvs.push((x + 1) / 2, (y + 1) / 2);
      colors.push(...star.color, 1);
      centers.push(n.x * 600, n.y * 600, n.z * 600);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  data.positions = positions;
  data.uvs = uvs;
  data.colors = colors;
  data.indices = indices;
  const mesh = setMeshRole(
    new Mesh("distant-spherical-starfield", scene),
    "environment",
  );
  data.applyToMesh(mesh);
  mesh.setVerticesData("starCenter", centers, false, 3);
  mesh.parent = parent ?? null;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  // Behind everything else that is clear: fog and the moving sky of an area lie over the stars.
  mesh.alphaIndex = -3;
  mesh.receiveShadows = false;
  const material = new ShaderMaterial(
    "distant-spherical-starfield-material",
    scene,
    useNativeShaders(scene)
      ? starfieldVertexWGSL
      : { vertexSource: starfieldVertex, fragmentSource: starfieldFragment },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv", "color", "starCenter"],
      uniforms: [
        "world",
        "viewProjection",
        "starStreak",
        "starMouth",
        "starLens",
        "cameraFromShip",
      ],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_ADD;
  mesh.material = material;
  const streak = new Vector4(0, 0, 0, 0);
  material.setVector4("starStreak", streak);
  const still = new Vector4(0, 0, 0, 0);
  material.setVector4("starMouth", still);
  material.setVector4("starLens", still);
  material.setVector3("cameraFromShip", Vector3.Up());
  let disposed = false;
  return {
    mesh,
    /** Bends the stars round a jump; without one they stand as they are. */
    jump(look?: { mouth: Vector4; lens: Vector4; cameraFromShip: Vector3 }) {
      material.setVector4("starMouth", look?.mouth ?? still);
      material.setVector4("starLens", look?.lens ?? still);
      if (look) material.setVector3("cameraFromShip", look.cameraFromShip);
    },
    update(camera: Vector3, motion?: { x: number; z: number; amount: number }) {
      if (disposed || !camera.asArray().every(Number.isFinite)) return;
      mesh.position.copyFrom(camera);
      const length = (motion?.amount ?? 0) * STAR_STREAK_LENGTH;
      const x = length ? motion!.x : 0,
        z = length ? motion!.z : 0;
      if (streak.x === x && streak.z === z && streak.w === length) return;
      streak.set(x, 0, z, length);
      material.setVector4("starStreak", streak);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.dispose();
      material.dispose();
    },
  };
}

const starfieldVertexWGSL = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute color: vec4f;
attribute starCenter: vec3f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform starStreak: vec4f;
uniform starMouth: vec4f;
uniform starLens: vec4f;
uniform cameraFromShip: vec3f;
varying vUV: vec2f;
varying vColor: vec4f;
fn bent(n: vec3f, c: vec3f, ring: f32) -> vec3f {
  let a = acos(clamp(dot(n, c), -1., 1.));
  let away = n - c * dot(n, c);
  let l = length(away);
  if (l < 1e-4) { return n; }
  let seen = (a + sqrt(a * a + 4. * ring * ring)) * .5;
  return c * cos(seen) + away / l * sin(seen);
}
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vUV = vertexInputs.uv;
  vertexOutputs.vColor = vertexInputs.color;
  var p: vec3f = vertexInputs.position;
  if (uniforms.starLens.z > 0.) {
    var n: vec3f = normalize(vertexInputs.starCenter);
    let far = length(uniforms.starMouth.xyz);
    let c = uniforms.starMouth.xyz / max(far, .001);
    if (uniforms.starLens.y > 0.) { n = bent(n, normalize(-uniforms.cameraFromShip), uniforms.starLens.y); }
    if (uniforms.starLens.x > 0.) { n = bent(n, c, uniforms.starLens.x); }
    let inside = far < uniforms.starMouth.w || dot(n, c) > sqrt(max(0., 1. - pow(uniforms.starMouth.w / max(far, .001), 2.)));
    let shown = select(0., 1., inside == (uniforms.starLens.w > .5));
    p = n * 600. + (vertexInputs.position - vertexInputs.starCenter);
    vertexOutputs.vColor = vec4f(vertexOutputs.vColor.rgb*(shown * uniforms.starLens.z), vertexOutputs.vColor.w);
  }
  if (uniforms.starStreak.w > 0.) {
    let n = normalize(vertexInputs.starCenter);
    let along = uniforms.starStreak.xyz - n * dot(uniforms.starStreak.xyz, n);
    p += along * sign(dot(vertexInputs.position - vertexInputs.starCenter, along)) * uniforms.starStreak.w;
  }
  vertexOutputs.position = uniforms.viewProjection * uniforms.world * vec4f(p, 1.);
#ifdef USE_REVERSE_DEPTHBUFFER
#ifdef IS_NDC_HALF_ZRANGE
  vertexOutputs.position.z = 0.;
#else
  vertexOutputs.position.z = -vertexOutputs.position.w;
#endif
#else
  vertexOutputs.position.z = vertexOutputs.position.w;
#endif
}`,
  fragmentSource: /* wgsl */ `
varying vUV: vec2f;
varying vColor: vec4f;
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let q = fragmentInputs.vUV * 2. - 1.;
  let r = length(q);
  let aa = max(fwidth(r), .035);
  let coverage = (1. - smoothstep(1. - aa, 1. + aa, r)) * exp(-r * r * 1.8);
  fragmentOutputs.color = vec4f(fragmentInputs.vColor.rgb, coverage);
}`,
};
