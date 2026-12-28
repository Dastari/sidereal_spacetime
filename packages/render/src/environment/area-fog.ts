import { shaderBudget } from "../shader-budget";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { useNativeShaders } from "../native-shaders";
import { FOG_FAR_WGSL } from "./area-far";
import { PING_FOG_WGSL } from "../sensor-ping/fog";
import { qualityOf } from "../quality-presets";
/**
 * Fog of an area. It is cut into slices that stand across the line of sight, drawn from far to near with the
 * depth of the picture, so whatever stands in it comes out of it: rocks and hulls are dark before the light
 * that comes up through it. The same slices work from above the deck and at the helm.
 *
 * It lies round the plane of the ships and thins out near the own ship; further away it also rises over
 * things, until nothing is seen of them. Banks and lanes belong to the place, not to the camera.
 * From far above, what lies out of sight is drawn by `area-far.ts` instead.
 */
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { AmbienceFog } from "@sidereal/content/ambience";
import { setMeshRole } from "../mesh-roles";
import { createAreaFar, FOG_FAR } from "./area-far";
import type { AreaLies } from "./area-lies";
import {
  bindPingFog,
  PING_FOG_GLSL,
  PING_FOG_UNIFORMS,
} from "../sensor-ping/fog";
import { SKY_PLANE, softCeiling } from "./area-sky";
import { createViewAxes } from "./jump-wave-pass";

const SLICES = 11;
/** In a level view things come through the slices, and one that did so at once was cut in two and then clear. There
 * each dot of a slice covers what lies behind another depth, so things come out of the fog dot by dot. That takes
 * this share of the way from a slice to the next. The quality can leave it out (`fogDots`). */
const DOTS = "0.60";
/** Steeper down than this the view is one from above, where nothing comes through a slice. */
const LEVEL = -0.78;
export const FOG_LIGHTS = 8;
/** Lines of glow that a strike leaves: its way in four pieces, and one arm. */
export const FOG_TRAILS = 5;
/** The place in the banks starts again after so many turns: each share of it that the shader reads (such as
 * 2.6 or .35) is whole by then, or the pattern would jump. */
const WHOLE = 20;
/** Metres below and above the plane of the ships that hold fog. */
const BELOW_M = 130,
  ABOVE_M = 46;
/** After the sky and before everything else that is clear: glass, flames, lamps and shots. */
export const AREA_FOG_ORDER = 1;

