import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import * as wgsl from "./shaders-wgsl";
import { Buffer, VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { setMeshRole } from "../mesh-roles";
import { buildWhenQuiet } from "../shader-keeping";

/**
 * Two instanced draws carry every weapon effect in a scene, however many people fire: soft shapes
 * (light, smoke, marks) and solid pieces (casings, chips). No textures, lights or glow-layer pass,
 * and nothing is created after construction.
 */

/** Below 16 the shape faces the camera, 16 to 31 it runs along an axis, from 32 it lies flat. */
export const enum Shape {
  Glow = 0,
  Flame = 1,
  Smoke = 2,
  Flare = 3,
  Mote = 4,
  Tracer = 16,
  Beam = 17,
  Plume = 18,
  Spark = 19,
  Wisp = 20,
  Bolt = 21,
  Slug = 22,
  Arc = 23,
  /** One short piece of a curve. Its ends meet the next pieces, so many of them read as one ribbon. */
  Ribbon = 24,
  Pool = 32,
  Scorch = 33,
  Dent = 34,
  Splash = 35,
  Crack = 36,
}

/** Added to a camera-facing shape: only its middle, or only what lies outside that. Together they are
 * the whole shape, so it can have two colours at the brightness of one. */
export const enum Part {
  Middle = 5,
  Outer = 10,
}

interface Place {
  x: number;
  y: number;
  z: number;
}
export interface RibbonEnd {
  at: Place;
  /** Unit direction of the curve here. */
  way: Place;
  /** Half width, metres. */
  wide: number;
  strong: number;
}
/** A unit direction in one number that a 32-bit float holds exactly. */
export function packDirection({ x, y, z }: Place) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l,
    v = y / l;
  if (z < 0)
    [u, v] = [
      (1 - Math.abs(v)) * (u < 0 ? -1 : 1),
      (1 - Math.abs(u)) * (v < 0 ? -1 : 1),
    ];
  const cell = (n: number) => Math.round((n + 1) * 2047.5);
  return cell(u) * 4096 + cell(v);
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
// A unit direction folded onto a square, 12 bits a side: see packDirection.
vec3 direction(float v){
  float high=floor(v/4096.0);
  vec2 e=vec2(high,v-high*4096.0)/2047.5-1.0;
  vec3 n=vec3(e,1.0-abs(e.x)-abs(e.y));
  if(n.z<0.0) n.xy=(1.0-abs(n.yx))*vec2(n.x<0.0?-1.0:1.0,n.y<0.0?-1.0:1.0);
  return normalize(n);
}
void main(){
  float shape=floor(fxPlace.w);
  float hot=fract(fxPlace.w)/0.98;
  vec2 q=position.xy;
  vec3 eye;
  float along=q.y;
  float ratio=1.0;
  float age=fxSize.z;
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
    float t=q.y*0.5+0.5;
    // The strip runs one width past both ends for round caps.
    float at=mix(-fxSize.x,len+fxSize.x,t);
    float wide=fxSize.x;
    if(shape>23.5){
      // A ribbon piece carries the width, strength and direction of both its ends, so it shares
      // each edge with its neighbour: no gap and no overlap.
      vec3 way=(view*world*vec4(direction(t<0.5?fxSize.z:fxSize.w),0.0)).xyz;
      at=len*t;
      side=cross(way,normalize(tail+dir*at));
      side=side/max(length(side),0.02);
      wide=mix(fxSize.y,fxSize.x,t);
      age=mix(fxAxis.w,1.0,t);
    }
    eye=tail+dir*at+side*q.x*wide;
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
  vLook=vec4(hot,age,fxSize.w,0.0);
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
  float part=shape<15.5?floor((shape+0.5)/5.0):0.0;
  shape-=part*5.0;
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
    // Burning gas: a hot knot and a few thin ragged jets, never the same twice.
    float a=atan(p.y,p.x);
    float jet=noise(vec2(a*1.9+20.0,seed*83.0))*noise(vec2(a*4.3+40.0,seed*47.0));
    float reach=0.2+1.5*jet*jet;
    float d=r/(reach*(1.0-0.3*age));
    float gas=exp(-2.6*d*d)*(0.75+0.5*noise(p*7.0+seed*29.0));
    float core=exp(-34.0*r*r);
    col=tint*gas*1.1+pale*gas*gas*0.6+vec3(1.0)*hot*core*1.2;
    col*=inside(r,0.92,0.08);
    cover=min(1.0,gas*0.55+core*0.5)*inside(r,0.92,0.08);
  } else if(shape<2.5){
    float d=r+0.55*(noise(p*2.1+seed*37.0+vec2(0.0,-age*1.4))-0.5);
    float puff=inside(d,mix(0.62,0.7,age),0.2);
    float shade=0.78+0.3*p.y+0.18*(noise(p*3.0+seed*11.0)-0.5);
    cover=puff*power;
    // Smoke near a hot barrel still carries the flash.
    gl_FragColor=vec4((tint*shade+vec3(1.0,0.5,0.18)*hot*pow(max(0.0,1.0-1.3*age),4.0)*(1.0-r))*cover,cover);
    return;
  } else if(shape<3.5){
    // Optic bloom: a small hard point and a short thin streak.
    float h=exp(-2200.0*p.y*p.y)*pow(max(0.0,1.0-abs(p.x)),3.0);
    col=pale*h*0.7+tint*exp(-46.0*r*r)*0.8;
    col+=vec3(1.0)*hot*exp(-260.0*r*r);
    cover=exp(-120.0*r*r)*0.7;
  } else if(shape<4.5){
    // Ember.
    col=tint*exp(-9.0*r*r)*inside(r,0.9,0.1)+vec3(1.0)*hot*exp(-38.0*r*r);
    cover=exp(-14.0*r*r)*0.7*inside(r,0.9,0.1);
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
    float d=length(vec2(p.x/mix(0.12,0.72,t),max(0.0,p.y-ratio)));
    col=tint*inside(d,0.75,0.25)*t;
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
  } else if(shape<22.5){
    // Plasma slug: a dense hot head, and a sheath that tears off behind it.
    float t=clamp(p.y/ratio,0.0,1.0);
    float over=max(0.0,p.y-ratio);
    float tear=noise(vec2(p.x*2.6+seed*31.0,p.y*1.5-time*46.0));
    float fine=noise(vec2(p.x*6.0+seed*13.0,p.y*3.4-time*70.0));
    float w=mix(0.22,0.8,pow(t,0.7))*(0.62+0.38*mix(tear,1.0,t*t));
    float d=length(vec2(p.x/w,over/0.8));
    float torn=mix(smoothstep(0.3,0.62,0.6*tear+0.4*fine+0.5*t),1.0,t*t);
    float body=inside(d,0.88,0.16)*torn*smoothstep(0.0,0.25,t);
    cover=body*0.9;
    col=mix(tint*tint*0.7,tint,0.35+0.65*fine)*body;
    float heart=inside(length(vec2(p.x/(0.42*w+0.05),over/0.42)),0.8,0.3)*smoothstep(0.45,0.95,t);
    col=mix(col,vec3(1.0),heart*hot);
    col+=tint*0.35*exp(-3.4*p.x*p.x)*pow(t,1.5)*step(over,0.9)*(1.0-over);
  } else if(shape<23.5){
    // Electric arc: straight hops between knots that jump many times a second, and one thin fork.
    float beat=(hot>0.4?floor(time*32.0):0.0)+floor(seed*97.0);
    float k=p.y*1.1;
    float i=floor(k);
    float f=fract(k);
    float pinned=clamp(min(p.y,ratio-p.y)*0.6,0.0,1.0);
    float bend=mix(hash(vec2(i,beat)),hash(vec2(i+1.0,beat)),f)-0.5;
    float m=p.y*3.7;
    bend+=0.34*(mix(hash(vec2(floor(m),beat+7.0)),hash(vec2(floor(m)+1.0,beat+7.0)),fract(m))-0.5);
    float d=abs(p.x-bend*1.1*pinned);
    float lean=hash(vec2(i,beat+3.0));
    float fork=abs(p.x-bend*1.1*pinned-(lean>0.5?0.9:-0.9)*f);
    float twig=inside(fork,0.045,0.04)*(1.0-f)*step(0.62,hash(vec2(i,beat+11.0)));
    float line=inside(d,0.075,0.05);
    float on=step(0.0,p.y)*step(p.y,ratio)*(0.6+0.4*hash(vec2(beat,5.0)));
    col=tint*(exp(-22.0*d*d)*0.6*inside(abs(p.x),0.8,0.18)+line+twig*0.9);
    col=mix(col,vec3(1.0),line*0.9)*on;
    cover=max(line,twig*0.5)*0.7*on;
  } else if(shape<24.5){
    // Ribbon: a thin white edge in soft light. Here age is its strength along the curve.
    float d=abs(p.x);
    float soft=max(0.0,1.0-d);
    col=tint*(soft*soft*0.75+inside(d,0.4,0.25)*0.5);
    col=mix(col,vec3(1.0),inside(d,0.17,0.13)*hot*age)*age;
    cover=inside(d,0.4,0.25)*0.65*age;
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
    col=glow*(rim*0.9+inside(d,0.36,0.2)*heat)*smoothstep(0.0,0.14,heat)*hot;
    gl_FragColor=vec4(vec3(0.03,0.025,0.035)*cover+col*power,cover);
    return;
  } else if(shape<34.5){
    // Bullet mark: a pit, torn paint round it in uneven reach, and heat for a moment.
    float a=atan(p.y,p.x);
    float d=r*(1.0+0.45*(noise(vec2(a*2.4+20.0,seed*61.0))-0.5));
    float torn=noise(vec2(a*3.7+30.0,seed*23.0))*noise(vec2(a*1.3+40.0,seed*71.0));
    float chips=inside(r,0.34+0.75*torn,0.03);
    float pit=inside(d,0.33,0.05);
    float smudge=inside(d,0.7,0.28)*0.35;
    cover=max(max(pit*0.92,chips*0.6),smudge)*power;
    vec3 base=mix(vec3(0.05,0.045,0.055),vec3(0.46,0.47,0.52),chips*(1.0-pit));
    float heat=pow(max(0.0,1.0-age*5.0),2.0);
    gl_FragColor=vec4(base*cover+(vec3(1.0,0.55,0.2)*inside(d,0.42,0.2)*heat)*power,cover);
    return;
  } else if(shape<35.5){
    // Plasma burn: molten metal that runs down the plate, cools through dull red and leaves char.
    float run=smoothstep(0.5,0.8,noise(vec2(p.x*7.0+seed*91.0,seed*17.0)))*smoothstep(0.0,0.3,age+0.12);
    vec2 q=vec2(p.x,p.y>0.0?p.y/(1.0+0.9*run):p.y);
    float d=length(q)+0.5*(noise(p*4.2+seed*53.0)-0.5)+0.16*(noise(p*11.0+seed*7.0)-0.5);
    float heat=pow(max(0.0,1.0-age*1.2),3.4);
    float burnt=inside(d,0.52,0.14);
    float melt=inside(d,0.2+0.22*heat,0.1);
    float vein=smoothstep(0.4,0.62,0.55*noise(p*9.0+seed*23.0)+0.45*noise(p*21.0+seed*5.0));
    vec3 glow=mix(vec3(0.62,0.07,0.02),mix(tint,vec3(1.0),heat*heat*0.55),smoothstep(0.03,0.32,heat));
    // The runs may not reach the edge of the square they are drawn on.
    float edge=1.0-smoothstep(0.78,0.97,max(abs(p.x),abs(p.y)));
    burnt*=edge;
    melt*=edge;
    cover=burnt*0.86*power;
    col=glow*melt*(0.22+0.78*vein)*smoothstep(0.0,0.05,heat);
    gl_FragColor=vec4(vec3(0.03,0.025,0.035)*cover+(col+tint*0.16*heat*exp(-5.0*r*r))*power,cover);
    return;
  } else {
    // Crazed glass: a crushed hole, uneven straight cracks and a few chords between them.
    float a=atan(p.y,p.x)*1.7507+5.5;
    float spoke=floor(a);
    float lean=hash(vec2(spoke,seed*41.0));
    float side=abs(fract(a)-0.25-0.5*lean+0.1*(noise(vec2(r*7.0,spoke*3.0+seed*19.0))-0.5))*r*0.571;
    float reach=0.34+0.62*hash(vec2(spoke+17.0,seed*29.0));
    float crack=inside(side,0.013*(1.3-r),0.009)*step(r,reach);
    float bent=r*(0.86+0.3*abs(fract(a)-0.5));
    float chord=inside(abs(bent-0.24-0.05*lean),0.008,0.008)*step(0.35,lean);
    chord+=inside(abs(bent-0.45-0.07*lean),0.006,0.007)*step(0.62,lean);
    float d=r*(1.0+0.5*(noise(vec2(a*1.4+20.0,seed*61.0))-0.5));
    float hole=inside(d,0.075,0.02);
    float crushed=inside(d,0.17,0.05)*(1.0-hole);
    float white=min(1.0,crack*0.85+chord*0.6+crushed*0.75);
    cover=min(1.0,white+hole*0.9)*power;
    gl_FragColor=vec4(vec3(0.74,0.86,0.92)*white*power*(1.0-hole),cover);
    return;
  }
  float outer=smoothstep(0.14,0.4,r);
  power*=part<0.5?1.0:(part<1.5?1.0-outer:outer);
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
  // Chips are torn scraps: the round profile pushed out to a box, thin, and narrower at one end.
  float chip=step(0.5,fxTint.w);
  float len=fxTint.w-2.0*chip;
  vec2 flat2=position.xy/max(max(abs(position.x),abs(position.y)),0.001);
  vec3 p=vec3(mix(position.xy,flat2*max(abs(position.x),abs(position.y))*1.2,chip)*fxPlace.w,position.z*len);
  p.xy*=mix(vec2(1.0),vec2(0.72-0.9*position.z,0.28),chip);
  vec4 at=world*vec4(fxPlace.xyz+turn(fxAxis,p),1.0);
  vNormal=(world*vec4(turn(fxAxis,normal*vec3(1.0,1.0+2.0*chip,1.0)),0.0)).xyz;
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
  c+=vec3(0.55-0.4*vTint.a)*pow(key,14.0);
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

export function createInstanced(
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
  // Compile now, before the first shot. A mesh without copies would ask for another shader.
  mesh.forcedInstanceCount = 1;
  material.isReady(mesh, true);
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
  const native = useNativeShaders(scene);
  const shaderLanguage = native ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
  const softMaterial = new ShaderMaterial(
    "weapon-feel-soft",
    scene,
    {
      vertexSource: native ? wgsl.softVertex : softVertex,
      fragmentSource: native ? wgsl.softFragment : softFragment,
    },
    {
      shaderLanguage,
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
    {
      vertexSource: native ? wgsl.solidVertex : solidVertex,
      fragmentSource: native ? wgsl.solidFragment : solidFragment,
    },
    {
      shaderLanguage,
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
  const meshes = [soft.mesh, solid.mesh] as const,
    forget = buildWhenQuiet(scene, () => meshes);
  return {
    meshes,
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
    /** One piece of a curve, for this frame. Strength is 0..1 at each end. */
    ribbon(
      a: RibbonEnd,
      b: RibbonEnd,
      color: { r: number; g: number; b: number },
      hot: number,
      power: number,
    ) {
      if (!(b.strong > 0)) return;
      this.soft(
        Shape.Ribbon,
        hot,
        a.at.x,
        a.at.y,
        a.at.z,
        b.at.x - a.at.x,
        b.at.y - a.at.y,
        b.at.z - a.at.z,
        a.strong / b.strong,
        color.r,
        color.g,
        color.b,
        power * b.strong,
        b.wide,
        a.wide,
        packDirection(a.way),
        packDirection(b.way),
      );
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
      forget();
      soft.dispose();
      solid.dispose();
    },
  };
}
export type FeelBatch = ReturnType<typeof createFeelBatch>;
