import { Buffer, VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";

/**
 * Two instanced draws carry every weapon effect in a scene, however many people fire: soft shapes
 * (light, smoke, marks) and solid pieces (casings, chips). No textures, lights or glow-layer pass,
 * and nothing is created after construction.
 */

/** Below 16 the shape faces the camera, 16 to 31 it runs along an axis, from 32 it lies flat. */
export const enum Shape {
  Glow = 0,
  Star = 1,
  Ring = 2,
  Smoke = 3,
  Plasma = 4,
  Flare = 5,
  Mote = 6,
  Tracer = 16,
  Beam = 17,
  Plume = 18,
  Spark = 19,
  Wisp = 20,
  Bolt = 21,
  Pool = 32,
  Scorch = 33,
  Dent = 34,
  Splash = 35,
  FlatRing = 36,
}

const softVertex = `
precision highp float;
attribute vec3 position;
attribute vec4 fxPlace;
attribute vec4 fxAxis;
attribute vec4 fxTint;
attribute vec4 fxSize;
uniform mat4 world;
uniform mat4 view;
uniform mat4 projection;
varying vec4 vCoord;
varying vec4 vTint;
varying vec4 vLook;
void main(){
  float shape=floor(fxPlace.w);
  float hot=fract(fxPlace.w)/0.98;
  vec2 q=position.xy;
  vec3 eye;
  float along=q.y;
  float ratio=1.0;
  float c=cos(fxAxis.w);
  float s=sin(fxAxis.w);
  if(shape<15.5){
    vec3 center=(view*world*vec4(fxPlace.xyz,1.0)).xyz;
    vec2 turned=vec2(c*q.x-s*q.y,s*q.x+c*q.y);
    eye=center+vec3(turned*fxSize.xy,0.0);
    // Bring soft light in front of the surface it sits on without moving it on screen.
    float lift=min(0.7*fxSize.x,0.35);
    eye*=1.0-lift/max(length(center),1.0);
  } else if(shape<31.5){
    vec3 tail=(view*world*vec4(fxPlace.xyz,1.0)).xyz;
    vec3 axis=(view*world*vec4(fxAxis.xyz,0.0)).xyz;
    float len=max(length(axis),0.0001);
    vec3 dir=axis/len;
    vec3 side=cross(dir,normalize(tail+axis*0.5));
    side=side/max(length(side),0.02);
    // The strip runs one width past both ends for round caps.
    float at=mix(-fxSize.x,len+fxSize.x,q.y*0.5+0.5);
    eye=tail+dir*at+side*q.x*fxSize.x;
    ratio=len/fxSize.x;
    along=at/fxSize.x;
  } else {
    vec3 n=fxAxis.xyz;
    vec3 u=normalize(cross(n,abs(n.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0)));
    vec3 v=cross(n,u);
    vec2 turned=vec2(c*q.x-s*q.y,s*q.x+c*q.y)*fxSize.xy;
    eye=(view*world*vec4(fxPlace.xyz+u*turned.x+v*turned.y,1.0)).xyz;
  }
  vCoord=vec4(q.x,along,ratio,shape);
  vTint=fxTint;
  vLook=vec4(hot,fxSize.z,fxSize.w,0.0);
  gl_Position=projection*vec4(eye,1.0);
}`;

const softFragment = `
precision highp float;
varying vec4 vCoord;
varying vec4 vTint;
varying vec4 vLook;
uniform float time;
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
// 1 inside the edge, 0 outside, with an even soft step.
float inside(float d,float edge,float soft){ return 1.0-smoothstep(edge-soft,edge+soft,d); }
void main(){
  vec2 p=vCoord.xy;
  float ratio=vCoord.z;
  float shape=vCoord.w;
  vec3 tint=vTint.rgb;
  float power=vTint.a;
  float hot=vLook.x;
  float age=vLook.y;
  float seed=vLook.z;
  vec3 pale=mix(tint,vec3(1.0),0.55);
  vec3 col=vec3(0.0);
  float cover=0.0;
  float r=length(p);
  if(shape<0.5){
    float f=max(0.0,1.0-r);
    col=tint*f*f*f+vec3(1.0)*hot*pow(max(0.0,1.0-2.6*r),2.0);
  } else if(shape<1.5){
    // Powder burst: uneven spikes in three flat layers.
    float a=atan(p.y,p.x);
    float n=5.0+floor(seed*3.99);
    float lobe=(a/6.2831853+0.5)*n;
    float id=mod(floor(lobe+0.5),n);
    float spike=pow(1.0-2.0*abs(lobe-floor(lobe+0.5)),1.9);
    float reach=mix(0.2,0.45+0.55*hash(vec2(id,seed*71.0)),spike)*(1.0-0.35*age);
    float d=r/reach;
    cover=inside(d,0.94,0.05);
    col=tint*cover;
    col=mix(col,pale,inside(d,0.62,0.05));
    col=mix(col,vec3(1.0),inside(d,0.4,0.05)*hot);
    col+=tint*0.35*pow(max(0.0,1.0-r),2.0);
  } else if(shape<2.5){
    float w=mix(0.16,0.05,age);
    float d=abs(r-0.86);
    col=pale*inside(d,w,0.05)*0.8+tint*exp(-28.0*d*d)*0.5*step(r,1.0);
    col*=inside(r,0.98,0.02);
  } else if(shape<3.5){
    float d=r+0.55*(noise(p*2.1+seed*37.0+vec2(0.0,-age*1.4))-0.5);
    float puff=inside(d,mix(0.62,0.7,age),0.2);
    float shade=0.78+0.3*p.y+0.18*(noise(p*3.0+seed*11.0)-0.5);
    cover=puff*power;
    // Smoke near a hot barrel still carries the flash.
    gl_FragColor=vec4((tint*shade+vec3(1.0,0.5,0.18)*hot*(1.0-r))*cover,cover);
    return;
  } else if(shape<4.5){
    // A blob that never holds one outline, with a churning core and a bright skin.
    float a=atan(p.y,p.x);
    float t=time*9.0+seed*40.0;
    float edge=0.62+0.07*sin(3.0*a+t)+0.05*sin(5.0*a-1.7*t)+0.03*sin(2.0*a+2.3*t);
    float d=r/edge;
    float body=inside(d,0.95,0.05);
    float swirl=smoothstep(0.25,0.75,noise(p*4.6+vec2(sin(t*0.4),cos(t*0.33))*1.6));
    // Deep colour with bright veins: the middle is hot, the bulk is never white.
    vec3 deep=tint*tint*0.75;
    col=mix(deep,tint,0.25+0.75*swirl);
    col=mix(col,pale,exp(-60.0*(d-0.82)*(d-0.82))*0.4);
    vec2 heart=p-0.1*vec2(sin(t),cos(1.3*t));
    col=mix(col,pale,inside(length(heart),0.3,0.08)*hot);
    col=mix(col,vec3(1.0),inside(length(heart),0.17,0.06)*hot);
    col*=body;
    cover=body*0.92;
    col+=tint*0.5*pow(max(0.0,1.0-r),1.6)*(1.0-0.6*body);
  } else if(shape<5.5){
    // Lens flare: one long line, a short cross line and a trace of a ring.
    float h=exp(-900.0*p.y*p.y)*pow(max(0.0,1.0-abs(p.x)),1.7);
    float v=exp(-900.0*p.x*p.x)*pow(max(0.0,1.0-1.9*abs(p.y)),2.0);
    col=pale*h+tint*(0.7*v+0.9*exp(-90.0*p.y*p.y)*pow(max(0.0,1.0-abs(p.x)),3.0)*0.5);
    float d=r-0.42;
    col+=tint*0.07*exp(-700.0*d*d);
    col+=vec3(1.0)*hot*pow(max(0.0,1.0-6.0*r),1.4);
  } else if(shape<6.5){
    float d=max(abs(p.x),abs(p.y));
    col=mix(tint*inside(d,0.42,0.05),vec3(1.0),inside(d,0.25,0.05)*hot);
    cover=inside(d,0.42,0.05)*0.8;
    col+=tint*0.5*pow(max(0.0,1.0-r),2.0);
  } else if(shape<16.5){
    // Tracer: hot slug in front, tapering tail behind.
    float t=clamp(p.y/ratio,0.0,1.0);
    float over=max(0.0,p.y-ratio);
    float w=mix(0.1,0.72,pow(t,1.6));
    float d=length(vec2(p.x/w,over/0.72));
    cover=inside(d,0.8,0.2)*pow(t,1.6)*0.85;
    col=tint*inside(d,0.95,0.3)*pow(t,1.3);
    col=mix(col,vec3(1.0),inside(d,0.5,0.16)*smoothstep(0.35,0.92,t)*hot);
    col+=tint*0.35*exp(-4.0*p.x*p.x)*t*step(over,0.001);
  } else if(shape<17.5){
    // Beam: a white line in a coloured sheath that thins, then breaks into dashes.
    float open=1.0-age;
    float ends=smoothstep(-1.0,0.2,p.y)*smoothstep(-1.0,0.2,ratio-p.y);
    float broken=smoothstep(age*1.15-0.25,age*1.15,noise(vec2(p.y*0.11+seed*50.0,seed*9.0))+0.12);
    float d=abs(p.x);
    float w=0.2+0.8*open;
    col=tint*inside(d,0.42*w,0.09)*0.95+tint*0.6*exp(-7.0*p.x*p.x/(w*w))*inside(d,0.9,0.1);
    col=mix(col,vec3(1.0),inside(d,0.17*w,0.06)*hot*open);
    col*=ends*broken;
    cover=inside(d,0.42*w,0.09)*0.8*open*ends*broken;
  } else if(shape<18.5){
    // Flame out of the barrel, ragged and different on both sides.
    float t=clamp(p.y/ratio,0.0,1.0);
    float w=1.7*pow(t+0.04,0.5)*pow(1.0-t,1.15);
    float ragged=noise(vec2(t*6.0-age*5.0+seed*31.0,step(0.0,p.x)*7.0+seed*17.0));
    float d=abs(p.x)/max(0.001,w*(0.4+0.85*ragged));
    float body=step(0.0,p.y)*step(p.y,ratio);
    col=tint*inside(d,0.92,0.09);
    col=mix(col,pale,inside(d,0.6,0.09)*(1.0-0.5*t));
    cover=inside(d,0.92,0.09)*body*(1.0-0.5*age)*0.9;
    col=mix(col,vec3(1.0),inside(d,0.36,0.09)*(1.0-smoothstep(0.35,0.75,t))*hot);
    col*=body*(1.0-0.5*age);
  } else if(shape<19.5){
    float t=clamp(p.y/ratio,0.0,1.0);
    float d=abs(p.x)/mix(0.25,0.8,t);
    col=tint*inside(d,0.8,0.25)*t;
    col=mix(col,vec3(1.0),inside(d,0.4,0.15)*t*hot);
  } else if(shape<20.5){
    // Hot air: thin lines that waver as they climb.
    float t=clamp(p.y/ratio,0.0,1.0);
    float x=p.x-0.45*t*sin(5.0*t-time*7.0+seed*40.0);
    float line=exp(-38.0*x*x)+0.6*exp(-70.0*(x-0.34)*(x-0.34));
    col=tint*line*sin(3.14159265*t);
  } else if(shape<21.5){
    // Dart of light with round ends.
    float over=max(max(0.0,-p.y),p.y-ratio);
    float d=length(vec2(p.x,over));
    cover=inside(d,0.55,0.07)*0.9;
    col=tint*cover;
    col=mix(col,vec3(1.0),inside(d,0.29,0.06)*hot);
    col+=tint*0.5*pow(max(0.0,1.0-d),1.8);
  } else if(shape<32.5){
    float f=max(0.0,1.0-r*r);
    col=tint*f*f*f;
  } else if(shape<33.5){
    // Burn: char with a glowing rim that cools from white through its colour to dull red.
    float d=r+0.42*(noise(p*3.4+seed*53.0)-0.5);
    float heat=pow(max(0.0,1.0-age*1.25),2.0);
    float rim=exp(-46.0*(d-0.46)*(d-0.46));
    cover=inside(d,0.6,0.16)*0.82*power;
    vec3 glow=mix(vec3(0.75,0.1,0.02),mix(tint,vec3(1.0),heat*0.6),smoothstep(0.05,0.55,heat));
    col=glow*(rim*0.9+inside(d,0.36,0.2)*heat)*smoothstep(0.0,0.14,heat);
    gl_FragColor=vec4(vec3(0.03,0.025,0.035)*cover+col*power,cover);
    return;
  } else if(shape<34.5){
    // Bullet mark: a pit, bright scraped chips round it, and heat for a moment.
    float a=atan(p.y,p.x);
    float d=r*(1.0+0.45*(noise(vec2(a*2.4+20.0,seed*61.0))-0.5));
    float chips=inside(d,0.62,0.05)*step(0.42,noise(vec2(a*3.2+30.0,seed*23.0)));
    float pit=inside(d,0.33,0.05);
    float smudge=inside(d,0.7,0.28)*0.35;
    cover=max(max(pit*0.92,chips*0.6),smudge)*power;
    vec3 base=mix(vec3(0.05,0.045,0.055),vec3(0.62,0.64,0.7),chips*(1.0-pit));
    float heat=pow(max(0.0,1.0-age*5.0),2.0);
    gl_FragColor=vec4(base*cover+(vec3(1.0,0.55,0.2)*inside(d,0.42,0.2)*heat)*power,cover);
    return;
  } else if(shape<35.5){
    // Plasma that sticks: blobs that shrink into beads.
    float field=0.13/(dot(p,p)+0.02);
    for(int i=0;i<6;i++){
      float k=float(i);
      float a=k*0.9+seed*6.28+1.7*hash(vec2(k,seed*19.0));
      float l=0.2+0.52*hash(vec2(k+7.0,seed*29.0));
      vec2 c=p-vec2(cos(a),sin(a))*l;
      field+=0.034*(0.15+hash(vec2(k+3.0,seed*13.0)))/(dot(c,c)+0.004);
    }
    float need=1.0+3.2*age*age;
    float body=smoothstep(need,need*1.18,field);
    float skin=body*(1.0-smoothstep(need*1.18,need*2.1,field));
    float cool=1.0-age;
    col=tint*body*(0.35+0.5*cool)+mix(tint,pale,0.35)*skin*(0.1+0.35*cool);
    col=mix(col,vec3(1.0),smoothstep(need*3.2,need*5.0,field)*cool*cool*hot);
    cover=body*0.55*power;
    col+=tint*0.3*cool*pow(max(0.0,1.0-r),2.0);
    gl_FragColor=vec4(col*power,cover);
    return;
  } else {
    float d=abs(r-0.88);
    col=(pale*inside(d,mix(0.09,0.02,age),0.03)+tint*0.35*exp(-90.0*d*d))*inside(r,0.99,0.01);
  }
  gl_FragColor=vec4(col*power,cover*min(1.0,power));
}`;

const solidVertex = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 fxPlace;
attribute vec4 fxAxis;
attribute vec4 fxTint;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vNormal;
varying vec4 vTint;
varying float vEnd;
vec3 turn(vec4 q,vec3 v){ return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
void main(){
  // Chips are square: push the round profile out to a box.
  float chip=step(0.5,fxTint.w);
  float len=fxTint.w-2.0*chip;
  vec2 flat2=position.xy/max(max(abs(position.x),abs(position.y)),0.001);
  vec3 p=vec3(mix(position.xy,flat2*max(abs(position.x),abs(position.y))*1.2,chip)*fxPlace.w,position.z*len);
  vec4 at=world*vec4(fxPlace.xyz+turn(fxAxis,p),1.0);
  vNormal=(world*vec4(turn(fxAxis,normal),0.0)).xyz;
  vTint=vec4(fxTint.rgb,chip);
  vEnd=position.z;
  gl_Position=viewProjection*at;
}`;
const solidFragment = `
precision highp float;
varying vec3 vNormal;
varying vec4 vTint;
varying float vEnd;
void main(){
  vec3 n=normalize(vNormal);
  float key=max(0.0,dot(n,normalize(vec3(0.45,1.0,0.6))));
  float sky=0.5+0.5*n.y;
  // The open end of a casing is dark.
  float mouth=(1.0-vTint.a)*step(0.499,vEnd);
  vec3 c=vTint.rgb*(0.34+0.26*sky+0.72*key)*(1.0-0.75*mouth);
  c+=vec3(0.55)*pow(key,14.0);
  gl_FragColor=vec4(c,1.0);
}`;

/** Eight-sided bar along Z, one unit long and one unit in radius, with chamfered ends. */
function barGeometry() {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [];
  const rings: [number, number][] = [
    [0, -0.5],
    [0.8, -0.5],
    [1, -0.4],
    [1, 0.4],
    [0.82, 0.5],
    [0, 0.5],
  ];
  const SIDES = 8;
  for (let ring = 0; ring + 1 < rings.length; ring++) {
    const [r0, z0] = rings[ring],
      [r1, z1] = rings[ring + 1];
    for (let i = 0; i < SIDES; i++) {
      const a0 = ((i - 0.5) / SIDES) * 2 * Math.PI,
        a1 = ((i + 0.5) / SIDES) * 2 * Math.PI,
        mid = (a0 + a1) / 2,
        base = positions.length / 3,
        slope = Math.hypot(z1 - z0, r1 - r0) || 1;
      for (const [r, z, a] of [
        [r0, z0, a0],
        [r0, z0, a1],
        [r1, z1, a1],
        [r1, z1, a0],
      ]) {
        positions.push(r * Math.cos(a), r * Math.sin(a), z);
        const out = (z1 - z0) / slope;
        normals.push(
          out * Math.cos(mid),
          out * Math.sin(mid),
          (r0 - r1) / slope,
        );
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { positions, normals, indices };
}

function createInstanced(
  scene: Scene,
  parent: TransformNode,
  name: string,
  material: ShaderMaterial,
  geometry: { positions: number[]; normals?: number[]; indices: number[] },
  attributes: readonly string[],
  capacity: number,
) {
  const engine = scene.getEngine();
  const stride = attributes.length * 4;
  const mesh = setMeshRole(new Mesh(name, scene), "effect");
  mesh.parent = parent;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.material = material;
  mesh.setVerticesData(VertexBuffer.PositionKind, geometry.positions);
  if (geometry.normals)
    mesh.setVerticesData(VertexBuffer.NormalKind, geometry.normals);
  mesh.setIndices(geometry.indices);
  const data = new Float32Array(capacity * stride);
  const buffer = new Buffer(engine, data, true, stride, false, true);
  attributes.forEach((kind, i) =>
    mesh.setVerticesBuffer(buffer.createVertexBuffer(kind, i * 4, 4)),
  );
  mesh.setEnabled(false);
  // Compile now, before the first shot.
  material.isReady(mesh);
  let count = 0;
  return {
    mesh,
    data,
    capacity,
    get count() {
      return count;
    },
    /** Offset to write the next instance at, or -1 when full. */
    next() {
      return count < capacity ? count++ * stride : -1;
    },
    flush() {
      if (mesh.isDisposed()) return;
      if (count) {
        buffer.updateDirectly(data, 0, count);
        mesh.forcedInstanceCount = count;
      }
      if (mesh.isEnabled(false) !== count > 0) mesh.setEnabled(count > 0);
      count = 0;
    },
    dispose() {
      if (!mesh.isDisposed()) mesh.dispose();
      buffer.dispose();
      material.dispose();
    },
  };
}

export function createFeelBatch(
  scene: Scene,
  parent: TransformNode,
  capacity: { soft: number; solid: number },
) {
  const softMaterial = new ShaderMaterial(
    "weapon-feel-soft",
    scene,
    { vertexSource: softVertex, fragmentSource: softFragment },
    {
      attributes: ["position", "fxPlace", "fxAxis", "fxTint", "fxSize"],
      uniforms: ["world", "view", "projection", "time"],
      needAlphaBlending: true,
    },
  );
  // Light adds (alpha 0) and smoke covers (alpha > 0) in the same draw.
  softMaterial.alphaMode = Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;
  softMaterial.disableDepthWrite = true;
  softMaterial.backFaceCulling = false;
  softMaterial.setFloat("time", 0);
  const solidMaterial = new ShaderMaterial(
    "weapon-feel-solid",
    scene,
    { vertexSource: solidVertex, fragmentSource: solidFragment },
    {
      attributes: ["position", "normal", "fxPlace", "fxAxis", "fxTint"],
      uniforms: ["world", "viewProjection"],
    },
  );
  solidMaterial.backFaceCulling = false;
  const soft = createInstanced(
    scene,
    parent,
    "weapon-feel-soft",
    softMaterial,
    {
      positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      indices: [0, 1, 2, 0, 2, 3],
    },
    ["fxPlace", "fxAxis", "fxTint", "fxSize"],
    capacity.soft,
  );
  const solid = createInstanced(
    scene,
    parent,
    "weapon-feel-solid",
    solidMaterial,
    barGeometry(),
    ["fxPlace", "fxAxis", "fxTint"],
    capacity.solid,
  );
  return {
    meshes: [soft.mesh, solid.mesh] as const,
    /** `hot` is how white the middle is, 0..1. */
    soft(
      shape: Shape,
      hot: number,
      x: number,
      y: number,
      z: number,
      ax: number,
      ay: number,
      az: number,
      roll: number,
      r: number,
      g: number,
      b: number,
      power: number,
      width: number,
      height: number,
      age: number,
      seed: number,
    ) {
      if (!(power > 0.002) || !(width > 0)) return;
      const at = soft.next();
      if (at < 0) return;
      const d = soft.data;
      d[at] = x;
      d[at + 1] = y;
      d[at + 2] = z;
      d[at + 3] = shape + Math.min(1, Math.max(0, hot)) * 0.98;
      d[at + 4] = ax;
      d[at + 5] = ay;
      d[at + 6] = az;
      d[at + 7] = roll;
      d[at + 8] = r;
      d[at + 9] = g;
      d[at + 10] = b;
      d[at + 11] = power;
      d[at + 12] = width;
      d[at + 13] = height;
      d[at + 14] = age;
      d[at + 15] = seed;
    },
    solid(
      x: number,
      y: number,
      z: number,
      radius: number,
      length: number,
      qx: number,
      qy: number,
      qz: number,
      qw: number,
      r: number,
      g: number,
      b: number,
      chip: boolean,
    ) {
      const at = solid.next();
      if (at < 0) return;
      const d = solid.data;
      d[at] = x;
      d[at + 1] = y;
      d[at + 2] = z;
      d[at + 3] = radius;
      d[at + 4] = qx;
      d[at + 5] = qy;
      d[at + 6] = qz;
      d[at + 7] = qw;
      d[at + 8] = r;
      d[at + 9] = g;
      d[at + 10] = b;
      // Real pieces are far shorter than 0.5 m, so the length can carry the flag.
      d[at + 11] = Math.min(0.49, length) + (chip ? 2 : 0);
    },
    /** Upload this frame's instances. Returns how many of each were drawn. */
    flush(time: number) {
      const drawn = { soft: soft.count, solid: solid.count };
      softMaterial.setFloat("time", time);
      soft.flush();
      solid.flush();
      return drawn;
    },
    dispose() {
      soft.dispose();
      solid.dispose();
    },
  };
}
export type FeelBatch = ReturnType<typeof createFeelBatch>;