const vertexSource = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
uniform vec3 ahead;
uniform vec3 right;
uniform vec3 up;
uniform vec4 span; // first depth, last depth, slices, height of the camera
varying vec3 fromEye;varying float thick;varying float part;varying float ahead_;
void main(){
 float u=(position.z+.5)/span.z,k=span.y/span.x;
 float depth=span.x*pow(k,u);
 vec3 ray=ahead+right*position.x+up*position.y;
 thick=depth*log(k)/span.z*length(ray);
 part=log(k)/span.z;
 ahead_=depth;
 fromEye=ray*depth;
 gl_Position=worldViewProjection*vec4(fromEye,1.);
}`;
const fragmentSource = /* glsl */ `
precision highp float;
varying vec3 fromEye;varying float thick;
varying float part; // thickness over distance, the same for all slices
#ifdef DOTS
varying float ahead_;  // metres from the camera to the slice
uniform vec4 depthOf; // from metres to depth
float four(vec2 at){at=mod(floor(at),2.);return mod(2.*at.x+3.*at.y,4.);}
#endif
uniform sampler2D areaNoise;
uniform sampler2D fogBody; // how the fog was carried (fog-flow.ts)
uniform vec4 fogFlow;   // where the ship is in it, metres across, how much of it counts
uniform vec3 eye;       // the camera from the ship
uniform vec4 fogPlace;  // where the ship is in the banks, and how far they have drifted, in turns
uniform vec4 fogShape;  // density, clear, reach, lanes
uniform vec4 fogSize;   // turns a metre, share that is seen, seconds, light on all of it
uniform vec3 fogColor;
uniform vec3 fogGlow;
uniform vec4 fogStrike; // place from the ship, how bright
uniform vec3 fogStrikeHue;
uniform float fogStrikeWide; // how large its glow is, 1 for a strike beside the ship
uniform vec4 fogTrailFrom[${FOG_TRAILS}]; // place from the ship, how bright
uniform vec4 fogTrailTo[${FOG_TRAILS}]; // and how bright there
uniform vec4 fogThreads; // colour of their light, and how many
uniform float fogPoint; // metres of a point of the picture that is 1 m away
uniform vec2 fogEdge; // how fast it gets thicker with each metre to the side, seen from above
uniform float fogLights;
uniform vec4 fogLightAt[${FOG_LIGHTS}];   // place from the ship, reach
uniform vec4 fogLightHue[${FOG_LIGHTS}];
${FOG_FAR}
${softCeiling(0.3, 2.2)}
${SKY_PLANE}
${PING_FOG_GLSL}
// They follow the stream: a wake bends them, a blast bows them outwards. Metres.
vec2 threadBent(vec2 q){
 vec2 inIt=(q+fogFlow.xy)/fogFlow.z;
 return max(abs(inIt.x),abs(inIt.y))<.5?texture2DLodEXT(fogBody,inIt+.5,0.).xy*fogFlow.w:vec2(0.);
}
// Their two lines run where this is zero: the same as in the slice itself, for a point beside it.
vec2 threadLines(vec2 q,bool stirred,float crisp,float lod){
 vec2 to=fogPlace.xy+(q-(stirred?threadBent(q):vec2(0.)))*fogSize.x;
 vec2 wide=texture2DLodEXT(areaNoise,to*1.1+fogPlace.zw,0.).rb,jag=texture2DLodEXT(areaNoise,to*11.-fogPlace.wz*5.,crisp).rg;
 return texture2DLodEXT(areaNoise,to*2.2+(wide-.5)*.30+(jag-.5)*.014+vec2(fogPlace.w,-fogPlace.z)*3.1+.43,lod).rg-.5;
}
void main(){
 vec3 p=eye+fromEye;
 float len=length(p.xz);
 // Nothing can be here, over the banks. Most of the picture ends at this line.
 float most=smoothstep(fogShape.y*.55,fogShape.z,len+fogShape.z*.21+7.);
 float high=mix(-9.,${ABOVE_M.toFixed(1)},most*most*(3.-2.*most))+15.;
 if(p.y>high||p.y<${(-BELOW_M).toFixed(1)})discard;
 vec3 ray=normalize(fromEye);
 // Threads lie in one sheet below the ships and one over the horizon, and only the slice that holds the sheet
 // draws them, or each slice would show its own. Not from the thickness: that is too large between the corners
 // of the picture, and two slices would draw them.
 float sheet=((ray.y<0.?-24.:38.)-eye.y)/(abs(fromEye.y)<.001?.001:fromEye.y);
 bool threads=fogThreads.w>.001&&sheet>0.&&abs(log(max(.0001,sheet)))<=.53*part;
 // Out of sight and seen from above, the sheets of the far fog are there instead.
 float stays=1.,gone=0.,farShare=0.;
 if(fogFar.x>0.){
  gone=farOut(ray,eye);
  farShare=farOn(ray);
  stays=1.-farShare*slicesGo(gone,p.y,1.);
  if(stays<.004&&!threads&&fogTrailTo[0].w<.001)discard;
 }
 // Read without a level of detail: a browser refuses the other way after a line like that.
 float s=fogSize.x;
 // The banks lean, so that one looks into them from near. From far above that would only smear them: there all
 // slices show the banks of the place at which the line of sight meets the ships.
 // Along the plane they lean more, or they would stand there like columns. It is at a right angle to the lean from
 // above: along one line the two would cancel out between the views, and a streak would run across the picture. The
 // change lies between what a window shows and what is seen from above.
 float level=1.-smoothstep(.5,.78,-ray.y);
 vec2 lies=p.xz+p.y*mix(vec2(.41,-.29),vec2(.52,.74),level);
 if(fogFar.w>0.)lies=mix(lies,eye.xz-ray.xz*(eye.y+6.)/min(-.05,ray.y),fogFar.w*farShare/fogFar.x);
 vec2 at=fogPlace.xy+lies*s;
 // Ships, shots and blasts have moved it, most of all at the height of the ships.
 vec4 stream=vec4(0.);
 // Only the layers near the flight plane carry the wake. Fade before skipping
 // the deeper layers, where a dependent texture read would delay both noise reads.
 float height=abs(p.y+6.);
 // Seen from above it may be tall. Along the plane it is a lower layer and moves the banks less: it is one flat
 // picture, and in full it stands before a window like a curtain or draws arches where it ends.
 float tall=mix(42.,20.,level);
 if(fogFlow.w>0.&&height<tall*1.33){
  vec2 uv=(p.xz+fogFlow.xy)/fogFlow.z;
  float h=height/tall;
  // The clamped border of the flow texture is zero: beyond it nothing has to be read.
  if(max(abs(uv.x),abs(uv.y))<.5){
   // Right beside the eye the wake has no weight. Keep the fade outside the dependent read.
   float wake=smoothstep(6.,34.,length(fromEye));
   if(wake>0.)stream=texture2DLodEXT(fogBody,uv+.5,0.)*fogFlow.w*exp(-h*h)*(1.-smoothstep(tall*.81,tall*1.33,height))*wake;
  }
 }
 at-=stream.xy*(1.-.92*level)*s;
 // A sensor ping pushes it and lights it from inside.
 vec3 ping=pingHue.w>.5?pingFog(p.xz):vec3(0.);
 at-=ping.yz*s;
 // Few slices stand for all of the fog. In a level view their banks are seen from the side, and sharp ones stand
 // beside each other like the teeth of a saw. So the thicker a slice is, the coarser it reads its banks. That is in
 // points of the picture of noise:
 float soft=max(.001,level*thick*s*12.8);
 vec4 big=texture2DLodEXT(areaNoise,at+fogPlace.zw,max(0.,log2(soft)));
 vec2 bend=(big.rg-.5)*.17;
 // From far out its small curls would be specks: they are read coarser there.
 vec4 small=texture2DLodEXT(areaNoise,at*4.+bend-fogPlace.zw*2.6,max(fogFar.w*3.3,log2(soft*10.)));
 float cloud=big.r*.66+small.g*.34;
 float bank=smoothstep(.30,.70,cloud);
 // They end along the banks, not on a circle round the ship.
 if(fogFar.x>0.)stays=1.-farShare*slicesGo(gone,p.y,clamp(.5+(big.g-.5)*.7+(small.r-.5)*.9,0.,1.));
 float r=len+(big.g-.5)*fogShape.z*.42+(small.r-.5)*14.;
 float away=smoothstep(fogShape.y*.55,fogShape.z,r);
 // Near the ship it lies below, far away it stands above everything.
 float top=mix(-9.,${ABOVE_M.toFixed(1)},away*away*(3.-2.*away))+(small.r-.5)*16.;
 // Far away it ends softly, or the edge of each slice would be a line at the horizon.
 float body=smoothstep(top+7.,top-9.-.09*max(0.,len-150.),p.y)*smoothstep(${(-BELOW_M).toFixed(1)},${(-BELOW_M * 0.55).toFixed(1)},p.y);
 float lane=mix(1.,.14+1.5*bank,fogShape.w);
 float sigma=max(0.,1.+stream.z)*fogShape.x*lane*body*(.0035+.040*away*away*(60./(60.+fogShape.z*.25)));
 // Towards the edge of the area it gets thinner: from above one sees over that edge.
 sigma*=clamp(1.+dot(fogEdge,p.xz+(big.rg-.5)*140.),0.,1.6);
 float a=(1.-exp(-sigma*thick))*fogSize.y*stays;
 if(a<.0015&&!threads&&fogTrailTo[0].w<.001)discard;
 // Light comes up from below and gets through where the banks are thin.
 float deep=clamp(-p.y/${BELOW_M.toFixed(1)},0.,1.);
 float open=1.-bank;
 float edge=open*(.35+.65*small.b);
 // Towards the sheets of the far fog it takes their light, so that nothing shows where it ends over them.
 float alike=fogFar.x>0.?farShare*smoothstep(.3,.8,gone/fogFar.y):0.;
 // The clouds of the sky behind are seen in the thick fog too.
 float folds=.35*alike;
 if(away>.01&&alike<.97){
  vec2 far=skyPlane(ray)+ray.y*vec2(.68,-.50);
  vec4 sky=texture2DLodEXT(areaNoise,far*(.62+.2*level)+fogPlace.xy*.35+(big.ba-.5)*.10-fogPlace.zw*.5,0.);
  // Gone over before the reading stops, or the light of a strike would end there on a circle round the ship.
  folds=mix(smoothstep(.44,.84,sky.r*.7+small.g*.3),folds,smoothstep(.4,.96,alike));
 }
 vec3 c=fogColor*(.12+1.5*cloud*cloud)+fogGlow*(edge*edge*(.08+.58*deep)+.03*small.r)*(1.-.5*away);
 c+=fogGlow*away*(.015+.58*folds*folds+.26*folds*small.b);
 if(alike>0.){
  vec3 far=(fogColor*(.17+.35*bank)+fogGlow*(.17+.28*bank))*.84*farRise(gone/fogFar.y,fogShape.w,fogShape.x);
  c=mix(c,far,alike);
 }
 float billow=.015+2.7*cloud*cloud*cloud*(.4+1.2*small.g);
 c+=fogStrikeHue*fogSize.w*(.035*billow+.05*deep*edge+.20*away*folds*folds);
 if(fogStrike.w>.001){
  vec3 d=p-fogStrike.xyz;float gap=dot(d,d);
  gap/=fogStrikeWide;
  c+=fogStrikeHue*fogStrike.w*(.95*exp(-gap/2600.)+.11*exp(-gap/9000.))*billow;
 }
 // It also shines through the sheets that lie over it far away.
 // What a strike leaves glows on along its way, also where the fog is thin. The fog tears the line, so it is no
 // tube, and it is as wide as a slice is thick, or the slices would be seen in it.
 vec3 left=vec3(0.);
 if(fogTrailTo[0].w>.001){
  vec3 torn=(vec3(small.r,big.g,small.b)-.5)*vec3(34.,18.,34.);
  float glow=0.;float soft=thick*thick*.55;
  for(int i=0;i<${FOG_TRAILS};i++){
   vec3 a=p+torn-fogTrailFrom[i].xyz;vec3 b=fogTrailTo[i].xyz-fogTrailFrom[i].xyz;
   float on=clamp(dot(a,b)/max(1.,dot(b,b)),0.,1.);
   vec3 d=a-b*on;
   float gap=dot(d,d);
   glow=max(glow,mix(fogTrailFrom[i].w,fogTrailTo[i].w,on)*(.78*exp(-gap/(190.+soft))*190./(190.+soft)*(1.+thick/14.)+.22*exp(-gap/(1900.+soft))));
  }
  left=ceiling(fogStrikeHue*glow*(.18+.9*billow)*min(1.,thick/22.)*fogSize.y*(2.4-1.4*stays));
 }
 for(int i=0;i<int(fogLights);i++){
  vec3 d=p-fogLightAt[i].xyz;float reach=fogLightAt[i].w,q=1.-min(1.,dot(d,d)/(reach*reach));
  c+=fogLightHue[i].rgb*q*q*q*(.35+.9*cloud);
 }
 if(ping.x>.001)c+=pingHue.rgb*ping.x*(.05+.95*billow+.30*small.b*cloud);
 c=ceiling(c)*a+left;
 // White-hot threads that crawl through the banks and tear.
 if(threads){
   vec2 q=(eye+fromEye*sheet).xz;float far=length(q);
   // The part of its own slice that lies in front covers it. So it goes over from slice to slice without an edge,
   // where the fog of the nearer one would begin or stop to cover it at once. In a narrow strip both have a part
   // of it that makes one together: no point is left out or drawn twice.
   float share=.5+log(sheet)/part;
   float seen=fogThreads.w*fogSize.y*(1.-smoothstep(120.,420.,far))*1.2*clamp((.53-abs(share-.5))/.06,0.,1.);
   // First what light it can have here at all, then whether its bank has any, and only then the lines.
   if(seen>.002){
    seen*=pow(max(.001,1.-a),clamp(share,0.,1.));
    // Metres of a point of the picture on the sheet: across the view, and along it, where the sheet lies slanted.
    float point=fogPoint*sheet*length(fromEye),slant=point/max(.03,abs(ray.y)),coarse=mix(point,slant,.7);
    bool stirred=ray.y<0.&&fogFlow.w>0.;
    vec2 bent=stirred?threadBent(q):vec2(0.),to=fogPlace.xy+(q-bent)*s;
    float crisp=max(0.,log2(max(.001,coarse*s*1408.)));
    vec4 wide=texture2DLodEXT(areaNoise,to*1.1+fogPlace.zw,0.);
    vec4 jag=texture2DLodEXT(areaNoise,to*11.-fogPlace.wz*5.,crisp);
    vec2 some=smoothstep(vec2(.46,.56),vec2(.70,.76),vec2(wide.g*.7+jag.b*.3,wide.b*.6+wide.a*.4));
    if(some.x+some.y>.002){
     // The two lines run where this is zero.
     vec2 on=to*2.2+(wide.rb-.5)*.30+(jag.rg-.5)*.014+vec2(fogPlace.w,-fogPlace.z)*3.1+.43;
     float lod=max(0.,log2(max(.001,coarse*s*281.6))),e=exp2(lod)/128.;
     vec2 here=texture2DLodEXT(areaNoise,on,lod).rg-.5;
     some*=max(vec2(0.),.45+.55*sin(fogSize.z*vec2(.9,1.3)+wide.gr*23.+here.yx*7.+3.5));
     // How fast it changes in a bank at rest: metres to the two lines, so that a thread is as thin everywhere.
     vec2 east=texture2DLodEXT(areaNoise,on+vec2(e,0.),lod).rg-.5-here,south=texture2DLodEXT(areaNoise,on+vec2(0.,e),lod).rg-.5-here;
     vec2 rest=max(vec2(.012),sqrt(east*east+south*south))*2.2*s/e,m=abs(here)/rest;
     // Only close to a line does it matter how thin it is. Everywhere else its glow is so even that nothing has to be
     // asked: three of four points of the picture end here.
     float wideNow=max(1.,coarse);
     vec2 close=1.-smoothstep(vec2(6.*wideNow),vec2(10.*wideNow),m),aside=vec2(0.),ahead=vec2(0.);
     if(dot(some,close)>.002){
      // How fast it really changes from point to point of the picture, across the view and along it: wakes and torn
      // banks squeeze a thread. Half of what it changes both ways together: at a sharp rim that is the same for the
      // point in the middle of it and for the two beside it, so that they are equally bright.
      vec2 onward=length(ray.xz)>.001?normalize(ray.xz):vec2(1.,0.),beside=vec2(-onward.y,onward.x);
      vec2 reach=max(vec2(point,slant),vec2(1./(563.2*s))),u=beside*reach.x,v=onward*reach.y;
      aside=(abs(threadLines(q+u,stirred,crisp,lod)-here)+abs(threadLines(q-u,stirred,crisp,lod)-here))*.5/reach.x;
      ahead=(abs(threadLines(q+v,stirred,crisp,lod)-here)+abs(threadLines(q-v,stirred,crisp,lod)-here))*.5/reach.y;
     }
     vec2 across=sqrt(aside*aside*point*point+ahead*ahead*slant*slant)/rest*close;
     // Thinner than a point it gets paler and not thinner, or it would break into dots. Where it is folded to
     // nothing it goes out.
     some*=mix(vec2(1.),smoothstep(vec2(8.),vec2(3.),sqrt(aside*aside+ahead*ahead)/rest),close);
     float fine=.16+far*.0022;
     vec2 w=max(vec2(fine),1.2*across),near=max(vec2(1.1),across),wider=max(vec2(5.),across);
     vec2 core=smoothstep(w*2.,w*.4,m)*pow(fine/w,vec2(.85));
     vec2 glow=exp(-m/near)*.374/near+exp(-m/wider)*.65/wider;
     // Only strong ones are white-hot: weak ones would be grey.
     c+=(mix(fogThreads.rgb,vec3(1.),.78*smoothstep(.1,.5,fogThreads.w))*dot(core,some)*1.15+fogThreads.rgb*dot(glow,some))*seen;
    }
   }
 }
 // Half a step of colour, so that no bands are seen in the dark.
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 gl_FragColor=vec4(c+grain/255./4.,a);
#ifdef DOTS
 float turn=(four(gl_FragCoord.xy)*4.+four(gl_FragCoord.xy*.5)+.5)/16.-.5;
 float reaches=ahead_*exp(part*turn*${DOTS});
 gl_FragDepthEXT=clamp((depthOf.x+depthOf.y/reaches)*depthOf.z+depthOf.w,0.,1.);
#endif
}`;

/** Something that shines into the fog. */
export interface FogLight {
  /** In the scene, metres from the ship: x to the right, y up, z towards the south. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly reach: number;
  readonly color: readonly [number, number, number];
}
export interface AreaFogNow {
  readonly fog: AmbienceFog;
  /** The ship in the system, metres, and seconds. */
  readonly x: number;
  readonly y: number;
  readonly age: number;
  readonly strike?: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** 0 to 1. */
    readonly light: number;
    readonly hue: readonly [number, number, number];
    /** In the fog beside the ship: else only the glow of the sky reaches it. */
    readonly near: boolean;
    /** How large its glow is, 1 unless set. */
    readonly wide?: number;
  };
  /** What strikes left behind, at most `FOG_TRAILS`: from one place to the other, and how bright. */
  readonly trails?: readonly {
    readonly from: Vector3;
    readonly to: Vector3;
    /** At the beginning, and at the end. */
    readonly light: number;
    readonly endLight: number;
  }[];
  readonly lights?: readonly FogLight[];
  /** From far out: where fog lies round the ship, what it looks like there, and how far that has come in. */
  readonly far?: {
    readonly lies: AreaLies;
    readonly fog: AmbienceFog;
    readonly shown: number;
    /** How much thicker it is a metre further east and north, as a share of what the ship is in. */
    readonly slope: readonly [number, number];
  };
  /** Towards the sun, along the plane of the ships. */
  readonly sun?: { readonly x: number; readonly z: number };
  /** How it was moved, and how much of that counts, 0 to 1. */
  readonly flow?: {
    readonly body: BaseTexture;
    readonly place: Readonly<Vector4>;
    readonly share: number;
  };
}
/** The first and the last depth at which a camera can see fog. */
export function fogSpan(
  eyeY: number,
  ahead: { y: number },
  right: { y: number },
  up: { y: number },
  reachM: number,
): [number, number] {
  let first = Infinity,
    last = 0;
  const most = reachM * 2.4 + Math.max(0, eyeY - ABOVE_M);
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1]) {
      const fall = ahead.y + right.y * x + up.y * y,
        over = (ABOVE_M - eyeY) / fall,
        under = (-BELOW_M - eyeY) / fall,
        inside = eyeY < ABOVE_M && eyeY > -BELOW_M;
      if (Math.abs(fall) < 1e-4) {
        if (inside) ((first = 0), (last = most));
        continue;
      }
      const near = inside ? 0 : Math.min(over, under),
        far = Math.max(over, under);
      if (far <= 0 || near < 0) continue;
      first = Math.min(first, near);
      last = Math.max(last, far);
    }
  if (!last) return [1, 2];
  first = Math.max(4, first);
  return [first, Math.max(first * 1.05, Math.min(last, first + most))];
}

/** The nearest slices are the tail of the index buffer. Drop one only if its
 * lowest point is above the highest possible bank anywhere on that slice.
 * Keep the original span, slice indices and optical thickness for all others. */
function emptyNearSlices(
  eye: Vector3,
  ahead: Vector3,
  right: Vector3,
  up: Vector3,
  first: number,
  end: number,
  slices: number,
  fog: AmbienceFog,
) {
  if (eye.y <= 6 || ahead.y >= 0) return 0;
  const lower = ahead.y - Math.abs(right.y) - Math.abs(up.y),
    x = Math.abs(right.x) + Math.abs(up.x),
    z = Math.abs(right.z) + Math.abs(up.z),
    start = fog.clearM * 0.55;
  if (fog.reachM <= start) return 0;
  for (let i = 0; i < slices - 1; i++) {
    const depth = first * (end / first) ** ((i + 0.5) / slices),
      // Leave a metre plus 0.1% of the depth for shader rounding and edge pixels.
      pad = 1 + depth * 0.001,
      low = eye.y + lower * depth - pad;
    if (low <= 6) return i;
    // Bound length(p.xz) by the enclosing rectangle, then use the shader's
    // two successive smoothsteps for the upper edge of the banks.
    const far =
        Math.hypot(
          Math.abs(eye.x + ahead.x * depth) + x * depth,
          Math.abs(eye.z + ahead.z * depth) + z * depth,
        ) + pad,
      t = Math.max(
        0,
        Math.min(
          1,
          (far + fog.reachM * 0.21 + 7 - start) / (fog.reachM - start),
        ),
      ),
      most = t * t * (3 - 2 * t),
      high = 6 + (9 + ABOVE_M) * most * most * (3 - 2 * most);
    if (low <= high) return i;
  }
  return slices - 1;
}

export function createAreaFog(
  scene: Scene,
  parent: TransformNode,
  noise: BaseTexture,
) {
  const positions: number[] = [],
    indices: number[] = [];
  for (let i = SLICES - 1; i >= 0; i--) {
    const v = positions.length / 3;
    positions.push(-1, -1, i, 1, -1, i, 1, 1, i, -1, 1, i);
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
  }
  /** The same slices for a view from above and for a level one. Only the second writes depth of its own: with that a
   * card no longer leaves out what a hull covers, and from above a hull covers much. */
  const make = (name: string, defines: string[]) => {
    const mesh = setMeshRole(new Mesh(name, scene), "environment");
    mesh.setVerticesData("position", positions);
    mesh.setIndices(indices);
    mesh.parent = parent;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.alphaIndex = AREA_FOG_ORDER;
    const material = new ShaderMaterial(
      name,
      scene,
      useNativeShaders(scene)
        ? { vertexSource: vertexSourceWGSL, fragmentSource: fragmentSourceWGSL }
        : { vertexSource, fragmentSource },
      {
        shaderLanguage: useNativeShaders(scene)
          ? ShaderLanguage.WGSL
          : ShaderLanguage.GLSL,
        attributes: ["position"],
        uniforms: [
          ...["worldViewProjection", "ahead", "right", "up", "span", "eye"],
          ...["fogPlace", "fogShape", "fogSize", "fogColor", "fogGlow"],
          ...["fogStrike", "fogStrikeHue", "fogThreads"],
          ...["fogStrikeWide", "fogTrailFrom", "fogTrailTo", "fogEdge"],
          "fogPoint",
          ...["fogLights", "fogLightAt", "fogLightHue", "fogFlow", "fogFar"],
          ...(defines.length ? ["depthOf"] : []),
          ...PING_FOG_UNIFORMS,
        ],
        samplers: ["areaNoise", "fogBody"],
        needAlphaBlending: true,
        defines,
      },
    );
    material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
    material.disableDepthWrite = true;
    material.backFaceCulling = false;
    material.setTexture("areaNoise", noise);
    material.setTexture("fogBody", noise);
    mesh.material = material;
    mesh.setEnabled(false);
    return { mesh, material };
  };
  const above = make("area-fog", []),
    level = make("area-fog-level", ["#define DOTS"]);
  // Under and over the slices, which go where it has come. The stream round the ships lies over both.
  const far = createAreaFar(scene, parent, noise, AREA_FOG_ORDER);
  const budget = shaderBudget(scene);
  const axes = createViewAxes(),
    eye = new Vector3(),
    span = new Vector4(),
    // It never begins on a corner of the picture, where the banks repeat.
    place = new Vector4(0.37, 0.61, 0, 0),
    shape = new Vector4(),
    size = new Vector4(),
    edge = new Vector2(),
    farShape = new Vector4(),
    farSize = new Vector4(),
    strikeAt = new Vector4(),
    flowAt = new Vector4(0, 0, 1, 0),
    threads = new Vector4(),
    pingHue = new Vector4(),
    depthOf = new Vector4(),
    color = new Vector3(),
    at = new Array<number>(FOG_LIGHTS * 4).fill(0),
    hue = new Array<number>(FOG_LIGHTS * 4).fill(0),
    trailFrom = new Array<number>(FOG_TRAILS * 4).fill(0),
    trailTo = new Array<number>(FOG_TRAILS * 4).fill(0);
  let last: { x: number; y: number; age: number } | undefined;
  for (const { material } of [above, level]) {
    material.setArray4("fogLightAt", at);
    material.setArray4("fogLightHue", hue);
    material.setFloat("fogLights", 0);
  }
  return {
    /** The slices, seen from above and in a level view: at most one of them is drawn. */
    meshes: [above.mesh, level.mesh] as const,
    /** Where the ship is in the banks, for what drifts with them. */
    place: place as Readonly<Vector4>,
    /** The sheets of the fog out of sight. */
    far: far.meshes,
    /** Asked in each picture until it is: every time a part is done. */
    ready: () =>
      !budget.built() &&
      far.ready() &&
      !budget.built() &&
      [above, level].every(
        ({ mesh, material }) => material.isReady(mesh) && !budget.built(),
      ),
    /** `shown` 0 to 1: how far it has come in since it was built. */
    update(shown: number, camera: Camera | null, now: AreaFogNow) {
      const { fog } = now,
        on = !!camera && shown > 0.001 && fog.density > 0.002,
        out = camera && now.far && now.far.shown > 0.001 ? now.far : undefined;
      // Without a stream it lets go of the last one: that may be gone, and nothing is ready with a lost texture.
      for (const { mesh, material } of [above, level]) {
        mesh.setEnabled(false);
        material.setTexture("fogBody", now.flow?.body ?? noise);
      }
      if (!camera || (!on && !out)) return void far.update(false);
      const engine = scene.getEngine(),
        { ahead, right, up } = axes.of(
          camera,
          engine.getRenderWidth() / Math.max(1, engine.getRenderHeight()),
        ),
        { fogDots, fogSamples: slices } = qualityOf(scene),
        { mesh, material } = fogDots && ahead.y > LEVEL ? level : above;
      mesh.setEnabled(on);
      eye.copyFrom(camera.globalPosition);
      mesh.position.copyFrom(eye);
      if (material === level.material) {
        const m = camera.getProjectionMatrix().m,
          half = (engine as { isNDCHalfZRange?: boolean }).isNDCHalfZRange;
        material.setVector4(
          "depthOf",
          depthOf.set(
            ...([m[10]! / m[11]!, m[14]!] as const),
            half ? 1 : 0.5,
            half ? 0 : 0.5,
          ),
        );
      }
      const [first, end] = fogSpan(eye.y, ahead, right, up, fog.reachM);
      material.setVector3("ahead", ahead);
      material.setVector3("right", right);
      material.setVector3("up", up);
      // Draw the tail of the far-to-near index buffer. The shader integrates the
      // same depth span and optical thickness, even with fewer samples.
      mesh.subMeshes[0]!.indexStart = (SLICES - slices) * 6;
      const empty = emptyNearSlices(
        eye,
        ahead,
        right,
        up,
        first,
        end,
        slices,
        fog,
      );
      mesh.subMeshes[0]!.indexCount = (slices - empty) * 6;
      material.setVector4("span", span.set(first, end, slices, eye.y));
      material.setVector3("eye", eye);
      // Four banks and lanes to a turn of the picture. It goes on from where it is: when the size of the
      // banks changes, they grow round the ship and do not run past it. North is -z in the scene.
      const turns = 1 / ((on ? fog : out!.fog).scaleM * 4),
        go = last ?? now,
        drift = Math.max(0, now.age - go.age) * fog.driftMs * turns;
      last = { x: now.x, y: now.y, age: now.age };
      place.x = (place.x + (now.x - go.x) * turns) % WHOLE;
      place.y = (place.y - (now.y - go.y) * turns) % WHOLE;
      place.z = (place.z + drift) % WHOLE;
      place.w = (place.w - drift * 0.6) % WHOLE;
      material.setVector4("fogPlace", place);
      material.setVector4(
        "fogShape",
        shape.set(fog.density, fog.clearM, fog.reachM, fog.lanes),
      );
      const { strike, flow } = now,
        light = strike?.light ?? 0;
      if (flow) flowAt.copyFrom(flow.place);
      flowAt.w = flow?.share ?? 0;
      material.setVector4("fogFlow", flowAt);
      const over =
          Math.min(1, Math.max(0, (eye.y - 60) / 60)) * (out?.shown ?? 0),
        [east, north] = out?.slope ?? [0, 0];
      material.setVector2("fogEdge", edge.set(east * over, -north * over));
      material.setVector4("fogSize", size.set(turns, shown, now.age, light));
      material.setVector3("fogColor", color.set(...fog.color).clone());
      // Seen from above the banks lie behind everything: a third darker there than from the helm.
      const high = Math.min(1, Math.max(0, (eye.y - 10) / 50));
      const seen = 1 - 0.32 * high,
        glow = Vector3.FromArray(fog.glow).scaleInPlace(seen);
      material.setVector3("fogGlow", glow);
      strikeAt.set(
        ...([strike?.x ?? 0, strike?.y ?? 0, strike?.z ?? 0] as const),
        strike?.near ? light : 0,
      );
      material.setVector4("fogStrike", strikeAt);
      material.setFloat("fogStrikeWide", strike?.wide ?? 1);
      for (let i = 0; i < FOG_TRAILS; i++) {
        const t = now.trails?.[i];
        t?.from.toArray(trailFrom, i * 4);
        t?.to.toArray(trailTo, i * 4);
        trailFrom[i * 4 + 3] = t?.light ?? 0;
        trailTo[i * 4 + 3] = t?.endLight ?? 0;
      }
      material.setArray4("fogTrailFrom", trailFrom);
      material.setArray4("fogTrailTo", trailTo);
      const strikeHue = Vector3.FromArray(strike?.hue ?? [0, 0, 0]);
      material.setVector3("fogStrikeHue", strikeHue);
      // Known at the helm too, where nothing is drawn of what lies far out.
      const point = (2 * up.length()) / scene.getEngine().getRenderHeight();
      material.setFloat("fogPoint", point);
      material.setVector4(
        "fogFar",
        far.update(
          !!out,
          out && {
            ...{ fog: out.fog, lies: out.lies, place, eye, strikeHue },
            // Outside there are no slices that would have to give way.
            reachM:
              out.fog.reachM *
              (0.5 +
                0.5 *
                  Math.min(1, fog.density / Math.max(0.01, out.lies.where.z))),
            shape: farShape.set(
              ...([out.lies.where.z, out.fog.clearM] as const),
              ...([out.fog.reachM, out.fog.lanes] as const),
            ),
            size: farSize.set(turns, out.shown, now.age, light),
            glow: Vector3.FromArray(out.fog.glow).scaleInPlace(seen),
            ...{ strike: strikeAt, strikeWide: strike?.wide ?? 1 },
            point,
            sun: now.sun,
          },
        ) as Vector4,
      );
      material.setVector4(
        "fogThreads",
        threads.set(
          ...(fog.threadColor ?? ([1, 1, 1] as const)),
          fog.threads ?? 0,
        ),
      );
      bindPingFog(material, scene, (...hue) =>
        material.setVector4("pingHue", pingHue.set(...hue)),
      );
      const lights = now.lights ?? [],
        n = Math.min(FOG_LIGHTS, lights.length);
      for (let i = 0; i < n; i++) {
        const l = lights[i]!;
        at.splice(i * 4, 4, l.x, l.y, l.z, l.reach);
        hue.splice(i * 4, 4, ...l.color, 0);
      }
      material.setFloat("fogLights", n);
      if (n) {
        material.setArray4("fogLightAt", at);
        material.setArray4("fogLightHue", hue);
      }
    },
    dispose() {
      far.dispose();
      for (const { mesh, material } of [above, level]) {
        mesh.dispose();
        material.dispose();
      }
    },
  };
}

const vertexSourceWGSL = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
uniform ahead: vec3f;
uniform right: vec3f;
uniform up: vec3f;
uniform span: vec4f;
varying fromEye: vec3f;
varying thick: f32;
varying part: f32;
varying ahead_: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let u = (vertexInputs.position.z + .5) / uniforms.span.z;
  let k = uniforms.span.y / uniforms.span.x;
  let depth = uniforms.span.x * pow(k, u);
  let ray = uniforms.ahead + uniforms.right * vertexInputs.position.x + uniforms.up * vertexInputs.position.y;
  vertexOutputs.thick = depth * log(k) / uniforms.span.z * length(ray);
  vertexOutputs.part = log(k) / uniforms.span.z;
  vertexOutputs.ahead_ = depth;
  vertexOutputs.fromEye = ray * depth;
  vertexOutputs.position = uniforms.worldViewProjection * vec4f(vertexOutputs.fromEye, 1.);
}
`;

