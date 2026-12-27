import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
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
    { vertexSource, fragmentSource },
    {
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
  ) {
    if (count >= MAX_STRIPS || intensity <= 0 || length <= 0) return;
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
      vertices[cursor++] = side;
      vertices[cursor++] = end;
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
      if (count >= MAX_STRIPS) return;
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
      if (count >= MAX_STRIPS || (a.energy <= 0 && b.energy <= 0)) return;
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
      );
    },
    flush() {
      const enabled = count > 0;
      const changed = enabled !== mesh.isEnabled();
      if (changed) mesh.setEnabled(enabled);
      if (enabled) {
        buffer.updateDirectly(vertices, 0, count * 4);
        mesh.subMeshes[0].indexCount = count * 6;
      }
      count = 0;
      return changed;
    },
  };
}
export type CombatBatch = ReturnType<typeof createCombatBatch>;
