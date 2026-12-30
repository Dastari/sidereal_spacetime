import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "./native-shaders";
import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { createFightBudget } from "./fight-budget";
import { fogShine } from "./environment/fog-shine";
import { fogStir } from "./environment/fog-stir";
import { setMeshRole } from "./mesh-roles";

// One indexed draw for all active ships, without dynamic lights, textures,
// or glow-layer passes. UV runs across the strip and from tail to head.
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
attribute vec4 color;
attribute float profile;
uniform mat4 worldViewProjection;
varying vec2 coord;
varying vec4 tint;
varying float shape;
void main(){
  coord=uv;
  tint=color;
  shape=profile;
  gl_Position=worldViewProjection*vec4(position,1.0);
}`;
const fragmentSource = `
precision highp float;
varying vec2 coord;
varying vec4 tint;
varying float shape;
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*0.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p);
  vec2 f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
void main(){
  float u=abs(coord.x);
  float t=coord.y;
  float core=0.0;
  float aura=0.0;
  if (shape<0.5) {
    // Hot leading tip with a long, tinted tail.
    float width=u/(0.35+0.65*t);
    core=smoothstep(0.25,0.95,t)*exp(-48.0*width*width);
    aura=t*exp(-6.0*width*width);
  } else if(shape<1.5) {
    vec2 p=vec2(u,2.0*t-1.0);
    float r=dot(p,p);
    core=exp(-55.0*r);
    aura=exp(-6.0*r)+0.38*exp(-50.0*abs(p.x*p.y)-3.0*r);
  } else if(shape<2.5) {
    core=exp(-95.0*u*u);
    aura=exp(-6.5*u*u);
  } else if(shape<3.5){
    // A tapered nose, painted collar and paired fins.
    float span=max(0.32*(1.0-smoothstep(0.68,1.0,t)),(1.0-smoothstep(0.02,0.29,t))*0.86);
    aura=1.0-smoothstep(span-0.04,span+0.04,u);
    core=aura*(1.0-smoothstep(0.08,0.36,u))*(1.0-step(0.53,t)*step(t,0.68));
  } else if(shape<4.5) {
    float width=u/(1.0-0.85*t);
    aura=t*exp(-4.0*width*width);
    core=smoothstep(0.85,1.0,t)*aura;
  }
  else if(shape<5.5){
    // Incandescent projectile with a rounded, white-hot nose and a
    // narrower incandescent spine running back through its expanding wake.
    float nose=length(vec2(u, (t-0.875)*4.3));
    float wake=u/(1.0-0.54*t);
    core=1.0-smoothstep(0.22,0.43,nose);
    core+=smoothstep(0.2,0.9,t)*exp(-42.0*wake*wake)*(1.0-step(0.88,t));
    aura=exp(-3.2*nose*nose)+t*exp(-4.4*wake*wake)*(1.0-smoothstep(0.86,1.0,t));
  }
  else if(shape<6.5) {
    // Ionized perimeter. Arc-length coordinates keep the faint interrupted
    // scales fixed to a rotating ship as the light races over its facets.
    float line=exp(-68.0*u*u);
    float cell=abs(fract(1.65*t+0.32*abs(coord.x))-0.5);
    float tiles=1.0-smoothstep(0.025,0.075,cell);
    core=0.2*line;
    aura=0.95*line+(0.72+0.48*tiles)*exp(-4.8*u*u);
    aura+=0.27*exp(-260.0*(u-0.36)*(u-0.36));
  }
  else if(shape<7.5) {
    // Expanding pressure front with a softer trailing compression ring. It is strong on one side and
    // torn on the other, or it looks like a soap bubble.
    vec2 p=vec2(u,2.0*t-1.0);
    float r=length(p);
    float d=r-0.94;
    core=0.5*exp(-2800.0*d*d);
    aura=exp(-300.0*d*d)+0.42*exp(-100.0*(r-0.83)*(r-0.83))+0.15*(1.0-smoothstep(0.4,0.98,r));
    // Nothing of it reaches the edge of its square.
    float inside=1.0-smoothstep(0.95,0.995,r);
    inside*=smoothstep(0.22,0.72,noise(p*1.9+vec2(tint.r*7.0,tint.g*5.0+3.0)));
    core*=inside;
    aura*=inside;
  } else if(shape<8.5){
    aura=exp(-4.5*u*u);
    core=0.45*exp(-52.0*u*u);
  } else if(shape<9.5) {
    vec2 p=vec2(coord.x,2.0*t-1.0);
    float d=length(p)+.09*sin(p.x*9.+p.y*5.)*cos(p.y*11.);
    float opacity=tint.a*(1.-smoothstep(.02,.98,d));
    gl_FragColor=vec4(tint.rgb*opacity,opacity);
    return;
  } else if(shape>10.7) {
    // Solid and burning things. The fraction of the profile is a number of
    // their own, so that no two look the same.
    float seed=fract(shape)*2.5;
    vec2 p=vec2(coord.x,2.0*t-1.0);
    float r=length(p);
    if(shape<11.5) {
      // A ball of fire: white, then its own colour, then dull red, then the
      // smoke of it. Alpha is its age.
      float age=tint.a;
      float n=0.62*noise(p*2.3+seed*71.0+vec2(0.0,age*1.3))+0.38*noise(p*5.6-seed*37.0-vec2(age*2.0,0.0));
      float d=r+0.62*(n-0.5);
      float body=1.0-smoothstep(0.55,0.86,d);
      float heat=(1.0-smoothstep(0.0,0.62,d*0.55+age*0.86+0.42*(n-0.5)));
      vec3 ember=vec3(0.62,0.09,0.02);
      vec3 glow=mix(ember,tint.rgb,smoothstep(0.08,0.42,heat));
      glow=mix(glow,vec3(1.0),smoothstep(0.55,0.95,heat));
      float cover=body*(1.0-smoothstep(0.5,1.0,age));
      vec3 soot=vec3(0.045,0.04,0.05)*(0.7+0.9*n);
      gl_FragColor=vec4((soot+glow*heat*2.1*(1.0-smoothstep(0.6,0.95,age)))*cover,cover*0.94);
    } else if(shape<12.5) {
      // A torn piece of plate, brighter where it is bent.
      float cut=u+0.42*abs(t-0.5+0.3*(seed-0.5))+0.22*step(0.55,noise(vec2(t*5.0,seed*50.0)));
      float solid=1.0-smoothstep(0.86,0.98,cut);
      float fold=0.72+0.5*step(0.12*(seed-0.4),coord.x*0.6+(t-0.5));
      gl_FragColor=vec4(tint.rgb*fold*solid*tint.a,solid*tint.a);
    } else if(shape<13.5) {
      // A burnt place: ragged char. The heat goes out of the middle first and
      // stays longest in the cracks.
      float age=tint.a;
      float n=noise(p*2.9+seed*53.0);
      float d=r+0.5*(n-0.5)+0.12*(noise(p*9.0-seed*31.0)-0.5);
      float heat=exp(-7.0*age);
      float gone=1.0-smoothstep(0.7,1.0,age);
      float cover=(1.0-smoothstep(0.5,0.74,d))*0.93*gone;
      float crack=1.0-smoothstep(0.02,0.1,abs(noise(p*4.4+seed*17.0)-0.5));
      float hot=crack*(1.0-smoothstep(0.3,0.62,d))+0.55*exp(-60.0*(d-0.55)*(d-0.55))*heat;
      hot+=(1.0-smoothstep(0.0,0.5,d))*exp(-34.0*age)*1.4;
      vec3 glow=mix(vec3(0.85,0.13,0.02),mix(tint.rgb,vec3(1.0),0.45*heat),smoothstep(0.1,0.75,heat));
      vec3 soot=vec3(0.03,0.026,0.031)*(0.55+0.9*n);
      gl_FragColor=vec4(soot*cover+glow*hot*heat*1.9*cover,cover);
    } else if(shape<14.5) {
      // Gas that shoots out of a hole and thins: torn threads that run along
      // it. Here the number is the time, and comes round without a jump.
      float wide=0.16+0.84*t;
      float d=u/wide;
      float thread=noise(vec2(coord.x*4.2/wide+9.0,t*1.3));
      float run=0.5+0.5*sin(6.28318*(2.0*t-3.0*seed)+9.0*thread);
      run*=0.35+0.9*thread;
      float body=(1.0-smoothstep(0.35,1.0,d))*(1.0-t)*(0.45+0.95*run);
      float cover=body*tint.a;
      gl_FragColor=vec4(tint.rgb*cover,cover*0.5);
    } else if(shape>15.5) {
      // Light of a burst that lies on whatever is around it.
      float f=max(0.0,1.0-r);
      gl_FragColor=vec4(tint.rgb*f*f*tint.a,0.0);
    } else {
      // Smoke with an upper, lit side.
      float n=0.6*noise(p*2.1+seed*47.0)+0.4*noise(p*4.7+seed*19.0);
      float d=r+0.7*(n-0.5);
      float cover=tint.a*(1.0-smoothstep(0.28,0.92,d));
      float shade=0.6+0.55*n+0.28*p.x;
      gl_FragColor=vec4(tint.rgb*shade*cover,cover);
    }
    return;
  } else {
    // A wave in ship space. UV is relative to the strike, measured in hull
    // diameters. Alpha carries normalized time for this profile only.
    float d=length(coord);
    float age=tint.a;
    float delta=d-age*1.17;
    float front=exp(-550.0*delta*delta);
    float wake=exp(-9.0*abs(delta))*(1.0-smoothstep(0.0,0.08,delta));
    float echo=exp(-920.0*(delta+0.15)*(delta+0.15));
    vec2 cells=coord*26.0;
    vec2 grid=vec2(1.73205,1.0);
    vec2 a=mod(cells,grid)-grid*0.5;
    vec2 b=mod(cells+grid*0.5,grid)-grid*0.5;
    vec2 h=abs(dot(a,a)<dot(b,b)?a:b);
    float edge=smoothstep(0.43,0.49,max(h.y,dot(h,vec2(0.866025,0.5))));
    float energy=(0.32*front+0.44*wake+0.2*echo)*(0.55+edge);
    float fade=1.0-smoothstep(0.62,1.0,age);
    gl_FragColor=vec4((tint.rgb*energy+vec3(0.13*front*edge))*fade,0.0);
    return;
  }
  gl_FragColor=vec4((tint.rgb*aura+vec3(1.0)*core)*tint.a,0.0);
}`;

export const enum Shape {
  Tracer,
  Flash,
  Beam,
  Missile,
  Trail,
  Shell,
  Shield,
  Shock,
  Wake,
  Smoke,
  ShieldSurface,
  // From here on `strip` takes a seed. Of Fire and Burn the intensity is the age, 0 to 1.
  Fire,
  Chip,
  Burn,
  Gas,
  Billow,
  Wash,
}
/** Less than this of any colour is below the smallest step of the picture. */
const UNSEEN = 0.003;
/** A light patch thins to nothing at its rim. Only the part of it that can be seen is drawn. */
const washReach = (strength: number) =>
  strength > UNSEEN ? 1 - Math.sqrt(UNSEEN / strength) : 0;
const STRIDE = 10;
const MAX_STRIPS = 8192;

export type RibbonPoint = {
  x: number;
  z: number;
  nx: number;
  nz: number;
  distance: number;
  energy: number;
};
export function createCombatBatch(scene: Scene) {
  const mesh = setMeshRole(new Mesh("ship-salvos", scene), "effect");
  const material = new ShaderMaterial(
    "ship-salvos",
    scene,
    useNativeShaders(scene) ? nativeSource : { vertexSource, fragmentSource },
    {
      shaderLanguage: useNativeShaders(scene)
        ? ShaderLanguage.WGSL
        : ShaderLanguage.GLSL,
      attributes: ["position", "uv", "color", "profile"],
      uniforms: ["worldViewProjection"],
      needAlphaBlending: true,
    },
  );
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.setEnabled(false);
  const vertices = new Float32Array(MAX_STRIPS * 4 * STRIDE);
  const buffer = new Buffer(scene.getEngine(), vertices, true, STRIDE);
  mesh.setVerticesBuffer(buffer.createVertexBuffer("position", 0, 3));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("uv", 3, 2));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("color", 5, 4));
  mesh.setVerticesBuffer(buffer.createVertexBuffer("profile", 9, 1));
  mesh.onDisposeObservable.addOnce(() => buffer.dispose());
  const indices = new Uint16Array(MAX_STRIPS * 6);
  for (let i = 0; i < MAX_STRIPS; i++) {
    const a = i * 4;
    indices.set([a, a + 1, a + 2, a, a + 2, a + 3], i * 6);
  }
  mesh.setIndices(indices);
  // A partial index range is no longer Babylon's global submesh. The
  // transparent sorter still requires bounds when frustum clipping is off.
  mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  let count = 0;
  const budget = createFightBudget(scene);
  const shine = fogShine(scene);
  function strip(
    shape: Shape,
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    length: number,
    radius: number,
    colour: number,
    intensity = 1,
    /** 0 to 1: which of its kind, from Fire on. */
    seed = 0,
    /** The part of its square that is drawn, from the middle. */
    part = 1,
  ) {
    if (count >= MAX_STRIPS || intensity <= 0 || length <= 0) return;
    // Of these two the intensity is an age.
    if (shape !== Shape.Fire && shape !== Shape.Burn && intensity < UNSEEN)
      return;
    const mid = length / 2;
    if (part < 1) {
      x += dx * mid * (1 - part);
      z += dz * mid * (1 - part);
      length *= part;
      radius *= part;
    }
    if (
      !budget.sees(
        x + (dx * length) / 2,
        y,
        z + (dz * length) / 2,
        length / 2 + radius,
      )
    )
      return;
    budget.spend(2 * length * radius);
    let cursor = count++ * 4 * STRIDE;
    const r = (colour >> 16) / 255,
      g = ((colour >> 8) & 255) / 255,
      b = (colour & 255) / 255;
    for (let i = 0; i < 4; i++) {
      const side = i === 0 || i === 3 ? -1 : 1,
        end = i < 2 ? 0 : 1;
      vertices[cursor++] = x + dx * length * end - dz * radius * side;
      vertices[cursor++] = y;
      vertices[cursor++] = z + dz * length * end + dx * radius * side;
      vertices[cursor++] = side * part;
      vertices[cursor++] = 0.5 + (end - 0.5) * part;
      vertices[cursor++] = r;
      vertices[cursor++] = g;
      vertices[cursor++] = b;
      vertices[cursor++] = intensity;
      // The shader finds the kind by its distance to a half, so a seed stays well below.
      vertices[cursor++] = shape + seed * 0.4;
    }
  }
  return {
    mesh,
    /** What flies or bursts here also moves the fog. */
    fog: fogStir(scene),
    strip,
    budget,
    shieldSurface(
      corners: readonly (readonly [number, number])[],
      y: number,
      x: number,
      z: number,
      c: number,
      s: number,
      hitX: number,
      hitY: number,
      diameter: number,
      colour: number,
      age: number,
    ) {
      const wide = diameter * 0.5;
      if (count >= MAX_STRIPS || !budget.sees(x, y, z, wide + 4)) return;
      let twice = 0;
      corners.forEach(([u, v], i) => {
        const [p, q] = corners[(i + 1) % corners.length]!;
        twice += u * q - p * v;
      });
      budget.spend(Math.abs(twice) / 2);
      let cursor = count++ * 4 * STRIDE;
      for (const [u, v] of corners) {
        vertices[cursor++] = x + c * u - s * v;
        vertices[cursor++] = y;
        vertices[cursor++] = z - s * u - c * v;
        vertices[cursor++] = (u - hitX) / diameter;
        vertices[cursor++] = (v - hitY) / diameter;
        vertices[cursor++] = (colour >> 16) / 255;
        vertices[cursor++] = ((colour >> 8) & 255) / 255;
        vertices[cursor++] = (colour & 255) / 255;
        vertices[cursor++] = age;
        vertices[cursor++] = Shape.ShieldSurface;
      }
    },
    // Joined quad whose normals, brightness and distance vary along the
    // ribbon. Shared end vertices prevent additive hot spots at corners.
    ribbon(
      shape: Shape.Shield | Shape.Wake,
      y: number,
      a: RibbonPoint,
      b: RibbonPoint,
      colour: number,
    ) {
      if (count >= MAX_STRIPS || (a.energy < UNSEEN && b.energy < UNSEEN))
        return;
      const long = Math.hypot(b.x - a.x, b.z - a.z),
        wide = Math.max(Math.hypot(a.nx, a.nz), Math.hypot(b.nx, b.nz));
      if (!budget.sees((a.x + b.x) / 2, y, (a.z + b.z) / 2, long / 2 + wide))
        return;
      budget.spend(2 * long * wide);
      let cursor = count++ * 4 * STRIDE;
      for (let i = 0; i < 4; i++) {
        const v = i < 2 ? a : b;
        const side = i === 0 || i === 3 ? -1 : 1;
        vertices[cursor++] = v.x + side * v.nx;
        vertices[cursor++] = y;
        vertices[cursor++] = v.z + side * v.nz;
        vertices[cursor++] = side;
        vertices[cursor++] = v.distance;
        vertices[cursor++] = (colour >> 16) / 255;
        vertices[cursor++] = ((colour >> 8) & 255) / 255;
        vertices[cursor++] = (colour & 255) / 255;
        vertices[cursor++] = v.energy;
        vertices[cursor++] = shape;
      }
    },
    flash(
      x: number,
      y: number,
      z: number,
      radius: number,
      colour: number,
      intensity: number,
    ) {
      if (shine.on)
        shine.add(
          ...([x, y, z, 24 + Math.min(110, radius * 9)] as const),
          [
            (colour >> 16) / 255,
            ((colour >> 8) & 255) / 255,
            (colour & 255) / 255,
          ],
          intensity * 0.8,
        );
      strip(
        Shape.Flash,
        x - radius,
        y,
        z,
        1,
        0,
        radius * 2,
        radius,
        colour,
        intensity,
      );
    },
    /** A square piece round its middle, turned by `angle`. */
    piece(
      shape: Shape,
      x: number,
      y: number,
      z: number,
      radius: number,
      angle: number,
      colour: number,
      strength: number,
      seed: number,
      wide = radius,
    ) {
      const dx = Math.sin(angle),
        dz = Math.cos(angle);
      strip(
        shape,
        ...([x - dx * radius, y, z - dz * radius, dx, dz] as const),
        ...([radius * 2, wide, colour, strength, seed] as const),
        shape === Shape.Wash ? washReach(strength) : 1,
      );
    },
    flush() {
      const enabled = count > 0;
      const indexCount = count * 6;
      const changed =
        enabled !== mesh.isEnabled() ||
        (enabled && mesh.subMeshes[0].indexCount !== indexCount);
      if (enabled !== mesh.isEnabled()) mesh.setEnabled(enabled);
      if (enabled) {
        buffer.updateDirectly(vertices, 0, count * 4);
        mesh.subMeshes[0].indexCount = indexCount;
      }
      count = 0;
      return changed;
    },
  };
}
export type CombatBatch = ReturnType<typeof createCombatBatch>;

const nativeSource = {
  vertexSource: /* wgsl */ `