const fragmentSourceWGSL = /* wgsl */ `
varying fromEye: vec3f;
varying thick: f32;
varying part: f32;
#ifdef DOTS
varying ahead_: f32;
uniform depthOf: vec4f;
fn four(atIn: vec2f) -> f32 {
  var at = atIn;
  at = ((floor(at)) - (2.) * floor((floor(at)) / (2.)));
  return ((2. * at.x + 3. * at.y) - (4.) * floor((2. * at.x + 3. * at.y) / (4.)));
}
#endif
var areaNoiseSampler: sampler;
var areaNoise: texture_2d<f32>;
var fogBodySampler: sampler;
var fogBody: texture_2d<f32>;
uniform fogFlow: vec4f;
uniform eye: vec3f;
uniform fogPlace: vec4f;
uniform fogShape: vec4f;
uniform fogSize: vec4f;
uniform fogColor: vec3f;
uniform fogGlow: vec3f;
uniform fogStrike: vec4f;
uniform fogStrikeHue: vec3f;
uniform fogStrikeWide: f32;
uniform fogTrailFrom: array<vec4f, ${FOG_TRAILS}>;
uniform fogTrailTo: array<vec4f, ${FOG_TRAILS}>;
uniform fogThreads: vec4f;
uniform fogPoint: f32;
uniform fogEdge: vec2f;
uniform fogLights: f32;
uniform fogLightAt: array<vec4f, ${FOG_LIGHTS}>;
uniform fogLightHue: array<vec4f, ${FOG_LIGHTS}>;
${FOG_FAR_WGSL}
fn ceiling(c: vec3f) -> vec3f {
  let m = max(c.r, max(c.g, c.b));
  return c / (1. + max(0., m - 0.30) * 2.20);
}
fn skyPlane(d: vec3f) -> vec2f {
  return d.xz * 2.34 * exp(1.2 * d.y);
}
${PING_FOG_WGSL}
fn threadBent(q: vec2f, stirred: bool) -> vec2f {
  if (!stirred) { return vec2f(0.); }
  let inIt = (q + uniforms.fogFlow.xy) / uniforms.fogFlow.z;
  if (max(abs(inIt.x), abs(inIt.y)) >= .5) { return vec2f(0.); }
  return textureSampleLevel(fogBody, fogBodySampler, inIt + .5, 0.).xy * uniforms.fogFlow.w;
}
fn threadLines(q: vec2f, stirred: bool, crisp: f32, lod: f32) -> vec2f {
  let to = uniforms.fogPlace.xy + (q - threadBent(q, stirred)) * uniforms.fogSize.x;
  let wide = textureSampleLevel(areaNoise, areaNoiseSampler, to * 1.1 + uniforms.fogPlace.zw, 0.).rb;
  let jag = textureSampleLevel(areaNoise, areaNoiseSampler, to * 11. - uniforms.fogPlace.wz * 5., crisp).rg;
  return textureSampleLevel(areaNoise, areaNoiseSampler, to * 2.2 + (wide - .5) * .30 + (jag - .5) * .014 + vec2f(uniforms.fogPlace.w, -uniforms.fogPlace.z) * 3.1 + .43, lod).rg - .5;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let p = uniforms.eye + fragmentInputs.fromEye;
  let len = length(p.xz);
  let most = smoothstep(uniforms.fogShape.y * .55, uniforms.fogShape.z, len + uniforms.fogShape.z * .21 + 7.);
  let high = mix(-9., ${ABOVE_M.toFixed(1)}, most * most * (3. - 2. * most)) + 15.;
  if (p.y > high || p.y < ${(-BELOW_M).toFixed(1)}) { discard; }
  let ray = normalize(fragmentInputs.fromEye);
  let sheet = ((select(38., -24., ray.y < 0.)) - uniforms.eye.y) / (select(fragmentInputs.fromEye.y, .001, abs(fragmentInputs.fromEye.y) < .001));
  let threads = uniforms.fogThreads.w > .001 && sheet > 0. && abs(log(max(.0001, sheet))) <= .53 * fragmentInputs.part;
  var stays: f32 = 1.;
  var gone: f32 = 0.;
  var farShare = 0.;
  if (uniforms.fogFar.x > 0.) {
    gone = farOut(ray, uniforms.eye);
    farShare = farOn(ray);
    stays = 1. - farShare * slicesGo(gone, p.y, 1.);
    if (stays < .004 && !threads && uniforms.fogTrailTo[0].w < .001) { discard; }
  }
  let s = uniforms.fogSize.x;
  let level = 1. - smoothstep(.5, .78, -ray.y);
  var lies: vec2f = p.xz + p.y * mix(vec2f(.41, -.29), vec2f(.52, .74), level);
  if (uniforms.fogFar.w > 0.) { lies = mix(lies, uniforms.eye.xz - ray.xz * (uniforms.eye.y + 6.) / min(-.05, ray.y), uniforms.fogFar.w * farShare / uniforms.fogFar.x); }
  var at: vec2f = uniforms.fogPlace.xy + lies * s;
  var stream: vec4f = vec4f(0.);
  let height = abs(p.y + 6.);
  let tall = mix(42., 20., level);
  if (uniforms.fogFlow.w > 0. && height < tall * 1.33) {
    let uv = (p.xz + uniforms.fogFlow.xy) / uniforms.fogFlow.z;
    let h = height / tall;
    if (max(abs(uv.x), abs(uv.y)) < .5) {
      let wake = smoothstep(6., 34., length(fragmentInputs.fromEye));
      if (wake > 0.) { stream = textureSampleLevel(fogBody, fogBodySampler, uv + .5, 0.) * uniforms.fogFlow.w * exp(-h * h) * (1. - smoothstep(tall * .81, tall * 1.33, height)) * wake; }
    }
  }
  at -= stream.xy * (1. - .92 * level) * s;
  var ping = vec3f(0.);
  if (uniforms.pingHue.w > .5) { ping = pingFog(p.xz); }
  at -= ping.yz * s;
  let soft = max(.001, level * fragmentInputs.thick * s * 12.8);
  let big = textureSampleLevel(areaNoise, areaNoiseSampler, at + uniforms.fogPlace.zw, max(0., log2(soft)));
  let bend = (big.rg - .5) * .17;
  let small = textureSampleLevel(areaNoise, areaNoiseSampler, at * 4. + bend - uniforms.fogPlace.zw * 2.6, max(uniforms.fogFar.w * 3.3, log2(soft * 10.)));
  let cloud = big.r * .66 + small.g * .34;
  let bank = smoothstep(.30, .70, cloud);
  if (uniforms.fogFar.x > 0.) { stays = 1. - farShare * slicesGo(gone, p.y, clamp(.5 + (big.g - .5) * .7 + (small.r - .5) * .9, 0., 1.)); }
  let r = len + (big.g - .5) * uniforms.fogShape.z * .42 + (small.r - .5) * 14.;
  let away = smoothstep(uniforms.fogShape.y * .55, uniforms.fogShape.z, r);
  let top = mix(-9., ${ABOVE_M.toFixed(1)}, away * away * (3. - 2. * away)) + (small.r - .5) * 16.;
  let body = smoothstep(top + 7., top - 9. - .09 * max(0., len - 150.), p.y) * smoothstep(${(-BELOW_M).toFixed(1)}, ${(-BELOW_M * 0.55).toFixed(1)}, p.y);
  let lane = mix(1., .14 + 1.5 * bank, uniforms.fogShape.w);
  var sigma: f32 = max(0., 1. + stream.z) * uniforms.fogShape.x * lane * body * (.0035 + .040 * away * away * (60. / (60. + uniforms.fogShape.z * .25)));
  sigma *= clamp(1. + dot(uniforms.fogEdge, p.xz + (big.rg - .5) * 140.), 0., 1.6);
  let a = (1. - exp(-sigma * fragmentInputs.thick)) * uniforms.fogSize.y * stays;
  if (a < .0015 && !threads && uniforms.fogTrailTo[0].w < .001) { discard; }
  let deep = clamp(-p.y / ${BELOW_M.toFixed(1)}, 0., 1.);
  let open = 1. - bank;
  let edge = open * (.35 + .65 * small.b);
  var alike = 0.;
  if (uniforms.fogFar.x > 0.) { alike = farShare * smoothstep(.3, .8, gone / uniforms.fogFar.y); }
  var folds: f32 = .35 * alike;
  if (away > .01 && alike < .97) {
    let far = skyPlane(ray) + ray.y * vec2f(.68, -.50);
    let sky = textureSampleLevel(areaNoise, areaNoiseSampler, far * (.62 + .2 * level) + uniforms.fogPlace.xy * .35 + (big.ba - .5) * .10 - uniforms.fogPlace.zw * .5, 0.);
    folds = mix(smoothstep(.44, .84, sky.r * .7 + small.g * .3), folds, smoothstep(.4, .96, alike));
  }
  var c: vec3f = uniforms.fogColor * (.12 + 1.5 * cloud * cloud) + uniforms.fogGlow * (edge * edge * (.08 + .58 * deep) + .03 * small.r) * (1. - .5 * away);
  c += uniforms.fogGlow * away * (.015 + .58 * folds * folds + .26 * folds * small.b);
  if (alike > 0.) {
    let far = (uniforms.fogColor * (.17 + .35 * bank) + uniforms.fogGlow * (.17 + .28 * bank)) * .84 * farRise(gone / uniforms.fogFar.y, uniforms.fogShape.w, uniforms.fogShape.x);
    c = mix(c, far, alike);
  }
  let billow = .015 + 2.7 * cloud * cloud * cloud * (.4 + 1.2 * small.g);
  c += uniforms.fogStrikeHue * uniforms.fogSize.w * (.035 * billow + .05 * deep * edge + .20 * away * folds * folds);
  if (uniforms.fogStrike.w > .001) {
    let d = p - uniforms.fogStrike.xyz;
    var gap: f32 = dot(d, d);
    gap /= uniforms.fogStrikeWide;
    c += uniforms.fogStrikeHue * uniforms.fogStrike.w * (.95 * exp(-gap / 2600.) + .11 * exp(-gap / 9000.)) * billow;
  }
  var left: vec3f = vec3f(0.);
  if (uniforms.fogTrailTo[0].w > .001) {
    let torn = (vec3f(small.r, big.g, small.b) - .5) * vec3f(34., 18., 34.);
    var glow: f32 = 0.;
    let soft = fragmentInputs.thick * fragmentInputs.thick * .55;
    for (var i: i32 = 0; i < ${FOG_TRAILS}; i++) {
      let a = p + torn - uniforms.fogTrailFrom[i].xyz;
      let b = uniforms.fogTrailTo[i].xyz - uniforms.fogTrailFrom[i].xyz;
      let on = clamp(dot(a, b) / max(1., dot(b, b)), 0., 1.);
      let d = a - b * on;
      let gap = dot(d, d);
      glow = max(glow, mix(uniforms.fogTrailFrom[i].w, uniforms.fogTrailTo[i].w, on) * (.78 * exp(-gap / (190. + soft)) * 190. / (190. + soft) * (1. + fragmentInputs.thick / 14.) + .22 * exp(-gap / (1900. + soft))));
    }
    left = ceiling(uniforms.fogStrikeHue * glow * (.18 + .9 * billow) * min(1., fragmentInputs.thick / 22.) * uniforms.fogSize.y * (2.4 - 1.4 * stays));
  }
  for (var i: i32 = 0; i < i32(uniforms.fogLights); i++) {
    let d = p - uniforms.fogLightAt[i].xyz;
    let reach = uniforms.fogLightAt[i].w;
    let q = 1. - min(1., dot(d, d) / (reach * reach));
    c += uniforms.fogLightHue[i].rgb * q * q * q * (.35 + .9 * cloud);
  }
  if (ping.x > .001) { c += uniforms.pingHue.rgb * ping.x * (.05 + .95 * billow + .30 * small.b * cloud); }
  c = ceiling(c) * a + left;
  if (threads) {
    let q = (uniforms.eye + fragmentInputs.fromEye * sheet).xz;
    let far = length(q);
    let share = .5 + log(sheet) / fragmentInputs.part;
    var seen: f32 = uniforms.fogThreads.w * uniforms.fogSize.y * (1. - smoothstep(120., 420., far)) * 1.2 * clamp((.53 - abs(share - .5)) / .06, 0., 1.);
    if (seen > .002) {
      seen *= pow(max(.001, 1. - a), clamp(share, 0., 1.));
      let point = uniforms.fogPoint * sheet * length(fragmentInputs.fromEye);
      let slant = point / max(.03, abs(ray.y));
      let coarse = mix(point, slant, .7);
      let stirred = ray.y < 0. && uniforms.fogFlow.w > 0.;
      let bent = threadBent(q, stirred);
      let to = uniforms.fogPlace.xy + (q - bent) * s;
      let crisp = max(0., log2(max(.001, coarse * s * 1408.)));
      let wide = textureSampleLevel(areaNoise, areaNoiseSampler, to * 1.1 + uniforms.fogPlace.zw, 0.);
      let jag = textureSampleLevel(areaNoise, areaNoiseSampler, to * 11. - uniforms.fogPlace.wz * 5., crisp);
      var some: vec2f = smoothstep(vec2f(.46, .56), vec2f(.70, .76), vec2f(wide.g * .7 + jag.b * .3, wide.b * .6 + wide.a * .4));
      if (some.x + some.y > .002) {
        let on = to * 2.2 + (wide.rb - .5) * .30 + (jag.rg - .5) * .014 + vec2f(uniforms.fogPlace.w, -uniforms.fogPlace.z) * 3.1 + .43;
        let lod = max(0., log2(max(.001, coarse * s * 281.6)));
        let e = exp2(lod) / 128.;
        let here = textureSampleLevel(areaNoise, areaNoiseSampler, on, lod).rg - .5;
        some *= max(vec2f(0.), .45 + .55 * sin(uniforms.fogSize.z * vec2f(.9, 1.3) + wide.gr * 23. + here.yx * 7. + 3.5));
        let east = textureSampleLevel(areaNoise, areaNoiseSampler, on + vec2f(e, 0.), lod).rg - .5 - here;
        let south = textureSampleLevel(areaNoise, areaNoiseSampler, on + vec2f(0., e), lod).rg - .5 - here;
        let rest = max(vec2f(.012), sqrt(east * east + south * south)) * 2.2 * s / e;
        let m = abs(here) / rest;
        let wideNow = max(1., coarse);
        let close = 1. - smoothstep(vec2f(6. * wideNow), vec2f(10. * wideNow), m);
        var aside: vec2f = vec2f(0.);
        var ahead: vec2f = vec2f(0.);
        if (dot(some, close) > .002) {
          let onward = select(vec2f(1., 0.), normalize(ray.xz), length(ray.xz) > .001);
          let beside = vec2f(-onward.y, onward.x);
          let reach = max(vec2f(point, slant), vec2f(1. / (563.2 * s)));
          let u = beside * reach.x;
          let v = onward * reach.y;
          aside = (abs(threadLines(q + u, stirred, crisp, lod) - here) + abs(threadLines(q - u, stirred, crisp, lod) - here)) * .5 / reach.x;
          ahead = (abs(threadLines(q + v, stirred, crisp, lod) - here) + abs(threadLines(q - v, stirred, crisp, lod) - here)) * .5 / reach.y;
        }
        let across = sqrt(aside * aside * point * point + ahead * ahead * slant * slant) / rest * close;
        some *= mix(vec2f(1.), smoothstep(vec2f(8.), vec2f(3.), sqrt(aside * aside + ahead * ahead) / rest), close);
        let fine = .16 + far * .0022;
        let w = max(vec2f(fine), 1.2 * across);
        let near = max(vec2f(1.1), across);
        let wider = max(vec2f(5.), across);
        let core = smoothstep(w * 2., w * .4, m) * pow(fine / w, vec2f(.85));
        let glow = exp(-m / near) * .374 / near + exp(-m / wider) * .65 / wider;
        c += (mix(uniforms.fogThreads.rgb, vec3f(1.), .78 * smoothstep(.1, .5, uniforms.fogThreads.w)) * dot(core, some) * 1.15 + uniforms.fogThreads.rgb * dot(glow, some)) * seen;
      }
    }
  }
  let grain = fract(52.9829189 * fract(dot(fragmentInputs.position.xy, vec2f(.06711056, .00583715)))) - .5;
  fragmentOutputs.color = vec4f(c + grain / 255. / 4., a);
#ifdef DOTS
  let turn = (four(fragmentInputs.position.xy) * 4. + four(fragmentInputs.position.xy * .5) + .5) / 16. - .5;
  let reaches = fragmentInputs.ahead_ * exp(fragmentInputs.part * turn * ${DOTS});
  fragmentOutputs.fragDepth = clamp((uniforms.depthOf.x + uniforms.depthOf.y / reaches) * uniforms.depthOf.z + uniforms.depthOf.w, 0., 1.);
#endif
}
`;