attribute position: vec3f;
attribute uv: vec2f;
attribute color: vec4f;
attribute profile: f32;
uniform worldViewProjection: mat4x4f;
varying coord: vec2f;
varying tint: vec4f;
varying shape: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.coord = vertexInputs.uv;
  vertexOutputs.tint = vertexInputs.color;
  vertexOutputs.shape = vertexInputs.profile;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
}`,
  fragmentSource: /* wgsl */ `
varying coord: vec2f;
varying tint: vec4f;
varying shape: f32;
// Keep profile thresholds and premultiplied output in step with the GLSL pass above.
fn hash(p: vec2f) -> f32 {
  var q: vec3f = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), f.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), f.x), f.y);
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let u = abs(fragmentInputs.coord.x);
  let t = fragmentInputs.coord.y;
  var core: f32 = 0.0;
  var aura: f32 = 0.0;
  if (fragmentInputs.shape < 0.5) {
    let width = u / (0.35 + 0.65 * t);
    core = smoothstep(0.25, 0.95, t) * exp(-48.0 * width * width);
    aura = t * exp(-6.0 * width * width);
  } else if (fragmentInputs.shape < 1.5) {
    let p = vec2f(u, 2.0 * t - 1.0);
    let r = dot(p, p);
    core = exp(-55.0 * r);
    aura = exp(-6.0 * r) + 0.38 * exp(-50.0 * abs(p.x * p.y) - 3.0 * r);
  } else if (fragmentInputs.shape < 2.5) {
    core = exp(-95.0 * u * u);
    aura = exp(-6.5 * u * u);
  } else if (fragmentInputs.shape < 3.5) {
    let span = max(0.32 * (1.0 - smoothstep(0.68, 1.0, t)), (1.0 - smoothstep(0.02, 0.29, t)) * 0.86);
    aura = 1.0 - smoothstep(span - 0.04, span + 0.04, u);
    core = aura * (1.0 - smoothstep(0.08, 0.36, u)) * (1.0 - step(0.53, t) * step(t, 0.68));
  } else if (fragmentInputs.shape < 4.5) {
    let width = u / (1.0 - 0.85 * t);
    aura = t * exp(-4.0 * width * width);
    core = smoothstep(0.85, 1.0, t) * aura;
  } else if (fragmentInputs.shape < 5.5) {
    let nose = length(vec2f(u, (t - 0.875) * 4.3));
    let wake = u / (1.0 - 0.54 * t);
    core = 1.0 - smoothstep(0.22, 0.43, nose);
    core += smoothstep(0.2, 0.9, t) * exp(-42.0 * wake * wake) * (1.0 - step(0.88, t));
    aura = exp(-3.2 * nose * nose) + t * exp(-4.4 * wake * wake) * (1.0 - smoothstep(0.86, 1.0, t));
  } else if (fragmentInputs.shape < 6.5) {
    let line = exp(-68.0 * u * u);
    let cell = abs(fract(1.65 * t + 0.32 * abs(fragmentInputs.coord.x)) - 0.5);
    let tiles = 1.0 - smoothstep(0.025, 0.075, cell);
    core = 0.2 * line;
    aura = 0.95 * line + (0.72 + 0.48 * tiles) * exp(-4.8 * u * u);
    aura += 0.27 * exp(-260.0 * (u - 0.36) * (u - 0.36));
  } else if (fragmentInputs.shape < 7.5) {
    let p = vec2f(u, 2.0 * t - 1.0);
    let r = length(p);
    let d = r - 0.94;
    core = 0.5 * exp(-2800.0 * d * d);
    aura = exp(-300.0 * d * d) + 0.42 * exp(-100.0 * (r - 0.83) * (r - 0.83)) + 0.15 * (1.0 - smoothstep(0.4, 0.98, r));
    var inside: f32 = 1.0 - smoothstep(0.95, 0.995, r);
    inside *= smoothstep(0.22, 0.72, noise(p * 1.9 + vec2f(fragmentInputs.tint.r * 7.0, fragmentInputs.tint.g * 5.0 + 3.0)));
    core *= inside;
    aura *= inside;
  } else if (fragmentInputs.shape < 8.5) {
    aura = exp(-4.5 * u * u);
    core = 0.45 * exp(-52.0 * u * u);
  } else if (fragmentInputs.shape < 9.5) {
    let p = vec2f(fragmentInputs.coord.x, 2.0 * t - 1.0);
    let d = length(p) + .09 * sin(p.x * 9. + p.y * 5.) * cos(p.y * 11.);
    let opacity = fragmentInputs.tint.a * (1. - smoothstep(.02, .98, d));
    fragmentOutputs.color = vec4f(fragmentInputs.tint.rgb * opacity, opacity);
    return fragmentOutputs;
  } else if (fragmentInputs.shape > 10.7) {
    let seed = fract(fragmentInputs.shape) * 2.5;
    let p = vec2f(fragmentInputs.coord.x, 2.0 * t - 1.0);
    let r = length(p);
    if (fragmentInputs.shape < 11.5) {
      let age = fragmentInputs.tint.a;
      let n = 0.62 * noise(p * 2.3 + seed * 71.0 + vec2f(0.0, age * 1.3)) + 0.38 * noise(p * 5.6 - seed * 37.0 - vec2f(age * 2.0, 0.0));
      let d = r + 0.62 * (n - 0.5);
      let body = 1.0 - smoothstep(0.55, 0.86, d);
      let heat = (1.0 - smoothstep(0.0, 0.62, d * 0.55 + age * 0.86 + 0.42 * (n - 0.5)));
      let ember = vec3f(0.62, 0.09, 0.02);
      var glow: vec3f = mix(ember, fragmentInputs.tint.rgb, smoothstep(0.08, 0.42, heat));
      glow = mix(glow, vec3f(1.0), smoothstep(0.55, 0.95, heat));
      let cover = body * (1.0 - smoothstep(0.5, 1.0, age));
      let soot = vec3f(0.045, 0.04, 0.05) * (0.7 + 0.9 * n);
      fragmentOutputs.color = vec4f((soot + glow * heat * 2.1 * (1.0 - smoothstep(0.6, 0.95, age))) * cover, cover * 0.94);
    } else if (fragmentInputs.shape < 12.5) {
      let cut = u + 0.42 * abs(t - 0.5 + 0.3 * (seed - 0.5)) + 0.22 * step(0.55, noise(vec2f(t * 5.0, seed * 50.0)));
      let solid = 1.0 - smoothstep(0.86, 0.98, cut);
      let fold = 0.72 + 0.5 * step(0.12 * (seed - 0.4), fragmentInputs.coord.x * 0.6 + (t - 0.5));
      fragmentOutputs.color = vec4f(fragmentInputs.tint.rgb * fold * solid * fragmentInputs.tint.a, solid * fragmentInputs.tint.a);
    } else if (fragmentInputs.shape < 13.5) {
      let age = fragmentInputs.tint.a;
      let n = noise(p * 2.9 + seed * 53.0);
      let d = r + 0.5 * (n - 0.5) + 0.12 * (noise(p * 9.0 - seed * 31.0) - 0.5);
      let heat = exp(-7.0 * age);
      let gone = 1.0 - smoothstep(0.7, 1.0, age);
      let cover = (1.0 - smoothstep(0.5, 0.74, d)) * 0.93 * gone;
      let crack = 1.0 - smoothstep(0.02, 0.1, abs(noise(p * 4.4 + seed * 17.0) - 0.5));
      var hot: f32 = crack * (1.0 - smoothstep(0.3, 0.62, d)) + 0.55 * exp(-60.0 * (d - 0.55) * (d - 0.55)) * heat;
      hot += (1.0 - smoothstep(0.0, 0.5, d)) * exp(-34.0 * age) * 1.4;
      let glow = mix(vec3f(0.85, 0.13, 0.02), mix(fragmentInputs.tint.rgb, vec3f(1.0), 0.45 * heat), smoothstep(0.1, 0.75, heat));
      let soot = vec3f(0.03, 0.026, 0.031) * (0.55 + 0.9 * n);
      fragmentOutputs.color = vec4f(soot * cover + glow * hot * heat * 1.9 * cover, cover);
    } else if (fragmentInputs.shape < 14.5) {
      let wide = 0.16 + 0.84 * t;
      let d = u / wide;
      let threadValue = noise(vec2f(fragmentInputs.coord.x * 4.2 / wide + 9.0, t * 1.3));
      var run: f32 = 0.5 + 0.5 * sin(6.28318 * (2.0 * t - 3.0 * seed) + 9.0 * threadValue);
      run *= 0.35 + 0.9 * threadValue;
      let body = (1.0 - smoothstep(0.35, 1.0, d)) * (1.0 - t) * (0.45 + 0.95 * run);
      let cover = body * fragmentInputs.tint.a;
      fragmentOutputs.color = vec4f(fragmentInputs.tint.rgb * cover, cover * 0.5);
    } else if (fragmentInputs.shape > 15.5) {
      let f = max(0.0, 1.0 - r);
      fragmentOutputs.color = vec4f(fragmentInputs.tint.rgb * f * f * fragmentInputs.tint.a, 0.0);
    } else {
      let n = 0.6 * noise(p * 2.1 + seed * 47.0) + 0.4 * noise(p * 4.7 + seed * 19.0);
      let d = r + 0.7 * (n - 0.5);
      let cover = fragmentInputs.tint.a * (1.0 - smoothstep(0.28, 0.92, d));
      let shade = 0.6 + 0.55 * n + 0.28 * p.x;
      fragmentOutputs.color = vec4f(fragmentInputs.tint.rgb * shade * cover, cover);
    }
    return fragmentOutputs;
  } else {
    let d = length(fragmentInputs.coord);
    let age = fragmentInputs.tint.a;
    let delta = d - age * 1.17;
    let front = exp(-550.0 * delta * delta);
    let wake = exp(-9.0 * abs(delta)) * (1.0 - smoothstep(0.0, 0.08, delta));
    let echo = exp(-920.0 * (delta + 0.15) * (delta + 0.15));
    let cells = fragmentInputs.coord * 26.0;
    let grid = vec2f(1.73205, 1.0);
    let a = ((cells) - (grid) * floor((cells) / (grid))) - grid * 0.5;
    let b = ((cells + grid * 0.5) - (grid) * floor((cells + grid * 0.5) / (grid))) - grid * 0.5;
    let h = abs(select(b, a, dot(a, a) < dot(b, b)));
    let edge = smoothstep(0.43, 0.49, max(h.y, dot(h, vec2f(0.866025, 0.5))));
    let energy = (0.32 * front + 0.44 * wake + 0.2 * echo) * (0.55 + edge);
    let fade = 1.0 - smoothstep(0.62, 1.0, age);
    fragmentOutputs.color = vec4f((fragmentInputs.tint.rgb * energy + vec3f(0.13 * front * edge)) * fade, 0.0);
    return fragmentOutputs;
  }
  fragmentOutputs.color = vec4f((fragmentInputs.tint.rgb * aura + vec3f(1.0) * core) * fragmentInputs.tint.a, 0.0);
}`,
};
